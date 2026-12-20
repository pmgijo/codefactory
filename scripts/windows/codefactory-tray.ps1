# CodeFactory in the Windows tray: status, pop-ups and Start/Stop for `pnpm dev` running in WSL.
# Windows PowerShell 5.1, nothing to install, no admin. Start it with codefactory-tray.cmd from
# this folder, opened through \\wsl.localhost\<distro>\... so it knows where the repository is.
# See docs/windows-setup.md, "Tray icon".
param([string]$Url = "http://localhost:5173")

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
# The repository in WSL, from this script's own \\wsl.localhost\<distro>\<path> (or \\wsl$\...).
$distro = $null; $repo = $null
if ($PSScriptRoot -match '^\\\\wsl(?:\.localhost|\$)\\([^\\]+)(\\.*)\\scripts\\windows$') {
  $distro = $Matches[1]
  $repo = $Matches[2] -replace '\\', '/'
}
$devHome = if ($distro) { Join-Path ($PSScriptRoot -replace '\\scripts\\windows$', '') ".codefactory-dev" } else { $null }
$startupFile = Join-Path ([Environment]::GetFolderPath("Startup")) "CodeFactory tray.cmd"

# Callers wrap it in ( ): Windows PowerShell 5.1 passes a JSON array down a pipe as one object.
function Get-Json([string]$path) {
  Invoke-RestMethod -Uri "$Url$path" -TimeoutSec 2 -UseBasicParsing
}

function Invoke-Wsl([string]$action) {
  # codefactory-tray.sh in a bash login shell (the user's PATH has node and pnpm), hidden.
  $wslArgs = "-d `"$distro`" --cd `"$repo`" -- bash -l scripts/windows/codefactory-tray.sh $action"
  Start-Process wsl.exe -WindowStyle Hidden -ArgumentList $wslArgs
}

function Start-CodeFactory { Invoke-Wsl "start" }

function Stop-CodeFactory {
  # The server stops itself and its runner; then the rest of `pnpm dev` (Vite) goes.
  $body = '{"stopRunner":true}'
  try { Invoke-RestMethod -Method Post -Uri "$Url/api/shutdown" -ContentType "application/json" -Body $body -TimeoutSec 5 -UseBasicParsing | Out-Null } catch {}
  Start-Sleep -Seconds 3
  Invoke-Wsl "stop"
}

function Open-CodeFactory([string]$path = "") {
  try { Start-Process msedge.exe -ArgumentList "--app=$Url$path" } catch { Start-Process "$Url$path" }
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
$inWsl = [bool]$distro
Add-MenuItem "Open" { Open-CodeFactory } | Out-Null
$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null
Add-MenuItem "Start" { Start-CodeFactory } $inWsl | Out-Null
Add-MenuItem "Stop" { Stop-CodeFactory } $inWsl | Out-Null
Add-MenuItem "Restart" { Stop-CodeFactory; Start-Sleep -Seconds 2; Start-CodeFactory } $inWsl | Out-Null
Add-MenuItem "Open logs" { Start-Process explorer.exe (Join-Path $devHome "logs") } $inWsl | Out-Null
$startup = Add-MenuItem "Start with Windows" {
  if (Test-Path $startupFile) { Remove-Item $startupFile }
  else { Set-Content $startupFile "@start `"`" `"$scriptDir\codefactory-tray.cmd`"" -Encoding ASCII }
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
