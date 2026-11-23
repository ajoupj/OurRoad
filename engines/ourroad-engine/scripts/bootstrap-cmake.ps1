[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$localCmake = Join-Path $projectRoot '.tools\cmake\bin\cmake.exe'
if (Test-Path -LiteralPath $localCmake) {
    return $localCmake
}

$installedCmake = Get-Command cmake -CommandType Application -ErrorAction SilentlyContinue
if ($installedCmake) {
    $versionLine = & $installedCmake.Source --version | Select-Object -First 1
    if ($versionLine -match 'cmake version (\d+\.\d+\.\d+)' -and
        [version]$Matches[1] -ge [version]'4.2.0') {
        return $installedCmake.Source
    }
}

# CMake 4.2+ is needed for the Visual Studio 18 2026 generator.
$toolVersion = '4.4.5'
$archiveName = "cmake-$toolVersion-windows-x86_64.zip"
$expectedHash = '326c826486d46a23cf9d5a1c9ee3a567d427bdd02c4a34071937a2a675cff004'
$toolsDirectory = Join-Path $projectRoot '.tools'
$downloadDirectory = Join-Path $toolsDirectory 'downloads'
$archivePath = Join-Path $downloadDirectory $archiveName
New-Item -ItemType Directory -Path $downloadDirectory -Force | Out-Null

if (-not (Test-Path -LiteralPath $archivePath)) {
    Write-Host "Downloading portable CMake $toolVersion..."
    Invoke-WebRequest -Uri "https://github.com/Kitware/CMake/releases/download/v$toolVersion/$archiveName" -OutFile $archivePath
}
if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $expectedHash) {
    throw "CMake archive checksum mismatch: $archivePath"
}

Expand-Archive -LiteralPath $archivePath -DestinationPath $toolsDirectory -Force
Move-Item -LiteralPath (Join-Path $toolsDirectory "cmake-$toolVersion-windows-x86_64") -Destination (Join-Path $toolsDirectory 'cmake')
return $localCmake
