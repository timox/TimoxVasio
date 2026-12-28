!include nsDialogs.nsh
!define TIMOX_USBIP_SETUP "USBip-0.9.8.1-x64.exe"
!include "${PROJECT_DIR}\build\driver-sha256.nsh"

!ifndef BUILD_UNINSTALLER
  Var SSL12Option
  Var SSL12Selected
  Var SSL12PreviouslyInstalled
  Var MidiOption
  Var MidiSelected
  Var MidiPreviouslyInstalled
  Var PwarOption
  Var PwarSelected
  Var PwarPreviouslyInstalled
  Var ConsoleOption
  Var ConsoleSelected
  Var SdkOption
  Var SdkSelected
  Var VirtualCardOption
  Var VirtualCardSelected
!endif

!macro customInit
  ; Stable 1.2.7 has a different app ID but owns the same ASIO registration (CLSID).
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
  StrCpy $MidiPreviouslyInstalled 0
  StrCpy $MidiSelected ${BST_UNCHECKED}
  ${If} $perMachineInstallationFolder != ""
  ${AndIf} ${FileExists} "$perMachineInstallationFolder\resources\backend\midi\TimoxMidiModule.exe"
    StrCpy $MidiPreviouslyInstalled 1
    StrCpy $MidiSelected ${BST_CHECKED}
  ${EndIf}
  StrCpy $PwarPreviouslyInstalled 0
  StrCpy $PwarSelected ${BST_UNCHECKED}
  ${If} $perMachineInstallationFolder != ""
  ${AndIf} ${FileExists} "$perMachineInstallationFolder\resources\backend\PwarAsioClient.exe"
    StrCpy $PwarPreviouslyInstalled 1
    StrCpy $PwarSelected ${BST_CHECKED}
  ${EndIf}
  StrCpy $ConsoleSelected ${BST_UNCHECKED}
  StrCpy $SdkSelected ${BST_UNCHECKED}
  ${If} $perMachineInstallationFolder != ""
    ${If} ${FileExists} "$perMachineInstallationFolder\bin\TimoxConsole.exe"
      StrCpy $ConsoleSelected ${BST_CHECKED}
    ${EndIf}
    ${If} ${FileExists} "$perMachineInstallationFolder\SDK\manifest.json"
      StrCpy $SdkSelected ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
  ; Keep the virtual sound card when the engine setting of the installing user enables it.
  StrCpy $VirtualCardSelected ${BST_UNCHECKED}
  ExpandEnvStrings $R5 "%LOCALAPPDATA%"
  ClearErrors
  FileOpen $R6 "$R5\TimoxVasio\virtual-sound-card.json" r
  ${IfNot} ${Errors}
    FileRead $R6 $R7
    FileClose $R6
    StrCpy $R7 $R7 16
    ${If} $R7 == '{"enabled":true}'
      StrCpy $VirtualCardSelected ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
!macroend

!macro stopInstalledTimox INSTALL_ROOT
  ${If} "${INSTALL_ROOT}" != ""
  ${AndIf} ${FileExists} "${INSTALL_ROOT}\TimoxVasio.exe"
    InitPluginsDir
    File /oname=$PLUGINSDIR\TimoxWindows.exe "${PROJECT_DIR}\native\build\Release\TimoxWindows.exe"
    timoxStopRetry:
    nsExec::ExecToStack '"$PLUGINSDIR\TimoxWindows.exe" stop-installed "${INSTALL_ROOT}\."'
    Pop $0
    Pop $1
    ${If} $0 != 0
      DetailPrint "TimoxVasio shutdown failed ($0) $1"
      ${IfNot} ${Silent}
        MessageBox MB_ICONSTOP|MB_RETRYCANCEL "Setup could not stop TimoxVasio ($0). $1$\r$\nRetry automatic shutdown?" IDRETRY timoxStopRetry
      ${EndIf}
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
!macroend

!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    !insertmacro stopInstalledTimox "$INSTDIR"
  !else
    ; Electron Builder moves the previous installation before customInstall.
    !insertmacro stopInstalledTimox "$perMachineInstallationFolder"
  !endif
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
    ${NSD_CreateCheckbox} 0 0u 100% 12u "$1"
    Pop $SSL12Option
    ${If} $SSL12Selected == ${BST_CHECKED}
      ${NSD_Check} $SSL12Option
    ${EndIf}
    ${If} ${FileExists} "$WINDIR\Sysnative\ftd2xx.dll"
      StrCpy $1 "FTDI D2XX (64-bit) detected. Connect the SSL 12 and close SSL 360 before enabling direct control."
    ${Else}
      StrCpy $1 "FTDI D2XX (64-bit) not detected. You can install the module now, but install the SSL 12 driver before enabling direct control."
    ${EndIf}
    ${NSD_CreateLabel} 12u 13u 95% 18u "$1"
    Pop $0
    ${If} $PwarPreviouslyInstalled == 1
      StrCpy $1 "Keep the PWAR network audio module"
    ${Else}
      StrCpy $1 "Install the PWAR network audio module"
    ${EndIf}
    ${NSD_CreateCheckbox} 0 33u 100% 12u "$1"
    Pop $PwarOption
    ${If} $PwarSelected == ${BST_CHECKED}
      ${NSD_Check} $PwarOption
    ${EndIf}
    ${NSD_CreateLabel} 12u 46u 95% 18u "PWAR sends and receives audio with another Windows PC or a Linux relay. Enter the peer IP after setup. Default UDP port 8321."
    Pop $0
    ${NSD_CreateCheckbox} 0 66u 100% 12u "TimoxConsole - guided command-line audio setup"
    Pop $ConsoleOption
    ${NSD_SetState} $ConsoleOption $ConsoleSelected
    ${NSD_CreateCheckbox} 0 80u 100% 12u "C++ client SDK - headers, documentation and example sources"
    Pop $SdkOption
    ${NSD_SetState} $SdkOption $SdkSelected
    ${If} $MidiPreviouslyInstalled == 1
      StrCpy $1 "Keep MIDI routing and clock sync (requires Windows MIDI Services)"
    ${Else}
      StrCpy $1 "Install MIDI routing and clock sync (requires Windows MIDI Services)"
    ${EndIf}
    ${NSD_CreateCheckbox} 0 94u 100% 12u "$1"
    Pop $MidiOption
    ${NSD_SetState} $MidiOption $MidiSelected
    ${NSD_CreateCheckbox} 0 108u 100% 12u "Virtual sound card - TimoxVasio speakers and microphone for Zoom, Discord, OBS"
    Pop $VirtualCardOption
    ${NSD_SetState} $VirtualCardOption $VirtualCardSelected
    ${NSD_CreateLabel} 12u 121u 95% 22u "Installs USBip 0.9.8.1 (BSD-2, Microsoft-signed drivers) if it is missing. USB devices reset briefly and Windows asks for a restart at the end."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function ssl12OptionsLeave
    ${NSD_GetState} $SSL12Option $SSL12Selected
    ${NSD_GetState} $MidiOption $MidiSelected
    ${NSD_GetState} $PwarOption $PwarSelected
    ${NSD_GetState} $ConsoleOption $ConsoleSelected
    ${NSD_GetState} $SdkOption $SdkSelected
    ${NSD_GetState} $VirtualCardOption $VirtualCardSelected
  FunctionEnd
!macroend

!macro customInstall
  ; NSIS itself is 32-bit. Write the native ASIO and COM keys explicitly.
  SetRegView 64
  CreateDirectory "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11"
  SetOutPath "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11"
  ; A byte-identical DLL can stay loaded by audio hosts during a GUI upgrade.
  InitPluginsDir
  File /oname=$PLUGINSDIR\TimoxWindows.exe "${PROJECT_DIR}\native\build\Release\TimoxWindows.exe"
  nsExec::ExecToStack /TIMEOUT=15000 '"$PLUGINSDIR\TimoxWindows.exe" check-driver "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11\TimoxVasio.dll" "${TIMOX_DRIVER_SHA256}"'
  Pop $R0
  Pop $R1
  ${If} $R0 != 0
    SetOverwrite on
    ClearErrors
    File /oname=TimoxVasio.dll "${PROJECT_DIR}\artifacts\driver\TimoxVasio.dll"
    ${If} ${Errors}
      ${IfNot} ${Silent}
        MessageBox MB_ICONSTOP "La copie du pilote ASIO a échoué. L'installation de Control est annulée."
      ${EndIf}
      Abort
    ${EndIf}
  ${EndIf}
  SetOutPath "$INSTDIR"
  SetOverwrite on
  ; Older drivers: removed once the 1.2.11 registration replaces them.
  ; A host still holding it open keeps the file until its next restart.
  Delete "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll"
  RMDir "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.7"
  Delete "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll"
  RMDir "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.9"
  Delete "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.10\TimoxVasio.dll"
  RMDir "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.10"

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
  WriteRegStr HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}\InprocServer32" "" "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11\TimoxVasio.dll"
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
  ${If} $MidiSelected == ${BST_CHECKED}
    SetOutPath "$INSTDIR\resources\backend\midi"
    File "${PROJECT_DIR}\artifacts\backend\TimoxMidiModule.exe"
    File "${PROJECT_DIR}\artifacts\backend\Windows.Devices.Midi2.dll"
    File "${PROJECT_DIR}\artifacts\backend\Windows.Devices.Midi2.pri"
    SetOutPath "$INSTDIR"
  ${Else}
    Delete "$INSTDIR\resources\backend\midi\TimoxMidiModule.exe"
    Delete "$INSTDIR\resources\backend\midi\Windows.Devices.Midi2.dll"
    Delete "$INSTDIR\resources\backend\midi\Windows.Devices.Midi2.pri"
    RMDir "$INSTDIR\resources\backend\midi"
    ClearErrors
    ${If} ${FileExists} "$INSTDIR\resources\backend\midi\TimoxMidiModule.exe"
    ${OrIf} ${FileExists} "$INSTDIR\resources\backend\midi\Windows.Devices.Midi2.dll"
    ${OrIf} ${FileExists} "$INSTDIR\resources\backend\midi\Windows.Devices.Midi2.pri"
      SetErrors
    ${EndIf}
  ${EndIf}
  ${If} ${Errors}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP "Setup could not update the MIDI files."
    ${EndIf}
    Abort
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
      MessageBox MB_ICONSTOP "Setup could not update the PWAR files."
    ${EndIf}
    Abort
  ${EndIf}
  ClearErrors
  ${If} $ConsoleSelected == ${BST_CHECKED}
    SetOutPath "$INSTDIR\bin"
    File "${PROJECT_DIR}\..\build\installer-client\bin\TimoxConsole.exe"
    CreateShortcut "$SMPROGRAMS\TimoxConsole.lnk" "$INSTDIR\bin\TimoxConsole.exe" "setup"
  ${Else}
    ${If} ${FileExists} "$INSTDIR\bin\TimoxConsole.exe"
      Delete "$INSTDIR\bin\TimoxConsole.exe"
    ${EndIf}
    ${If} ${FileExists} "$SMPROGRAMS\TimoxConsole.lnk"
      Delete "$SMPROGRAMS\TimoxConsole.lnk"
    ${EndIf}
  ${EndIf}
  ${If} $SdkSelected == ${BST_CHECKED}
    SetOutPath "$INSTDIR\SDK"
    File /r /x bin "${PROJECT_DIR}\..\build\installer-client\*"
  ${ElseIf} ${FileExists} "$INSTDIR\SDK\manifest.json"
    RMDir /r "$INSTDIR\SDK"
  ${EndIf}
  SetOutPath "$INSTDIR"
  ${If} ${Errors}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP "Unable to update TimoxConsole or the client SDK. Close any open files and try again."
    ${EndIf}
    Abort
  ${EndIf}
  ; Virtual sound card: the official, signed USBip installer is run as shipped, only when missing.
  ExpandEnvStrings $R5 "%LOCALAPPDATA%"
  ${If} $VirtualCardSelected == ${BST_CHECKED}
    StrCpy $R8 0
    ${IfNot} ${FileExists} "$PROGRAMFILES64\USBip\usbip.exe"
      InitPluginsDir
      File /oname=$PLUGINSDIR\${TIMOX_USBIP_SETUP} "${PROJECT_DIR}\artifacts\usbip\${TIMOX_USBIP_SETUP}"
      DetailPrint "Installing USBip 0.9.8.1..."
      StrCpy $R8 "not started"
      ExecWait '"$PLUGINSDIR\${TIMOX_USBIP_SETUP}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /COMPONENTS=main,client' $R8
      Delete "$PLUGINSDIR\${TIMOX_USBIP_SETUP}"
      ${If} $R8 == 0
        SetRebootFlag true
        ${IfNot} ${FileExists} "$PROGRAMFILES64\USBip\usbip.exe"
          StrCpy $R8 "usbip.exe missing"
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ${If} $R8 == 0
      CreateDirectory "$R5\TimoxVasio"
      FileOpen $R6 "$R5\TimoxVasio\virtual-sound-card.json" w
      FileWrite $R6 '{"enabled":true}$\n'
      FileClose $R6
    ${Else}
      ${IfNot} ${Silent}
        MessageBox MB_ICONEXCLAMATION "USBip could not be installed (code $R8). TimoxVasio is installed without the virtual sound card."
      ${EndIf}
    ${EndIf}
  ${ElseIf} ${FileExists} "$R5\TimoxVasio\virtual-sound-card.json"
    FileOpen $R6 "$R5\TimoxVasio\virtual-sound-card.json" w
    FileWrite $R6 '{"enabled":false}$\n'
    FileClose $R6
  ${EndIf}
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\TimoxConsole.lnk"
  ClearErrors
  ; Upgrades must retain the driver until customInstall writes the new version.
  ${IfNot} ${isUpdated}
    SetRegView 64
    ReadRegStr $R0 HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}\InprocServer32" ""
    ${If} $R0 == "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11\TimoxVasio.dll"
      DeleteRegKey HKLM "SOFTWARE\ASIO\TimoxVasio"
      DeleteRegKey HKLM "SOFTWARE\Classes\CLSID\{A4D39126-78CB-4D89-9E0A-54494D4F5856}"
    ${EndIf}
    Delete "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11\TimoxVasio.dll"
    RMDir "$PROGRAMFILES64\Steinberg\VirtualASIO\1.2.11"
    ; TimoxVasio is a TimoxVSSC component; remove its legacy launcher shortcut too.
    SetShellVarContext all
    Delete "$SMPROGRAMS\Timox VASIO Control.lnk"
    SetShellVarContext current
    Delete "$SMPROGRAMS\Timox VASIO Control.lnk"
  ${EndIf}
!macroend
