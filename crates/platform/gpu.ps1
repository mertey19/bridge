$ErrorActionPreference='Stop'
try {
  $engines=Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage
  $loads=@{}
  foreach($counter in $engines) {
    if ($counter.Name -match 'luid_(.+)_engtype_' -and $null -ne $counter.UtilizationPercentage) {
      $loads[$Matches[1]] += [double]$counter.UtilizationPercentage
    }
  }
  if($loads.Count -eq 0){exit 3}
  $peak=($loads.Values | Measure-Object -Maximum).Maximum
  [Console]::WriteLine([Math]::Min([double]100,[double]$peak).ToString([Globalization.CultureInfo]::InvariantCulture))
} catch {
  if($_.Exception.Message -match 'denied|reddedildi|0x80041003|0x80070005'){exit 2}
  exit 3
}
