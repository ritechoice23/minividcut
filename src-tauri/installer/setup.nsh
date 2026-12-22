; Embed the UI in the installer. Only NSIS writes application files and registry keys.
!tempfile SETUP_BINARY
!system '"${SETUP_DIR}\build-setup.cmd" "${SETUP_BINARY}.exe"' = 0
ReserveFile "${SETUP_BINARY}.exe"
Var DesktopChoice

Function ShowSetup
  ${If} ${Silent}
  ${OrIf} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    Return
  ${EndIf}
  InitPluginsDir
  File "/oname=$PLUGINSDIR\MiniVidCutSetup.exe" "${SETUP_BINARY}.exe"
  ; Pass the path as UTF-16 data, never as a command-line argument.
  ClearErrors
  FileOpen $0 "$PLUGINSDIR\location" w
  FileWriteUTF16LE $0 "$INSTDIR"
  FileClose $0
  IfErrors fallback
  ExecWait '"$PLUGINSDIR\MiniVidCutSetup.exe" "${VERSION}" "${ESTIMATEDSIZE}" "$NoShortcutMode"' $1
  IfErrors fallback
  ${If} $1 = 2
    Quit
  ${ElseIf} $1 = 20
    StrCpy $DesktopChoice "yes"
  ${ElseIf} $1 = 21
    StrCpy $DesktopChoice "no"
  ${Else}
    Goto fallback
  ${EndIf}
  FileOpen $0 "$PLUGINSDIR\location" r
  FileReadUTF16LE $0 $2
  FileClose $0
  IfErrors fallback
  StrCmp $2 "" fallback
  StrCpy $INSTDIR "$2"
  Return
fallback:
  ClearErrors
  StrCpy $DesktopChoice ""
FunctionEnd
!delfile "${SETUP_BINARY}.exe"
!delfile "${SETUP_BINARY}"

Function DirectoryFallback
  Call SkipIfPassive
  ${If} $DesktopChoice != ""
    Abort
  ${EndIf}
FunctionEnd
