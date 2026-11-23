[CmdletBinding()]
param(
    [string]$EmsdkRoot = '',
    [string]$CMakePath = '',
    [string]$NinjaPath = '',
    [string]$BuildDirectory = '',
    [ValidateRange(1,64)][int]$Jobs = 4,
    [switch]$ConfigureOnly
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$workspaceRoot = Split-Path -Parent $projectRoot
if (-not $EmsdkRoot) { $EmsdkRoot = Join-Path $workspaceRoot '.tools\emsdk' }
if (-not $BuildDirectory) { $BuildDirectory = Join-Path $projectRoot 'out\build\wasm-release' }
if (-not $CMakePath) {
    $localCMake = Join-Path $projectRoot '.tools\cmake\bin\cmake.exe'
    if (Test-Path -LiteralPath $localCMake) { $CMakePath = $localCMake }
    else { $CMakePath = (Get-Command cmake -ErrorAction Stop).Source }
}
if (-not $NinjaPath) {
    $command = Get-Command ninja -ErrorAction SilentlyContinue
    if ($command) { $NinjaPath = $command.Source }
    else {
        $androidSdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
        $cmakeRoot = Join-Path $androidSdk 'cmake'
        if (Test-Path -LiteralPath $cmakeRoot) {
            $candidate = Get-ChildItem -LiteralPath $cmakeRoot -Directory | Sort-Object Name -Descending |
                ForEach-Object { Join-Path $_.FullName 'bin\ninja.exe' } |
                Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
            if ($candidate) { $NinjaPath = $candidate }
        }
    }
}
if (-not $NinjaPath -or -not (Test-Path -LiteralPath $NinjaPath)) { throw 'Ninja was not found. Supply -NinjaPath or install Ninja through an official toolchain.' }
$environmentScript = Join-Path $EmsdkRoot 'emsdk_env.ps1'
$compiler = Join-Path $EmsdkRoot 'upstream\emscripten\emcc.exe'
if (-not (Test-Path -LiteralPath $compiler) -or -not (Test-Path -LiteralPath $environmentScript)) {
    throw "Pinned Emscripten 7.0.0 was not found at $EmsdkRoot. Follow platforms/wasm/README.md."
}
$env:EMSDK_QUIET = '1'
& $environmentScript | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot initialize the local Emscripten environment.' }
$version = & $compiler --version
if ($LASTEXITCODE -ne 0 -or ($version -join "`n") -notmatch '7\.0\.0') { throw 'This build helper requires the pinned Emscripten 7.0.0 toolchain.' }
$toolchain = Join-Path $EmsdkRoot 'upstream\emscripten\cmake\Modules\Platform\Emscripten.cmake'
& $CMakePath -S $projectRoot -B $BuildDirectory -G Ninja "-DCMAKE_MAKE_PROGRAM=$NinjaPath" "-DCMAKE_TOOLCHAIN_FILE=$toolchain" '-DCMAKE_BUILD_TYPE=Release' '-DOURROADENGINE_BUILD_WASM=ON' '-DOURROADENGINE_BUILD_PC_TEST=OFF' '-DOURROADENGINE_BUILD_TESTS=OFF'
if ($LASTEXITCODE -ne 0) { throw "WASM CMake configure failed ($LASTEXITCODE)." }
if (-not $ConfigureOnly) {
    & $CMakePath --build $BuildDirectory --target ourroadengine_wasm --parallel $Jobs
    if ($LASTEXITCODE -ne 0) { throw "WASM build failed ($LASTEXITCODE)." }
    Write-Host "WASM module: $(Join-Path $BuildDirectory 'dist\ourroadengine.js')"
}
