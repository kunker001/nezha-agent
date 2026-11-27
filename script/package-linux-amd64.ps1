$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot ".."))
$frontendDir = Join-Path $repoRoot "admin-frontend"
$distDir = Join-Path $repoRoot "dist"
$packageName = "nezha-dashboard-linux-amd64-$(Get-Date -Format yyyyMMdd)"
$stageRoot = Join-Path $env:TEMP $packageName
$stageDir = Join-Path $stageRoot $packageName
$archive = Join-Path $distDir "$packageName.tar.gz"

function Invoke-Step([string]$Name, [scriptblock]$Action) {
    Write-Host "==> $Name" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed with exit code $LASTEXITCODE"
    }
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "npm was not found. Install Node.js first."
}
if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
    throw "go was not found. Install Go first."
}
if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
    throw "tar was not found. Install bsdtar or enable Windows tar first."
}

New-Item -ItemType Directory -Force -Path $distDir | Out-Null
if (Test-Path $stageRoot) {
    Remove-Item -Recurse -Force $stageRoot
}
New-Item -ItemType Directory -Force -Path (Join-Path $stageDir "data") | Out-Null

Push-Location $frontendDir
try {
    Invoke-Step "Build frontend" { npm run build }
}
finally {
    Pop-Location
}

$embeddedFrontendDir = Join-Path $repoRoot "cmd/dashboard/admin-dist"
if (Test-Path $embeddedFrontendDir) {
    Remove-Item -Recurse -Force $embeddedFrontendDir
}
New-Item -ItemType Directory -Force -Path $embeddedFrontendDir | Out-Null
Copy-Item (Join-Path $frontendDir "dist/*") $embeddedFrontendDir -Recurse -Force

$env:GOOS = "linux"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"
Push-Location $repoRoot
try {
    Invoke-Step "Build Linux amd64 dashboard" {
        go build -trimpath -ldflags="-s -w" -o (Join-Path $stageDir "dashboard") ./cmd/dashboard
    }
}
finally {
    Pop-Location
}

$scripts = @(
    "dashboard-restart.sh",
    "dashboard-run.sh",
    "dashboard-start.sh",
    "dashboard-stop.sh",
    "install-systemd.sh",
    "restart.sh",
    "start.sh",
    "stop.sh",
    "uninstall-systemd.sh"
)
foreach ($script in $scripts) {
    Copy-Item (Join-Path $repoRoot "script/$script") (Join-Path $stageDir $script)
}
Copy-Item (Join-Path $repoRoot "script/dashboard-data.README") (Join-Path $stageDir "data/README")
$staticDir = Join-Path $stageDir "data/static"
New-Item -ItemType Directory -Force -Path $staticDir | Out-Null
Copy-Item (Join-Path $repoRoot "data/static/*") $staticDir -Recurse -Force

$tcpdumpBinsSrc = Join-Path $repoRoot "pkg/packetcapture/bins"
if (Test-Path $tcpdumpBinsSrc) {
    $tcpdumpStaticDir = Join-Path $staticDir "tcpdump"
    New-Item -ItemType Directory -Force -Path $tcpdumpStaticDir | Out-Null
    Copy-Item (Join-Path $tcpdumpBinsSrc "*.gz") $tcpdumpStaticDir -Force
}

Push-Location $stageRoot
try {
    Invoke-Step "Create archive" { tar -czf $archive $packageName }
}
finally {
    Pop-Location
}

Remove-Item -Recurse -Force $stageRoot
Write-Host ""
Write-Host "Package created:" -ForegroundColor Green
Write-Host $archive -ForegroundColor Green
