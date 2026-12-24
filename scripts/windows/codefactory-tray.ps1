# CodeFactory in the Windows tray: status, pop-ups, Start and Stop. Windows PowerShell 5.1,
# nothing to install, no admin. `pnpm tray` starts it for `pnpm dev` in this repository;
# `codefactory tray` starts it for the installed app, passing its home, Node and CLI.
# See docs/windows-setup.md, "Tray icon".
param([string]$CodeFactoryHome, [string]$Node, [string]$Cli)

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$ErrorActionPreference = "Stop"

$installed = [bool]$CodeFactoryHome
$script:base = "http://localhost:5173"  # pnpm dev: Vite's proxy signs requests in
$script:headers = @{}
if ($installed) {
  $logDir = Join-Path $CodeFactoryHome "logs"
  $script:base = "http://127.0.0.1:4317"
  $relaunch = "-CodeFactoryHome `"$CodeFactoryHome`" -Node `"$Node`" -Cli `"$Cli`""
} else {
  $root = $PSScriptRoot -replace '\\scripts\\windows$', ''
  $logDir = Join-Path $root ".codefactory-dev\logs"
  $relaunch = ""
}
# A managed machine can report no Startup folder; the standard one under APPDATA is used then.
$startupDir = [Environment]::GetFolderPath("Startup")
if (-not $startupDir) { $startupDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup" }
$startupFile = Join-Path $startupDir "CodeFactory tray.cmd"
$startupLine = "@start `"`" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" $relaunch"

# The installed server's port and install token, read again on every poll (it may restart).
function Find-Server {
  if (-not $installed) { return }
  $lock = Get-Content -Raw (Join-Path $CodeFactoryHome "server.json") | ConvertFrom-Json
  $token = (Get-Content -Raw (Join-Path $CodeFactoryHome "install-token")).Trim()
  $script:base = "http://127.0.0.1:$($lock.port)"
  $script:headers = @{ Authorization = "Bearer $token" }
  $script:token = $token
}

# Callers wrap it in ( ): Windows PowerShell 5.1 passes a JSON array down a pipe as one object.
function Get-Json([string]$path) {
  Invoke-RestMethod -Uri "$script:base$path" -Headers $script:headers -TimeoutSec 2 -UseBasicParsing
}

function Start-CodeFactory {
  New-Item -ItemType Directory -Force $logDir | Out-Null
  if ($installed) {
    $cliArgs = "`"$Cli`" --no-open --home `"$CodeFactoryHome`""
    Start-Process $Node -ArgumentList $cliArgs -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir "tray-out.log") -RedirectStandardError (Join-Path $logDir "tray-err.log")
    return
  }
  $pm = if (Get-Command pnpm -ErrorAction SilentlyContinue) { "pnpm" } else { "npx -y pnpm" }
  $cmdArgs = "/c $pm dev > `".codefactory-dev\logs\tray-dev.log`" 2>&1"
  Start-Process cmd.exe -WindowStyle Hidden -WorkingDirectory $root -ArgumentList $cmdArgs
}

function Stop-CodeFactory {
  if ($installed) {
    Start-Process $Node -ArgumentList "`"$Cli`" stop --home `"$CodeFactoryHome`"" -WindowStyle Hidden -Wait
    return
  }
  # The server stops itself and its runner; then the rest of `pnpm dev` (Vite) goes with its tree.
  $body = '{"stopRunner":true}'
  try { Invoke-RestMethod -Method Post -Uri "$script:base/api/shutdown" -ContentType "application/json" -Body $body -TimeoutSec 5 -UseBasicParsing | Out-Null } catch {}
  Start-Sleep -Seconds 3
  $dev = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like "*dev-system-ca.mjs*" })
  foreach ($p in $dev) { & taskkill.exe /PID $p.ProcessId /T /F 2>&1 | Out-Null }
}

function Open-CodeFactory([string]$path = "") {
  $url = "$script:base$path"
  if ($installed) { try { Find-Server } catch {}; $url = "$script:base$path`?token=$script:token" }
  try { Start-Process msedge.exe -ArgumentList "--app=$url" } catch { Start-Process $url }
}

function New-DotIcon([System.Drawing.Color]$color) {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = "AntiAlias"
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $color), 1, 1, 14, 14)
  $g.Dispose()
  [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$icons = @{
  off     = New-DotIcon ([System.Drawing.Color]::Gray)
  idle    = New-DotIcon ([System.Drawing.Color]::SeaGreen)
  running = New-DotIcon ([System.Drawing.Color]::DodgerBlue)
  you     = New-DotIcon ([System.Drawing.Color]::Orange)
  failed  = New-DotIcon ([System.Drawing.Color]::Crimson)
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icons.off
$tray.Text = "CodeFactory: not running"
$tray.Visible = $true
$script:clickPath = ""
$tray.add_DoubleClick({ Open-CodeFactory })
$tray.add_BalloonTipClicked({ Open-CodeFactory $script:clickPath })

$menu = New-Object System.Windows.Forms.ContextMenuStrip
function Add-MenuItem([string]$text, [scriptblock]$action, [bool]$enabled = $true) {
  $item = $menu.Items.Add($text)
  $item.Enabled = $enabled
  $item.add_Click($action)
  $item
}
Add-MenuItem "Open" { Open-CodeFactory } | Out-Null
$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null
Add-MenuItem "Start" { Start-CodeFactory } | Out-Null
Add-MenuItem "Stop" { Stop-CodeFactory } | Out-Null
Add-MenuItem "Restart" { Stop-CodeFactory; Start-Sleep -Seconds 2; Start-CodeFactory } | Out-Null
Add-MenuItem "Open logs" { New-Item -ItemType Directory -Force $logDir | Out-Null; Start-Process explorer.exe $logDir } | Out-Null
$startup = Add-MenuItem "Start with Windows" {
  if (Test-Path $startupFile) { Remove-Item $startupFile }
  else { New-Item -ItemType Directory -Force $startupDir | Out-Null; Set-Content $startupFile $startupLine -Encoding ASCII }
  $startup.Checked = Test-Path $startupFile
}
$startup.Checked = Test-Path $startupFile
$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null
Add-MenuItem "Quit" { $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() } | Out-Null
$tray.ContextMenuStrip = $menu

$script:seenInbox = $null   # inbox item ids already shown (null until the first poll)
$script:active = @{}        # agent sessions working or waiting, id -> title
$script:factoryWork = $null # work keys the factory has started sessions for (null until the first poll)

function Show-Pop([string]$title, [string]$text, [string]$path, [string]$kind = "Info") {
  $script:clickPath = $path
  $tray.ShowBalloonTip(8000, $title, $text, $kind)
}

function Update-Status {
  try {
    Find-Server
    $inbox = @((Get-Json "/api/inbox?status=open") | Where-Object { $_ })
    $live = @((Get-Json "/api/sessions?role=agent&status=created,queued,starting,running,waiting") | Where-Object { $_ })
    $categories = (Get-Json "/api/settings").notifications.categories
  } catch {
    $tray.Icon = $icons.off; $tray.Text = "CodeFactory: not running"
    return
  }
  # New inbox items: approvals and questions always pop up, others as Settings > Notifications says.
  $ids = @{}
  foreach ($item in $inbox) {
    $ids[$item.id] = $true
    if ($null -eq $script:seenInbox -or $script:seenInbox.ContainsKey($item.id)) { continue }
    $blocking = $item.kind -in @("approval", "question")
    if ($blocking -or $categories.($item.notify)) {
      $path = if ($item.sessionId) { "/sessions/$($item.sessionId)" } else { "/inbox" }
      $kind = if ($item.notify -eq "failure") { "Error" } elseif ($blocking) { "Warning" } else { "Info" }
      Show-Pop "CodeFactory: $($item.kind -replace '_', ' ')" $item.title $path $kind
    }
  }
  $script:seenInbox = $ids
  # A session that was working and now isn't: finished (a failure comes as an inbox item).
  $now = @{}
  foreach ($s in $live) { $now[$s.id] = if ($s.title) { $s.title } else { $s.purpose } }
  # The factory's first session for a piece of work: it picked up a new item.
  $work = @($live | Where-Object { $_.startedBy.kind -eq "pm" -and $_.startedBy.id -eq "factory" })
  if ($null -ne $script:factoryWork) {
    foreach ($s in ($work | Where-Object { -not $script:factoryWork.ContainsKey($_.workKey) })) {
      $key = $s.workKey -replace '^jira:', '' -replace '^issue:', '#'
      Show-Pop "Factory picked up $key" $now[$s.id] "/sessions/$($s.id)"
    }
  } else { $script:factoryWork = @{} }
  foreach ($s in $work) { $script:factoryWork[$s.workKey] = $true }
  $gone = @($script:active.Keys | Where-Object { -not $now.ContainsKey($_) })
  if ($gone.Count -gt 0) {
    $ended = try { @((Get-Json "/api/sessions?ids=$($gone -join ',')") | Where-Object { $_ }) } catch { @() }
    foreach ($s in $ended) {
      if ($s.status -in @("idle", "completed")) { Show-Pop "CodeFactory: session finished" $script:active[$s.id] "/sessions/$($s.id)" }
    }
  }
  $script:active = $now
  $waiting = @($live | Where-Object { $_.status -eq "waiting" }).Count
  $running = $live.Count - $waiting
  $failed = @($inbox | Where-Object { $_.notify -eq "failure" }).Count
  $tray.Icon = if ($failed) { $icons.failed } elseif ($waiting -or @($inbox | Where-Object { $_.kind -in @("approval", "question") }).Count) { $icons.you } elseif ($running) { $icons.running } else { $icons.idle }
  $text = "CodeFactory: $running running, $waiting waiting on you, $($inbox.Count) in inbox"
  $tray.Text = $text.Substring(0, [Math]::Min(63, $text.Length))
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({ try { Update-Status } catch { $tray.Text = "CodeFactory: tray error" } })
$timer.Start()
try { Update-Status } catch {}
[System.Windows.Forms.Application]::Run()
$tray.Dispose()
