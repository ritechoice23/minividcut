<#
  Records the screen for the Google and TikTok review videos, then shrinks it to fit TikTok's 50 MB limit.

  Usage (in PowerShell, from the project folder):
    .\scripts\record-demo.ps1                 # records until you press q in this window
    .\scripts\record-demo.ps1 -Shrink demo.mp4 # only shrinks an existing recording

  The recording is the real app doing the real sign-in and upload. Do not edit it
  to hide or fake anything: reviewers compare it with what the app really does.
#>
param(
  [string]$Shrink,
  [string]$Out = "docs/demo-raw.mp4"
)

$ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
if (-not $ffmpeg) { $ffmpeg = Join-Path $PSScriptRoot "..\src-tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe" }
if (-not (Test-Path $ffmpeg)) { throw "ffmpeg was not found. Install it or run the app once so it downloads its own copy." }

if ($Shrink) {
  $small = [IO.Path]::ChangeExtension($Shrink, ".small.mp4")
  & $ffmpeg -hide_banner -y -i $Shrink -vf "scale=1280:-2" -c:v libx264 -preset slow -crf 28 -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart $small
  $mb = [math]::Round((Get-Item $small).Length / 1MB, 1)
  Write-Host "Wrote $small ($mb MB). TikTok accepts up to 50 MB per file."
  return
}

Write-Host "Recording the whole screen in 3 seconds. Follow docs/demo-video.md. Press q here to stop."
Start-Sleep -Seconds 3
& $ffmpeg -hide_banner -y -f gdigrab -framerate 30 -draw_mouse 1 -i desktop -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -movflags +faststart $Out
Write-Host "Saved $Out. Run .\scripts\record-demo.ps1 -Shrink $Out to make a smaller copy."
