@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
cd /d "%~dp0"

rem ===================================================================
rem  One-click: back up data -> pull upstream -> sync fork -> start -> update
rem  origin = personal fork (Imhuxi/qq-farm-bot), upstream = official repo
rem ===================================================================

rem 1) Local environment overrides (same as start.bat / update.bat)
if "%FARM_DATA_DIR%"=="" set "FARM_DATA_DIR=%TEMP%\qq-farm-bot-data"
if not exist "%FARM_DATA_DIR%" (
    if exist "core\data" xcopy /E /I /Y "core\data" "%FARM_DATA_DIR%" >nul
)
if "%npm_config_registry%"=="" (
    if not "%FARM_NPM_REGISTRY%"=="" set "npm_config_registry=%FARM_NPM_REGISTRY%"
)
if "%npm_config_registry%"=="" set "npm_config_registry=https://registry.npmmirror.com"
if "%FARM_PNPM_BIN%"=="" (
    if exist "C:\Users\15172\.workbuddy\binaries\node\versions\22.23.4-6\pnpm.cmd" (
        set "FARM_PNPM_BIN=C:\Users\15172\.workbuddy\binaries\node\versions\22.23.4-6\pnpm.cmd"
    )
)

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

echo.
echo ==== [1/5] Backup data directory ====
if exist "%FARM_DATA_DIR%" (
    for /f "delims=" %%T in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss" 2^>nul') do set "STAMP=%%T"
    if not defined STAMP set "STAMP=%RANDOM%"
    set "BACKUP=%TEMP%\qq-farm-bot-data-backup-!STAMP!"
    robocopy "%FARM_DATA_DIR%" "!BACKUP!" /E /COPY:DAT /R:0 /W:0 /NFL /NDL /NJH /NJS /NP >nul 2>&1
    if errorlevel 8 (
        echo [WARN] Backup incomplete ^(robocopy code !ERRORLEVEL!^). Check "!BACKUP!"
    ) else (
        echo Backup: !BACKUP!
    )
) else (
    echo Data dir not found yet: %FARM_DATA_DIR%
)

echo.
echo ==== [2/5] Safety check ====
if exist ".git\MERGE_HEAD" (
    echo [ERROR] Unfinished merge detected ^(MERGE_HEAD exists^).
    echo Run "git merge --abort" or resolve the merge manually first.
    pause
    exit /b 1
)
for /f "delims=" %%L in ('git status --porcelain') do (
    echo [ERROR] Uncommitted local change detected: %%L
    echo Commit or stash it first so reset/merge cannot lose your work.
    pause
    exit /b 1
)
echo Working tree is clean.

echo.
echo ==== [3/5] Fetch and merge upstream ====
rem GitHub proxy: this machine uses 127.0.0.1:7897 (ProxyEnable=0), while
rem direct 443 times out and WorkBuddy's 50524 proxy returns 502.
rem Restore original proxy env after the git steps so pnpm/npmmirror stay direct.
set "FARM_OLD_HTTP_PROXY=%HTTP_PROXY%"
set "FARM_OLD_HTTPS_PROXY=%HTTPS_PROXY%"
set "FARM_OLD_http_proxy=%http_proxy%"
set "FARM_OLD_https_proxy=%https_proxy%"
if not "%FARM_GIT_PROXY%"=="" (
    set "HTTP_PROXY=%FARM_GIT_PROXY%"
    set "HTTPS_PROXY=%FARM_GIT_PROXY%"
    set "http_proxy=%FARM_GIT_PROXY%"
    set "https_proxy=%FARM_GIT_PROXY%"
) else (
    netstat -ano | findstr /C:"127.0.0.1:7897" | findstr /C:"LISTENING" >nul 2>&1
    if not errorlevel 1 (
        set "HTTP_PROXY=http://127.0.0.1:7897"
        set "HTTPS_PROXY=http://127.0.0.1:7897"
        set "http_proxy=http://127.0.0.1:7897"
        set "https_proxy=http://127.0.0.1:7897"
        echo Proxy: http://127.0.0.1:7897
    ) else (
        echo Proxy: not detected, using current environment
    )
)
git fetch upstream
if errorlevel 1 goto :fail

for /f "delims=" %%C in ('git rev-list --count main..upstream/main') do set "UPSTREAM_NEW=%%C"
if "!UPSTREAM_NEW!"=="0" (
    echo Upstream has no new commits. Skipping merge.
    goto :syncfork
)
echo Upstream new commits: !UPSTREAM_NEW!

for /f "delims=" %%B in ('git merge-base main upstream/main 2^>nul') do set "MERGE_BASE=%%B"
if defined MERGE_BASE goto :normal_merge

echo Upstream history was rewritten ^(no common ancestor^).
echo Aligning to upstream/main, then re-applying personal commit c20d4e8 ...
git reset --hard upstream/main
if errorlevel 1 goto :fail
git cherry-pick c20d4e8
if errorlevel 1 (
    echo.
    echo [WARN] cherry-pick c20d4e8 has conflicts.
    echo If PR #14 was already merged upstream, your changes are already there:
    echo   git cherry-pick --abort
    echo Otherwise resolve conflicts and run: git cherry-pick --continue
    echo Then run this script again.
    pause
    exit /b 1
)
goto :syncfork

:normal_merge
echo Merging upstream/main into main ...
git merge --no-edit upstream/main
if errorlevel 1 (
    echo.
    echo [ERROR] Merge conflict. Resolve it in Git Bash, commit, then rerun this script.
    echo Keep web/src/views/RestaurantPersonal.vue and the three .bat files when in doubt.
    pause
    exit /b 1
)

:syncfork
echo.
echo Syncing personal fork ...
git push origin main
if errorlevel 1 goto :fail

set "HTTP_PROXY=%FARM_OLD_HTTP_PROXY%"
set "HTTPS_PROXY=%FARM_OLD_HTTPS_PROXY%"
set "http_proxy=%FARM_OLD_http_proxy%"
set "https_proxy=%FARM_OLD_https_proxy%"

echo.
echo ==== [4/5] Start service ^(official start.sh^) ====
"%FARM_BASH%" ./start.sh
if errorlevel 1 goto :fail

echo.
echo ==== [5/5] Rebuild and hot-swap ^(official update.sh^) ====
"%FARM_BASH%" ./update.sh
if errorlevel 1 goto :fail

echo.
echo =====================================================
echo  Done. Panel : http://localhost:3007
curl -s --max-time 10 --noproxy * http://127.0.0.1:3007/api/game-version
echo.
echo =====================================================
pause
exit /b 0

:fail
echo.
echo [ERROR] A step failed. See output above for details.
pause
exit /b 1
