param([switch]$Native,[switch]$Large)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
New-Item -ItemType Directory -Force -Path '.build','docs/evidence' | Out-Null
foreach($requiredTool in @('node.exe','npm.cmd','tar.exe')) {
  if (!(Get-Command $requiredTool -ErrorAction SilentlyContinue)){throw "Missing command $requiredTool"}
}
function Invoke-BridgeCheck {
  param([string]$Tool,[string[]]$Arguments)
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0){throw "$Tool failed ($LASTEXITCODE)"}
}
if(!(Test-Path 'node_modules/.bin/tsc.cmd')){Invoke-BridgeCheck npm.cmd @('ci','--no-fund','--no-audit')}
if(!(Test-Path 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe')){throw '.NET Framework x64 csc.exe is required'}
if($Large){$env:BRIDGE_LARGE='1'}
try{
  foreach($task in @('build','lint','package','test')){Invoke-BridgeCheck npm.cmd @('run',$task)}
}finally{if($Large){Remove-Item Env:BRIDGE_LARGE -ErrorAction SilentlyContinue}}
if($Native){
  $localRust = Join-Path (Get-Location) '.build\rustup\toolchains\stable-x86_64-pc-windows-msvc\bin'
  if(Test-Path (Join-Path $localRust 'cargo.exe')){
    $env:CARGO_HOME = Join-Path (Get-Location) '.build\cargo'
    $env:RUSTUP_HOME = Join-Path (Get-Location) '.build\rustup'
    $env:PATH = "$localRust;$env:PATH"
  }
  if(!(Get-Command cargo -ErrorAction SilentlyContinue)){throw 'Rust stable, cargo, clippy and rustfmt are required'}
  Invoke-BridgeCheck npm.cmd @('run','native:stage')
  Invoke-BridgeCheck cargo @('fmt','--all','--','--check')
  Invoke-BridgeCheck cargo @('clippy','--locked','--release','--workspace','--all-targets','--','-D','warnings')
  Invoke-BridgeCheck cargo @('test','--release','--locked','--workspace')
  Invoke-BridgeCheck cargo @('build','--release','--workspace','--locked')
}
