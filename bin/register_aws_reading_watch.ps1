[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^/')]
    [string]$ProjectPath,
    [string]$Distribution = 'Ubuntu',
    [ValidateRange(0, 23)]
    [int]$Hour = 9,
    [ValidateRange(0, 59)]
    [int]$Minute = 0
)

$ErrorActionPreference = 'Stop'
$taskName = 'my-agent AWS Reading Watch'
$userId = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
& $wsl -d $Distribution --cd $ProjectPath -- test -r bin/aws_reading_watch.py
if ($LASTEXITCODE -ne 0) {
    throw 'WSL 프로젝트 경로에서 AWS 검사 스크립트를 읽을 수 없습니다.'
}

$command = @'
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$distribution = '__DISTRIBUTION__'
$project = '__PROJECT__'
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
$logDir = Join-Path $env:LOCALAPPDATA 'my-agent\aws-reading-watch'
$log = Join-Path $logDir 'last-run.txt'
$alertLog = Join-Path $logDir 'last-alert.txt'
$exitCode = 2

try {
    New-Item -Path $logDir -ItemType Directory -Force | Out-Null
    $windowsState = (Join-Path $logDir 'source-state.json').Replace('\', '/')
    $wslState = & $wsl -d $distribution -- wslpath -u $windowsState
    if ($LASTEXITCODE -ne 0 -or -not $wslState) {
        throw 'WSL에서 원문 변경 기록 경로를 열 수 없습니다.'
    }

    $ErrorActionPreference = 'Continue'
    $lines = & $wsl -d $distribution --cd $project -- python3 -X utf8 bin/aws_reading_watch.py --state $wslState 2>&1
    $exitCode = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    $message = (($lines | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine).Trim()
    if (-not $message) {
        $exitCode = 2
        $message = 'AWS 검사 스크립트가 결과를 반환하지 않았습니다.'
    }
} catch {
    $exitCode = 2
    $message = "AWS 번역 자료 검사를 실행할 수 없습니다. $($_.Exception.Message)"
}

$report = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') (exit $exitCode)" + [Environment]::NewLine + $message
try {
    Set-Content -LiteralPath $log -Value $report -Encoding UTF8
    if ($exitCode -ne 0) {
        Set-Content -LiteralPath $alertLog -Value $report -Encoding UTF8
    }
} catch {
    $exitCode = 2
    $message += [Environment]::NewLine + "검사 기록을 저장할 수 없습니다. $($_.Exception.Message)"
}

if ($exitCode -ne 0) {
    $display = ($message -split '\r?\n' | Where-Object { $_ -and $_ -notmatch '^https://' }) -join [Environment]::NewLine
    $display += [Environment]::NewLine + [Environment]::NewLine + "자세한 기록 $alertLog"
    $shell = New-Object -ComObject WScript.Shell
    $null = $shell.Popup($display, 55, 'AWS 번역 자료 점검', 0x40030)
}
exit $exitCode
'@

$command = $command.Replace('__DISTRIBUTION__', $Distribution.Replace("'", "''"))
$command = $command.Replace('__PROJECT__', $ProjectPath.Replace("'", "''"))
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $powerShell -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded"
$at = (Get-Date).Date.AddHours($Hour).AddMinutes($Minute)
$trigger = New-ScheduledTaskTrigger -Daily -At $at
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 6)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'AWS 번역 자료 원문을 매일 확인하고 오류를 Windows 팝업으로 알립니다.' -Force | Out-Null
Get-ScheduledTaskInfo -TaskName $taskName | Select-Object TaskName, NextRunTime
