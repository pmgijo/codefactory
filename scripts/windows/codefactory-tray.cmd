@rem CodeFactory tray icon. Run from this folder through \\wsl.localhost\<distro>\... (docs/windows-setup.md).
@start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0codefactory-tray.ps1" %*
