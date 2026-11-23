[CmdletBinding()]
param(
    [ValidateSet('Release', 'Debug')][string]$Configuration = 'Release',
    [ValidateRange(1, 16)][int]$Jobs = 2,
    [switch]$Checks
)
$ErrorActionPreference = 'Stop'
$engineRoot = Split-Path -Parent $PSScriptRoot
$cmake = Join-Path $engineRoot '.tools\cmake\bin\cmake.exe'
if (-not (Test-Path -LiteralPath $cmake)) { $cmake = (Get-Command cmake -ErrorAction Stop).Source }
if ($env:OS -eq 'Windows_NT') { . (Join-Path $PSScriptRoot 'bootstrap-windows-sdk.ps1') }
Push-Location -LiteralPath $engineRoot
try {
    & $cmake --preset windows-x64
    if ($LASTEXITCODE -ne 0) { throw "CMake configure failed: $LASTEXITCODE" }
    $targets = @('OurRoadEngine', 'OurRoadEngine.PCTest')
    if ($Checks) {
        $targets += @('ourroadengine_opencv_smoke', 'ourroadengine_vision_tests', 'ourroadengine_segmentation_tests', 'ourroadengine_engine_tests')
    }
    & $cmake --build out/build/windows-x64 --config $Configuration --target @targets --parallel $Jobs
    if ($LASTEXITCODE -ne 0) { throw "Native build failed: $LASTEXITCODE" }
    if ($Checks) {
        $ctest = Join-Path (Split-Path -Parent $cmake) 'ctest.exe'
        & $ctest --test-dir out/build/windows-x64 -C $Configuration --output-on-failure
        if ($LASTEXITCODE -ne 0) { throw "Native contract checks failed: $LASTEXITCODE" }
    }
} finally { Pop-Location }
