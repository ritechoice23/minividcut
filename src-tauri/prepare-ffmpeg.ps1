param([string]$LocalArchive)

$ErrorActionPreference = 'Stop'
$binaries = Join-Path $PSScriptRoot 'binaries'

function Get-Sha256([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $hasher = [Security.Cryptography.SHA256]::Create()
    try {
        return [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
    } finally {
        $hasher.Dispose()
        $stream.Dispose()
    }
}

# yt-dlp opens public YouTube links. The release and checksum are pinned.
$ytdlpRelease = '2026.12.06'
$ytdlpSha256 = 'ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5'
$ytdlp = Join-Path $PSScriptRoot 'binaries\yt-dlp-x86_64-pc-windows-msvc.exe'
$ytdlpCurrent = (Test-Path -LiteralPath $ytdlp -PathType Leaf) -and
    ((Get-Sha256 $ytdlp) -eq $ytdlpSha256)
if (!$ytdlpCurrent) {
    New-Item -ItemType Directory -Path (Split-Path $ytdlp) -Force | Out-Null
    $partial = "$ytdlp.download"
    Write-Host "Downloading yt-dlp $ytdlpRelease..."
    & curl.exe --fail --silent --show-error --location --retry 2 `
        --connect-timeout 20 --speed-limit 1024 --speed-time 30 --output $partial `
        "https://github.com/yt-dlp/yt-dlp/releases/download/$ytdlpRelease/yt-dlp.exe"
    if ($LASTEXITCODE -ne 0) { throw 'Could not download yt-dlp.' }
    if ((Get-Sha256 $partial) -ne $ytdlpSha256) {
        Remove-Item -LiteralPath $partial -Force
        throw 'The downloaded yt-dlp failed SHA-256 verification.'
    }
    Move-Item -LiteralPath $partial -Destination $ytdlp -Force
}

$denoRelease = 'v2.9.8'
$denoSha256 = '924397800533d3eb0ed0c889b20ad70e18b970d93acd8135bc043f425e528266'
$denoArchiveSha256 = 'cba84b26e0df5ae7f74fc66b86a95b866872a86292ebd84fa1e959927edd93bf'
$deno = Join-Path $binaries 'deno-x86_64-pc-windows-msvc.exe'
if (!(Test-Path -LiteralPath $deno -PathType Leaf) -or (Get-Sha256 $deno) -ne $denoSha256) {
    $archive = "$deno.zip"
    try {
        $url = "https://github.com/denoland/deno/releases/download/$denoRelease/deno-x86_64-pc-windows-msvc.zip"
        & curl.exe --fail --silent --show-error --location --retry 2 --connect-timeout 20 --output $archive $url
        if ($LASTEXITCODE -ne 0 -or (Get-Sha256 $archive) -ne $denoArchiveSha256) {
            throw 'The bundled Deno archive could not be verified.'
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead($archive)
        try {
            $entry = $zip.GetEntry('deno.exe')
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, "$deno.download", $true)
        } finally {
            $zip.Dispose()
        }
        if ((Get-Sha256 "$deno.download") -ne $denoSha256) { throw 'The bundled Deno executable could not be verified.' }
        Move-Item -LiteralPath "$deno.download" -Destination $deno -Force
    } finally {
        Remove-Item -LiteralPath $archive, "$deno.download" -Force -ErrorAction SilentlyContinue
    }
}
$denoLicense = Join-Path $binaries 'deno-LICENSE.txt'
$denoLicenseSha256 = 'f62497fffecc0852960c8d3e6934b9db86d16396e9b604072e923892cae3a588'
if (!(Test-Path -LiteralPath $denoLicense -PathType Leaf) -or (Get-Sha256 $denoLicense) -ne $denoLicenseSha256) {
    $url = "https://raw.githubusercontent.com/denoland/deno/$denoRelease/LICENSE.md"
    & curl.exe --fail --silent --show-error --location --retry 2 --connect-timeout 20 --output "$denoLicense.download" $url
    if ($LASTEXITCODE -ne 0 -or (Get-Sha256 "$denoLicense.download") -ne $denoLicenseSha256) {
        throw 'The bundled Deno license could not be verified.'
    }
    Move-Item -LiteralPath "$denoLicense.download" -Destination $denoLicense -Force
}

$release = 'autobuild-2026-11-13-12-43'
$build = 'ffmpeg-n8.1.3-35-gf1acb0a266-win64-gpl-8.1'
$sha256 = '096d0596ba87ee534c6357797dc68882e714b53aac76859fca4be9c012a6a91c'
$stamp = Join-Path $binaries "$build.ready"
$files = @{
    'bin/ffmpeg.exe' = 'ffmpeg-x86_64-pc-windows-msvc.exe'
    'bin/ffprobe.exe' = 'ffprobe-x86_64-pc-windows-msvc.exe'
    'LICENSE.txt' = 'ffmpeg-COPYING.txt'
}

$missing = $files.Values | Where-Object {
    !(Test-Path -LiteralPath (Join-Path $binaries $_) -PathType Leaf)
}
if (!$missing -and (Test-Path -LiteralPath $stamp -PathType Leaf) -and
    (Get-Content -LiteralPath $stamp -Raw).Trim() -eq $sha256) {
    exit 0
}

$staging = Join-Path ([IO.Path]::GetTempPath()) "minividcut-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $staging -Force | Out-Null
try {
    $archive = $LocalArchive
    if (!$archive) {
        $archive = Join-Path $staging "$build.zip"
        $url = "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/$release/$build.zip"
        Write-Host "Downloading FFmpeg and FFprobe for Windows x64..."
        & curl.exe --fail --silent --show-error --location --retry 2 `
            --connect-timeout 20 --speed-limit 1024 --speed-time 30 --output $archive $url
        if ($LASTEXITCODE -ne 0) {
            throw "Could not download FFmpeg from $url"
        }
    }
    $hash = Get-Sha256 $archive
    if ($hash -ne $sha256) {
        throw 'The downloaded FFmpeg archive failed SHA-256 verification.'
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($file in $files.GetEnumerator()) {
            $entry = $zip.GetEntry("$build/$($file.Key)")
            if ($null -eq $entry) {
                throw "The FFmpeg archive is missing $($file.Key)."
            }
            [IO.Compression.ZipFileExtensions]::ExtractToFile(
                $entry, (Join-Path $staging $file.Value)
            )
        }
    } finally {
        $zip.Dispose()
    }

    New-Item -ItemType Directory -Path $binaries -Force | Out-Null
    foreach ($file in $files.Values) {
        Move-Item -LiteralPath (Join-Path $staging $file) -Destination (Join-Path $binaries $file) -Force
    }
    Set-Content -LiteralPath $stamp -Value $sha256
} finally {
    Get-ChildItem -LiteralPath $staging -File | Remove-Item -Force
    Remove-Item -LiteralPath $staging
}
