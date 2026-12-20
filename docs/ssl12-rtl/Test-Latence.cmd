@echo off
setlocal
pushd "%~dp0" || exit /b 1
echo SSL 12 - 48000 Hz - aller-retour physique - niveau crete -36 dBFS
echo.
echo C = VB-Matrix VASIO-8, SSL ASIO Driver 1 maitre a 48 kHz, TimoxVasio ferme.
echo C uniquement : VASIO8 sortie 1 vers SSL sortie 3, SSL entree 2 vers VASIO8 entree 1.
echo Aucun autre chemin. Verifier le routage AVANT de brancher. Voir LIRE-MOI.txt.
echo AVANT de brancher le jack : enceintes et casques coupes.
echo Analogue 2 : LINE actif, 48V eteint, gain minimum.
echo Analogue 2 vers LINE 3 : MUTE rouge et envoi au minimum.
echo Pas de retour de l'entree 2 vers la sortie 3, logiciel ou materiel.
echo Lecture ASIO 3 seule vers Line 3. Pas de Follow Mix 1-2.
echo Playback 3-4 DIR, Line 3 Bus a 0 dB, CUT inactif, Loopback None.
echo Lire LIRE-MOI.txt avant de changer Monitor Control Assignment.
echo Sortie 3 reservee au test, aucune enceinte dessus. INST 2 avant vide.
echo Apres verification : jack de Line Out 3 vers Line In 2.
echo Ne change pas de mode ni de profil avec le cable branche.
echo.
choice /c ON /n /m "As-tu verifie ces points ? [O/N] "
if errorlevel 2 goto fin
if not errorlevel 1 goto fin
echo A = SSL ASIO Driver 1 directement, TimoxVasio ferme
echo B = TimoxVasio ouvert avec SSL ASIO Driver 1 et aucun autre client
choice /c ABCQ /n /m "Test [A/B/C/Q] "
if errorlevel 4 goto fin
if errorlevel 3 goto C
if errorlevel 2 goto B
if not errorlevel 1 goto fin
tasklist /fo csv /nh /fi "IMAGENAME eq TimoxVirtualAsioEngine.exe" | findstr /i /l "TimoxVirtualAsioEngine" >nul
if not errorlevel 1 (
 echo Quitte le moteur TimoxVasio avant le test A.
 goto fin
)
".\ssl-rtl.exe" A line3-2
goto fin
:B
".\ssl-rtl.exe" B line3-2
goto fin
:C
tasklist /fo csv /nh /fi "IMAGENAME eq TimoxVirtualAsioEngine.exe" | findstr /i /l "TimoxVirtualAsioEngine" >nul
if not errorlevel 1 (
 echo Quitte le moteur TimoxVasio avant le test C.
 goto fin
)
choice /c ON /n /m "Matrix seul avec les deux routes indiquees et SSL maitre ? [O/N] "
if errorlevel 2 goto fin
if not errorlevel 1 goto fin
".\ssl-rtl.exe" C line3-2
:fin
echo Debranche le jack avant de reactiver les ecoutes ou changer la configuration.
popd
pause
