[CmdletBinding()]
param(
    [ValidateSet('Release', 'Debug')]
    [string]$Configuration = 'Release',
    [ValidateRange(1, 64)]
    [int]$Jobs = 4,
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$cmakeExecutable = & (Join-Path $PSScriptRoot 'bootstrap-cmake.ps1')
. (Join-Path $PSScriptRoot 'bootstrap-windows-sdk.ps1')
$ctestExecutable = Join-Path (Split-Path -Parent $cmakeExecutable) 'ctest.exe'
$buildPreset = "windows-$($Configuration.ToLowerInvariant())"

Push-Location -LiteralPath $projectRoot
try {
    & $cmakeExecutable --preset windows-x64
    if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed.' }

    & $cmakeExecutable --build --preset $buildPreset --parallel $Jobs
    if ($LASTEXITCODE -ne 0) { throw 'CMake build failed.' }

    if ($SkipTests) {
        Write-Host 'Build complete. Test execution was skipped.'
    } else {
        & $ctestExecutable --preset $buildPreset
        if ($LASTEXITCODE -ne 0) { throw 'OpenCV/ONNX integration test failed.' }
    }
} finally {
    Pop-Location
}
