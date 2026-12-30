$ErrorActionPreference='Stop'
try {
  $engines=Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage
  $utilizationByEngine=@{}
  foreach($counter in $engines) {
    if ($counter.Name -match 'luid_(.+)_engtype_' -and $null -ne $counter.UtilizationPercentage) {
      $utilizationByEngine[$Matches[1]] += [double]$counter.UtilizationPercentage
    }
  }
  if($utilizationByEngine.Count -eq 0){exit 3}
  $peakUtilization=($utilizationByEngine.Values | Measure-Object -Maximum).Maximum
  [Console]::WriteLine([Math]::Min([double]100,[double]$peakUtilization).ToString([Globalization.CultureInfo]::InvariantCulture))
} catch {
  if($_.Exception.Message -match 'denied|reddedildi|0x80041003|0x80070005'){exit 2}
  exit 3
}
