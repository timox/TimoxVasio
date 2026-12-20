@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "app=%ProgramFiles%\TimoxVasio\TimoxVasio.exe"
if not exist "%app%" goto missing
tasklist /FI "IMAGENAME eq TimoxVasio.exe" /NH | findstr /I /L "TimoxVasio.exe" >nul && goto running
set "oldpid="
for /f "tokens=2 delims=," %%P in ('tasklist /FI "IMAGENAME eq TimoxVirtualAsioEngine.exe" /FO CSV /NH ^| findstr /I /L "TimoxVirtualAsioEngine.exe"') do set "oldpid=%%~P"
echo Jack debranche. Fermer Matrix et les applications ASIO.
echo Lire LIRE-MOI.txt avant de brancher le jack.
choice /C ASQ /M "A = Planes asynchrone, S = Planes synchrone, Q = quitter"
if errorlevel 3 goto done
if not errorlevel 1 goto done
if errorlevel 2 (set "mode=sync") else (set "mode=async")
set "TIMOX_ASIO_SPIN_ONLY="
set "TIMOX_ASIO_PLANES=1"
set "TIMOX_ASIO_SYNC="
if "%mode%"=="sync" set "TIMOX_ASIO_SYNC=1"
start "" "%app%"
if not defined oldpid goto ready
echo Moteur deja actif - PID %oldpid%. Garder le jack debranche.
echo Arreter les enregistrements et fermer les clients ASIO avant de redemarrer.
echo Dans TimoxVasio : Audio setup - Diagnostic - Restart engine - Confirm restart.
echo Attente du redemarrage. Ctrl+C pour annuler.
:waitengine
tasklist /FI "PID eq %oldpid%" /FO CSV /NH | findstr /I /L "TimoxVirtualAsioEngine.exe" >nul || goto ready
timeout /t 2 /nobreak >nul
goto waitengine
:ready
echo Attendre le moteur SSL ASIO Driver 1, 48000 Hz, 256 trames.
echo Aucun autre client ASIO. Carte Windows autorisee. Couper enceintes et casques.
echo Sortie 3 reservee. LINE 2, gain mini, 48V off. Aucun retour 2 vers 3.
echo Garder le jack DEBRANCHE jusqu a la validation du mode.
choice /C ON /M "Jack debranche, consignes verifiees et moteur pret ?"
if errorlevel 2 goto done
if not errorlevel 1 goto done
".\ssl-rtl.exe" %mode% line3-2
goto done
:running
echo Fermer la fenetre TimoxVasio puis rouvrir Mesure.cmd. Le moteur peut rester actif.
goto done
:missing
echo Installation introuvable dans "%app%".
:done
echo Debrancher le jack avant de changer la configuration ou les ecoutes.
popd
pause
