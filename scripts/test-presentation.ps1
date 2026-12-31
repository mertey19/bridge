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
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,IntPtr cls,IntPtr title);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr window,System.Text.StringBuilder text,int size);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
}'
function Set-BridgeTestFocus {
  param([IntPtr]$Handle,[string]$Label)
  if ($Handle -eq [IntPtr]::Zero) {throw "No test window for $Label"}
  [uint32]$targetProcessId=0
  $null=[BridgeTestFocus]::GetWindowThreadProcessId($Handle,[ref]$targetProcessId)
  if ($targetProcessId -ne $PID -and $targetProcessId -ne $powerPointProcessId -and $targetProcessId -ne $editor.Id){throw 'Unexpected test target'}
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
  Write-Output "Foreground other window for $Label, class=$class, PowerPoint=$($currentOwner -eq $powerPointProcessId)"
}
function Invoke-BridgeSlideTest {
  param([string]$Operation,[bool]$expectSuccess)
  if ($expectSuccess -and $Operation -ne 'start') {
    Set-BridgeTestFocus $showHandle "before $Operation"
    if ([BridgeTestFocus]::GetForegroundWindow() -ne $showHandle){throw 'Slideshow needs foreground'}
  }
  $transport.StandardInput.WriteLine($Operation)
  $read=$transport.StandardOutput.ReadLineAsync()
  if (!$read.Wait(14000) -or !$read.Result){throw "No TLS response to $Operation"}
  $reply=ConvertFrom-Json -InputObject $read.Result
  if(!$expectSuccess -and $reply.error -ne 'FOCUS'){throw "Expected FOCUS, received $($reply.error)"}
  if($expectSuccess){
    if ($reply.error -or !$reply.replayRejected){throw "Command $Operation failed: $($reply.error)"}
    if ($Operation -eq 'laser') {
      if (!$reply.pointed -or [BridgeTestFocus]::GetForegroundWindow() -ne $showHandle){throw 'Laser stole focus or failed to render'}
      Write-Output 'Laser shown without focus change'
      return
    }
    if ($Operation -eq 'preview') {
      if (!$reply.image -or !$reply.next -or $reply.notes -notmatch 'Private note 1'){throw 'Missing preview or speaker notes'}
      foreach($encoded in @($reply.image,$reply.next)){
        $jpeg=[Convert]::FromBase64String($encoded)
        if ($jpeg.Length -gt 79000 -or $jpeg[0] -ne 255 -or $jpeg[1] -ne 216){throw 'Invalid slide thumbnail'}
      }
    }
    if ($reply.name -ne $deck.Name){throw 'Wrong presentation target'}
    if ($Operation -ne 'exit' -and $reply.slide -ne $powerPoint.SlideShowWindows.Item(1).View.CurrentShowPosition) {throw 'Wrong position'}
    if ($Operation -eq 'exit' -and $reply.running){throw 'Unexpected running state'}
  }
  Write-Output "PowerPoint over TLS: action=$Operation slide=$($reply.slide) black=$($reply.black) replayRejected=$($reply.replayRejected) error=$($reply.error)"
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
$powerPoint=$null
$deck=$null
$editor=$null
try {
  $powerPoint=New-Object -ComObject PowerPoint.Application
  if ($powerPoint.Presentations.Count -ne 0){throw 'Existing presentations left untouched'}
  $powerPoint.Visible=-1
  $deck=$powerPoint.Presentations.Add(-1)
  foreach($slideNumber in 1..3) {
    $slide=$deck.Slides.Add($slideNumber,12)
    $title=$slide.Shapes.AddTextbox(1,96,120,580,100)
    $title.TextFrame.TextRange.Text="Bridge - acceptance test $slideNumber"
    $title.TextFrame.TextRange.Font.Size=32
    $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text="Private note $slideNumber"
  }
  $powerPointProcessId=(Get-Process -Name POWERPNT).Id
  $deck.SlideShowSettings.ShowType=1
  $deck.SlideShowSettings.ShowPresenterView=0
  $deck.Windows.Item(1).Activate()
  $powerPoint.Activate()
  Start-Sleep -Milliseconds 1400
  Set-BridgeTestFocus ([IntPtr]$powerPoint.HWND) 'PowerPoint'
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
  if([BridgeTestFocus]::GetForegroundWindow().ToInt64() -ne $powerPoint.HWND){
    Write-Output 'Start not verified. Launching controlled slide show directly for remaining checks.'
    $null=$deck.SlideShowSettings.Run()
    $skippedStart=$true
  }else{Invoke-BridgeSlideTest start $true}
  $window=$powerPoint.SlideShowWindows.Item(1)
  Start-Sleep -Milliseconds 400
  $showHandle=[IntPtr]::Zero
  $windowHandle=[IntPtr]::Zero
  $powerPointProcessId=(Get-Process -Name POWERPNT).Id
  [uint32]$owner=0
  for($windowIndex=0;$windowIndex -lt 3000;$windowIndex++){
    $windowHandle=[BridgeTestFocus]::FindWindowEx([IntPtr]::Zero,$windowHandle,[IntPtr]::Zero,[IntPtr]::Zero)
    if($windowHandle -eq [IntPtr]::Zero){break}
    $null=[BridgeTestFocus]::GetWindowThreadProcessId($windowHandle,[ref]$owner)
    if($owner -ne $powerPointProcessId -or ![BridgeTestFocus]::IsWindowVisible($windowHandle)){continue}
    $class=New-Object Text.StringBuilder 128
    $null=[BridgeTestFocus]::GetClassName($windowHandle,$class,128)
    Write-Output "PowerPoint test class=$class handle=$windowHandle"
    if($class.ToString() -eq 'screenClass'){$showHandle=$windowHandle}
  }
  if($showHandle -eq [IntPtr]::Zero){throw 'No PowerPoint slide window found'}
  $window.Activate()
  Start-Sleep -Milliseconds 400
  Set-BridgeTestFocus $showHandle 'slide show'
  if ($window.View.CurrentShowPosition -ne 1){throw 'initial slide'}
  Invoke-BridgeSlideTest preview $true
  Invoke-BridgeSlideTest laser $true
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
  Invoke-BridgeSlideTest laser $false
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
  if($powerPoint.SlideShowWindows.Count -ne 0){throw 'show still active'}
  Write-Output 'Verified actual slide indexes 1 to 2 to 1, focus rejection, exit.'
  if ($skippedStart){throw 'Start failed, foreground was unavailable'}
} finally {
  if (!$transport.HasExited){
    $transport.StandardInput.Close()
    $null=$transport.WaitForExit(4000)
  }
  if($null -ne $editor -and !$editor.HasExited){$editor.StandardInput.Close()}
  if($null -ne $deck){$deck.Saved=-1;$deck.Close()}
  if($null -ne $powerPoint -and $powerPoint.Presentations.Count -eq 0){$powerPoint.Quit()}
}
