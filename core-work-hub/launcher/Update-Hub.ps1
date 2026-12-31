<#
.SYNOPSIS
  Switches the hub to another version, checking it first. Also the one-step rollback.

.DESCRIPTION
  Every version lives in its own folder, <hub>\versions\<build>\ (index.html, app\hub_server.py,
  RELEASE.json, SHA256SUMS.txt). This script:
    1. checks every file in the chosen version against its SHA256SUMS.txt (stops if anything differs),
    2. keeps a copy of the version that's live now, if versions\ doesn't have it yet,
    3. copies the chosen version's files into the hub folder,
    4. notes the switch in versions\history.txt.
  Nothing else in the hub folder is touched: hub-config.json, tickets.json and changes\ stay as they are.
  Only managers can change index.html and app\ (Set-HubPermissions.ps1), so run it as a manager.

.EXAMPLE
  .\Update-Hub.ps1
  Lists the versions and asks which one to use (Enter = the newest).

.EXAMPLE
  .\Update-Hub.ps1 -Rollback
  Goes back to the version that was live before this one.

.EXAMPLE
  .\Update-Hub.ps1 -Use 1.2.0-20261216-abc1234
#>
[CmdletBinding(DefaultParameterSetName = 'Pick')]
param(
  # Default: the folder above app\ (worked out below; Windows PowerShell 5.1 has no $PSScriptRoot here).
  [string]$HubFolder = '',
  [Parameter(ParameterSetName = 'Use', Mandatory)][string]$Use,
  [Parameter(ParameterSetName = 'Rollback')][switch]$Rollback,
  [Parameter(ParameterSetName = 'List')][switch]$List,
  # Don't ask, take the newest (for scripts).
  [Parameter(ParameterSetName = 'Pick')][switch]$Newest
)
$ErrorActionPreference = 'Stop'
if (-not $HubFolder) {
  $here = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
  $HubFolder = Split-Path -Parent $here
}
$HubFolder = (Resolve-Path -LiteralPath $HubFolder).Path
$versions = Join-Path $HubFolder 'versions'
$history = Join-Path $versions 'history.txt'

function Get-LiveBuild {
  $page = Join-Path $HubFolder 'index.html'
  if (-not (Test-Path -LiteralPath $page)) { return $null }
  $head = [IO.File]::ReadAllText($page)
  $m = [regex]::Match($head, '<meta name="cwh-build" content="([^"]+)"')
  if ($m.Success) { return $m.Groups[1].Value }
  return ''
}

function Get-Versions {
  if (-not (Test-Path -LiteralPath $versions)) { return @() }
  Get-ChildItem -LiteralPath $versions -Directory | ForEach-Object {
    $rel = Join-Path $_.FullName 'RELEASE.json'
    $info = if (Test-Path -LiteralPath $rel) { Get-Content -LiteralPath $rel -Raw | ConvertFrom-Json } else { $null }
    $built = if ($info -and $info.built) { [datetime]$info.built } else { $_.LastWriteTime }
    $tested = if ($info -and $info.tests -is [string]) { 'NOT TESTED' } elseif ($info) { 'tests passed' } else { 'saved copy' }
    [pscustomobject]@{ Build = $_.Name; Built = $built; Tests = $tested; Path = $_.FullName }
  } | Sort-Object Built
}

function Test-Version([string]$dir) {
  $sumsFile = Join-Path $dir 'SHA256SUMS.txt'
  if (-not (Test-Path -LiteralPath $sumsFile)) { throw "No SHA256SUMS.txt in $dir. Not switching." }
  $bad = @()
  $names = @()
  foreach ($line in Get-Content -LiteralPath $sumsFile) {
    if (-not $line.Trim()) { continue }
    if ($line -notmatch '^([0-9a-fA-F]{64})\s+(.+)$') { $bad += "a line in SHA256SUMS.txt can't be read"; continue }
    $names += $Matches[2]
    $file = Join-Path $dir ($Matches[2] -replace '/', [IO.Path]::DirectorySeparatorChar)
    if (-not (Test-Path -LiteralPath $file)) { $bad += "$($Matches[2]) is missing"; continue }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower() -ne $Matches[1].ToLower()) { $bad += "$($Matches[2]) doesn't match its checksum" }
  }
  # A list that doesn't even name the page checks nothing: don't call that "verified".
  if ($names -notcontains 'index.html') { $bad += 'SHA256SUMS.txt does not list index.html' }
  if ($bad.Count) { throw "Version in $dir failed its check:`n  " + ($bad -join "`n  ") + "`nNot switching." }
}

# What a version puts in the hub folder: (relative path, checksum), with the page LAST. If a switch is cut off
# part-way, the page still says the old version, so running the switch again finishes the job.
function Get-Payload([string]$dir) {
  $rows = foreach ($line in Get-Content -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')) {
    if ($line -notmatch '^([0-9a-fA-F]{64})\s+(.+)$') { continue }
    if ($Matches[2] -in 'RELEASE.json', 'SHA256SUMS.txt') { continue }
    [pscustomobject]@{ Rel = $Matches[2]; Hash = $Matches[1].ToLower() }
  }
  @($rows | Where-Object Rel -ne 'index.html') + @($rows | Where-Object Rel -eq 'index.html')
}

# Files in the hub folder that differ from the version's own (a switch that was cut off, or a file changed by hand).
function Get-Drift([string]$dir) {
  @(Get-Payload $dir | Where-Object {
      $dst = Join-Path $HubFolder ($_.Rel -replace '/', [IO.Path]::DirectorySeparatorChar)
      -not (Test-Path -LiteralPath $dst) -or (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash.ToLower() -ne $_.Hash
    })
}

function Write-Sums([string]$dir) {
  $root = (Resolve-Path -LiteralPath $dir).Path
  $lines = Get-ChildItem -LiteralPath $dir -Recurse -File | Where-Object Name -ne 'SHA256SUMS.txt' | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length + 1) -replace '\\', '/'
    "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())  $rel"
  }
  [IO.File]::WriteAllText((Join-Path $dir 'SHA256SUMS.txt'), (($lines -join "`n") + "`n"))
}

function Save-Live([string]$live) {
  $name = if ($live) { $live } else { 'before-' + (Get-Date -Format 'yyyyMMdd-HHmm') }
  $dir = Join-Path $versions $name
  if (Test-Path -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')) { return $name }
  # Built under a temporary name and renamed when complete, so a copy that was cut off is never mistaken for a
  # good rollback copy.
  $tmp = "$dir.saving"
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }  # left half-made by an older run
  New-Item -ItemType Directory -Path (Join-Path $tmp 'app') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $HubFolder 'index.html') -Destination $tmp
  $helper = Join-Path $HubFolder 'app\hub_server.py'
  if (Test-Path -LiteralPath $helper) { Copy-Item -LiteralPath $helper -Destination (Join-Path $tmp 'app') }
  Write-Sums $tmp
  Rename-Item -LiteralPath $tmp -NewName $name
  Write-Host "Kept a copy of the live version in versions\$name"
  return $name
}

$live = Get-LiveBuild
$all = @(Get-Versions)

if ($List -or (-not $Use -and -not $Rollback -and $all.Count -eq 0)) {
  if ($all.Count -eq 0) { Write-Host "No versions in $versions yet. Unzip an update into the hub folder first." }
  $all | ForEach-Object { '{0}{1,-32} {2:yyyy-MM-dd HH:mm}  {3}' -f ($(if ($_.Build -eq $live) { '* ' } else { '  ' }), $_.Build, $_.Built, $_.Tests) }
  return
}

$target = $null
if ($Use) {
  $target = $all | Where-Object Build -eq $Use | Select-Object -First 1
  if (-not $target) { throw "No version '$Use' in $versions." }
} elseif ($Rollback) {
  $prev = if (Test-Path -LiteralPath $history) { @(Get-Content -LiteralPath $history | Where-Object { $_ -match "-> " }) } else { @() }
  # The line that made the live version live says what was live before it.
  $mine = $prev | Where-Object { $_ -match "-> $([regex]::Escape($live))\s*$" } | Select-Object -Last 1
  $from = if ($mine -and $mine -match '\| (.+?) -> ') { $Matches[1].Trim() } else { $null }
  $target = if ($from) { $all | Where-Object Build -eq $from | Select-Object -First 1 }
  if (-not $target) {
    $liveRow = $all | Where-Object Build -eq $live | Select-Object -First 1
    $cut = if ($liveRow) { $liveRow.Built } else { Get-Date }
    $older = @($all | Where-Object { $_.Build -ne $live -and $_.Built -lt $cut })
    $target = $older | Select-Object -Last 1
  }
  if (-not $target) { throw 'No earlier version to go back to.' }
} else {
  $i = 0
  $all | ForEach-Object { $i++; '{0,2}. {1}{2,-32} {3:yyyy-MM-dd HH:mm}  {4}' -f $i, ($(if ($_.Build -eq $live) { '* ' } else { '  ' })), $_.Build, $_.Built, $_.Tests }
  Write-Host '   (* = live now)'
  # Enter = the newest real release (a saved copy of an old page is never the default).
  $default = @($all | Where-Object Tests -ne 'saved copy') | Select-Object -Last 1
  if (-not $default) { $default = $all[-1] }
  $pick = if ($Newest) { '' } else { Read-Host "Which version? Enter = $($default.Build)" }
  $target = if ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $all.Count) { $all[[int]$pick - 1] } elseif (-not $pick) { $default } else { throw "Not a number from the list: $pick" }
}

if ($target.Tests -eq 'NOT TESTED') { Write-Warning "$($target.Build) is a trial build: its tests were not run." }
Test-Version $target.Path
$repair = $false
if ($target.Build -eq $live) {
  # The page says this version is live. Check the files really are this version's before agreeing.
  $drift = @(Get-Drift $target.Path)
  if (-not $drift.Count) { Write-Host "$live is already live. Nothing to do."; return }
  Write-Host "$live is live, but $($drift.Count) file(s) don't match it ($(($drift | ForEach-Object Rel) -join ', ')). Putting them right." -ForegroundColor Yellow
  $repair = $true
}
$saved = if ($repair) { $live } else { Save-Live $live }
$oldHelper = Join-Path $HubFolder 'app\hub_server.py'
$oldHash = if (Test-Path -LiteralPath $oldHelper) { (Get-FileHash -LiteralPath $oldHelper -Algorithm SHA256).Hash } else { '' }

# Copy everything the version lists (not RELEASE.json / SHA256SUMS.txt). Write beside, then swap, so the page
# is never half-copied when someone reloads.
foreach ($entry in Get-Payload $target.Path) {
  $rel = $entry.Rel
  $src = Join-Path $target.Path ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  $dst = Join-Path $HubFolder ($rel -replace '/', [IO.Path]::DirectorySeparatorChar)
  New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
  Copy-Item -LiteralPath $src -Destination "$dst.new" -Force
  Move-Item -LiteralPath "$dst.new" -Destination $dst -Force
}

$who = "$env:USERDOMAIN\$env:USERNAME"
$left = @(Get-Drift $target.Path)
if ($left.Count) { throw "The switch didn't finish: $(($left | ForEach-Object Rel) -join ', ') still differ. Run it again." }
if (-not $repair) { Add-Content -LiteralPath $history -Value ('{0:yyyy-MM-dd HH:mm} {1} | {2} -> {3}' -f (Get-Date), $who, $saved, $target.Build) }
Write-Host ''
Write-Host "Live now: $($target.Build). Everyone gets it on their next reload (Ctrl+F5)." -ForegroundColor Green
$newHash = if (Test-Path -LiteralPath $oldHelper) { (Get-FileHash -LiteralPath $oldHelper -Algorithm SHA256).Hash } else { '' }
if ($newHash -ne $oldHash) { Write-Host 'The helper changed too: each person runs "Restart Core Work Hub" once (Start menu).' -ForegroundColor Yellow }
Write-Host "To go back: Switch Core Work Hub version.bat, or .\Update-Hub.ps1 -Rollback"
