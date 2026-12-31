<#
.SYNOPSIS
  Locks down the shared hub folder so the app, the settings and the ticket snapshot can only be
  changed by the people meant to change them.

.DESCRIPTION
  After this runs:
    * Everyone on the team can READ the whole folder (the page, app\, hub-config.json, tickets.json,
      everyone's change file).
    * Each person can only ADD to their own change file (changes\<username>.jsonl). They can't
      edit or delete anyone else's file, and can't delete their own.
    * Each person can write their own status file (presence\<username>.json: online / away / busy),
      and only their own.
    * Only -Managers can change index.html, app\, hub-config.json (Settings) and tickets.json
      (the CSV import). The sync runs as a manager, so it keeps writing tickets.json.
    * -Viewers (e.g. a read-only stakeholder) can read everything and write nothing.
    * SYSTEM and Administrators keep full control.

  It only previews by default. Add -Apply to make the change. Before changing anything it saves the
  current permissions to %LOCALAPPDATA%\CoreWorkHub\hub-acl-backup-<time>.txt; -Restore puts them back.

  Run it on a PC that can reach the folder, signed in as someone who can change its permissions
  (a manager, or IT). It changes NTFS permissions only; share permissions stay as they are and must
  allow the team at least Change.

.EXAMPLE
  .\Set-HubPermissions.ps1 -Team 'CORP\IT Core' -Managers 'CORP\jsmith'
  Shows what would change.

.EXAMPLE
  .\Set-HubPermissions.ps1 -Team 'CORP\IT Core' -Managers 'CORP\jsmith' -Viewers 'CORP\mjones' -Apply

.EXAMPLE
  .\Set-HubPermissions.ps1 -Restore "$env:LOCALAPPDATA\CoreWorkHub\hub-acl-backup-20261216-0930.txt"
#>
[CmdletBinding(DefaultParameterSetName = 'Set')]
param(
  [string]$HubFolder = 'I:\Core\Hub',
  # A group (best) or a list of accounts, e.g. 'CORP\IT Core'.
  [Parameter(ParameterSetName = 'Set', Mandatory)][string[]]$Team,
  # People who may change Settings, import a CSV and update the app. The sync account must be one of them.
  [Parameter(ParameterSetName = 'Set')][string[]]$Managers = @("$env:USERDOMAIN\$env:USERNAME"),
  [Parameter(ParameterSetName = 'Set')][string[]]$Viewers = @(),
  # Domain used for the per-person grant on existing change files (file name = Windows username).
  [Parameter(ParameterSetName = 'Set')][string]$Domain = $env:USERDOMAIN,
  [Parameter(ParameterSetName = 'Set')][switch]$Apply,
  [Parameter(ParameterSetName = 'Restore', Mandatory)][string]$Restore
)
$ErrorActionPreference = 'Stop'

function Invoke-Icacls([string[]]$IcaclsArgs, [switch]$Run) {
  $shown = ($IcaclsArgs | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
  if (-not $Run) { Write-Host "  icacls $shown"; return }
  $out = & icacls.exe @IcaclsArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "icacls $shown failed: $($out -join ' ')" }
}

if (-not (Test-Path -LiteralPath $HubFolder -PathType Container)) { throw "Can't find the hub folder: $HubFolder" }
$root = (Resolve-Path -LiteralPath $HubFolder).ProviderPath.TrimEnd('\')

if ($PSCmdlet.ParameterSetName -eq 'Restore') {
  if (-not (Test-Path -LiteralPath $Restore)) { throw "Can't find the backup file: $Restore" }
  # icacls /save stores paths relative to the folder it was run on, so restore against the parent.
  $parent = Split-Path -Parent $root
  Write-Host "Restoring permissions under $root from $Restore ..."
  Invoke-Icacls @($parent, '/restore', $Restore, '/c') -Run
  Write-Host 'Done. Permissions are back to how they were.'
  return
}

if (-not (Test-Path -LiteralPath (Join-Path $root 'hub-config.json'))) {
  throw "$root has no hub-config.json. Point -HubFolder at the hub folder itself."
}
foreach ($m in $Managers) {
  if ($Team -contains $m) { Write-Warning "$m is in both -Team and -Managers; they'll get manager rights." }
}

$changes = Join-Path $root 'changes'
$presence = Join-Path $root 'presence'
$admins = '*S-1-5-32-544'      # BUILTIN\Administrators (SID, so it works on any language of Windows)
$system = '*S-1-5-18'          # SYSTEM
$creatorOwner = '*S-1-3-0'     # CREATOR OWNER: whoever creates a file in changes\
$ownerRights = '*S-1-3-4'      # OWNER RIGHTS: stops owners changing their own file's permissions

$plan = New-Object System.Collections.Generic.List[object]
# 1. The new rules go on FIRST, and only then does the folder stop inheriting from the share above it (usually
#    "team can modify everything"). In the other order there is a moment with no permissions at all, and if the
#    next step fails nobody but the folder's owner can open the hub.
$plan.Add(@($root, '/grant:r', "${system}:(OI)(CI)F", "${admins}:(OI)(CI)F"))
foreach ($m in $Managers) { $plan.Add(@($root, '/grant:r', "${m}:(OI)(CI)M")) }
foreach ($t in $Team) { $plan.Add(@($root, '/grant:r', "${t}:(OI)(CI)RX")) }
foreach ($v in $Viewers) { $plan.Add(@($root, '/grant:r', "${v}:(OI)(CI)RX")) }
$plan.Add(@($root, '/inheritance:r'))
# 2. Everything inside picks up those rules (clears old one-off grants on files and subfolders).
$plan.Add(@("$root\*", '/reset', '/t', '/c', '/q'))
# 3. changes\: the team may create files there (this folder only), and whoever creates a file may add
#    to it but not delete it or change who can read it.
$plan.Add(@($changes, '/grant') + @($Team | ForEach-Object { "${_}:(WD)" }))
$plan.Add(@($changes, '/grant', "${creatorOwner}:(OI)(IO)(RX,W)", "${ownerRights}:(OI)(IO)(RX,W)"))

# 3b. presence\: the same, for the small status files the hub rewrites about once a minute.
$plan.Add(@($presence, '/grant') + @($Team | ForEach-Object { "${_}:(WD)" }))
$plan.Add(@($presence, '/grant', "${creatorOwner}:(OI)(IO)(RX,W)", "${ownerRights}:(OI)(IO)(RX,W)"))

# 4. Existing change files: give each person write on their own file by name (changes\<username>.jsonl).
$existing = @()
if (Test-Path -LiteralPath $changes) {
  $existing = @(Get-ChildItem -LiteralPath $changes -Filter '*.jsonl' -File)
}
foreach ($f in $existing) {
  $plan.Add(@($f.FullName, '/grant', "$Domain\$($f.BaseName):(RX,W)"))
}
if (Test-Path -LiteralPath $presence) {
  foreach ($f in @(Get-ChildItem -LiteralPath $presence -Filter '*.json' -File)) {
    $plan.Add(@($f.FullName, '/grant', "$Domain\$($f.BaseName):(RX,W)"))
  }
}

Write-Host ''
Write-Host "Hub folder:  $root"
Write-Host "Team (read, add to own change file):  $($Team -join ', ')"
Write-Host "Managers (change settings, app, tickets.json):  $($Managers -join ', ')"
if ($Viewers.Count) { Write-Host "Viewers (read only):  $($Viewers -join ', ')" }
Write-Host "Existing change files:  $($existing.Count)"
Write-Host ''

if (-not $Apply) {
  Write-Host 'Preview only. These are the commands it would run:'
  foreach ($a in $plan) { Invoke-Icacls $a }
  Write-Host ''
  Write-Host 'Nothing changed. Run again with -Apply to make the change.'
  return
}

if (-not (Test-Path -LiteralPath $changes)) { New-Item -ItemType Directory -Path $changes | Out-Null }
if (-not (Test-Path -LiteralPath $presence)) { New-Item -ItemType Directory -Path $presence | Out-Null }
$stateDir = Join-Path $env:LOCALAPPDATA 'CoreWorkHub'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
$backup = Join-Path $stateDir ('hub-acl-backup-' + (Get-Date -Format 'yyyyMMdd-HHmm') + '.txt')
Write-Host "Saving the current permissions to $backup ..."
Invoke-Icacls @($root, '/save', $backup, '/t', '/c', '/q') -Run

Write-Host 'Applying ...'
foreach ($a in $plan) { Invoke-Icacls $a -Run }

Write-Host ''
Write-Host "Done. To check: icacls `"$root`" and icacls `"$changes`""
Write-Host "To undo: .\Set-HubPermissions.ps1 -HubFolder `"$root`" -Restore `"$backup`""
Write-Host 'Ask a team member to open the hub from the desktop icon and move a card: it should save.'
Write-Host 'Then ask them to open hub-config.json in Notepad and try to save it: Windows should refuse.'
