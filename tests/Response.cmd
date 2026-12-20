@echo off
setlocal
pushd "%~dp0" || exit /b 1
echo Test DLL seul. Aucun peripherique audio utilise. Ne pas enregistrer la DLL.
tasklist /FI "IMAGENAME eq TimoxVirtualAsioEngine.exe" /NH | findstr /I /L "TimoxVirtualAsioEngine.exe" >nul && (
  echo Fermer TimoxVasio avant le test.
  popd
  pause
  exit /b 1
)
set "TIMOX_ASIO_PLANES=1"
set "TIMOX_ASIO_SYNC=1"
".\DriverAudioProbe.exe" --dll "%CD%\TimoxVasio.dll" --id 1 --response > "Response.txt" 2>&1
set "rc=%ERRORLEVEL%"
type Response.txt
popd
pause
exit /b %rc%
