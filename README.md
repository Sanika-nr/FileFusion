# FileFusion

All your document & image conversions in one clean, light-mode workspace.

## Project Structure

- `/frontend` — React + Vite + Tailwind CSS app (port `5173`)
- `/backend` — Python FastAPI API (port `8000`)
- `start.bat` — One-click Windows launcher for both servers

## Included Tools & Endpoints

| Tool | Formats | Max Size | Engine / Endpoint |
| --- | --- | --- | --- |
| **Word to PDF** | `.doc`, `.docx` → `.pdf` | 20 MB | Headless LibreOffice (`POST /api/word-to-pdf`) |
| **PDF to Word** | `.pdf` → `.docx` | 20 MB | `pdf2docx` (`POST /api/pdf-to-word`) |
| **Background Remover** | `.png`, `.jpg`, `.jpeg`, `.webp` → transparent `.png` | 15 MB | `rembg` (`isnet-general-use` + alpha matting, `POST /api/remove-background`) |
| **Pixel Reducer & Increaser** | `.png`, `.jpg`, `.jpeg`, `.webp` → `PNG` / `JPG` / `WebP` | 20 MB | Instant HTML5 Canvas + Pillow fallback (`POST /api/resize-image`) |

Uploaded and converted files are stored in isolated temporary directories and automatically deleted right after each response is sent.

---

## Step-by-Step Setup (Windows)

### 1. Create & Activate the Python Virtual Environment

```powershell
cd d:\FileFusion\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

> If PowerShell blocks `Activate.ps1`, run inside Command Prompt (`cmd.exe`) with `.venv\Scripts\activate.bat`, or invoke Python directly via `.\.venv\Scripts\python.exe`.

### 2. Install LibreOffice (Required for Word → PDF)

```powershell
winget install TheDocumentFoundation.LibreOffice
```

FileFusion automatically checks `LIBREOFFICE_PATH`, `libreoffice`, `soffice`, `soffice.exe`, and standard Windows install paths (`C:\Program Files\LibreOffice\program\soffice.exe`).

### 3. Install Frontend Dependencies

```powershell
cd d:\FileFusion\frontend
npm install
```

*(If PowerShell script execution blocks `npm.ps1`, use `npm.cmd install`.)*

---

## Running Locally

### Option A: One-Click Windows Launcher

Double-click `start.bat` (or run `.\start.bat` from the project root). It launches both the backend (`http://localhost:8000`) and frontend (`http://localhost:5173`) and opens the app in your browser.

### Option B: Run Manually in Two Terminals

**Terminal 1 — FastAPI Backend (port 8000):**

```powershell
cd d:\FileFusion\backend
.\.venv\Scripts\Activate.ps1
uvicorn main:app --reload --port 8000
```

Health check: `http://localhost:8000/api/health` → `{"status": "ok"}`

**Terminal 2 — React Frontend (port 5173):**

```powershell
cd d:\FileFusion\frontend
npm run dev
```

*(Use `npm.cmd run dev` if PowerShell blocks `npm.ps1`.)*

Open `http://localhost:5173`. In development, `/api/*` requests are proxied cleanly to `http://127.0.0.1:8000` via `vite.config.js`.

> **First run of Background Remover:** `rembg` automatically downloads the `isnet-general-use` model once for crisp portrait and hair-edge separation. Make sure the backend has internet access on the very first run (or set `REMBG_MODEL` to `u2net_human_seg` / `birefnet-general-lite` if you prefer another model).

---

## Production Configuration (CORS)

Set the `ALLOWED_ORIGINS` environment variable (comma-separated) on the backend to allow your deployed frontend domain(s). See [backend/.env.example](backend/.env.example):

```powershell
$env:ALLOWED_ORIGINS = "https://filefusion.example.com,https://www.filefusion.example.com"
uvicorn main:app --host 0.0.0.0 --port 8000
```

If `ALLOWED_ORIGINS` is unset, FastAPI defaults to `http://localhost:5173` and `http://127.0.0.1:5173`. `Content-Disposition` is exposed so download filenames work cleanly across origins.
