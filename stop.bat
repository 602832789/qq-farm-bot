@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

rem Local Node + Git Bash auto detection (system PATH only has Git\cmd)
set "FARM_NODE_DIR=C:\Users\15172\.workbuddy\binaries\node\versions\22.23.4-6"
if exist "%FARM_NODE_DIR%\node.exe" set "PATH=%FARM_NODE_DIR%;%PATH%"

set "FARM_BASH="
for %%B in (
    "C:\Program Files\Git\bin\bash.exe"
    "C:\Program Files (x86)\Git\bin\bash.exe"
    "%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
    "%USERPROFILE%\.workbuddy\binaries\PortableGit\versions\1.3.0\bin\bash.exe"
    "C:\msys64\usr\bin\bash.exe"
) do (
    if not defined FARM_BASH if exist "%%~B" set "FARM_BASH=%%~B"
)
if not defined FARM_BASH (
    for /f "delims=" %%B in ('where bash 2^>nul') do (
        if not defined FARM_BASH set "FARM_BASH=%%B"
    )
)
if not defined FARM_BASH (
    echo [ERROR] bash.exe not found. Install Git for Windows first.
    pause
    exit /b 1
)
for %%D in ("%FARM_BASH%") do set "PATH=%%~dpD;%PATH%"

echo Stopping QQ Farm Bot via official stop.sh ...
"%FARM_BASH%" ./stop.sh all
if errorlevel 1 (
    echo [WARN] stop.sh reported an error. Check with: bash ./status.sh
) else (
    echo [OK] Service stopped.
)
pause
