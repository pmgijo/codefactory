@rem CodeFactory tray icon: `pnpm tray` from the repository on Windows (docs/windows-setup.md).
@start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0codefactory-tray.ps1" %*
