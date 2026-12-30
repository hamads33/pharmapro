; Keep PRODUCT_FILENAME, application data, signed update identity and GUID unchanged.
!if "${APP_ID}" == "pk.pharmapro.pos"
  !define /redef PRODUCT_NAME "Behtreen POS"
!endif

!macro customInstall
  ${ifNot} ${isNoDesktopShortcut}
  ${andIfNot} ${isUpdated}
  ${andIfNot} ${FileExists} "$newDesktopLink"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "Add a Behtreen POS shortcut to your desktop?" /SD IDNO IDNO skipBehtreenShortcut
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    skipBehtreenShortcut:
  ${endIf}
!macroend
