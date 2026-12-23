@echo off
setlocal DisableDelayedExpansion
if defined ProgramW6432 set "ProgramFiles=%ProgramW6432%"

"%SystemRoot%\System32\net.exe" session >nul 2>&1
if %errorlevel% neq 0 (
    echo Une console administrateur est requise pour installer le pilote ASIO.
    echo Relancez ce fichier avec "Executer en tant qu'administrateur".
    exit /b 1
)

set "DRIVER_DIR=%ProgramFiles%\Steinberg\VirtualASIO\1.2.10"
if not exist "%~dp0TimoxVasio.dll" (
    echo TimoxVasio.dll est introuvable a cote de ce script.
    exit /b 1
)
if not exist "%DRIVER_DIR%" mkdir "%DRIVER_DIR%"
if %errorlevel% neq 0 exit /b 1

if exist "%DRIVER_DIR%\TimoxVasio.dll" (
    "%SystemRoot%\System32\fc.exe" /b "%~dp0TimoxVasio.dll" "%DRIVER_DIR%\TimoxVasio.dll" >nul
    if not errorlevel 1 goto register_driver
)
copy /y "%~dp0TimoxVasio.dll" "%DRIVER_DIR%\TimoxVasio.dll" >nul
if %errorlevel% neq 0 exit /b 1

:register_driver
call "%~dp0register_drivers.cmd" install
if %errorlevel% neq 0 (
    echo L'enregistrement du pilote a echoue.
    exit /b 1
)

echo Installation de TimoxVasio terminee. Relancez vos applications audio.
exit /b 0
