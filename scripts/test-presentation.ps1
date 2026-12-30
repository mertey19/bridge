param([switch]$Probe)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (Get-Process -Name POWERPNT -ErrorAction SilentlyContinue){throw 'PowerPoint is already open. User session left untouched.'}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;
public class BridgeTestFocus {
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,IntPtr cls,IntPtr title);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,System.Text.StringBuilder text,int size);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
}'
function Invoke-BridgeSlideTest {
  param([string]$Op,[bool]$Expected)
  $process=New-Object Diagnostics.Process
  $process.StartInfo.FileName='powershell.exe'
  $process.StartInfo.Arguments="-NonInteractive -NoProfile -File crates/platform/media.ps1 presentation $Op"
  $process.StartInfo.UseShellExecute=$false
  $process.StartInfo.CreateNoWindow=$true
  $process.StartInfo.RedirectStandardOutput=$true
  $process.StartInfo.RedirectStandardError=$true
  $null=$process.Start()
  $result=$process.StandardOutput.ReadToEnd()
  $errors=$process.StandardError.ReadToEnd()
  $process.WaitForExit()
  if($Expected -and $process.ExitCode -ne 0){throw "$Op failed $errors"}
  if(!$Expected -and ($process.ExitCode -eq 0 -or $errors -notmatch 'focus')){throw 'Focus rejection not verified'}
  if($Expected){$null=ConvertFrom-Json -InputObject $result}
  Write-Output "PowerPoint action=$Op expectedSuccess=$Expected exit=$($process.ExitCode)"
}
$ppt=$null
$deck=$null
$form=$null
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
  $deck.SlideShowSettings.ShowType=1
  $deck.Windows.Item(1).Activate()
  $ppt.Activate()
  Start-Sleep -Milliseconds 1400
  for($attempt=0;$attempt -lt 4;$attempt++){
    $null=[BridgeTestFocus]::SetForegroundWindow([IntPtr]$ppt.HWND)
    Start-Sleep -Milliseconds 250
    if([BridgeTestFocus]::GetForegroundWindow().ToInt64() -eq $ppt.HWND){break}
  }
  Write-Output "Test application handle=$($ppt.HWND) document handle=$($deck.Windows.Item(1).HWND) active handle=$([BridgeTestFocus]::GetForegroundWindow())"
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
  $null=[BridgeTestFocus]::SetForegroundWindow([IntPtr]$showHandle)
  Start-Sleep -Milliseconds 400
  if ($window.View.CurrentShowPosition -ne 1){throw 'initial slide'}
  Invoke-BridgeSlideTest next $true
  if ($window.View.CurrentShowPosition -ne 2){throw 'next'}
  Invoke-BridgeSlideTest previous $true
  if ($window.View.CurrentShowPosition -ne 1){throw 'previous'}
  $form=New-Object Windows.Forms.Form
  $form.Text='Bridge - temporary text field'
  $box=New-Object Windows.Forms.TextBox
  $form.Controls.Add($box)
  $form.Show()
  $form.Activate()
  $null=$box.Focus()
  [Windows.Forms.Application]::DoEvents()
  if ([BridgeTestFocus]::GetForegroundWindow() -ne $form.Handle){throw 'test focus unavailable'}
  Invoke-BridgeSlideTest next $false
  if ($box.Text -ne '' -or $window.View.CurrentShowPosition -ne 1){throw 'background action'}
  $form.Close()
  $null=[BridgeTestFocus]::SetForegroundWindow([IntPtr]$showHandle)
  Invoke-BridgeSlideTest exit $true
  if($ppt.SlideShowWindows.Count -ne 0){throw 'show still active'}
  Write-Output 'Verified actual slide indexes 1 to 2 to 1, focus rejection, exit.'
  if ($skippedStart){throw 'Start failed, foreground was unavailable'}
} finally {
  if($null -ne $form){$form.Dispose()}
  if($null -ne $deck){$deck.Saved=-1;$deck.Close()}
  if($null -ne $ppt -and $ppt.Presentations.Count -eq 0){$ppt.Quit()}
}
