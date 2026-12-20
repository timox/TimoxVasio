@echo off
setlocal
pushd "%~dp0" || exit /b 1
echo Cadence seule. Jack de test debranche. TimoxVasio ferme.
echo Matrix VASIO8 en ligne, SSL ASIO Driver 1 maitre a 48 kHz.
choice /C ON /M "Pret pour 60 secondes au tampon actif ?"
if errorlevel 2 goto fin
if not errorlevel 1 goto fin
if not exist Resultats mkdir Resultats
set "report=Resultats\C-Matrix-%RANDOM%-%RANDOM%.json"
".\vasio-probe.exe" cadence --driver "VB-Matrix VASIO-8" --seconds 60 --thresholds thresholds.json --output "%report%"
if errorlevel 1 echo Echec ou seuil depasse. Verifier le rapport.
if exist "%report%" echo %report%
:fin
popd
pause
