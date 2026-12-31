# Test: Sync-ServiceDesk.ps1 against a fake Service Desk. A good run writes every ticket; a run that comes back
# empty, cut short, or that can't read the existing file leaves tickets.json exactly as it was.
# (The script reads its key from Windows Credential Manager; here that one call is swapped for a test value.)
param([int] $Port = 18766)
$ErrorActionPreference = 'Stop'
$fail = 0
function Check($ok, $msg) { if ($ok) { "ok   $msg" } else { "FAIL $msg"; $script:fail++ } }
$dir = Join-Path ([IO.Path]::GetTempPath()) ("cwh-sd-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
New-Item -ItemType Directory -Path $dir | Out-Null
$mode = Join-Path $dir 'mode.txt'
$src = Get-Content (Join-Path $PSScriptRoot '../../sync/Sync-ServiceDesk.ps1') -Raw
$script = Join-Path $dir 'Sync-ServiceDesk.ps1'
$src.Replace('[CoreWorkHub.Cred]::Read($CredentialName)', "'test-key'") | Set-Content $script
$hub = Join-Path $dir 'hub'; New-Item -ItemType Directory -Path $hub | Out-Null
$tickets = Join-Path $hub 'tickets.json'
$log = Join-Path $dir 'sync.log'
$pwsh = (Get-Process -Id $PID).Path
function Run([string[]] $Extra) {
  & $pwsh -NoProfile -File $script -HubFolder $hub -BaseUrl "http://127.0.0.1:$Port" -Groups 'IT Core' -SkipWrike -SkipChanges -StateFile (Join-Path $dir 'state.json') -LogFile $log @Extra | Out-Null
  return $LASTEXITCODE
}
function Count { @((Get-Content $tickets -Raw | ConvertFrom-Json).items).Count }

$py = Start-Process -FilePath python3 -ArgumentList @((Join-Path $PSScriptRoot 'fake_sd.py'), $Port, $mode) -PassThru
Start-Sleep -Milliseconds 800
try {
  'normal' | Set-Content $mode
  $c = Run @()
  Check ($c -eq 0 -and (Count) -eq 130) "a good run writes all 130 tickets (both pages)"
  # A hand-added row from another source must survive every run.
  $j = Get-Content $tickets -Raw | ConvertFrom-Json -AsHashtable
  $j['items'] += @{ source = 'Wrike'; source_id = 'W1'; title = 'From Wrike'; status = 'Open'; created = '2026-12-01T00:00:00Z' }
  $j | ConvertTo-Json -Depth 8 | Set-Content $tickets
  $c = Run @()
  Check ($c -eq 0 -and (Count) -eq 131) "rows from other sources are kept"
  $before = Get-Content $tickets -Raw

  'empty' | Set-Content $mode
  $c = Run @()
  Check ($c -ne 0 -and (Get-Content $tickets -Raw) -eq $before) "Service Desk returning nothing leaves tickets.json as it was"
  Check ((Get-Content $log -Raw) -match 'FAILED: Service Desk returned 0 tickets, down from 130') "and the log says why"

  'short' | Set-Content $mode
  $c = Run @()
  Check ($c -ne 0 -and (Get-Content $tickets -Raw) -eq $before -and (Get-Content $log -Raw) -match 'read 100 of 130') "a list that stops early is not published"

  'empty' | Set-Content $mode
  $c = Run @('-Force')
  Check ($c -eq 0 -and (Count) -eq 1) "-Force accepts a real drop (the other-source row still there)"

  'normal' | Set-Content $mode
  $c = Run @()
  '{"items": [' | Set-Content $tickets   # half a file
  $c = Run @()
  Check ($c -ne 0 -and (Get-Content $tickets -Raw).Trim() -eq '{"items": [') "an unreadable tickets.json stops the run instead of dropping other rows"
  $c = Run @('-Force')
  Check ($c -eq 0 -and (Count) -eq 130) "-Force replaces a damaged tickets.json"

  '' | Set-Content (Join-Path $dir 'state.json')   # a state file cut off mid-write
  $c = Run @()
  Check ($c -eq 0 -and @(Get-ChildItem $dir -Filter 'state.json.bad-*').Count -eq 1) "a broken memory file is set aside and the run goes on"
  Check (-not (Test-Path (Join-Path $dir 'state.json.tmp')) -and (Get-Content (Join-Path $dir 'state.json') -Raw | ConvertFrom-Json)) "the memory file is saved whole"
  Check (@(Get-ChildItem $hub -Filter 'tickets.json.tmp-*').Count -eq 0) "no temp files left in the hub folder"
} finally {
  Stop-Process -Id $py.Id -Force -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
}
if ($fail) { "$fail failed"; exit 1 } else { 'all ok' }
