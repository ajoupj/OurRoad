[CmdletBinding()]
param(
    [switch]$ForceLocal
)

# Environment changes are process-local. Dot-source before invoking CMake/MSBuild.
& {
    param([bool]$UseLocalSdk)
    $ErrorActionPreference = 'Stop'
    $repositoryRoot = Split-Path -Parent $PSScriptRoot
    $packageVersion = '10.0.28000.2705'
    $sdkVersion = '10.0.28000.0'
    $localSdkRoot = Join-Path $repositoryRoot '.tools\windows-sdk'
    $downloadRoot = Join-Path $repositoryRoot '.tools\downloads'

    function Find-UsableSdk {
        param([string]$Root)
        if (-not $Root -or -not (Test-Path -LiteralPath (Join-Path $Root 'Include'))) {
            return $null
        }
        $versions = Get-ChildItem -LiteralPath (Join-Path $Root 'Include') -Directory |
            Where-Object { $_.Name -match '^10\.0\.\d+\.\d+$' } |
            Sort-Object { [version]$_.Name } -Descending
        foreach ($versionDirectory in $versions) {
            $version = $versionDirectory.Name
            $requiredFiles = @(
                "Include\$version\um\Windows.h",
                "Include\$version\ucrt\stdio.h",
                "Lib\$version\um\x64\kernel32.lib",
                "Lib\$version\ucrt\x64\ucrt.lib",
                "Lib\$version\ucrt\x64\ucrtd.lib",
                "bin\$version\x64\rc.exe",
                "bin\$version\x64\mt.exe",
                'DesignTime\CommonConfiguration\Neutral\ucrt.props'
            )
            $missing = @($requiredFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $Root $_)) })
            if ($missing.Count -eq 0) {
                return [pscustomobject]@{ Root = [System.IO.Path]::GetFullPath($Root); Version = $version }
            }
        }
        return $null
    }

    $sdk = $null
    if (-not $UseLocalSdk) {
        $candidateRoots = @($env:WindowsSdkDir, $env:WindowsSdkDir_10, $env:CMAKE_WINDOWS_KITS_10_DIR)
        foreach ($registryPath in @(
            'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots',
            'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows Kits\Installed Roots'
        )) {
            $registryRoot = Get-ItemProperty -LiteralPath $registryPath -ErrorAction SilentlyContinue
            if ($registryRoot) { $candidateRoots += $registryRoot.KitsRoot10 }
        }
        if (${env:ProgramFiles(x86)}) {
            $candidateRoots += Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
        }
        foreach ($candidate in ($candidateRoots | Where-Object { $_ } | Select-Object -Unique)) {
            $sdk = Find-UsableSdk $candidate
            if ($sdk) { break }
        }
    }

    if (-not $sdk) {
        $completionFile = Join-Path $localSdkRoot '.bootstrap-complete'
        if ((Test-Path -LiteralPath $completionFile) -and
            (Get-Content -LiteralPath $completionFile -Raw).Trim() -eq $packageVersion) {
            $sdk = Find-UsableSdk $localSdkRoot
        }
        if (-not $sdk) {
            New-Item -ItemType Directory -Path $downloadRoot -Force | Out-Null
            New-Item -ItemType Directory -Path $localSdkRoot -Force | Out-Null
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $packages = @(
                @{ Id = 'microsoft.windows.sdk.cpp'; Hash = 'A74CA8F9AF98BD61925D9E2932AD98F746306123167B8F0BBA99CD9EA9F03807'; LibraryPackage = $false },
                @{ Id = 'microsoft.windows.sdk.cpp.x64'; Hash = 'BF892C1048059984850A1ED79BB81C0243478C6D7472D637C90565AB5C836013'; LibraryPackage = $true }
            )
            $knownDirectories = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
            $safeRoot = [System.IO.Path]::GetFullPath($localSdkRoot).TrimEnd('\') + '\'
            foreach ($package in $packages) {
                $packageFile = Join-Path $downloadRoot "$($package.Id).$packageVersion.nupkg"
                if (-not (Test-Path -LiteralPath $packageFile)) {
                    $uri = "https://api.nuget.org/v3-flatcontainer/$($package.Id)/$packageVersion/$($package.Id).$packageVersion.nupkg"
                    Write-Host "Downloading $($package.Id) $packageVersion..."
                    $partialFile = "$packageFile.partial"
                    Invoke-WebRequest -Uri $uri -OutFile $partialFile -UseBasicParsing
                    Move-Item -LiteralPath $partialFile -Destination $packageFile -Force
                }
                if ((Get-FileHash -LiteralPath $packageFile -Algorithm SHA256).Hash -ne $package.Hash) {
                    throw "SHA256 mismatch for $packageFile. Remove the cached package and retry."
                }
                Write-Host "Extracting $($package.Id)..."
                $archive = [System.IO.Compression.ZipFile]::OpenRead($packageFile)
                try {
                    foreach ($entry in $archive.Entries) {
                        if (-not $entry.FullName.StartsWith('c/') -or -not $entry.Name) { continue }
                        $relativePath = $entry.FullName.Substring(2)
                        if ($package.LibraryPackage) { $relativePath = "Lib/$sdkVersion/$relativePath" }
                        $destination = [System.IO.Path]::GetFullPath((Join-Path $localSdkRoot $relativePath))
                        if (-not $destination.StartsWith($safeRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
                            throw "Unsafe SDK archive entry: $($entry.FullName)"
                        }
                        $directory = [System.IO.Path]::GetDirectoryName($destination)
                        if ($knownDirectories.Add($directory)) { [System.IO.Directory]::CreateDirectory($directory) | Out-Null }
                        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destination, $true)
                    }
                } finally {
                    $archive.Dispose()
                }
            }
            $sdk = Find-UsableSdk $localSdkRoot
            if (-not $sdk) { throw "Windows SDK extraction did not produce a usable x64 SDK in $localSdkRoot" }
            Set-Content -LiteralPath $completionFile -Value $packageVersion -Encoding ASCII
        }
    }

    $rootWithSeparator = $sdk.Root.TrimEnd('\') + '\'
    $env:CMAKE_WINDOWS_KITS_10_DIR = $rootWithSeparator
    $env:WindowsSdkDir_10 = $rootWithSeparator
    $env:UniversalCRTSdkDir_10 = $rootWithSeparator
    $env:WindowsSdkDir = $rootWithSeparator
    $env:UniversalCRTSdkDir = $rootWithSeparator
    $env:UCRTContentRoot = $rootWithSeparator
    $env:WindowsSDKVersion = $sdk.Version + '\'
    $env:WindowsSDKLibVersion = $sdk.Version + '\'
    Write-Host "Windows SDK $($sdk.Version): $($sdk.Root)"
} ([bool]$ForceLocal)
