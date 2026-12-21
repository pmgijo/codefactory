# Setting up a Windows machine on a corporate network

`codefactory setup-machine` sets up a Windows laptop for CodeFactory, WSL and Docker sandboxes on
a network with a proxy that inspects HTTPS. It does in one command what otherwise takes several
manual steps, needs no Windows admin rights, and is safe to run again: it changes only what isn't
set yet, shows each change before making it and backs up each file before its first edit.

```powershell
codefactory setup-machine                # set up the default WSL distribution
codefactory setup-machine --dry-run      # only show what it would change
codefactory setup-machine --distro Ubuntu --clone https://github.com/org/repo.git
```

You need Windows with WSL 2 and a Linux distribution (`wsl --install -d Ubuntu`), and Docker
Desktop for the sandbox check. Git for Windows provides the Git Credential Manager it uses.

## What it does

1. **WSL.** Picks the distribution: the default WSL 2 one, never Docker Desktop's own. Adds
   `networkingMode=mirrored` under `[wsl2]` in `%USERPROFILE%\.wslconfig`, keeping everything else
   in the file and backing it up first (`.wslconfig.codefactory-backup-<time>`). With mirrored
   networking, WSL reaches a proxy on Windows' `localhost`. When the file changed it runs
   `wsl --shutdown` so the change takes effect, which closes open WSL terminals.
2. **Proxy.** Found in this order: `HTTPS_PROXY`, Windows' Internet Settings, then a local
   authentication proxy listening on `127.0.0.1:3128`. A proxy address with a user name or
   password is refused. Use a local authentication proxy that signs in for you.
3. **Corporate certificates.** Reads the chain the proxy presents for `github.com`, filling in an
   intermediate the proxy leaves out from its "CA Issuers" address and the root from the Windows
   store (the same capture as Settings → Docker sandboxes, [remote-runners.md](remote-runners.md)
   §5.2). It lists each certificate's subject, issuer, expiry and fingerprint, and asks **once**
   whether to trust them. This is the only question: trusting them lets anything those
   authorities sign be accepted, so only say yes for your company's own. Confirmed certificates
   go to `<CodeFactory home>\sandbox-trust\` for CodeFactory's sandboxes and, one file each, for
   WSL.
4. **Git Credential Manager.** Found where Git for Windows installs it.
5. **In WSL** (a script written to `<CodeFactory home>\machine-setup\wsl-setup.sh` and run in the
   distribution):
   - `git config --global http.proxy` to the proxy (as `localhost`).
   - The confirmed certificates into `/usr/local/share/ca-certificates/codefactory-corporate-<n>.crt`,
     then `update-ca-certificates`. This is the one step that needs `sudo`, because Linux's trust
     store belongs to root; `sudo` may ask for your Linux password.
   - `git config --global credential.helper` to Git Credential Manager, so cloning signs in through
     Windows.
   - Node and npm, when npm is installed in WSL:
     - Your Windows `.npmrc` (its registry and the sign-in for it) is copied to `~/.npmrc` when WSL
       has none. Its contents are never shown.
     - A Windows-style npm prefix it brought along (`C:\…`, which breaks `npx` in WSL) becomes
       `~/.local`, and a Windows-style `cafile` is removed.
     - npm's `proxy` and `https-proxy` are set to the proxy.
     - `~/.bashrc` gets `export NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt`, so Node
       trusts the certificates you confirmed.
     - When your registry is a private mirror, corepack is turned off (it fetches pnpm from the
       public registry and ignores `.npmrc`), and the script tells you to use `npx pnpm`.
     - `~/.npmrc` and `~/.bashrc` are backed up before their first change.
   - With `--clone`, each repository into `~/code/<name>`, in WSL's own filesystem (much faster
     than `/mnt/c`). A repository already there is left alone.
   - `~/.gitconfig` is backed up before its first change (`~/.gitconfig.codefactory-backup-<time>`).
6. **Checks.** In WSL: HTTPS to github.com with curl through the proxy, `git ls-remote` and
   `npm ping`. Then
   CodeFactory's sandbox network check: the proxy, the certificates, and one HTTPS request from a
   Docker container. Each failure says what to fix. The command exits non-zero when a check fails.

## Undoing it

- `.wslconfig` and `~/.gitconfig`: restore the backups next to them, or remove the lines it added
  (`networkingMode=mirrored`; `git config --global --unset http.proxy`,
  `git config --global --unset credential.helper`).
- npm: restore `~/.npmrc.codefactory-backup-<time>`, or delete `~/.npmrc` if it was copied; remove
  the `NODE_EXTRA_CA_CERTS` line from `~/.bashrc`; `corepack enable` to turn corepack back on.
- Certificates in WSL: `sudo rm /usr/local/share/ca-certificates/codefactory-corporate-*.crt` and
  `sudo update-ca-certificates --fresh`.
- Certificates for sandboxes: **Remove** under Settings → Docker sandboxes, or delete
  `<CodeFactory home>\sandbox-trust\`.

## Tray icon

The tray icon puts CodeFactory in the Windows tray. It's Windows PowerShell with nothing to install
and needs no admin rights, and it stays after you close the terminal that started it.

- **Installed app:** run `codefactory tray`.
- **From the repository:** run `pnpm tray` in the repository's folder, in a terminal where
  `pnpm dev` works.

- **Icon colour:** grey when CodeFactory isn't running, green when idle, blue while sessions
  run, orange when something waits on you, red when a failure is in the inbox. The tooltip counts
  running sessions, sessions waiting on you and open inbox items.
- **Pop-ups:** an approval or a question always, other inbox items as Settings → Notifications
  chooses, a session that finished, and the factory picking up a new item (its Jira key or issue).
  Clicking one opens it.
- **Menu:** double-click or **Open** opens CodeFactory in an Edge app window (`msedge --app`).
  **Start**, **Stop** and **Restart** start or stop the installed app (as `codefactory` and
  `codefactory stop` would), or `pnpm dev` in the repository. **Open logs** opens the logs folder
  (`<home>\logs`, or `.codefactory-dev\logs` for `pnpm dev`), where the tray's own output goes too.
  **Start with Windows** adds or removes a line in your Startup folder. **Quit** closes the icon only.

For the installed app the tray reads the server's port and install token from its home on every
check. For `pnpm dev` it reads `http://localhost:5173`, where Vite's proxy signs requests in.
