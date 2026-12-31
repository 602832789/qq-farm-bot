@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

rem ===================================================================
rem  Aligned with GitHub README: bash ./start.sh (official daemon mode)
rem  Local overrides below only work around this machine's environment.
rem ===================================================================

rem 1) SQLite data dir: on this machine project/AppData folders make
rem    node-sqlite3-wasm ~40x slower; %TEMP% is fast. Set FARM_DATA_DIR
rem    yourself to override (remember to back up this folder).
if "%FARM_DATA_DIR%"=="" set "FARM_DATA_DIR=%TEMP%\qq-farm-bot-data"
if not exist "%FARM_DATA_DIR%" (
    if exist "core\data" xcopy /E /I /Y "core\data" "%FARM_DATA_DIR%" >nul
)

rem 2) npm registry: use mirror by default because the corporate registry
rem    returns 502. Override with npm_config_registry or FARM_NPM_REGISTRY.
if "%npm_config_registry%"=="" (
    if not "%FARM_NPM_REGISTRY%"=="" set "npm_config_registry=%FARM_NPM_REGISTRY%"
)
if "%npm_config_registry%"=="" set "npm_config_registry=https://registry.npmmirror.com"

rem 3) pnpm.cmd location: official service-control looks for FARM_PNPM_BIN
rem    first, then PATH. MSYS2/UCRT64 terminals lack pnpm.cmd on PATH.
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

echo Starting QQ Farm Bot via official start.sh ...
echo Bash: %FARM_BASH%
echo Data dir: %FARM_DATA_DIR%
"%FARM_BASH%" ./start.sh
if errorlevel 1 (
    echo [ERROR] start.sh failed. Run "bash ./start.sh --verbose" in Git Bash for details.
    pause
    exit /b 1
)

echo.
echo =====================================================
echo  QQ Farm Bot is running (official daemon mode)
echo  Panel : http://localhost:3007
echo  Login : admin / admin  (change password on first login)
echo  Status: bash ./status.sh
echo  Stop  : double-click stop.bat  (or bash ./stop.sh all)
echo =====================================================
pause
