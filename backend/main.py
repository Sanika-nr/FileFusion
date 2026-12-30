from __future__ import annotations

import asyncio
import os
import subprocess
import threading
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from file_utils import (
    MAX_FILE_SIZE_BYTES,
    cleanup_temp_workspace,
    create_temp_workspace,
    find_libreoffice_binary,
    make_download_filename,
    schedule_cleanup,
    validate_and_save_upload,
)

WORD_EXTENSIONS = {".doc", ".docx"}
PDF_EXTENSIONS = {".pdf"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
MAX_IMAGE_DIMENSION = 12000
MAX_BG_REMOVAL_SIZE_BYTES = 15 * 1024 * 1024  # 15 MB
CONVERSION_TIMEOUT_SECONDS = 120
BG_REMOVAL_TIMEOUT_SECONDS = 180
REMBG_MODEL_NAME = os.environ.get("REMBG_MODEL", "isnet-general-use").strip() or "isnet-general-use"

_rembg_session = None
_rembg_lock = threading.Lock()

DEFAULT_ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]


def _get_allowed_origins() -> list[str]:
    """Read comma-separated ALLOWED_ORIGINS env var, falling back to local Vite dev origins."""
    raw = os.environ.get("ALLOWED_ORIGINS", "").strip()
    if not raw:
        return DEFAULT_ALLOWED_ORIGINS
    origins = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return origins or DEFAULT_ALLOWED_ORIGINS


ALLOWED_ORIGINS = _get_allowed_origins()
ALLOW_CREDENTIALS = "*" not in ALLOWED_ORIGINS

app = FastAPI(
    title="FileFusion API",
    description="Backend API for FileFusion document and image conversions.",
    version="1.0.0",
)

# Allow the configured frontend origins (local dev by default, ALLOWED_ORIGINS in production).
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=ALLOW_CREDENTIALS,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


@app.get("/api/health")
def health_check():
    """Health check endpoint used by the frontend and local dev tooling."""
    return {"status": "ok"}


def _convert_word_to_pdf_sync(
    libreoffice_bin: str,
    input_path: Path,
    output_dir: Path,
    profile_dir: Path,
) -> Path:
    output_dir.mkdir(parents=True, exist_ok=True)
    profile_dir.mkdir(parents=True, exist_ok=True)

    # Use an isolated user profile so headless conversions never collide with a running desktop instance.
    cmd = [
        libreoffice_bin,
        "--headless",
        f"-env:UserInstallation={profile_dir.as_uri()}",
        "--convert-to",
        "pdf",
        str(input_path),
        "--outdir",
        str(output_dir),
    ]

    try:
        completed = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=CONVERSION_TIMEOUT_SECONDS,
            check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(
            status_code=504,
            detail="Word to PDF conversion timed out. Try a smaller or simpler document.",
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to launch LibreOffice for conversion: {exc}",
        ) from exc

    expected_pdf = output_dir / f"{input_path.stem}.pdf"
    if not expected_pdf.is_file():
        pdf_matches = list(output_dir.glob("*.pdf"))
        if pdf_matches:
            expected_pdf = pdf_matches[0]

    if completed.returncode != 0 or not expected_pdf.is_file():
        stderr_hint = (completed.stderr or completed.stdout or "").strip()
        detail = "LibreOffice could not convert this document to PDF."
        if stderr_hint:
            detail = f"{detail} ({stderr_hint[:240]})"
        raise HTTPException(status_code=500, detail=detail)

    return expected_pdf


def _convert_pdf_to_word_sync(input_path: Path, output_path: Path) -> Path:
    try:
        from pdf2docx import Converter
    except ImportError as exc:
        raise HTTPException(
            status_code=503,
            detail=(
                "pdf2docx is not installed in the backend environment. "
                "Install it with: pip install -r requirements.txt"
            ),
        ) from exc

    converter = None
    try:
        converter = Converter(str(input_path))
        converter.convert(str(output_path))
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=(
                "Could not convert this PDF to Word. Please make sure the file is a "
                "valid, unencrypted PDF and try again."
            ),
        ) from exc
    finally:
        if converter is not None:
            converter.close()

    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise HTTPException(
            status_code=500,
            detail="PDF to Word conversion produced an empty file.",
        )

    return output_path


@app.post("/api/word-to-pdf")
async def word_to_pdf(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """Convert an uploaded .doc or .docx file to PDF using headless LibreOffice."""
    workspace = create_temp_workspace()
    try:
        input_path, original_stem = await validate_and_save_upload(
            upload=file,
            allowed_extensions=WORD_EXTENSIONS,
            destination_dir=workspace / "input",
            max_bytes=MAX_FILE_SIZE_BYTES,
        )

        libreoffice_bin = find_libreoffice_binary()
        if not libreoffice_bin:
            raise HTTPException(
                status_code=503,
                detail=(
                    "LibreOffice is not installed or could not be found on this system. "
                    "Word to PDF requires LibreOffice (headless). On Windows 11, install it "
                    "from https://www.libreoffice.org/download/ or run: "
                    "winget install TheDocumentFoundation.LibreOffice"
                ),
            )

        output_pdf = await run_in_threadpool(
            _convert_word_to_pdf_sync,
            libreoffice_bin,
            input_path,
            workspace / "output",
            workspace / "lo_profile",
        )

        download_name = make_download_filename(original_stem, "pdf")
        schedule_cleanup(background_tasks, workspace)
        return FileResponse(
            path=str(output_pdf),
            media_type="application/pdf",
            filename=download_name,
        )
    except Exception:
        cleanup_temp_workspace(workspace)
        raise


@app.post("/api/pdf-to-word")
async def pdf_to_word(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """Convert an uploaded .pdf file to an editable .docx file using pdf2docx."""
    workspace = create_temp_workspace()
    try:
        input_path, original_stem = await validate_and_save_upload(
            upload=file,
            allowed_extensions=PDF_EXTENSIONS,
            destination_dir=workspace / "input",
            max_bytes=MAX_FILE_SIZE_BYTES,
        )

        output_dir = workspace / "output"
        output_dir.mkdir(parents=True, exist_ok=True)
        output_docx = output_dir / "output.docx"

        await run_in_threadpool(
            _convert_pdf_to_word_sync,
            input_path,
            output_docx,
        )

        download_name = make_download_filename(original_stem, "docx")
        schedule_cleanup(background_tasks, workspace)
        return FileResponse(
            path=str(output_docx),
            media_type=(
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            ),
            filename=download_name,
        )
    except Exception:
        cleanup_temp_workspace(workspace)
        raise


def _resize_image_sync(
    input_path: Path,
    output_path: Path,
    width: int,
    height: int,
    output_format: str,
    quality: int,
    resampling: str,
) -> Path:
    try:
        from PIL import Image, ImageOps
    except ImportError as exc:
        raise HTTPException(
            status_code=503,
            detail=(
                "Pillow is not installed in the backend environment. "
                "Install it with: pip install -r requirements.txt"
            ),
        ) from exc

    resample_map = {
        "smooth": Image.Resampling.LANCZOS,
        "crisp": Image.Resampling.BICUBIC,
        "pixelated": Image.Resampling.NEAREST,
    }
    resample_filter = resample_map.get(resampling, Image.Resampling.LANCZOS)

    try:
        with Image.open(input_path) as raw_img:
            img = ImageOps.exif_transpose(raw_img)
            resized = img.resize((width, height), resample=resample_filter)

            if output_format == "jpeg":
                if resized.mode in ("RGBA", "LA", "P"):
                    rgba = resized.convert("RGBA")
                    background = Image.new("RGB", rgba.size, (255, 255, 255))
                    background.paste(rgba, mask=rgba.split()[3])
                    resized = background
                elif resized.mode != "RGB":
                    resized = resized.convert("RGB")
                resized.save(
                    output_path,
                    format="JPEG",
                    quality=quality,
                    optimize=True,
                )
            elif output_format == "webp":
                if resized.mode not in ("RGB", "RGBA"):
                    resized = resized.convert("RGBA" if "A" in resized.mode else "RGB")
                resized.save(
                    output_path,
                    format="WEBP",
                    quality=quality,
                    method=4,
                )
            else:
                resized.save(output_path, format="PNG", optimize=True)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not process this image file. Please upload a valid PNG, JPG, or WebP image.",
        ) from exc

    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise HTTPException(
            status_code=500,
            detail="Image resizing produced an empty file.",
        )

    return output_path


@app.post("/api/resize-image")
async def resize_image(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    width: int = Form(...),
    height: int = Form(...),
    output_format: str = Form("png"),
    quality: int = Form(90),
    resampling: str = Form("smooth"),
):
    """Resize a PNG, JPG/JPEG, or WebP image using Pillow as a server-side fallback."""
    if width < 1 or height < 1 or width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
        raise HTTPException(
            status_code=400,
            detail=f"Width and height must be between 1 and {MAX_IMAGE_DIMENSION} px.",
        )

    fmt = output_format.strip().lower()
    if fmt == "jpg":
        fmt = "jpeg"
    if fmt not in {"png", "jpeg", "webp"}:
        raise HTTPException(
            status_code=400,
            detail="Unsupported output format. Choose PNG, JPG, or WebP.",
        )

    if quality < 10 or quality > 100:
        raise HTTPException(
            status_code=400,
            detail="Quality must be between 10 and 100.",
        )

    resampling_mode = resampling.strip().lower()
    if resampling_mode not in {"smooth", "crisp", "pixelated"}:
        resampling_mode = "smooth"

    workspace = create_temp_workspace()
    try:
        input_path, original_stem = await validate_and_save_upload(
            upload=file,
            allowed_extensions=IMAGE_EXTENSIONS,
            destination_dir=workspace / "input",
            max_bytes=MAX_FILE_SIZE_BYTES,
        )

        file_ext = "jpg" if fmt == "jpeg" else fmt
        output_dir = workspace / "output"
        output_dir.mkdir(parents=True, exist_ok=True)
        output_path = output_dir / f"resized.{file_ext}"

        await run_in_threadpool(
            _resize_image_sync,
            input_path,
            output_path,
            width,
            height,
            fmt,
            quality,
            resampling_mode,
        )

        media_types = {
            "png": "image/png",
            "jpeg": "image/jpeg",
            "webp": "image/webp",
        }
        download_name = make_download_filename(f"{original_stem}-{width}x{height}", file_ext)
        schedule_cleanup(background_tasks, workspace)
        return FileResponse(
            path=str(output_path),
            media_type=media_types[fmt],
            filename=download_name,
        )
    except Exception:
        cleanup_temp_workspace(workspace)
        raise


def _get_rembg_session():
    """Lazily load and cache the rembg model session once per process."""
    global _rembg_session
    if _rembg_session is None:
        with _rembg_lock:
            if _rembg_session is None:
                from rembg import new_session

                _rembg_session = new_session(REMBG_MODEL_NAME)
    return _rembg_session


def _remove_background_sync(input_path: Path, output_path: Path) -> Path:
    try:
        from PIL import Image, ImageOps
        from rembg import remove
    except ImportError as exc:
        raise HTTPException(
            status_code=503,
            detail=(
                "rembg or onnxruntime is not installed in the backend environment. "
                "Install it with: pip install -r requirements.txt"
            ),
        ) from exc

    # Verify the image is readable and normalize EXIF orientation before running AI inference.
    try:
        with Image.open(input_path) as raw_img:
            normalized = ImageOps.exif_transpose(raw_img).convert("RGBA")
            normalized_input = input_path.with_name("normalized.png")
            normalized.save(normalized_input, format="PNG")
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail="Could not read this image file. Please upload a valid PNG, JPG, or WebP image.",
        ) from exc

    try:
        session = _get_rembg_session()
        input_bytes = normalized_input.read_bytes()
        try:
            # High-accuracy cutout with alpha matting and post_process_mask=False
            # to preserve fine hair strands and dark-on-dark portrait edges.
            output_bytes = remove(
                input_bytes,
                session=session,
                alpha_matting=True,
                alpha_matting_foreground_threshold=240,
                alpha_matting_background_threshold=10,
                alpha_matting_erode_size=10,
                post_process_mask=False,
            )
        except Exception as matting_exc:
            # Re-raise memory/network failures; fall back cleanly only for trimap/matting math errors.
            matting_msg = str(matting_exc).lower()
            if any(
                token in matting_msg
                for token in ("memory", "oom", "bad allocation", "download", "connection", "urlopen", "network")
            ):
                raise
            output_bytes = remove(
                input_bytes,
                session=session,
                alpha_matting=False,
                post_process_mask=False,
            )
    except MemoryError as exc:
        raise HTTPException(
            status_code=507,
            detail=(
                "Not enough memory to remove the background from this image. "
                "Try reducing its pixel dimensions first using Pixel Reducer & Increaser."
            ),
        ) from exc
    except Exception as exc:
        message = str(exc).lower()
        if "memory" in message or "oom" in message or "bad allocation" in message:
            raise HTTPException(
                status_code=507,
                detail=(
                    "Not enough memory to remove the background from this image. "
                    "Try reducing its pixel dimensions first using Pixel Reducer & Increaser."
                ),
            ) from exc
        if any(
            token in message
            for token in ("download", "connection", "urlopen", "network", "resolve", "ssl")
        ):
            raise HTTPException(
                status_code=503,
                detail=(
                    f"Could not download the {REMBG_MODEL_NAME} AI model for first-time setup. "
                    "Ensure the backend has internet access for the initial model download and try again."
                ),
            ) from exc
        raise HTTPException(
            status_code=500,
            detail=f"Background removal failed: {str(exc)[:220]}",
        ) from exc

    if not output_bytes:
        raise HTTPException(
            status_code=500,
            detail="Background removal produced an empty output file.",
        )

    output_path.write_bytes(output_bytes)
    return output_path


@app.post("/api/remove-background")
async def remove_background(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """Remove image background using rembg (isnet-general-use + alpha matting) and return PNG."""
    workspace = create_temp_workspace()
    try:
        input_path, original_stem = await validate_and_save_upload(
            upload=file,
            allowed_extensions=IMAGE_EXTENSIONS,
            destination_dir=workspace / "input",
            max_bytes=MAX_BG_REMOVAL_SIZE_BYTES,
        )

        output_dir = workspace / "output"
        output_dir.mkdir(parents=True, exist_ok=True)
        output_png = output_dir / "removed-bg.png"

        try:
            await asyncio.wait_for(
                run_in_threadpool(_remove_background_sync, input_path, output_png),
                timeout=BG_REMOVAL_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError as exc:
            raise HTTPException(
                status_code=504,
                detail=(
                    f"Background removal timed out. If this is the first run, the {REMBG_MODEL_NAME} "
                    "model may still be initializing — please retry or use a smaller image."
                ),
            ) from exc

        download_name = make_download_filename(f"{original_stem}-no-bg", "png")
        schedule_cleanup(background_tasks, workspace)
        return FileResponse(
            path=str(output_png),
            media_type="image/png",
            filename=download_name,
        )
    except Exception:
        cleanup_temp_workspace(workspace)
        raise
