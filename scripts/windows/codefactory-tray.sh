#!/usr/bin/env bash
# Start or stop `pnpm dev` for the Windows tray icon (codefactory-tray.ps1), from the repo root.
set -u
case "${1:-}" in
  start)
    mkdir -p .codefactory-dev/logs
    pm=pnpm
    command -v pnpm >/dev/null || pm="npx -y pnpm"
    # Its own process group, so stop ends pnpm, the server and Vite together. Runs in the
    # foreground of the tray's hidden WSL window, which keeps WSL up while it runs.
    exec setsid -w $pm dev >.codefactory-dev/logs/tray-dev.log 2>&1 </dev/null
    ;;
  stop)
    for pid in $(pgrep -f "scripts/dev-system-ca.mjs"); do
      kill -- "-$(ps -o pgid= -p "$pid" | tr -d ' ')" 2>/dev/null
    done
    ;;
esac
