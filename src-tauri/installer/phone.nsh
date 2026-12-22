!define SETUP_DIR "${__FILEDIR__}"

; Per-user installs stay unelevated. Windows asks for access on first use if
; the install was not run by an administrator. Never open the public profile.
!macro RemovePhoneRule
  nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="MiniVidCut Phone Camera" program="$INSTDIR\${MAINBINARYNAME}.exe" dir=in protocol=UDP profile=private'
  Pop $0
  Pop $1
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro RemovePhoneRule
  nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="MiniVidCut Phone Camera" program="$INSTDIR\${MAINBINARYNAME}.exe" dir=in action=allow protocol=UDP profile=private remoteip=localsubnet enable=yes'
  Pop $0
  Pop $1
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro RemovePhoneRule
!macroend
