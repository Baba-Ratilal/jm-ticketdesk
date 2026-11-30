# Registers the Tasks overview email: 8:00 AM and 4:00 PM, as SYSTEM.
# A separate schedule from the ticket/issue digest (9 AM / 2 PM / 4 PM, "TicketDesk digest") —
# this one is the Tasks "your day" summary (open / overdue / stuck / due today / done, and
# your team if you manage people).
# Run in an ELEVATED PowerShell after the MS_* lines in .env.local are filled in and emails
# are saved on the Users page:
#   cd <app folder>;  .\deploy\install-overview-task.ps1
# Test first (sends nothing):  node --env-file=.env.local scripts\send-overview.js --dry

$ErrorActionPreference = "Stop"
$appDir = (Resolve-Path "$PSScriptRoot\..").Path
$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Test-Path "$appDir\.env.local")) { throw "Create .env.local first." }
New-Item -ItemType Directory -Force "$appDir\logs" | Out-Null

$cmd = "/c cd /d `"$appDir`" && `"$node`" --env-file=.env.local scripts\send-overview.js >> logs\overview.log 2>&1"
$action   = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $cmd -WorkingDirectory $appDir
$triggers = @("8:00AM", "4:00PM") | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ }
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 15)

Register-ScheduledTask -TaskName "TicketDesk overview" -Action $action -Trigger $triggers -Settings $settings `
    -User "SYSTEM" -RunLevel Highest -Force | Out-Null
Write-Host "Registered: 'TicketDesk overview', daily at 8:00 AM and 4:00 PM. Log: $appDir\logs\overview.log"
Write-Host "Send one now to try:  Start-ScheduledTask -TaskName 'TicketDesk overview'"
