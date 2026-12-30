param([switch]$Probe,[ValidateRange(3,180)][int]$FocusTimeoutSeconds=10)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (Get-Process -Name POWERPNT -ErrorAction SilentlyContinue){throw 'PowerPoint is already open. User session left untouched.'}
New-Item -ItemType Directory -Force -Path .build | Out-Null
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /out:.build\PresentationEditor.exe tests\PresentationEditor.cs
if ($LASTEXITCODE -ne 0){throw 'Editor build failed'}
Add-Type -AssemblyName System.Windows.Forms,UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;
public class BridgeTestFocus {
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window,int command);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,IntPtr cls,IntPtr title);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,System.Text.StringBuilder text,int size);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
}'
function Set-BridgeTestFocus {
  param([IntPtr]$Handle,[string]$Label)
  if ($Handle -eq [IntPtr]::Zero) {throw "No test window for $Label"}
  [uint32]$target=0
  $null=[BridgeTestFocus]::GetWindowThreadProcessId($Handle,[ref]$target)
  if ($target -ne $PID -and $target -ne $testProcess -and $target -ne $editor.Id){throw 'Unexpected test target'}
  $deadline=[DateTime]::UtcNow.AddSeconds($FocusTimeoutSeconds)
  for ($attempt=0;[DateTime]::UtcNow -lt $deadline;$attempt++){
    [Windows.Forms.Application]::DoEvents()
    if ([BridgeTestFocus]::GetForegroundWindow() -eq $Handle){Write-Output "Foreground confirmed: $Label";return}
    if ($attempt -eq 2) {
      try {[Windows.Automation.AutomationElement]::FromHandle($Handle).SetFocus()} catch {}
    }
    if ($attempt -in @(0,4,8)) {$null=[BridgeTestFocus]::SetForegroundWindow($Handle)}
    if ($attempt -eq 10){Write-Output "Waiting for foreground: $Label"}
    Start-Sleep -Milliseconds 180
  }
  $active=[BridgeTestFocus]::GetForegroundWindow()
  [uint32]$currentOwner=0
  $null=[BridgeTestFocus]::GetWindowThreadProcessId($active,[ref]$currentOwner)
  $class=New-Object Text.StringBuilder 128
  $null=[BridgeTestFocus]::GetClassName($active,$class,128)
  Write-Output "Foreground other window for $Label, class=$class, PowerPoint=$($currentOwner -eq $testProcess)"
}
function Invoke-BridgeSlideTest {
  param([string]$Op,[bool]$Expected)
  if ($Expected -and $Op -ne 'start') {
    Set-BridgeTestFocus $showHandle "before $Op"
    if ([BridgeTestFocus]::GetForegroundWindow() -ne $showHandle){throw 'Slideshow needs foreground'}
  }
  $transport.StandardInput.WriteLine($Op)
  $read=$transport.StandardOutput.ReadLineAsync()
  if (!$read.Wait(14000) -or !$read.Result){throw "No TLS response to $Op"}
  $reply=ConvertFrom-Json -InputObject $read.Result
  if(!$Expected -and $reply.error -ne 'FOCUS'){throw "Expected FOCUS, received $($reply.error)"}
  if($Expected){
    if ($reply.error -or !$reply.replayRejected){throw "Command $Op failed: $($reply.error)"}
    if ($reply.name -ne $deck.Name){throw 'Wrong presentation target'}
    if ($Op -ne 'exit' -and $reply.slide -ne $ppt.SlideShowWindows.Item(1).View.CurrentShowPosition) {throw 'Wrong position'}
    if ($Op -eq 'exit' -and $reply.running){throw 'Unexpected running state'}
  }
  Write-Output "PowerPoint over TLS: action=$Op slide=$($reply.slide) black=$($reply.black) replayRejected=$($reply.replayRejected) error=$($reply.error)"
}
$transport=New-Object Diagnostics.Process
$transport.StartInfo.FileName=(Get-Command node.exe).Source
$transport.StartInfo.Arguments='tests/playback-peer.mjs presentation'
$transport.StartInfo.UseShellExecute=$false
$transport.StartInfo.CreateNoWindow=$true
$transport.StartInfo.RedirectStandardInput=$true
$transport.StartInfo.RedirectStandardOutput=$true
$transport.StartInfo.StandardOutputEncoding=[Text.Encoding]::UTF8
$null=$transport.Start()
$ppt=$null
$deck=$null
$editor=$null
try {
  $ppt=New-Object -ComObject PowerPoint.Application
  if ($ppt.Presentations.Count -ne 0){throw 'Existing presentations left untouched'}
  $ppt.Visible=-1
  $deck=$ppt.Presentations.Add(-1)
  foreach($n in 1..3) {
    $slide=$deck.Slides.Add($n,12)
    $title=$slide.Shapes.AddTextbox(1,96,120,580,100)
    $title.TextFrame.TextRange.Text="Bridge - acceptance test $n"
    $title.TextFrame.TextRange.Font.Size=32
  }
  $testProcess=(Get-Process -Name POWERPNT).Id
  $deck.SlideShowSettings.ShowType=1
  $deck.SlideShowSettings.ShowPresenterView=0
  $deck.Windows.Item(1).Activate()
  $ppt.Activate()
  Start-Sleep -Milliseconds 1400
  Set-BridgeTestFocus ([IntPtr]$ppt.HWND) 'PowerPoint'
  if($Probe) {
    $process=New-Object Diagnostics.Process
    $process.StartInfo.FileName='powershell.exe'
    $probeScript=@'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class Probe { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }'
$office=[Runtime.InteropServices.Marshal]::GetActiveObject("PowerPoint.Application")
Write-Output "GetActiveObject HWND=$($office.HWND) shows=$($office.SlideShowWindows.Count) foreground=$([Probe]::GetForegroundWindow())"
'@
    $process.StartInfo.Arguments='-NoProfile -NonInteractive -EncodedCommand '+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($probeScript))
    $process.StartInfo.UseShellExecute=$false
    $process.StartInfo.CreateNoWindow=$true
    $process.StartInfo.RedirectStandardOutput=$true
    $null=$process.Start()
    $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()
    $window=$deck.SlideShowSettings.Run()
    Start-Sleep -Milliseconds 400
    Write-Output "Presentation test HWND=$($window.HWND) current=$($window.View.CurrentShowPosition) focus=$([BridgeTestFocus]::GetForegroundWindow())"
    $window.View.Exit()
    return
  }
  if([BridgeTestFocus]::GetForegroundWindow().ToInt64() -ne $ppt.HWND){
    Write-Output 'Start not verified. Launching controlled slide show directly for remaining checks.'
    $null=$deck.SlideShowSettings.Run()
    $skippedStart=$true
  }else{Invoke-BridgeSlideTest start $true}
  $window=$ppt.SlideShowWindows.Item(1)
  Start-Sleep -Milliseconds 400
  $showHandle=[IntPtr]::Zero
  $h=[IntPtr]::Zero
  $testProcess=(Get-Process -Name POWERPNT).Id
  [uint32]$owner=0
  for($n=0;$n -lt 3000;$n++){
    $h=[BridgeTestFocus]::FindWindowEx([IntPtr]::Zero,$h,[IntPtr]::Zero,[IntPtr]::Zero)
    if($h -eq [IntPtr]::Zero){break}
    $null=[BridgeTestFocus]::GetWindowThreadProcessId($h,[ref]$owner)
    if($owner -ne $testProcess -or ![BridgeTestFocus]::IsWindowVisible($h)){continue}
    $class=New-Object Text.StringBuilder 128
    $null=[BridgeTestFocus]::GetClassName($h,$class,128)
    Write-Output "PowerPoint test class=$class handle=$h"
    if($class.ToString() -eq 'screenClass'){$showHandle=$h}
  }
  if($showHandle -eq [IntPtr]::Zero){throw 'No PowerPoint slide window found'}
  $window.Activate()
  Start-Sleep -Milliseconds 400
  Set-BridgeTestFocus $showHandle 'slide show'
  if ($window.View.CurrentShowPosition -ne 1){throw 'initial slide'}
  Invoke-BridgeSlideTest next $true
  if ($window.View.CurrentShowPosition -ne 2){throw 'next'}
  Invoke-BridgeSlideTest previous $true
  if ($window.View.CurrentShowPosition -ne 1){throw 'previous'}
  Invoke-BridgeSlideTest black $true
  if ([int]$window.View.State -ne 3) {throw 'Black screen missing'}
  Invoke-BridgeSlideTest black $true
  if ([int]$window.View.State -ne 1) {throw 'Black screen not cleared'}
  $editor=New-Object Diagnostics.Process
  $editor.StartInfo.FileName=(Resolve-Path .build/PresentationEditor.exe).Path
  $editor.StartInfo.UseShellExecute=$false
  $editor.StartInfo.RedirectStandardInput=$true
  $editor.StartInfo.RedirectStandardOutput=$true
  $null=$editor.Start()
  $editorHandle=[IntPtr][long]$editor.StandardOutput.ReadLine()
  $null=[BridgeTestFocus]::ShowWindowAsync($editorHandle,5)
  $null=[BridgeTestFocus]::ShowWindowAsync($showHandle,6)
  Start-Sleep -Milliseconds 350
  Set-BridgeTestFocus $editorHandle 'test editor'
  if ([BridgeTestFocus]::GetForegroundWindow() -ne $editorHandle){throw 'test focus unavailable'}
  Invoke-BridgeSlideTest next $false
  $editor.StandardInput.WriteLine('check')
  if ($editor.StandardOutput.ReadLine() -ne 'untouched' -or $window.View.CurrentShowPosition -ne 1){throw 'background action'}
  $editor.StandardInput.Close()
  $null=$editor.WaitForExit(3500)
  $null=[BridgeTestFocus]::ShowWindowAsync($showHandle,9)
  $window.Activate()
  Start-Sleep -Milliseconds 400
  Set-BridgeTestFocus $showHandle 'exit'
  Invoke-BridgeSlideTest exit $true
  if($ppt.SlideShowWindows.Count -ne 0){throw 'show still active'}
  Write-Output 'Verified actual slide indexes 1 to 2 to 1, focus rejection, exit.'
  if ($skippedStart){throw 'Start failed, foreground was unavailable'}
} finally {
  if (!$transport.HasExited){
    $transport.StandardInput.Close()
    $null=$transport.WaitForExit(4000)
  }
  if($null -ne $editor -and !$editor.HasExited){$editor.StandardInput.Close()}
  if($null -ne $deck){$deck.Saved=-1;$deck.Close()}
  if($null -ne $ppt -and $ppt.Presentations.Count -eq 0){$ppt.Quit()}
}
