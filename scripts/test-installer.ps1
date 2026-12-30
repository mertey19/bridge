$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:BRIDGE_RUNNER -cne 'github-hosted') {
    throw 'Use an ephemeral GitHub-hosted Windows runner.'
}
Set-Location (Split-Path $PSScriptRoot -Parent)
$root=New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP ('bridge-install-'+[guid]::NewGuid()))
$old=New-Item -ItemType Directory -Path (Join-Path $root.FullName 'old')
git archive a63b1ccc98c0d0fa9520bb730036e0a1ee0979fe --format=tar --output="$($root.FullName)\source.tar"
if ($LASTEXITCODE -ne 0){throw '1.0 source export failed'}
tar.exe -xf "$($root.FullName)\source.tar" -C $old.FullName
if ($LASTEXITCODE -ne 0){throw '1.0 extraction failed'}
Push-Location $old.FullName
try {
    npm.cmd ci --no-fund --no-audit
    if ($LASTEXITCODE -ne 0){throw '1.0 dependency install failed'}
    npm.cmd run native:build
    if ($LASTEXITCODE -ne 0){throw '1.0 build failed'}
} finally {Pop-Location}
$destination=Join-Path $root.FullName 'application'
$env:BRIDGE_INSTALL_FIXTURE=$root.FullName
$env:BRIDGE_EXE=Join-Path $destination 'bridge.exe'
$legacy=Join-Path $old.FullName 'target\release\bundle\nsis\Bridge_1.0.0-alpha.1_x64-setup.exe'
$current=(Resolve-Path 'out/Bridge-Tauri-Setup-x64-unsigned.exe').Path
foreach ($installer in @($legacy,$current)) {
    $child=Start-Process -WindowStyle Hidden -FilePath $installer -ArgumentList @('/S',"/D=$destination") -Wait -PassThru
    if ($child.ExitCode -ne 0 -or !(Test-Path -LiteralPath $env:BRIDGE_EXE)){throw 'Installation failed'}
    node --test tests/restart.e2e.mjs
    if ($LASTEXITCODE -ne 0){throw 'Restart or profile check failed'}
}
if (!(Test-Path -LiteralPath "$($root.FullName)\profile\before-1.1.sqlite")){throw 'Missing upgrade snapshot'}
$uninstaller=Join-Path $destination 'uninstall.exe'
$child=Start-Process -WindowStyle Hidden -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
if ($child.ExitCode -ne 0 -or (Test-Path -LiteralPath $env:BRIDGE_EXE)){throw 'Uninstall failed'}
if ((Get-Content -LiteralPath "$($root.FullName)\profile\Inbox\restart-test.txt" -Raw) -cne 'test data'){throw 'Inbox changed'}
if (!(Test-Path -LiteralPath "$($root.FullName)\profile\identity.json")){throw 'Identity missing'}
