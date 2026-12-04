---
section: removed
---

- **The desktop app is gone.** CodeFactory now runs one way: `npx codefactory` (or a global npm install) starts the server and opens it in your browser, and `pnpm dev` runs it from a checkout. Releases no longer include installers for Windows, macOS or Linux. If you used the desktop app, quit it, uninstall it as you would any other app, and start CodeFactory with `npx codefactory`. It uses the same `~/.codefactory` folder, so your projects, sessions and settings are all still there. The desktop-only features went with it: the tray or menu bar icon, the app icon badge, `codefactory://` links, the Settings › App page (open at login, keep running in the tray, keep the computer awake), updates from GitHub Releases, and the browser views drawn by the app itself. The session browser works as before through the screencast in the browser panel, and agents still navigate, click, type and take screenshots there.
