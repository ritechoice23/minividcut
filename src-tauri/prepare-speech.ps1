param([string]$LocalArchive)

# Fetches the prebuilt speech runtime (transcribe.cpp with CPU and Vulkan
# backends) and lays it out as the install prefix transcribe-cpp-sys expects
# through TRANSCRIBE_DIR (set in ../.cargo/config.toml). No Vulkan SDK or CMake
# is needed. Run it once before `cargo build` or `cargo test`; `tauri dev` and
# `tauri build` run it automatically.

$ErrorActionPreference = 'Stop'

$version = '0.4.2'
$name = "transcribe-native-$version-windows-x86_64-cpu-vulkan"
$sha256 = '6094102cf57b404b050707ceb258b12ce647b92e801b5d46077214e5b030c8aa'
$url = "https://github.com/handy-computer/transcribe.cpp/releases/download/v$version/$name.tar.gz"
$root = Join-Path $PSScriptRoot 'binaries\speech-native'
$prefix = Join-Path $root 'install'
$stamp = Join-Path $root "$name.ready"

if ((Test-Path -LiteralPath $stamp -PathType Leaf) -and
    (Get-Content -LiteralPath $stamp -Raw).Trim() -eq $sha256 -and
    (Test-Path -LiteralPath (Join-Path $prefix 'lib\transcribe.lib') -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $prefix 'bin\transcribe.dll') -PathType Leaf)) {
    exit 0
}

function Find-MsvcTool([string]$tool) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (!(Test-Path -LiteralPath $vswhere)) { throw 'Visual Studio build tools were not found.' }
    $install = & $vswhere -latest -products * -property installationPath
    $found = Get-ChildItem -Path (Join-Path $install 'VC\Tools\MSVC') -Recurse -Filter $tool -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match 'Hostx64\\x64\\' } | Select-Object -First 1
    if (!$found) { throw "$tool was not found in the Visual Studio build tools." }
    return $found.FullName
}

$staging = Join-Path ([IO.Path]::GetTempPath()) "minividcut-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $staging -Force | Out-Null
try {
    $archive = $LocalArchive
    if (!$archive) {
        $archive = Join-Path $staging "$name.tar.gz"
        Write-Host 'Downloading the speech runtime...'
        & curl.exe --fail --silent --show-error --location --retry 2 `
            --connect-timeout 20 --speed-limit 1024 --speed-time 30 --output $archive $url
        if ($LASTEXITCODE -ne 0) { throw "Could not download the speech runtime from $url" }
    }
    $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $sha256) { throw 'The speech runtime failed SHA-256 verification.' }

    $unpacked = Join-Path $staging 'unpacked'
    New-Item -ItemType Directory -Path $unpacked | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xf $archive -C $unpacked
    if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the speech runtime.' }
    $source = Get-ChildItem -LiteralPath $unpacked -Directory | Select-Object -First 1
    if (!$source -or !(Test-Path -LiteralPath (Join-Path $source.FullName 'transcribe.dll'))) {
        throw 'The speech runtime archive has an unexpected layout.'
    }

    $next = Join-Path $staging 'install'
    $bin = Join-Path $next 'bin'
    $lib = Join-Path $next 'lib'
    New-Item -ItemType Directory -Path $bin, $lib | Out-Null
    Copy-Item -Path (Join-Path $source.FullName '*.dll') -Destination $bin
    $licenses = Join-Path $source.FullName 'licenses'
    if (Test-Path -LiteralPath $licenses) {
        Copy-Item -LiteralPath $licenses -Destination (Join-Path $next 'licenses') -Recurse
    }
    $include = Join-Path $source.FullName 'include'
    if (Test-Path -LiteralPath $include) {
        Copy-Item -LiteralPath $include -Destination (Join-Path $next 'include') -Recurse
    } else {
        New-Item -ItemType Directory -Path (Join-Path $next 'include') | Out-Null
    }

    # The archive ships only DLLs, so build the import library the linker needs.
    $dumpbin = Find-MsvcTool 'dumpbin.exe'
    $libexe = Find-MsvcTool 'lib.exe'
    $exports = & $dumpbin /nologo /exports (Join-Path $bin 'transcribe.dll')
    $symbols = $exports | ForEach-Object {
        if ($_ -match '^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]{8}\s+(\S+)') { $Matches[1] }
    }
    if (!$symbols) { throw 'Could not read the speech runtime exports.' }
    $def = Join-Path $lib 'transcribe.def'
    Set-Content -LiteralPath $def -Value (@('EXPORTS') + $symbols) -Encoding ascii
    & $libexe /nologo /machine:x64 "/def:$def" "/out:$(Join-Path $lib 'transcribe.lib')" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the speech runtime import library.' }
    Set-Content -LiteralPath (Join-Path $lib 'transcribe-link.json') -Encoding ascii -Value (
        '{"shared": true, "lib_dir": "lib", "include_dir": "include", "libraries": ["transcribe"], "system_libs": [], "frameworks": [], "link_flags": [], "library_paths": []}')

    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
    New-Item -ItemType Directory -Path $root | Out-Null
    Move-Item -LiteralPath $next -Destination $prefix
    Set-Content -LiteralPath $stamp -Value $sha256 -Encoding ascii
} finally {
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}
