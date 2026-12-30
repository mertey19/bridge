param([ValidateSet('media','presentation')]$Mode,[string]$Operation)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
if ($Mode -eq 'presentation') {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class BridgeForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int size);
  public static bool Matches(uint expected, string cls) {
    IntPtr h=GetForegroundWindow();
    uint pid;
    GetWindowThreadProcessId(h,out pid);
    var text=new StringBuilder(128);
    return expected==pid && GetClassName(h,text,text.Capacity)>0 && String.Equals(cls,text.ToString(),StringComparison.OrdinalIgnoreCase);
  }
}
'@
  $processes=@(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue)
  if ($processes.Count -ne 1){throw 'window'}
  $owner=$processes[0].Id
  $app=[Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
  if ($Operation -eq 'start'){
    if ($app.Presentations.Count -ne 1 -or $app.SlideShowWindows.Count -gt 0 -or ![BridgeForeground]::Matches($owner,'PPTFrameClass')) {throw 'focus'}
    $window=$app.ActivePresentation.SlideShowSettings.Run()
  } else {
    if ($app.SlideShowWindows.Count -ne 1) {throw 'window'}
    $window=$app.SlideShowWindows.Item(1)
    if (![BridgeForeground]::Matches($owner,'screenClass')){throw 'focus'}
  }
  $name=$window.Presentation.Name
  switch ($Operation){
    'next' {$window.View.Next()}
    'previous' {$window.View.Previous()}
    'black' {$window.View.State=3}
    'exit' {$window.View.Exit()}
    'start' {}
    default {throw 'unsupported'}
  }
  @{name=$name} | ConvertTo-Json -Compress
  exit
}
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$type=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
function Wait-BridgeOperation($OperationObject,$ResultType){
  $method=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
  $task=$method.MakeGenericMethod($ResultType).Invoke($null,@($OperationObject))
  return $task.GetAwaiter().GetResult()
}
$manager=Wait-BridgeOperation ($type::RequestAsync()) $type
$player=$manager.GetCurrentSession()
if (!$player) {throw 'no player'}
$timeline=$player.GetTimelineProperties()
$op=switch($Operation){
  'toggle' {$player.TryTogglePlayPauseAsync()}
  'next' {$player.TrySkipNextAsync()}
  'previous' {$player.TrySkipPreviousAsync()}
  'status' {$null}
  'forward' {$player.TryChangePlaybackPositionAsync([long][Math]::Min($timeline.EndTime.Ticks,$timeline.Position.Ticks+100000000L))}
  'rewind' {$player.TryChangePlaybackPositionAsync([long][Math]::Max($timeline.StartTime.Ticks,$timeline.Position.Ticks-100000000L))}
  default {throw 'unsupported'}
}
if ($Operation -ne 'status' -and !(Wait-BridgeOperation $op ([bool]))) {throw 'player refused'}
$timeline=$player.GetTimelineProperties()
$info=$player.GetPlaybackInfo()
$title=$null
try{
  $propsType=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
  $title=(Wait-BridgeOperation ($player.TryGetMediaPropertiesAsync()) $propsType).Title
}catch{}
@{name=$player.SourceAppUserModelId;state=$info.PlaybackStatus.ToString();title=$title;canSeek=$info.Controls.IsPlaybackPositionEnabled;position=$timeline.Position.TotalSeconds;duration=$timeline.EndTime.TotalSeconds} | ConvertTo-Json -Compress
