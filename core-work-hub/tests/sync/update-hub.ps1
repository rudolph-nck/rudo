# Test: Update-Hub.ps1 on a throwaway hub folder. A switch copies the version's files; a switch that was cut off is
# repaired on the next run; a version whose checksums are missing, empty or wrong is refused and nothing changes.
$ErrorActionPreference = 'Stop'
$fail = 0
function Check($ok, $msg) { if ($ok) { "ok   $msg" } else { "FAIL $msg"; $script:fail++ } }
$dir = Join-Path ([IO.Path]::GetTempPath()) ("cwh-upd-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
$hub = Join-Path $dir 'hub'
New-Item -ItemType Directory -Path (Join-Path $hub 'app'), (Join-Path $hub 'versions') -Force | Out-Null
$script = Join-Path $PSScriptRoot '../../launcher/Update-Hub.ps1'
$pwsh = (Get-Process -Id $PID).Path
function Make([string]$b, [string]$built) {
  $d = Join-Path $hub "versions/$b"; New-Item -ItemType Directory -Path (Join-Path $d 'app') -Force | Out-Null
  "<html><meta name=`"cwh-build`" content=`"$b`">page $b</html>" | Set-Content (Join-Path $d 'index.html')
  "# helper $b" | Set-Content (Join-Path $d 'app/hub_server.py')
  "{`"build`":`"$b`",`"built`":`"$built`",`"tests`":{}}" | Set-Content (Join-Path $d 'RELEASE.json')
  $lines = 'index.html', 'app/hub_server.py', 'RELEASE.json' | ForEach-Object { "$((Get-FileHash (Join-Path $d $_) -Algorithm SHA256).Hash.ToLower())  $_" }
  [IO.File]::WriteAllText((Join-Path $d 'SHA256SUMS.txt'), (($lines -join "`n") + "`n"))
}
function Run([string[]]$a) { $o = & $pwsh -NoProfile -File $script -HubFolder $hub @a 2>&1 | Out-String; return $o }
function Page { (Get-Content (Join-Path $hub 'index.html') -Raw).Trim() }
function Helper { (Get-Content (Join-Path $hub 'app/hub_server.py') -Raw).Trim() }
try {
  Make '1.0.0-a' '2026-12-01T00:00:00Z'; Make '1.0.0-b' '2026-12-20T00:00:00Z'
  Copy-Item (Join-Path $hub 'versions/1.0.0-a/index.html') $hub; Copy-Item (Join-Path $hub 'versions/1.0.0-a/app/hub_server.py') (Join-Path $hub 'app')
  $o = Run @('-Use', '1.0.0-b')
  Check ((Page) -match 'page 1.0.0-b' -and (Helper) -eq '# helper 1.0.0-b') 'a switch copies the page and the helper'
  Check ((Run @('-Use', '1.0.0-b')) -match 'already live') 'switching to the live version does nothing'
  '# helper 1.0.0-a' | Set-Content (Join-Path $hub 'app/hub_server.py')   # as if the switch had been cut off
  $o = Run @('-Use', '1.0.0-b')
  Check ((Helper) -eq '# helper 1.0.0-b' -and $o -match "don't match") 'a switch that was cut off part-way is repaired on the next run'
  Check (@(Get-Content (Join-Path $hub 'versions/history.txt')).Count -eq 1) 'a repair is not logged as another switch'
  $o = Run @('-Rollback')
  Check ((Page) -match 'page 1.0.0-a' -and (Helper) -eq '# helper 1.0.0-a') 'rollback goes to the version before'
  Make '1.0.0-c' '2026-12-25T00:00:00Z'; '' | Set-Content (Join-Path $hub 'versions/1.0.0-c/SHA256SUMS.txt')
  $o = Run @('-Use', '1.0.0-c')
  Check ((Page) -match 'page 1.0.0-a' -and $o -match 'does not list index.html') 'a version with an empty checksum list is refused'
  Make '1.0.0-d' '2026-12-26T00:00:00Z'; 'x' | Add-Content (Join-Path $hub 'versions/1.0.0-d/index.html')
  $o = Run @('-Use', '1.0.0-d')
  Check ((Page) -match 'page 1.0.0-a' -and $o -match "doesn't match its checksum") 'a version whose file was changed is refused'
  Check (@(Get-ChildItem $hub -Recurse -Filter '*.new').Count -eq 0 -and @(Get-ChildItem (Join-Path $hub 'versions') -Filter '*.saving').Count -eq 0) 'no half-copied files left behind'
} finally { Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue }
if ($fail) { "$fail failed"; exit 1 } else { 'all ok' }
