; Reset the SDK consent flag on uninstall.
;
; Writes a small marker file that the app reads on its next launch. When the
; marker is present, the app clears the persisted `infatica_sdk_enabled` flag,
; so a reinstall asks for consent again — while keeping all other user settings
; (theme, favorites, scan history, layout) untouched.
;
; Only the Windows NSIS installer uses this. Linux/macOS installs are
; unaffected (the marker simply never exists there).
!macro NSIS_HOOK_POSTUNINSTALL
  CreateDirectory "$APPDATA\diskraptor"
  FileOpen $0 "$APPDATA\diskraptor\.consent-reset" w
  FileClose $0
!macroend
