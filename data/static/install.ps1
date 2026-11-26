# Download latest release from dashboard static folder
if($PSVersionTable.PSVersion.Major -lt 5){
    Write-Host "Require PS >= 5, your PSVersion:"$PSVersionTable.PSVersion.Major -BackgroundColor DarkGreen -ForegroundColor White
    Write-Host "Refer to the community article and install manually!" -BackgroundColor DarkRed -ForegroundColor Green
    exit
}

# Determine filename
if ([System.Environment]::Is64BitOperatingSystem) {
    if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") {
        $file = "nezha-agent_windows_arm64.zip"
    } else {
        $file = "nezha-agent_windows_amd64.zip"
    }
}
else {
    $file = "nezha-agent_windows_386.zip"
}

# Uninstall existing service if any
if (Test-Path "C:\nezha\nezha-agent.exe") {
    Write-Host "Nezha monitoring already exists, delete and reinstall" -BackgroundColor DarkGreen -ForegroundColor White
    C:\nezha\nezha-agent.exe service uninstall
    Remove-Item "C:\nezha" -Recurse
}

# Determine dashboard URL
$nzServer = $env:NZ_SERVER
$nzTls = $env:NZ_TLS

if ($nzServer -match '^https?://') {
    $dashboardUrl = $nzServer
} else {
    $proto = if ($nzTls -eq "true") { "https" } else { "http" }
    $dashboardUrl = "$proto://$nzServer"
}
$dashboardUrl = $dashboardUrl.TrimEnd('/')
$download = "$dashboardUrl/static/$file"

Write-Host "Downloading from: $download" -BackgroundColor DarkRed -ForegroundColor Green

Invoke-WebRequest $download -OutFile "C:\nezha.zip"

# Extract zip
Expand-Archive "C:\nezha.zip" -DestinationPath "C:\temp" -Force
if (!(Test-Path "C:\nezha")) { New-Item -Path "C:\nezha" -type directory }

# Move files
Move-Item -Path "C:\temp\nezha-agent.exe" -Destination "C:\nezha\nezha-agent.exe"

# Clean up
Remove-Item "C:\nezha.zip"
Remove-Item "C:\temp" -Recurse

# Install service
C:\nezha\nezha-agent.exe service install

# Enjoy
Write-Host "Enjoy It!" -BackgroundColor DarkGreen -ForegroundColor Red
