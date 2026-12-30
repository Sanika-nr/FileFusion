@echo off
setlocal
title FileFusion Launcher

set "ROOT_DIR=%~dp0"
set "BACKEND_DIR=%ROOT_DIR%backend"
set "FRONTEND_DIR=%ROOT_DIR%frontend"
set "VENV_PYTHON=%BACKEND_DIR%\.venv\Scripts\python.exe"

echo.
echo  ============================================
echo   Starting FileFusion (Backend + Frontend)
echo  ============================================
echo.

if not exist "%VENV_PYTHON%" (
    echo [ERROR] Python virtual environment not found at:
    echo         %VENV_PYTHON%
    echo.
    echo Run these setup steps first ^(see README.md^):
    echo   cd backend
    echo   python -m venv .venv
    echo   .venv\Scripts\activate
    echo   pip install -r requirements.txt
    echo.
    pause
    exit /b 1
)

if not exist "%FRONTEND_DIR%\node_modules" (
    echo [ERROR] Frontend dependencies not found in:
    echo         %FRONTEND_DIR%\node_modules
    echo.
    echo Run these setup steps first ^(see README.md^):
    echo   cd frontend
    echo   npm install
    echo.
    pause
    exit /b 1
)

echo [1/2] Starting FastAPI backend on http://localhost:8000 ...
start "FileFusion Backend (port 8000)" /D "%BACKEND_DIR%" cmd /k ""%VENV_PYTHON%" -m uvicorn main:app --reload --port 8000"

echo [2/2] Starting React frontend on http://localhost:5173 ...
start "FileFusion Frontend (port 5173)" /D "%FRONTEND_DIR%" cmd /k "npm.cmd run dev"

timeout /t 3 /nobreak >nul
start "" "http://localhost:5173"

echo.
echo  FileFusion is running:
echo    Frontend: http://localhost:5173
echo    Backend:  http://localhost:8000/api/health
echo.
echo  Close the two opened terminal windows to stop the servers.
echo.
endlocal
