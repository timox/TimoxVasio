@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "reg=%SystemRoot%\System32\reg.exe"
set "clsid={A4D39126-78CB-4D89-9E0A-54494D4F5856}"
set "asio=HKLM\SOFTWARE\ASIO"
set "com=HKLM\SOFTWARE\Classes\CLSID"
set "programs=%ProgramFiles%"
if defined ProgramW6432 set "programs=%ProgramW6432%"
set "dll=%programs%\Steinberg\VirtualASIO\1.2.10\TimoxVasio.dll"
if /i "%~1"=="list" goto list
if /i "%~1"=="uninstall" goto uninstall
if /i not "%~1"=="install" exit /b 2
if not exist "%dll%" exit /b 1
"%reg%" add "%com%\%clsid%" /ve /d TimoxVasio /f /reg:64 || exit /b 1
"%reg%" add "%com%\%clsid%\InprocServer32" /ve /d "%dll%" /f /reg:64 || exit /b 1
"%reg%" add "%com%\%clsid%\InprocServer32" /v ThreadingModel /d Apartment /f /reg:64 || exit /b 1
"%reg%" add "%asio%\TimoxVasio" /v Description /d TimoxVasio /f /reg:64 || exit /b 1
"%reg%" add "%asio%\TimoxVasio" /v CLSID /d "%clsid%" /f /reg:64 || exit /b 1
goto legacy

:list
"%reg%" query "%asio%\TimoxVasio" /reg:64 || exit /b 1
"%reg%" query "%com%\%clsid%\InprocServer32" /reg:64
exit /b %errorlevel%

:uninstall
call :remove "%asio%\TimoxVasio" || exit /b 1
call :remove "%com%\%clsid%" || exit /b 1
:legacy
for %%N in (1 2 3 4) do (
    call :remove "%asio%\VASIO%%N" || exit /b 1
    call :remove "%com%\{7A9F4D0%%N-4D7D-4D54-9A61-564153494F3%%N}" || exit /b 1
)
exit /b 0

:remove
"%reg%" query "%~1" /reg:64 >nul 2>&1 || exit /b 0
"%reg%" delete "%~1" /f /reg:64
exit /b %errorlevel%
