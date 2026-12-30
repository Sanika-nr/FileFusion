from __future__ import annotations

import os
import re
import shutil
import tempfile
import time
from pathlib import Path
from typing import Iterable

from fastapi import BackgroundTasks, HTTPException, UploadFile

MAX_FILE_SIZE_MB = 20
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024
UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MB


def create_temp_workspace() -> Path:
    """Create an isolated temporary directory for a single conversion request."""
    return Path(tempfile.mkdtemp(prefix="filefusion_"))


def cleanup_temp_workspace(workspace: Path, retries: int = 5, delay: float = 0.15) -> None:
    """Delete a temporary conversion workspace, retrying briefly for Windows file locks."""
    if not workspace or not workspace.exists():
        return
    for attempt in range(retries):
        try:
            shutil.rmtree(workspace)
            return
        except OSError:
            if attempt == retries - 1:
                shutil.rmtree(workspace, ignore_errors=True)
                return
            time.sleep(delay)


def schedule_cleanup(background_tasks: BackgroundTasks, workspace: Path) -> None:
    """Schedule workspace deletion to run right after the HTTP response is sent."""
    background_tasks.add_task(cleanup_temp_workspace, workspace)


def sanitize_filename_stem(filename: str) -> str:
    """Produce a safe, readable filename stem without path separators or control chars."""
    raw_stem = Path(filename).stem.strip()
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", raw_stem)
    cleaned = cleaned.strip(" .")
    return cleaned or "converted"


def make_download_filename(original_stem: str, extension: str) -> str:
    """Build the output download filename, e.g. 'report.pdf' or 'notes.docx'."""
    ext = extension.lower().lstrip(".")
    safe_stem = sanitize_filename_stem(original_stem)
    return f"{safe_stem}.{ext}"


def format_allowed_extensions(extensions: Iterable[str]) -> str:
    return ", ".join(sorted(ext.upper() for ext in extensions))


async def validate_and_save_upload(
    upload: UploadFile,
    allowed_extensions: set[str],
    destination_dir: Path,
    max_bytes: int = MAX_FILE_SIZE_BYTES,
) -> tuple[Path, str]:
    """
    Validate file extension and size (streaming up to max_bytes), then save to disk.

    Returns (saved_path, sanitized_original_stem).
    Raises HTTP 400 with a user-friendly message on invalid extension, empty file,
    or oversized file.
    """
    original_name = (upload.filename or "").strip()
    if not original_name:
        raise HTTPException(
            status_code=400,
            detail="No file was selected. Please upload a valid file and try again.",
        )

    ext = Path(original_name).suffix.lower()
    allowed_lower = {item.lower() for item in allowed_extensions}
    if ext not in allowed_lower:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unsupported file type '{ext or 'unknown'}'. "
                f"Allowed formats: {format_allowed_extensions(allowed_lower)}."
            ),
        )

    destination_dir.mkdir(parents=True, exist_ok=True)
    safe_stem = sanitize_filename_stem(original_name)
    saved_path = destination_dir / f"input{ext}"

    total_bytes = 0
    try:
        with saved_path.open("wb") as out_file:
            while True:
                chunk = await upload.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    limit_mb = max(1, max_bytes // (1024 * 1024))
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"File is too large. Maximum allowed size is "
                            f"{limit_mb} MB."
                        ),
                    )
                out_file.write(chunk)
    except HTTPException:
        if saved_path.exists():
            saved_path.unlink(missing_ok=True)
        raise
    finally:
        await upload.close()

    if total_bytes == 0:
        if saved_path.exists():
            saved_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is empty. Please choose a valid file.",
        )

    return saved_path, safe_stem


def find_libreoffice_binary() -> str | None:
    """
    Locate the LibreOffice CLI binary across Linux, macOS, and Windows 11.

    Checks LIBREOFFICE_PATH env var, PATH entries for 'libreoffice' / 'soffice',
    and standard Windows installation directories dynamically on every call so
    no server restart or PATH refresh is required. On Windows, prefers
    'soffice.com' (console wrapper) over 'soffice.exe' for synchronous output.
    """
    env_override = os.environ.get("LIBREOFFICE_PATH")
    if env_override:
        env_path = Path(env_override)
        if env_path.is_file():
            return str(env_path)

    for candidate in ("libreoffice", "soffice.com", "soffice", "soffice.exe"):
        found = shutil.which(candidate)
        if found:
            return found

    windows_roots: list[Path] = [
        Path(r"C:\Program Files\LibreOffice\program"),
        Path(r"C:\Program Files (x86)\LibreOffice\program"),
    ]
    program_w6432 = os.environ.get("ProgramW6432")
    if program_w6432:
        root = Path(program_w6432) / "LibreOffice" / "program"
        if root not in windows_roots:
            windows_roots.append(root)
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        windows_roots.append(Path(local_app_data) / "Programs" / "LibreOffice" / "program")

    for root in windows_roots:
        for exe in ("soffice.com", "soffice.exe"):
            candidate_path = root / exe
            if candidate_path.is_file():
                return str(candidate_path)

    return None
