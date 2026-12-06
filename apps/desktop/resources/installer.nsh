; Extra NSIS steps for a clean Windows uninstall (SPEC §14).
; electron-builder already removes the install dir, shortcuts and (deleteAppDataOnUninstall) %APPDATA%\ChatFlow.
!macro customUnInstall
  ; Remove the launch-at-login entry if the user enabled it.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ChatFlow"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.chatflow.desktop"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run\ChatFlow"
  ; Crash dumps and logs live under app data; remove the temp folder too.
  RMDir /r "$LOCALAPPDATA\ChatFlow"
  RMDir /r "$TEMP\ChatFlow"
!macroend
