; Offers to take the display driver away too when Homecast itself is uninstalled.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetRegView 64
    ReadRegStr $R5 HKLM "SOFTWARE\Homecast" "DisplayDriver"
    ${if} $R5 != ""
      MessageBox MB_YESNO|MB_ICONQUESTION "Also remove the second-display driver that Homecast added? Windows will ask for permission." /SD IDNO IDNO keepDriver
      ExecShellWait "runas" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$R5\setup.ps1" remove' SW_HIDE
      keepDriver:
    ${endIf}
  ${endIf}
!macroend
