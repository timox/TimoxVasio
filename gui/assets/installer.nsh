!include nsDialogs.nsh

!ifndef BUILD_UNINSTALLER
  Var SSL12Option
  Var SSL12Selected
  Var SSL12PreviouslyInstalled
  Var PwarOption
  Var PwarSelected
  Var PwarPreviouslyInstalled
!endif

!macro customInit
  ; Stable 1.2.7 has a different app ID but owns the same ASIO driver path.
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\abad1ceb-07c8-5fb9-8615-9e424666aab6" "DisplayVersion"
  ${If} $0 == "1.2.7"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "Timox VASIO Control 1.2.7 is still installed. Close your audio applications, uninstall Timox VASIO Control 1.2.7 from Windows Installed apps, then run this Setup again."
    ${EndIf}
    SetErrorLevel 1
    Quit
  ${EndIf}

  ; Detect the registered installation before Electron Builder removes it.
  StrCpy $SSL12PreviouslyInstalled 0
  StrCpy $SSL12Selected ${BST_UNCHECKED}
  ${If} $perMachineInstallationFolder != ""
  ${AndIf} ${FileExists} "$perMachineInstallationFolder\resources\ssl12\TimoxSsl12Module.exe"
    StrCpy $SSL12PreviouslyInstalled 1
    StrCpy $SSL12Selected ${BST_CHECKED}
  ${EndIf}
  StrCpy $PwarPreviouslyInstalled 0
  StrCpy $PwarSelected ${BST_UNCHECKED}
  ${If} $perMachineInstallationFolder != ""
  ${AndIf} ${FileExists} "$perMachineInstallationFolder\resources\backend\PwarAsioClient.exe"
    StrCpy $PwarPreviouslyInstalled 1
    StrCpy $PwarSelected ${BST_CHECKED}
  ${EndIf}
!macroend

!macro customHeader
  !include "getProcessInfo.nsh"
  Var pid
!macroend

!macro customCheckAppRunning
  !insertmacro _CHECK_APP_RUNNING
  ${If} $perMachineInstallationFolder != ""
  ${AndIf} ${FileExists} "$perMachineInstallationFolder\resources\backend\PwarAsioClient.exe"
    ; Electron Builder moves the old installation before customInstall runs.
    InitPluginsDir
    File /oname=$PLUGINSDIR\stop-preview-processes.ps1 "${PROJECT_DIR}\assets\stop-preview-processes.ps1"
    nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\stop-preview-processes.ps1" -InstallRoot "$perMachineInstallationFolder" -StopPwarOnly'
    Pop $0
    ${If} $0 != 0
      ${IfNot} ${Silent}
        MessageBox MB_ICONSTOP "Close the installed PWAR client before continuing."
      ${EndIf}
      Abort
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Page custom ssl12OptionsPage ssl12OptionsLeave
  Function ssl12OptionsPage
    ${If} $SSL12PreviouslyInstalled == 1
      StrCpy $1 "Keep the SSL 12 control module"
    ${Else}
      StrCpy $1 "Install the SSL 12 control module"
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Optional modules" "Choose what to install or keep. Clear a checkbox to remove an installed module."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 12u 100% 14u "$1"
    Pop $SSL12Option
    ${If} $SSL12Selected == ${BST_CHECKED}
      ${NSD_Check} $SSL12Option
    ${EndIf}
    ${If} ${FileExists} "$WINDIR\Sysnative\ftd2xx.dll"
      StrCpy $1 "FTDI D2XX (64-bit) detected. Connect the SSL 12 and close SSL 360 before enabling direct control."
    ${Else}
      StrCpy $1 "FTDI D2XX (64-bit) not detected. You can install the module now, but install the SSL 12 driver before enabling direct control."
    ${EndIf}
    ${NSD_CreateLabel} 12u 30u 95% 26u "$1"
    Pop $0
    ${If} $PwarPreviouslyInstalled == 1
      StrCpy $1 "Keep the PWAR network audio module"
    ${Else}
      StrCpy $1 "Install the PWAR network audio module"
    ${EndIf}
    ${NSD_CreateCheckbox} 0 62u 100% 14u "$1"
    Pop $PwarOption
    ${If} $PwarSelected == ${BST_CHECKED}
      ${NSD_Check} $PwarOption
    ${EndIf}
    ${NSD_CreateLabel} 12u 80u 95% 26u "PWAR requires a Linux PipeWire relay and UDP port 8321. Enter the peer address in TimoxVasio after setup."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function ssl12OptionsLeave
    ${NSD_GetState} $SSL12Option $SSL12Selected
    ${NSD_GetState} $PwarOption $PwarSelected
  FunctionEnd
!macroend

!macro customInstall
  ; NSIS itself is 32-bit. Write the native ASIO and COM keys explicitly.
  File /oname=$PLUGINSDIR\stop-preview-processes.ps1 "${PROJECT_DIR}\assets\stop-preview-processes.ps1"
  nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\stop-preview-processes.ps1" -InstallRoot "$INSTDIR" -DriverPath "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll" -StopAllTimox'
  SetRegView 64
  CreateDirectory "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7"
  SetOutPath "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7"
  SetOverwrite ifnewer
  ClearErrors
  File /oname=TimoxVasio.dll "${PROJECT_DIR}\artifacts\driver\TimoxVasio.dll"
  ${If} ${Errors}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP "La copie du pilote ASIO a échoué. L'installation de Control est annulée."
    ${EndIf}
    Abort
  ${EndIf}
  SetOutPath "$INSTDIR"
  SetOverwrite on

  DeleteRegKey HKLM "SOFTWARE\ASIO\VASIO1"
  DeleteRegKey HKLM "SOFTWARE\ASIO\VASIO2"
  DeleteRegKey HKLM "SOFTWARE\ASIO\VASIO3"
  DeleteRegKey HKLM "SOFTWARE\ASIO\VASIO4"
  DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{7A9F4D01-4D7D-4D54-9A61-564153494F31}"
  DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{7A9F4D02-4D7D-4D54-9A61-564153494F32}"
  DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{7A9F4D03-4D7D-4D54-9A61-564153494F33}"
  DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{7A9F4D04-4D7D-4D54-9A61-564153494F34}"
  DeleteRegKey HKLM "SOFTWARE\ASIO\TimoxVasio"
  DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}"
  ClearErrors
  WriteRegStr HKLM "SOFTWARE\ASIO\TimoxVasio" "CLSID" "{A4D39126-78CB-4D89-9E0A-54494D4F5856}"
  WriteRegStr HKLM "SOFTWARE\ASIO\TimoxVasio" "Description" "TimoxVasio"
  WriteRegStr HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}" "" "TimoxVasio"
  WriteRegStr HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}\InprocServer32" "" "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll"
  WriteRegStr HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}\InprocServer32" "ThreadingModel" "Apartment"
  ${If} ${Errors}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP "L'enregistrement du pilote ASIO a échoué. L'installation de Control est annulée."
    ${EndIf}
    Abort
  ${EndIf}
  ${If} $SSL12Selected == ${BST_CHECKED}
    SetOutPath "$INSTDIR\resources\ssl12"
    File "${PROJECT_DIR}\artifacts\backend\TimoxSsl12Module.exe"
    SetOutPath "$INSTDIR"
  ${EndIf}
  ClearErrors
  ${If} $PwarSelected == ${BST_CHECKED}
    SetOutPath "$INSTDIR\resources\backend"
    File "${PROJECT_DIR}\artifacts\backend\PwarAsioClient.exe"
    SetOutPath "$INSTDIR"
  ${ElseIf} ${FileExists} "$INSTDIR\resources\backend\PwarAsioClient.exe"
    Delete "$INSTDIR\resources\backend\PwarAsioClient.exe"
  ${EndIf}
  ${If} ${Errors}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP "Unable to install or remove the PWAR module. Close PWAR and try again."
    ${EndIf}
    Abort
  ${EndIf}
!macroend

!macro customUnInstall
  ; Upgrades must retain the driver until customInstall writes the new version.
  ${IfNot} ${isUpdated}
    ; The GUI intentionally detaches the engine, so stop only processes owned by this install.
    nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\installer\stop-preview-processes.ps1" -InstallRoot "$INSTDIR" -DriverPath "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll" -StopAllTimox'
    SetRegView 64
    ReadRegStr $R0 HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}\InprocServer32" ""
    ${If} $R0 == "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll"
      DeleteRegKey HKLM "SOFTWARE\ASIO\TimoxVasio"
      DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}"
    ${EndIf}
    Delete "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll"
    RMDir "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7"
    ; TimoxVasio is a TimoxVSSC component; remove its legacy launcher shortcut too.
    SetShellVarContext all
    Delete "$SMPROGRAMS\Timox VASIO Control.lnk"
    SetShellVarContext current
    Delete "$SMPROGRAMS\Timox VASIO Control.lnk"
  ${EndIf}
!macroend
