$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:BRIDGE_RUNNER -cne 'github-hosted') {
    throw 'Use a disposable GitHub-hosted Windows runner.'
}
Set-Location (Split-Path $PSScriptRoot -Parent)
New-Item -ItemType Directory -Path .build -Force | Out-Null
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /out:.build\Companion.exe crates\platform\Companion.cs
if ($LASTEXITCODE) { throw 'Clipboard helper build failed' }
Add-Type -AssemblyName System.Windows.Forms
$worker = New-Object Diagnostics.Process
$worker.StartInfo.FileName = (Resolve-Path .build/Companion.exe).Path
$worker.StartInfo.Arguments = 'watch'
$worker.StartInfo.UseShellExecute = $false
$worker.StartInfo.CreateNoWindow = $true
$worker.StartInfo.RedirectStandardInput = $true
$worker.StartInfo.RedirectStandardOutput = $true
$null = $worker.Start()
try {
    $ready = $worker.StandardOutput.ReadLineAsync()
    if (!$ready.Wait(20000)) { throw 'Clipboard helper did not start' }
    if ($ready.Result -ne 'ready') { throw 'Clipboard helper stopped during startup' }
    $packet = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([char]0 + 'Incoming test'))
    $bytes = [Text.Encoding]::UTF8.GetBytes($packet + [char]10)
    $worker.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
    $worker.StandardInput.BaseStream.Flush()
    $ack = $worker.StandardOutput.ReadLineAsync()
    if (!$ack.Wait(8000)) { throw 'Clipboard helper did not acknowledge the write' }
    if ($ack.Result -ne 'ok') { throw 'Clipboard helper refused the write' }
    if ([Windows.Forms.Clipboard]::GetText() -cne 'Incoming test') { throw 'Unexpected text' }
    $copy = $worker.StandardOutput.ReadLineAsync()
    if ($copy.Wait(1200)) { throw 'The helper repeated a remote copy' }
    [Windows.Forms.Clipboard]::SetText('Outgoing test')
    $expected = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([char]0 + 'Outgoing test'))
    if (!$copy.Wait(5000) -or $copy.Result -cne "copy $expected") { throw 'Change was not reported' }
    $private = New-Object Windows.Forms.DataObject
    $private.SetText('Excluded copy')
    $private.SetData('ExcludeClipboardContentFromMonitorProcessing',$false,'1')
    [Windows.Forms.Clipboard]::SetDataObject($private,$true)
    if ($worker.StandardOutput.ReadLineAsync().Wait(1250)) { throw 'The helper sent excluded data' }
    Write-Output 'Incoming, outgoing, echo suppression and exclusion marker passed.'
} finally {
    $worker.StandardInput.Close()
    if (!$worker.WaitForExit(4000)) { $worker.Kill() }
    $worker.Dispose()
}
