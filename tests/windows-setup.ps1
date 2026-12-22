# Run with Windows PowerShell on an interactive desktop. This fixture has no install
# section: it exercises the actual NSIS dialog handoff without touching an installation.
param([string]$MakeNsis = "$env:LOCALAPPDATA\tauri\NSIS-3.13\makensis.exe")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$source = (Resolve-Path "$PSScriptRoot\..\src-tauri\installer").Path
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("MiniVidCut setup " + [guid]::NewGuid()))
$fixture = Join-Path $work 'fixture.exe'
$result = Join-Path $work 'result'
@'
Unicode true
RequestExecutionLevel user
Name "Setup test"
OutFile "fixture.exe"
!include LogicLib.nsh
!include FileFunc.nsh
!define VERSION "123.45.67"
!define ESTIMATEDSIZE 1
Var PassiveMode
Var UpdateMode
Var NoShortcutMode
!include "${SETUP_DIR}\setup.nsh"
Function SkipIfPassive
FunctionEnd
Page custom DirectoryFallback
Page instfiles
Function .onInit
  StrCpy $INSTDIR "$EXEDIR\Initial"
  ${GetOptions} $CMDLINE "/P" $0
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}
  ${GetOptions} $CMDLINE "/UPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}
  ${GetOptions} $CMDLINE "/NS" $0
  ${IfNot} ${Errors}
    StrCpy $NoShortcutMode 1
  ${EndIf}
  Call ShowSetup
  FileOpen $0 "$EXEDIR\result" w
  FileWriteUTF16LE $0 "$DesktopChoice|$INSTDIR"
  FileClose $0
  Quit
FunctionEnd
Section
SectionEnd
'@ | Set-Content (Join-Path $work 'fixture.nsi') -Encoding UTF8

function Get-SetupControl([string]$Id) {
    $condition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $Id)
    $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if (!$element) { throw "Missing control $Id" }
    return $element
}

function Invoke-SetupButton([string]$Id) {
    (Get-SetupControl $Id).GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Test-SetupChoice([string]$Case) {
    if (Test-Path -LiteralPath $result) { Remove-Item -LiteralPath $result }
    $choice = 'yes'
    $destination = Join-Path $work ('Video ' + [char]0x00e9 + '\MiniVidCut')
    $option = @{ passive='/P'; silent='/S'; update='/UPDATE'; noShortcut='/NS' }[$Case]
    $start = @{ FilePath=$fixture; WindowStyle='Hidden'; PassThru=$true }
    if ($option) { $start.ArgumentList = $option }
    $process = Start-Process @start
    $dialog = $null
    try {
        if ($Case -in 'passive','silent','update') {
            $destination = Join-Path $work 'Initial'
            $choice = ''
        } else {
            for ($i=0; $i -lt 80; $i++) {
                $child = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($process.Id) AND Name='MiniVidCutSetup.exe'"
                if ($child) {
                    $dialog = Get-Process -Id $child.ProcessId
                    if ($dialog.MainWindowHandle -ne [IntPtr]::Zero) { break }
                }
                Start-Sleep -Milliseconds 100
            }
            if (!$dialog -or $dialog.MainWindowHandle -eq [IntPtr]::Zero) { throw 'Setup window did not appear' }
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($dialog.MainWindowHandle)
            $path = (Get-SetupControl Location).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
            if ($path.Current.Value -ne (Join-Path $work 'Initial')) { throw 'Wrong initial location' }
            if ((Get-SetupControl VersionLabel).Current.Name -notmatch '123\.45\.67') { throw 'Wrong version' }
            if ($Case -eq 'cancel') {
                Invoke-SetupButton Cancel
            } else {
                if ($Case -eq 'unchecked') {
                    $path.SetValue('C:\')
                    Invoke-SetupButton Install
                    for ($retry=0; $retry -lt 30; $retry++) {
                        if ((Get-SetupControl Problem).Current.Name) { break }
                        Start-Sleep -Milliseconds 100
                    }
                    if (!(Get-SetupControl Problem).Current.Name) { throw 'Drive root accepted' }
                    (Get-SetupControl Desktop).GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
                    $choice = 'no'
                }
                if ($Case -eq 'noShortcut') { $choice = 'no' }
                $path.SetValue($destination)
                Invoke-SetupButton Install
            }
        }
        if (!$process.WaitForExit(8000)) { throw "Setup stalled in $Case" }
        if ($Case -eq 'cancel') {
            if (Test-Path -LiteralPath $result) { throw 'Cancel continued installation' }
        } elseif ([IO.File]::ReadAllText($result, [Text.Encoding]::Unicode) -ne "$choice|$destination") {
            throw "Incorrect setup result for $Case"
        }
        Write-Output "Passed $Case"
    } finally {
        if ($dialog -and !$dialog.HasExited) { $dialog.Refresh(); [void]$dialog.CloseMainWindow() }
        [void]$process.WaitForExit(5000)
    }
}

try {
    & $MakeNsis /V2 "/DSETUP_DIR=$source" (Join-Path $work 'fixture.nsi')
    if ($LASTEXITCODE) { throw 'NSIS fixture compilation failed' }
    foreach ($case in 'cancel','checked','unchecked','noShortcut','passive','silent','update') { Test-SetupChoice $case }
} finally {
    foreach ($name in 'fixture.exe','fixture.nsi','result') {
        $file = Join-Path $work $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    [IO.Directory]::Delete($work.FullName)
}
