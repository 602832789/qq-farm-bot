@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

rem ===================================================================
rem  Official online update: bash ./update.sh (rebuild + hot swap)
rem  Local overrides below only work around this machine's environment.
rem ===================================================================

rem 1) Same data dir as start.bat (keep data consistent across restarts)
if "%FARM_DATA_DIR%"=="" set "FARM_DATA_DIR=%TEMP%\qq-farm-bot-data"
if not exist "%FARM_DATA_DIR%" (
    if exist "core\data" xcopy /E /I /Y "core\data" "%FARM_DATA_DIR%" >nul
)

rem 2) npm registry mirror (corporate registry returns 502)
if "%npm_config_registry%"=="" (
    if not "%FARM_NPM_REGISTRY%"=="" set "npm_config_registry=%FARM_NPM_REGISTRY%"
)
if "%npm_config_registry%"=="" set "npm_config_registry=https://registry.npmmirror.com"

rem 3) pnpm.cmd path for service-control.mjs (MSYS2/UCRT64 PATH lacks it)
if "%FARM_PNPM_BIN%"=="" (
    if exist "C:\Users\15172\.workbuddy\binaries\node\versions\22.23.4-6\pnpm.cmd" (
        set "FARM_PNPM_BIN=C:\Users\15172\.workbuddy\binaries\node\versions\22.23.4-6\pnpm.cmd"
    )
)

rem 4) Local Node + Git Bash auto detection (system PATH only has Git\cmd)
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

echo Updating QQ Farm Bot via official update.sh ...
echo Bash: %FARM_BASH%
echo Data dir: %FARM_DATA_DIR%
"%FARM_BASH%" ./update.sh
if errorlevel 1 (
    echo [ERROR] update.sh failed. Run "bash ./update.sh --verbose" in Git Bash for details.
    pause
    exit /b 1
)

echo.
echo [OK] Update finished. Check version at http://localhost:3007/api/game-version
pause
