param([ValidateSet('media')]$Mode,[string]$Operation,[string]$ExpectedPlayer)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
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
function Get-BridgeTitle {
  try {
    $propsType=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
    return (Wait-BridgeOperation ($player.TryGetMediaPropertiesAsync()) $propsType).Title
  } catch { return $null }
}
function Get-BridgePlayerKey([string]$Title){
  $hash=[Security.Cryptography.SHA256]::Create()
  try {
    $bytes=[Text.Encoding]::UTF8.GetBytes($player.SourceAppUserModelId+"|"+$Title)
    return [BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-','').ToLowerInvariant()
  }finally{$hash.Dispose()}
}
if ($ExpectedPlayer -and (Get-BridgePlayerKey (Get-BridgeTitle)) -ne $ExpectedPlayer){throw 'no player'}
$timeline=$player.GetTimelineProperties()
$controls=$player.GetPlaybackInfo().Controls
if ($Operation -in @('forward','rewind') -and !$controls.IsPlaybackPositionEnabled){throw 'unsupported'}
if ($Operation -eq 'next' -and !$controls.IsNextEnabled){throw 'unsupported'}
if ($Operation -eq 'previous' -and !$controls.IsPreviousEnabled){throw 'unsupported'}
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
$title=Get-BridgeTitle
@{player=(Get-BridgePlayerKey $title);name=$player.SourceAppUserModelId;state=$info.PlaybackStatus.ToString();title=$title;canSeek=$info.Controls.IsPlaybackPositionEnabled;canNext=$info.Controls.IsNextEnabled;canPrevious=$info.Controls.IsPreviousEnabled;canToggle=$info.Controls.IsPlayPauseToggleEnabled;position=$timeline.Position.TotalSeconds;duration=$timeline.EndTime.TotalSeconds} | ConvertTo-Json -Compress
