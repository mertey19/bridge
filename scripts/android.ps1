param(
  [string]$Sdk = $env:ANDROID_HOME,
  [string]$BuildTools = '35.0.0'
)
$ErrorActionPreference = 'Stop'
if (!$Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$tools = Join-Path $Sdk "build-tools\$BuildTools"
$platform = Join-Path $Sdk 'platforms\android-35\android.jar'
$root = Split-Path $PSScriptRoot -Parent
$source = Join-Path $root 'apps\android'
$build = Join-Path $root '.build\android'
$apk = Join-Path $root 'out\Bridge-Android-debug.apk'
$keystore = Join-Path $build 'debug.jks'
New-Item -ItemType Directory -Force -Path $build,(Join-Path $root 'out') | Out-Null
$classes = New-Item -ItemType Directory -Path (Join-Path $build ([guid]::NewGuid().ToString()))
function Invoke-AndroidTool([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}
Push-Location $build
try {
    $sources = Get-ChildItem -LiteralPath (Join-Path $source 'src') -Filter '*.java' -File
    Invoke-AndroidTool 'javac.exe' (@('--release','8','-encoding','UTF-8','-classpath',$platform,'-d',$classes.FullName) + $sources.FullName)
    Invoke-AndroidTool 'jar.exe' @('cf','client.jar','-C',$classes.FullName,'.')
    Invoke-AndroidTool "$tools\d8.bat" @('--min-api','29','--lib',$platform,'--output','.','client.jar')
    Invoke-AndroidTool "$tools\aapt.exe" @('package','-f','-M',"$source\AndroidManifest.xml",'-I',$platform,'-F','base.apk')
    Invoke-AndroidTool "$tools\aapt.exe" @('add','base.apk','classes.dex')
    Invoke-AndroidTool "$tools\zipalign.exe" @('-f','4','base.apk','aligned.apk')
    if (!(Test-Path -LiteralPath $keystore)) {
        Invoke-AndroidTool 'keytool.exe' @('-genkeypair','-alias','androiddebugkey','-keystore',$keystore,
          '-storepass','android','-keypass','android','-keyalg','RSA','-keysize','2048','-validity','3650','-dname','CN=Android Debug,O=Android,C=US')
    }
    Invoke-AndroidTool "$tools\apksigner.bat" @('sign','--ks',$keystore,'--ks-pass','pass:android','--out',$apk,'aligned.apk')
    Invoke-AndroidTool "$tools\apksigner.bat" @('verify','--verbose',$apk)
    Get-FileHash -Algorithm SHA256 -LiteralPath $apk
} finally { Pop-Location }
