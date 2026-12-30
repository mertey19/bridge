param([switch]$Memory,[switch]$HostedRunner)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Path .build -Force | Out-Null
if ($Memory) {
  & $compiler /nologo /platform:x64 /define:BRIDGE_TEST /define:BRIDGE_MEMORY_TEST /out:.build\ClipboardMemoryTest.exe crates\platform\Clipboard.cs tests\ClipboardMemoryTest.cs
  if ($LASTEXITCODE -ne 0){throw 'Memory test build failed'}
  [IO.File]::WriteAllText((Join-Path (Get-Location) '.build\memory-test.txt'),"Ölçüm ±12 V`r`nİğne 3,9 kΩ")
  & .\.build\ClipboardMemoryTest.exe .build\memory-test.txt apps\desktop\src-tauri\icons\icon.png
  if ($LASTEXITCODE -ne 0){throw 'Memory test failed'}
  return
}
$defines = '/define:BRIDGE_TEST'
if ($HostedRunner) {
  if ($env:GITHUB_ACTIONS -cne 'true' -or $env:BRIDGE_RUNNER -cne 'github-hosted') {
    throw 'Clipboard integration requires a disposable GitHub-hosted runner.'
  }
  $defines = '/define:BRIDGE_TEST,BRIDGE_HOSTED_TEST'
}
& $compiler /nologo /platform:x64 $defines /out:.build\ClipboardStation.exe crates\platform\Clipboard.cs tests\ClipboardStation.cs
if($LASTEXITCODE -ne 0){throw 'Test build failed'}
[IO.File]::WriteAllText((Join-Path (Get-Location) '.build\clipboard-test.txt'),"İğne, ölçüm, 3,9 kΩ, ±12 V`r`nİkinci satır")
& .\.build\ClipboardStation.exe .build\clipboard-test.txt apps\desktop\src-tauri\icons\icon.png
if($LASTEXITCODE -ne 0){throw "Clipboard test failed ($LASTEXITCODE)"}
