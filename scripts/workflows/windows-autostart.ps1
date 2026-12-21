<#
.SYNOPSIS
  Manage current-user Windows Task Scheduler autostart for KidsGuard device bridges.

.DESCRIPTION
  Installs, inspects, starts, stops, or removes a non-elevated current-user Scheduled Task
  running KidsGuard's Windows or ADB bridge in --watch mode with daily rotating UTF-8 logs
  in .local-logs/ and automatic pruning of logs older than 14 days.
  Never requires Administrator privileges and never embeds device tokens into Task Scheduler XML.
#>
[CmdletBinding()]
param(
  [ValidateSet('install', 'status', 'start', 'stop', 'uninstall')]
  [string]$Action = 'status',

  [ValidateSet('windows', 'adb')]
  [string]$Bridge = 'windows',

  [string]$TaskName = '',

  [int]$IntervalSeconds = 300,

  [int]$SampleSeconds = 15,

  [string]$ApiUrl = 'http://127.0.0.1:3000',

  [string]$TokenFile = '',

  [string]$Connect = '',

  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Format-PsSingleQuoted {
  param([Parameter(Mandatory = $true)][string]$Value)
  return "'" + $Value.Replace("'", "''") + "'"
}

function Test-HasControlOrNull {
  param([string]$Value)
  if ($null -eq $Value) { return $false }
  return ($Value -match '[\x00-\x1F\x7F]')
}

function Assert-ValidTaskName {
  param([string]$Name)
  if ([string]::IsNullOrWhiteSpace($Name) -or ($Name -notmatch '^[A-Za-z0-9._-]{1,80}$')) {
    throw "Invalid -TaskName '$Name'. Use 1..80 alphanumeric, dot, underscore, or hyphen characters."
  }
}

function Assert-ValidApiUrl {
  param([string]$Url)
  if ([string]::IsNullOrWhiteSpace($Url) -or (Test-HasControlOrNull $Url) -or ($Url -match '\s')) {
    throw "Invalid -ApiUrl '$Url'. Must be a valid http:// or https:// URL without whitespace."
  }
  $uri = $null
  if (-not [System.Uri]::TryCreate($Url.Trim(), [System.UriKind]::Absolute, [ref]$uri)) {
    throw "Invalid -ApiUrl '$Url'. Must be an absolute http:// or https:// URL."
  }
  if ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https') {
    throw "Invalid -ApiUrl '$Url'. Only http:// and https:// schemes are allowed."
  }
  return $Url.Trim().TrimEnd('/')
}

function Assert-ValidAdbConnect {
  param([string]$Target)
  if ([string]::IsNullOrWhiteSpace($Target)) { return '' }
  $trimmed = $Target.Trim()
  if ((Test-HasControlOrNull $trimmed) -or ($trimmed -match '\s') -or $trimmed.StartsWith('-')) {
    throw "Invalid -Connect '$Target'. Expected host:port (for example 192.168.1.42:5555)."
  }

  $hostPart = ''
  $portPart = ''
  if ($trimmed.StartsWith('[')) {
    if ($trimmed -notmatch '^\[([^\]]+)\]:([1-9]\d{0,4})$') {
      throw "Invalid IPv6 -Connect '$Target'. Expected [host]:port."
    }
    $hostPart = $Matches[1]
    $portPart = $Matches[2]
    $ipObj = $null
    if (-not [System.Net.IPAddress]::TryParse($hostPart, [ref]$ipObj) -or $ipObj.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetworkV6) {
      throw "Invalid IPv6 address in -Connect '$Target'."
    }
  } else {
    if ($trimmed -notmatch '^([^:]+):([1-9]\d{0,4})$') {
      throw "Invalid -Connect '$Target'. Expected host:port (for example 192.168.1.42:5555)."
    }
    $hostPart = $Matches[1]
    $portPart = $Matches[2]
    if ($hostPart.Length -gt 253) {
      throw "Hostname too long in -Connect '$Target'."
    }
    $ipObj = $null
    $isIpv4 = [System.Net.IPAddress]::TryParse($hostPart, [ref]$ipObj) -and ($ipObj.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork)
    $isHostname = ($hostPart -match '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$')
    if (-not $isIpv4 -and -not $isHostname) {
      throw "Invalid host in -Connect '$Target'."
    }
  }

  $portNum = [int]$portPart
  if ($portNum -lt 1 -or $portNum -gt 65535) {
    throw "Port out of range in -Connect '$Target' (must be 1..65535)."
  }

  if ($trimmed.StartsWith('[')) {
    return "[$hostPart]:$portNum"
  }
  return "${hostPart}:${portNum}"
}

function Resolve-FullPathSafe {
  param(
    [string]$RawPath,
    [string]$BaseDir
  )
  if ([string]::IsNullOrWhiteSpace($RawPath) -or (Test-HasControlOrNull $RawPath)) {
    throw 'Path parameter cannot be empty or contain control characters.'
  }
  if ([System.IO.Path]::IsPathRooted($RawPath)) {
    return [System.IO.Path]::GetFullPath($RawPath)
  }
  return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $RawPath))
}

function Find-NodeExecutable {
  $cmd = Get-Command -Name 'node.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cmd) {
    $cmd = Get-Command -Name 'node' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $cmd -or -not (Test-Path -LiteralPath $cmd.Source)) {
    throw 'Node.js (node.exe) was not found in PATH. Install Node.js 22+ before registering autostart.'
  }
  return $cmd.Source
}

function Build-LauncherContent {
  param(
    [string]$NodeExe,
    [string]$BridgeScript,
    [string]$ServerDir,
    [string]$LogsDir,
    [string]$BridgeKind,
    [string]$NormalizedApiUrl,
    [string]$ResolvedTokenFile,
    [int]$WatchInterval,
    [int]$SampleInterval,
    [string]$ValidatedConnect
  )

  $argLiterals = @(
    (Format-PsSingleQuoted $BridgeScript),
    "'--watch'",
    (Format-PsSingleQuoted ([string]$WatchInterval)),
    "'--api'",
    (Format-PsSingleQuoted $NormalizedApiUrl),
    "'--token-file'",
    (Format-PsSingleQuoted $ResolvedTokenFile)
  )

  if ($BridgeKind -eq 'windows') {
    $argLiterals += @("'--sample'", (Format-PsSingleQuoted ([string]$SampleInterval)))
  }
  if ($BridgeKind -eq 'adb' -and -not [string]::IsNullOrWhiteSpace($ValidatedConnect)) {
    $argLiterals += @("'--connect'", (Format-PsSingleQuoted $ValidatedConnect))
  }

  $argsBlock = ($argLiterals -join ",`r`n  ")

  $lines = @(
    '# Auto-generated by scripts/workflows/windows-autostart.ps1 — do not embed secrets here.',
    'Set-StrictMode -Version Latest',
    '$ErrorActionPreference = ''Continue''',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    ('$NodeExe = ' + (Format-PsSingleQuoted $NodeExe)),
    ('$ServerDir = ' + (Format-PsSingleQuoted $ServerDir)),
    ('$LogsDir = ' + (Format-PsSingleQuoted $LogsDir)),
    ('$BridgeKind = ' + (Format-PsSingleQuoted $BridgeKind)),
    '$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)',
    '',
    'if (-not (Test-Path -LiteralPath $LogsDir)) {',
    '  [void](New-Item -ItemType Directory -Path $LogsDir -Force)',
    '}',
    '',
    'function Invoke-PruneOldLogs {',
    '  $cutoff = (Get-Date).AddDays(-14)',
    '  Get-ChildItem -LiteralPath $LogsDir -Filter ("$BridgeKind-*.log") -File -ErrorAction SilentlyContinue |',
    '    Where-Object { $_.LastWriteTime -lt $cutoff } |',
    '    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }',
    '}',
    '',
    '$currentDate = Get-Date -Format ''yyyy-MM-dd''',
    '$logFile = Join-Path $LogsDir ("$BridgeKind-$currentDate.log")',
    'Invoke-PruneOldLogs',
    '',
    '$startStamp = (Get-Date).ToString(''o'')',
    '[System.IO.File]::AppendAllText($logFile, "[$startStamp] Starting KidsGuard $BridgeKind bridge...`r`n", $Utf8NoBom)',
    '',
    '$nodeArgs = @(',
    "  $argsBlock",
    ')',
    '',
    'Set-Location -LiteralPath $ServerDir',
    '& $NodeExe @nodeArgs 2>&1 | ForEach-Object {',
    '  $today = Get-Date -Format ''yyyy-MM-dd''',
    '  if ($today -ne $currentDate) {',
    '    $currentDate = $today',
    '    $logFile = Join-Path $LogsDir ("$BridgeKind-$currentDate.log")',
    '    Invoke-PruneOldLogs',
    '  }',
    '  $line = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() } else { [string]$_ }',
    '  $ts = (Get-Date).ToString(''o'')',
    '  [System.IO.File]::AppendAllText($logFile, "[$ts] $line`r`n", $Utf8NoBom)',
    '}',
    '',
    '$exitCode = if ($null -ne $LASTEXITCODE) { [int]$LASTEXITCODE } else { 0 }',
    '$endStamp = (Get-Date).ToString(''o'')',
    '[System.IO.File]::AppendAllText($logFile, "[$endStamp] KidsGuard $BridgeKind bridge exited with code $exitCode`r`n", $Utf8NoBom)',
    'exit $exitCode'
  )

  return ($lines -join "`r`n") + "`r`n"
}

# ── Resolve & validate parameters ────────────────────────────────────────────
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir '..\..'))
$ServerDir = Join-Path $RepoRoot 'server'
$LogsDir = Join-Path $RepoRoot '.local-logs'

if ([string]::IsNullOrWhiteSpace($TaskName)) {
  $TaskName = if ($Bridge -eq 'windows') { 'KidsGuard-WindowsBridge' } else { 'KidsGuard-AdbBridge' }
}
Assert-ValidTaskName -Name $TaskName

if ($IntervalSeconds -lt 30 -or $IntervalSeconds -gt 86400) {
  throw "-IntervalSeconds must be between 30 and 86400 (got $IntervalSeconds)."
}
if ($SampleSeconds -lt 5 -or $SampleSeconds -gt 60) {
  throw "-SampleSeconds must be between 5 and 60 (got $SampleSeconds)."
}

$NormalizedApiUrl = Assert-ValidApiUrl -Url $ApiUrl

if (-not [string]::IsNullOrWhiteSpace($Connect) -and $Bridge -ne 'adb') {
  throw '-Connect is only valid when -Bridge adb is selected.'
}
$ValidatedConnect = Assert-ValidAdbConnect -Target $Connect

$DefaultTokenName = if ($Bridge -eq 'windows') { '.local-windows-token.json' } else { '.local-agent-token.json' }
$ResolvedTokenFile = if ([string]::IsNullOrWhiteSpace($TokenFile)) {
  Join-Path $RepoRoot $DefaultTokenName
} else {
  Resolve-FullPathSafe -RawPath $TokenFile -BaseDir $RepoRoot
}

$BridgeScriptName = if ($Bridge -eq 'windows') { 'windows-bridge.js' } else { 'adb-bridge.js' }
$BridgeScriptPath = Join-Path $ServerDir (Join-Path 'src\scripts' $BridgeScriptName)
$LauncherPath = Join-Path $LogsDir ("run-$TaskName.ps1")
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $PowerShellExe)) {
  $PowerShellExe = 'powershell.exe'
}

switch ($Action) {
  'install' {
    $NodeExe = Find-NodeExecutable
    if (-not (Test-Path -LiteralPath $BridgeScriptPath)) {
      throw "Bridge script not found: $BridgeScriptPath"
    }

    $tokenExists = Test-Path -LiteralPath $ResolvedTokenFile
    if (-not $tokenExists) {
      $syncCmd = if ($Bridge -eq 'windows') { 'windows:sync' } else { 'adb:sync' }
      Write-Warning "Token file not found at '$ResolvedTokenFile'. Pair this device first: Set-Location server; npm run $syncCmd -- --pair-code XXXX-XXXX"
    }

    $taskArg = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$LauncherPath`""

    if ($DryRun) {
      Write-Output '[Dry-Run] KidsGuard Windows Task Scheduler install preview (no changes written):'
      Write-Output "  TaskName        : $TaskName"
      Write-Output "  Bridge          : $Bridge ($BridgeScriptPath)"
      Write-Output "  NodeExe         : $NodeExe"
      Write-Output "  ApiUrl          : $NormalizedApiUrl"
      Write-Output "  TokenFile       : $ResolvedTokenFile (paired=$tokenExists)"
      Write-Output "  IntervalSeconds : $IntervalSeconds"
      if ($Bridge -eq 'windows') {
        Write-Output "  SampleSeconds   : $SampleSeconds"
      }
      if (-not [string]::IsNullOrWhiteSpace($ValidatedConnect)) {
        Write-Output "  Connect         : $ValidatedConnect"
      }
      Write-Output "  LauncherPath    : $LauncherPath"
      Write-Output "  LogPattern      : $(Join-Path $LogsDir "$Bridge-YYYY-MM-DD.log") (14-day retention)"
      Write-Output "  Trigger         : AtLogOn (User=$($env:USERNAME))"
      Write-Output "  Principal       : $($env:USERNAME) (Interactive, Limited / non-admin)"
      Write-Output "  Execute         : $PowerShellExe $taskArg"
      exit 0
    }

    if (-not (Test-Path -LiteralPath $LogsDir)) {
      [void](New-Item -ItemType Directory -Path $LogsDir -Force)
    }

    $launcherCode = Build-LauncherContent `
      -NodeExe $NodeExe `
      -BridgeScript $BridgeScriptPath `
      -ServerDir $ServerDir `
      -LogsDir $LogsDir `
      -BridgeKind $Bridge `
      -NormalizedApiUrl $NormalizedApiUrl `
      -ResolvedTokenFile $ResolvedTokenFile `
      -WatchInterval $IntervalSeconds `
      -SampleInterval $SampleSeconds `
      -ValidatedConnect $ValidatedConnect

    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($LauncherPath, $launcherCode, $utf8NoBom)

    $taskAction = New-ScheduledTaskAction -Execute $PowerShellExe -Argument $taskArg -WorkingDirectory $ServerDir
    $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $taskPrincipal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
    $taskSettings = New-ScheduledTaskSettingsSet `
      -AllowStartIfOnBatteries `
      -DontStopIfGoingOnBatteries `
      -StartWhenAvailable `
      -MultipleInstances IgnoreNew `
      -ExecutionTimeLimit ([TimeSpan]::Zero) `
      -RestartCount 3 `
      -RestartInterval (New-TimeSpan -Minutes 1)

    $description = "KidsGuard $Bridge bridge background sync (--watch ${IntervalSeconds}s, logs in .local-logs/)."
    [void](Register-ScheduledTask `
      -TaskName $TaskName `
      -Action $taskAction `
      -Trigger $taskTrigger `
      -Principal $taskPrincipal `
      -Settings $taskSettings `
      -Description $description `
      -Force)

    Write-Output "Installed scheduled task '$TaskName' for current user '$($env:USERNAME)' (non-admin)."
    Write-Output "  Launcher : $LauncherPath"
    Write-Output "  Logs     : $(Join-Path $LogsDir "$Bridge-YYYY-MM-DD.log")"
    Write-Output "  Start now: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/workflows/windows-autostart.ps1 -Action start -Bridge $Bridge -TaskName $TaskName"
  }

  'status' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $tokenExists = Test-Path -LiteralPath $ResolvedTokenFile
    $launcherExists = Test-Path -LiteralPath $LauncherPath
    $latestLog = $null
    if (Test-Path -LiteralPath $LogsDir) {
      $latestLog = Get-ChildItem -LiteralPath $LogsDir -Filter ("$Bridge-*.log") -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    }

    Write-Output "=== KidsGuard Windows Autostart Status ($TaskName) ==="
    if (-not $task) {
      Write-Output '  Installed    : No'
      Write-Output "  Bridge       : $Bridge"
      Write-Output "  TokenFile    : $ResolvedTokenFile (exists=$tokenExists)"
      Write-Output "  Launcher     : $LauncherPath (exists=$launcherExists)"
      Write-Output "  LatestLog    : $(if ($latestLog) { $latestLog.FullName } else { 'none' })"
      exit 0
    }

    $info = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
    Write-Output '  Installed    : Yes'
    Write-Output "  State        : $($task.State)"
    Write-Output "  Principal    : $($task.Principal.UserId) ($($task.Principal.LogonType), $($task.Principal.RunLevel))"
    if ($info) {
      Write-Output "  LastRunTime  : $($info.LastRunTime)"
      Write-Output "  LastResult   : $($info.LastTaskResult)"
      Write-Output "  NextRunTime  : $($info.NextRunTime)"
    }
    Write-Output "  TokenFile    : $ResolvedTokenFile (exists=$tokenExists)"
    Write-Output "  Launcher     : $LauncherPath (exists=$launcherExists)"
    Write-Output "  LatestLog    : $(if ($latestLog) { $latestLog.FullName } else { 'none' })"
  }

  'start' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) {
      throw "Scheduled task '$TaskName' is not installed. Run with -Action install first."
    }
    if ($DryRun) {
      Write-Output "[Dry-Run] Would start scheduled task '$TaskName'."
      exit 0
    }
    Start-ScheduledTask -TaskName $TaskName
    Write-Output "Started scheduled task '$TaskName'."
  }

  'stop' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) {
      throw "Scheduled task '$TaskName' is not installed."
    }
    if ($DryRun) {
      Write-Output "[Dry-Run] Would stop scheduled task '$TaskName'."
      exit 0
    }
    Stop-ScheduledTask -TaskName $TaskName
    Write-Output "Stopped scheduled task '$TaskName'."
  }

  'uninstall' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $launcherExists = Test-Path -LiteralPath $LauncherPath
    if ($DryRun) {
      Write-Output "[Dry-Run] Would unregister task '$TaskName' (exists=$($null -ne $task)) and remove launcher '$LauncherPath' (exists=$launcherExists)."
      exit 0
    }
    if ($task) {
      if ($task.State -eq 'Running') {
        try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
      }
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
      Write-Output "Unregistered scheduled task '$TaskName'."
    } else {
      Write-Output "Scheduled task '$TaskName' was not registered."
    }
    if ($launcherExists) {
      Remove-Item -LiteralPath $LauncherPath -Force
      Write-Output "Removed launcher script '$LauncherPath'."
    }
  }
}
