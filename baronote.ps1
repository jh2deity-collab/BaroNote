# BaroNote background launcher.
#   Starts the API (port 8000) and the web app (port 3000) as hidden background processes,
#   waits until both answer, then opens the app in the browser. No console windows are shown.
#
#   baronote.ps1                 start (production web app)
#   baronote.ps1 -Mobile         start for phones: API on the LAN + HTTPS web app on port 3443
#   baronote.ps1 -Dev            start the development web server (hot reload, slower pages)
#   baronote.ps1 -Build          rebuild the production web app, then start
#   baronote.ps1 -Stop           stop everything BaroNote started
#   baronote.ps1 -Install        create a "BaroNote" shortcut on the desktop
#   baronote.ps1 -Status         show what is running
[CmdletBinding()]
param(
  [switch]$Mobile,
  [switch]$Dev,
  [switch]$Build,
  [switch]$Stop,
  [switch]$Install,
  [switch]$Status
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$RunDir = Join-Path $Root ".run"
$LogDir = Join-Path $Root "logs"
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$Python = Join-Path $BackendDir ".venv\Scripts\python.exe"
$NextJs = Join-Path $FrontendDir "node_modules\next\dist\bin\next"
$env:NEXT_TELEMETRY_DISABLED = "1"

New-Item -ItemType Directory -Force -Path $RunDir, $LogDir | Out-Null
Add-Type -AssemblyName System.Windows.Forms

function Show-Error([string]$message) {
  [System.Windows.Forms.MessageBox]::Show($message, "BaroNote", "OK", "Error") | Out-Null
  exit 1
}

function Get-ListenerPids([int]$port) {
  Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
}

function Stop-Tree([int]$processId) {
  # /T also stops child processes (the Next.js "next-server" worker runs under node).
  & taskkill.exe /T /F /PID $processId 2>$null | Out-Null
}

function Stop-All {
  foreach ($name in "api", "web", "mobile") {
    $pidFile = Join-Path $RunDir "$name.pid"
    if (Test-Path $pidFile) {
      Stop-Tree ([int](Get-Content $pidFile -Raw))
      Remove-Item $pidFile -Force
    }
  }
  foreach ($port in 8000, 3000, 3443) {
    foreach ($processId in Get-ListenerPids $port) { Stop-Tree $processId }
  }
}

function Wait-Http([string]$url, [int]$timeoutSec) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $res = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri $url
      if ($res.StatusCode -lt 500) { return $true }
    } catch { }
    Start-Sleep -Milliseconds 700
  }
  return $false
}

function Wait-Port([int]$port, [int]$timeoutSec) {
  # Used for the web app: works for HTTPS with a self-signed certificate, where a plain HTTP probe would fail.
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (Get-ListenerPids $port) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Start-Hidden([string]$file, [string[]]$arguments, [string]$workDir, [string]$name) {
  $out = Join-Path $LogDir "$name.log"
  $err = Join-Path $LogDir "$name.err.log"
  $proc = Start-Process -FilePath $file -ArgumentList $arguments -WorkingDirectory $workDir `
    -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  Set-Content -Path (Join-Path $RunDir "$name.pid") -Value $proc.Id
  return $proc
}

function Ensure-Setup {
  if (-not (Test-Path $Python)) {
    $r = Start-Process -FilePath "python" -ArgumentList "-m", "venv", ".venv" -WorkingDirectory $BackendDir -WindowStyle Hidden -Wait -PassThru
    if ($r.ExitCode -ne 0) { Show-Error "Python 가상환경을 만들지 못했습니다. Python 3.11 이상이 설치되어 있는지 확인하세요." }
    $r = Start-Process -FilePath $Python -ArgumentList "-m", "pip", "install", "-q", "-r", "requirements.txt" -WorkingDirectory $BackendDir -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $LogDir "setup-pip.log")
    if ($r.ExitCode -ne 0) { Show-Error "백엔드 패키지 설치에 실패했습니다. logs\setup-pip.log를 확인하세요." }
  }
  if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
    $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (-not $npm) { Show-Error "Node.js가 설치되어 있지 않습니다. https://nodejs.org 에서 설치한 뒤 다시 실행하세요." }
    $r = Start-Process -FilePath $npm -ArgumentList "install", "--no-audit", "--no-fund" -WorkingDirectory $FrontendDir -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $LogDir "setup-npm.log")
    if ($r.ExitCode -ne 0) { Show-Error "프런트엔드 패키지 설치에 실패했습니다. logs\setup-npm.log를 확인하세요." }
  }
}

function Build-Web {
  $r = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList $NextJs, "build" -WorkingDirectory $FrontendDir `
    -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $LogDir "build.log") -RedirectStandardError (Join-Path $LogDir "build.err.log")
  if ($r.ExitCode -ne 0) { Show-Error "웹 앱 빌드에 실패했습니다. logs\build.err.log를 확인하세요." }
}

function Show-Status {
  foreach ($port in 8000, 3000, 3443) {
    $pids = Get-ListenerPids $port
    $state = if ($pids) { "실행 중 (PID $($pids -join ', '))" } else { "꺼짐" }
    "포트 {0,5}: {1}" -f $port, $state
  }
}

# ---------------------------------------------------------------- commands
if ($Status) { Show-Status; exit 0 }

if ($Stop) {
  Stop-All
  exit 0
}

if ($Install) {
  $desktop = [Environment]::GetFolderPath("Desktop")
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut((Join-Path $desktop "BaroNote.lnk"))
  $shortcut.TargetPath = Join-Path $Root "BaroNote.vbs"
  $shortcut.WorkingDirectory = $Root
  $shortcut.Description = "BaroNote 실행"
  $shortcut.Save()
  [System.Windows.Forms.MessageBox]::Show("바탕화면에 BaroNote 바로가기를 만들었습니다.", "BaroNote", "OK", "Information") | Out-Null
  exit 0
}

# ---------------------------------------------------------------- start
Ensure-Setup

if ($Mobile) { $webPort = 3443; $webUrl = "https://localhost:3443/inbox" } else { $webPort = 3000; $webUrl = "http://localhost:3000/inbox" }

# Restart cleanly if an earlier run is still holding the ports.
Stop-All
Start-Sleep -Milliseconds 500

# API: local only, or on the LAN for phones. No auto-reload: faster and steadier.
$apiHost = if ($Mobile) { "0.0.0.0" } else { "127.0.0.1" }
Start-Hidden $Python @("-m", "uvicorn", "app.main:app", "--host", $apiHost, "--port", "8000") $BackendDir "api" | Out-Null

if ($Mobile) {
  $webArgs = @($NextJs, "dev", "--experimental-https", "-H", "0.0.0.0", "-p", "3443")
  $webName = "mobile"
} elseif ($Dev) {
  $webArgs = @($NextJs, "dev", "-p", "3000")
  $webName = "web"
} else {
  if ($Build -or -not (Test-Path (Join-Path $FrontendDir ".next\BUILD_ID"))) { Build-Web }
  $webArgs = @($NextJs, "start", "-p", "3000")
  $webName = "web"
}
$nodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) { Show-Error "Node.js를 찾을 수 없습니다." }
Start-Hidden $nodeExe $webArgs $FrontendDir $webName | Out-Null

$apiOk = Wait-Http "http://127.0.0.1:8000/api/health" 60
$webOk = Wait-Port $webPort 150
if (-not $apiOk) { Stop-All; Show-Error "API 서버가 시작되지 않았습니다. logs\api.err.log를 확인하세요." }
if (-not $webOk) { Stop-All; Show-Error "웹 서버가 시작되지 않았습니다. logs\$webName.err.log를 확인하세요." }

Start-Process $webUrl
