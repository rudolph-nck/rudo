# Test: WrikeSync.ps1 against the fake Wrike. Subtasks and project tasks get their parent; tasks split in the hub are
# created in Wrike once (not twice, not for a viewer) and carry the hub task's id back.
param([int] $Port = 18765)
$ErrorActionPreference = 'Stop'
$fail = 0
function Check($ok, $msg) { if ($ok) { "ok   $msg" } else { "FAIL $msg"; $script:fail++ } }
$dir = Join-Path ([IO.Path]::GetTempPath()) ("cwh-wrike-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
New-Item -ItemType Directory -Path (Join-Path $dir 'changes') | Out-Null
$stateFile = Join-Path $dir 'fake.json'
@{ people = @(
    @{ username = 'nick'; name = 'Nick Manager'; role = 'manager'; email = 'nick@example.com' },
    @{ username = 'wes'; name = 'Wes Analyst'; role = 'analyst'; email = 'wes@example.com' },
    @{ username = 'vic'; name = 'Vic Viewer'; role = 'viewer' }) } | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $dir 'hub-config.json')
$split = { param($item, $tasks) (@{ id = [guid]::NewGuid().ToString(); ts = '2026-12-16T09:00:00Z'; user = 'x'; type = 'item.split'; item = $item; data = @{ tasks = $tasks } } | ConvertTo-Json -Compress -Depth 6) }
@(
  (& $split 'Wrike:902' @(@{ id = 'h-1'; title = 'Pick a vendor'; effort = 2; owner = 'wes' }, @{ id = 'h-2'; title = 'Raise the PO'; effort = 1 })),
  (& $split 'Wrike:900' @(@{ id = 'h-3'; title = 'Survey branch 2'; effort = 3; owner = 'wes' })),
  (& $split 'SD:123' @(@{ id = 'h-9'; title = 'Not a Wrike item'; effort = 1 }))
) | Set-Content (Join-Path $dir 'changes/wes.jsonl')
(& $split 'Wrike:902' @(@{ id = 'h-viewer'; title = 'From a viewer'; effort = 1 })) | Set-Content (Join-Path $dir 'changes/vic.jsonl')

$py = Start-Process -FilePath python3 -ArgumentList @((Join-Path $PSScriptRoot 'fake_wrike.py'), $Port, $stateFile) -PassThru
Start-Sleep -Milliseconds 800
try {
  . (Join-Path $PSScriptRoot '../../sync/WrikeSync.ps1')
  $state = @{}
  $r1 = Invoke-WrikeSync -Token 'fake' -HubFolder $dir -State $state -Host_ "http://127.0.0.1:$Port" -FolderId 'FOLDER'
  $r2 = Invoke-WrikeSync -Token 'fake' -HubFolder $dir -State $state -Host_ "http://127.0.0.1:$Port" -FolderId 'FOLDER'
  $fake = Get-Content $stateFile -Raw | ConvertFrom-Json
  $posts = @($fake.posts)
  Check ($posts.Count -eq 3) "three subtasks created across two runs (got $($posts.Count))"
  Check (-not ($posts | Where-Object { $_.body.title -eq 'From a viewer' })) 'a viewer cannot make Wrike tasks'
  $sub = $posts | Where-Object { $_.body.title -eq 'Pick a vendor' }
  Check ($sub -and $sub.body.superTasks -match 'T2' -and $sub.body.responsibles -match 'WES') 'a task split off a Wrike task is its subtask, assigned to the owner'
  $inProj = $posts | Where-Object { $_.body.title -eq 'Survey branch 2' }
  Check ($inProj -and $inProj.path -eq '/folders/PROJ1/tasks') 'a task split off a project goes into the project'
  $rows = @($r2.Rows)
  Check (($rows | Where-Object { $_.source_id -eq '901' }).parent_source_id -eq '900') 'a task in a project points at the project'
  Check (($rows | Where-Object { $_.source_id -eq '903' }).parent_source_id -eq '902') 'a subtask points at its parent task'
  $made = @($rows | Where-Object { $_.hub_id })
  Check ($made.Count -eq 3 -and ($made | Where-Object { $_.hub_id -eq 'h-1' }).parent_source_id -eq '902') 'the Wrike copies carry the hub task id and parent'
  Check (@($r1.Log | Where-Object { $_ -like 'Wrike: added subtask*' }).Count -eq 3) 'the log says what was added'
  $ro = Invoke-WrikeSync -Token 'fake' -HubFolder $dir -State @{} -Host_ "http://127.0.0.1:$Port" -FolderId 'FOLDER' -ReadOnly
  Check (@((Get-Content $stateFile -Raw | ConvertFrom-Json).posts).Count -eq 3 -and @($ro.Log | Where-Object { $_ -like '*would add subtask*' }).Count -ge 1) 'read-only mode changes nothing in Wrike'
} finally {
  Stop-Process -Id $py.Id -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
}
if ($fail) { exit 1 }
