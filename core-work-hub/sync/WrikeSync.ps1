# Core Work Hub — Wrike part of the sync. Dot-sourced by Sync-ServiceDesk.ps1 (runs on Nick's PC only).
#
# The team's Wrike work lives in ONE folder: <space> → <folder> (default IT Core → Projects). Each run:
#   1. Files work assigned to a teammate in ANY space (or to the team's Wrike user group, with no person yet) into
#      that folder too. Wrike lets an item live in two folders, so the team that made it still sees it where they
#      made it, and the hub sees everything on each person's plate, wherever it came from.
#   2. Creates a Wrike project in that folder for each Service Desk ticket moved to a project status since the
#      bridge started (first run, or -WrikeBridgeSince), and marks the ticket row with the project it became.
#   3. Reads every task and project in the folder, plus everything step 1 found, into tickets.json (active ones, and ones finished in the last
#      90 days so the hub can close them).
#   4. Links subtasks to their parent task, and tasks inside a project to the project, so the hub shows them together.
#   5. Creates a Wrike subtask for each task split off a Wrike item in the hub (Split into tasks), assigned to the
#      task's owner, so the work is visible in Wrike to everyone outside the team. Each one is made once.
# Writes to Wrike are only: add to folder, create project, create subtask. Nothing is ever deleted or edited.
# The token comes from Windows Credential Manager (CoreWorkHub-Wrike, saved by Save-WrikeToken.ps1).
# Metadata only: titles, people, status, dates, links. Descriptions are not read.

if (-not (Get-Command Hide-Numbers -ErrorAction SilentlyContinue)) {
  function Hide-Numbers([string] $Text) {
    if (-not $Text) { return $Text }
    return [regex]::Replace($Text, '\b\d(?:[ -]?\d){7,18}\b', { param($m) '••••' + (($m.Value -replace '\D', '')[-4..-1] -join '') })
  }
}

function Invoke-WrikeSync {
  param(
    [Parameter(Mandatory)] [string] $Token,
    [Parameter(Mandatory)] [string] $HubFolder,
    # This run's Service Desk rows (ordered dictionaries); moved tickets get moved_to / moved_url set.
    [object[]] $SdItems = @(),
    # The sync state hashtable; Wrike keeps its bridge map under '_wrike'.
    [hashtable] $State = @{},
    [string] $Space = 'IT Core',
    [string] $Folder = 'Projects',
    [string] $FolderId = '',
    # Spaces to look for work assigned to the team in. '*' = every space Nick's account can see.
    [string[]] $AssignedSpaces = @('*'),
    # Wrike user group(s) that stand for the whole team: work assigned to the group (no person yet) comes in too.
    [string[]] $TeamGroups = @(),
    # Work assigned only to Nick (whose token runs the sync) counts as a request for the team: Intake, no owner.
    # Other teams just assign to Nick. Turn off with -TeamInbox:$false if Nick keeps his own tasks in Wrike.
    [bool] $TeamInbox = $true,
    [string] $BridgeSince = '',
    [string] $Host_ = 'https://www.wrike.com',
    [int] $ClosedDays = 90,
    [switch] $ReadOnly
  )
  # Wrike leaves out fields that are empty (no assignee, no due date…): read them as empty, not as errors.
  Set-StrictMode -Off
  $h = @{ Authorization = "bearer $Token" }
  $base = "$($Host_.TrimEnd('/'))/api/v4"
  $now = [DateTime]::UtcNow
  $log = [System.Collections.Generic.List[string]]::new()
  function W-Get([string] $path) {
    $out = @()
    $url = "$base$path"
    for ($guard = 0; $guard -lt 50; $guard++) {
      $r = Invoke-RestMethod -Uri $url -Headers $h -TimeoutSec 60
      $out += @($r.data)
      if (-not ($r.PSObject.Properties['nextPageToken'] -and $r.nextPageToken)) { break }
      $sep = if ($path.Contains('?')) { '&' } else { '?' }
      $url = "$base$path${sep}nextPageToken=$([uri]::EscapeDataString($r.nextPageToken))"
    }
    $out
  }
  function W-Send([string] $method, [string] $path, [hashtable] $body) {
    (Invoke-RestMethod -Method $method -Uri "$base$path" -Headers $h -Body $body -TimeoutSec 60).data
  }
  function Q([object[]] $v) { [uri]::EscapeDataString((ConvertTo-Json -Compress -InputObject @($v))) }
  function NumId($permalink, $fallback) { if ("$permalink" -match 'id=(\d+)') { $Matches[1] } else { "$fallback" } }
  function Iso($d) { if ($d) { ([DateTime]$d).ToUniversalTime().ToString('o') } else { $null } }

  # --- team: hub people matched to Wrike contacts by email, then by full name / Service Desk name / alias
  $cfgPath = Join-Path $HubFolder 'hub-config.json'
  $cfg = if (Test-Path $cfgPath) { Get-Content $cfgPath -Raw | ConvertFrom-Json -AsHashtable } else { @{} }
  $people = @($cfg['people'] | Where-Object { $_ -and $_['role'] -ne 'viewer' })
  $projectStatuses = if ($cfg['projectStatuses']) { @($cfg['projectStatuses']) } else { @('Closed - Moved to Project', 'Moved to Project', 'Project*') }
  $contacts = W-Get '/contacts'
  $me = @(W-Get '/contacts?me=true')[0]
  $byId = @{}
  foreach ($c in $contacts) { $byId[$c.id] = $c }
  $contactFor = @{}   # hub username -> contact id
  $personFor = @{}    # contact id -> hub person
  # Matching, strongest first: email; full name / Service Desk name / alias; the part of the Wrike email before
  # the @ against the hub email's or Windows username (nrudolph = nrudolph@...); last name + same first three letters of the first name (Nick = Nicholas) when
  # only one Wrike person fits. People with no match are logged with the closest Wrike names.
  $users = @($contacts | Where-Object { $_.type -ne 'Group' -and -not ($_.PSObject.Properties['deleted'] -and $_.deleted) })
  $full = { param($c) ("$($c.firstName) $($c.lastName)" -replace '\s+', ' ').Trim().ToLower() }
  $mails = { param($c) @($c.profiles | Where-Object { $_.email } | ForEach-Object { "$($_.email)".ToLower() }) }
  $norm = { param($s) ("$s" -replace '[^a-zA-Z ]', '' -replace '\s+', ' ').Trim().ToLower() }
  $unmatched = @()
  foreach ($p in $people) {
    $names = @($p['name'], $p['sdName']) + @($p['aliases']) | Where-Object { $_ } | ForEach-Object { & $norm $_ }
    $email = "$($p['email'])".Trim().ToLower()
    $locals = @($(if ($email -match '^([^@]+)@') { $Matches[1] }), "$($p['username'])".Trim().ToLower()) | Where-Object { $_ }
    $hit = $null
    if ($email) { $hit = $users | Where-Object { (& $mails $_) -contains $email } | Select-Object -First 1 }
    if (-not $hit) { $hit = $users | Where-Object { $names -contains (& $norm (& $full $_)) } | Select-Object -First 1 }
    if (-not $hit -and $locals.Count) {
      $c = @($users | Where-Object { @(& $mails $_ | ForEach-Object { ($_ -split '@')[0] } | Where-Object { $locals -contains $_ }).Count })
      if ($c.Count -eq 1) { $hit = $c[0] }
    }
    if (-not $hit) {
      $c = @($users | Where-Object {
          $wf = (& $norm $_.firstName); $wl = (& $norm $_.lastName)
          $wl -and $wf -and @($names | Where-Object { $parts = $_ -split ' '; $parts.Count -ge 2 -and $parts[-1] -eq $wl -and $(($n = [Math]::Min(3, [Math]::Min($parts[0].Length, $wf.Length))) -gt 1) -and $parts[0].Substring(0, $n) -eq $wf.Substring(0, $n) }).Count
        })
      if ($c.Count -eq 1) { $hit = $c[0] }
    }
    if ($hit) { $contactFor[$p['username']] = $hit.id; $personFor[$hit.id] = $p }
    else {
      $last = @($names | ForEach-Object { ($_ -split ' ')[-1] } | Where-Object { $_.Length -gt 1 })
      $near = @($users | Where-Object { $last -contains (& $norm $_.lastName) } | ForEach-Object { "$($_.firstName) $($_.lastName)".Trim() } | Select-Object -First 3)
      $unmatched += "$($p['name'])$(if ($near.Count) { " (Wrike has: $($near -join ', '))" } else { ' (no one in Wrike with that last name)' })"
    }
  }
  $team = @($contactFor.Values)
  $log.Add("Wrike: matched $($team.Count) of $($people.Count) people to Wrike accounts (Wrike lists $($users.Count) people)")
  if ($unmatched.Count) { $log.Add("Wrike: not matched: $($unmatched -join '; '). Fix: in hub-config.json, give that person an email (their work email) or add their Wrike name to aliases.") }
  $groupIds = @()
  foreach ($g in $TeamGroups) {
    $hit = $contacts | Where-Object { $_.type -eq 'Group' -and "$($_.firstName) $($_.lastName)".Trim() -eq $g } | Select-Object -First 1
    if ($hit) { $groupIds += $hit.id } else { $log.Add("Wrike: no user group called '$g'; skipped.") }
  }
  $nameOf = { param($cid) if (-not $cid) { $null } elseif ($personFor[$cid]) { $personFor[$cid]['name'] } elseif ($byId[$cid]) { "$($byId[$cid].firstName) $($byId[$cid].lastName)".Trim() } else { $null } }

  # --- the team folder
  $spaces = W-Get '/spaces'
  $sp = $spaces | Where-Object { $_.title -eq $Space } | Select-Object -First 1
  if (-not $sp) { throw "No Wrike space called '$Space' (spaces: $(($spaces | ForEach-Object title) -join ', '))." }
  if (-not $FolderId) {
    $tree = W-Get "/spaces/$($sp.id)/folders"
    $f = @($tree | Where-Object { $_.title -eq $Folder -and -not $_.PSObject.Properties['project'] })
    if (-not $f.Count) { throw "No folder called '$Folder' in the '$Space' space. Create it in Wrike, or pass -WrikeFolderId." }
    if ($f.Count -gt 1) { $log.Add("Wrike: $($f.Count) folders called '$Folder' in '$Space'; using the first ($($f[0].id)). Pass -WrikeFolderId to pick another.") }
    $FolderId = $f[0].id
  }

  # --- 1. file work assigned to the team anywhere into the team folder
  $assignedFrom = @{}  # task id -> space title
  $assigned = @{}      # task id -> task
  $look = if ($AssignedSpaces -contains '*') { @($spaces) } else { @($spaces | Where-Object { $AssignedSpaces -contains $_.title }) }
  $who = @($team) + @($groupIds) + @(if ($TeamInbox -and $team -notcontains $me.id) { $me.id })
  foreach ($other in $look) {
    if (-not $who.Count) { break }
    foreach ($t in (W-Get "/spaces/$($other.id)/tasks?status=Active&responsibles=$(Q $who)&fields=$(Q @('parentIds', 'responsibleIds', 'authorIds'))&pageSize=1000")) {
      if (-not $assignedFrom.ContainsKey($t.id) -or $other.id -ne $sp.id) { $assignedFrom[$t.id] = $other.title }
      $assigned[$t.id] = $t  # on the hub either way, filed or not
      if (@($t.parentIds) -contains $FolderId) { continue }
      if ($ReadOnly) { $log.Add("Wrike (read-only): would file '$(Hide-Numbers $t.title)' (from $($other.title)) into $Space/$Folder"); continue }
      try {
        W-Send 'Put' "/tasks/$($t.id)" @{ addParents = (ConvertTo-Json -Compress -InputObject @($FolderId)) } | Out-Null
        $t.parentIds = @($t.parentIds) + $FolderId
        $log.Add("Wrike: filed '$(Hide-Numbers $t.title)' (from $($other.title)) into $Space/$Folder")
      } catch { $log.Add("Wrike: WARN could not file task $($t.id) into $Folder`: $($_.Exception.Message)") }
    }
  }

  # --- 2. Service Desk tickets moved to a project -> a Wrike project in the team folder
  if (-not $State.ContainsKey('_wrike')) { $State['_wrike'] = @{} }
  $ws = $State['_wrike']
  if (-not $ws['map']) { $ws['map'] = @{} }
  if (-not $ws['since']) { $ws['since'] = $now.ToString('o') }
  $since = if ($BridgeSince) { ([DateTime]$BridgeSince).ToUniversalTime() } else { ([DateTime]$ws['since']).ToUniversalTime().AddDays(-1) }
  foreach ($row in $SdItems) {
    $status = [string]$row.source_status
    if (-not ($projectStatuses | Where-Object { $status -like $_ })) { continue }
    $id = [string]$row.source_id
    $known = $ws['map'][$id]
    if (-not $known) {
      $when = if ($row.closed) { ([DateTime]$row.closed).ToUniversalTime() } else { $now }
      if ($when -lt $since) { continue }
      $ownerCid = $null
      if ($row.source_owner) {
        $p = $people | Where-Object { @($_['name'], $_['sdName'], $_['username']) + @($_['aliases']) -contains $row.source_owner } | Select-Object -First 1
        if ($p) { $ownerCid = $contactFor[$p['username']] }
      }
      if (-not $ownerCid) { $ownerCid = $me.id }
      if ($ReadOnly) { $log.Add("Wrike (read-only): would create project '$(Hide-Numbers $row.title)' from SD #$id"); continue }
      try {
        $desc = "From Service Desk #$id$(if ($row.requester) { " (requested by $($row.requester))" }): $($row.source_url)"
        $proj = @(W-Send 'Post' "/folders/$FolderId/folders" @{
            title       = [string]$row.title
            description = $desc
            project     = (ConvertTo-Json -Compress -InputObject @{ ownerIds = @($ownerCid); status = 'Green' })
          })[0]
        $known = @{ id = $proj.id; num = (NumId $proj.permalink $proj.id); url = $proj.permalink; at = $now.ToString('o') }
        $ws['map'][$id] = $known
        $log.Add("Wrike: created project '$(Hide-Numbers $row.title)' from SD #$id")
      } catch { $log.Add("Wrike: WARN could not create a project for SD #$id`: $($_.Exception.Message)"); continue }
    }
    $row | Add-Member -NotePropertyName moved_to -NotePropertyValue "Wrike:$($known['num'])" -Force
  }

  # --- 3. read the team folder: tasks (active, plus anything changed in the last $ClosedDays) and projects
  $cut = $now.AddDays(-$ClosedDays)
  $range = [uri]::EscapeDataString((ConvertTo-Json -Compress -InputObject @{ start = $cut.ToString('yyyy-MM-ddTHH:mm:ssZ') }))
  $fields = Q @('responsibleIds', 'authorIds', 'parentIds', 'superTaskIds')
  $tasks = @{}
  foreach ($k in $assigned.Keys) { $tasks[$k] = $assigned[$k] }
  foreach ($t in (W-Get "/folders/$FolderId/tasks?descendants=true&subTasks=true&status=Active&fields=$fields&pageSize=1000")) { $tasks[$t.id] = $t }
  # On hold ("Deferred" in Wrike) is still open work: read it however long it has sat untouched, so it doesn't
  # quietly leave the hub after a quiet stretch.
  foreach ($t in (W-Get "/folders/$FolderId/tasks?descendants=true&subTasks=true&status=Deferred&fields=$fields&pageSize=1000")) { $tasks[$t.id] = $t }
  foreach ($t in (W-Get "/folders/$FolderId/tasks?descendants=true&subTasks=true&updatedDate=$range&fields=$fields&pageSize=1000")) { $tasks[$t.id] = $t }
  $rows = [System.Collections.Generic.List[object]]::new()
  $rowOf = @{}  # task id -> its row (to add the parent link afterwards)
  foreach ($t in $tasks.Values) {
    $finished = $t.status -in @('Completed', 'Cancelled')
    $closed = if ($t.PSObject.Properties['completedDate'] -and $t.completedDate) { Iso $t.completedDate } elseif ($finished) { Iso $t.updatedDate } else { $null }
    if ($finished -and $closed -and ([DateTime]$closed) -lt $cut) { continue }
    # Assigned only to Nick (the account running the sync) or to the team's group: a request for the team, not
    # Nick's own work. It comes in with no owner, so it lands in Intake and is graded to someone.
    $resp = @($t.responsibleIds | Where-Object { $_ -and $groupIds -notcontains $_ })
    $teamRequest = ($TeamInbox -and $resp.Count -eq 1 -and $resp[0] -eq $me.id) -or ($resp.Count -eq 0 -and @($t.responsibleIds | Where-Object { $_ }).Count)
    $owners = if ($teamRequest) { @() } else { @($resp | ForEach-Object { & $nameOf $_ } | Where-Object { $_ }) }
    $o = [ordered]@{
      source        = 'Wrike'
      source_id     = NumId $t.permalink $t.id
      source_url    = $t.permalink
      title         = Hide-Numbers ([string]$t.title)
      source_status = if ($t.status -eq 'Deferred') { 'On Hold' } else { [string]$t.status }
      created       = Iso $t.createdDate
      source_space  = if ($assignedFrom[$t.id]) { $assignedFrom[$t.id] } else { $Space }
    }
    if ($owners.Count) { $o['source_owner'] = $owners -join ', ' }
    if ($teamRequest) { $o['team_request'] = $true }
    $author = @($t.authorIds | ForEach-Object { & $nameOf $_ } | Where-Object { $_ })
    if ($author.Count) { $o['requester'] = $author[0] }
    if ($t.importance) { $o['source_priority'] = [string]$t.importance }
    if ($t.PSObject.Properties['dates'] -and $t.dates -and $t.dates.PSObject.Properties['due'] -and $t.dates.due) { $o['due_by'] = Iso $t.dates.due }
    if ($t.updatedDate) { $o['last_modified'] = Iso $t.updatedDate }
    if ($closed -and $finished) { $o['closed'] = $closed }
    $obj = [pscustomobject]$o
    $rowOf[$t.id] = $obj
    $rows.Add($obj)
  }
  $projNum = @{}  # project folder id -> numeric id
  $projIds = @(W-Get "/folders/$FolderId/folders?project=true" | Where-Object { $_.id -ne $FolderId -and $_.PSObject.Properties['project'] } | ForEach-Object id)
  for ($i = 0; $i -lt $projIds.Count; $i += 100) {
    $batch = $projIds[$i..([Math]::Min($i + 99, $projIds.Count - 1))] -join ','
    foreach ($p in (W-Get "/folders/$batch")) {
      $st = [string]$p.project.status
      $finished = $st -in @('Completed', 'Cancelled')
      $closed = if ($p.project.PSObject.Properties['completedDate'] -and $p.project.completedDate) { Iso $p.project.completedDate } elseif ($finished) { Iso $p.updatedDate } else { $null }
      if ($finished -and $closed -and ([DateTime]$closed) -lt $cut) { continue }
      $projNum[$p.id] = NumId $p.permalink $p.id
      $owners = @($p.project.ownerIds | ForEach-Object { & $nameOf $_ } | Where-Object { $_ })
      $o = [ordered]@{
        source        = 'Wrike'
        source_id     = NumId $p.permalink $p.id
        source_url    = $p.permalink
        title         = Hide-Numbers ([string]$p.title)
        source_status = switch ($st) { 'Completed' { 'Completed' } 'Cancelled' { 'Cancelled' } 'OnHold' { 'On Hold' } default { 'Active' } }
        category      = 'Project'
        created       = Iso $p.createdDate
        source_space  = $Space
      }
      if ($owners.Count) { $o['source_owner'] = $owners -join ', ' }
      if ($p.project.PSObject.Properties['authorId'] -and $p.project.authorId) { $a = & $nameOf $p.project.authorId; if ($a) { $o['requester'] = $a } }
      if ($p.project.PSObject.Properties['endDate'] -and $p.project.endDate) { $o['due_by'] = Iso $p.project.endDate }
      if ($p.updatedDate) { $o['last_modified'] = Iso $p.updatedDate }
      if ($closed -and $finished) { $o['closed'] = $closed }
      $rows.Add([pscustomobject]$o)
    }
  }
  # --- 4. structure: a subtask points at its parent task, a task inside a project at the project
  $taskNum = @{}
  foreach ($t in $tasks.Values) { $taskNum[$t.id] = NumId $t.permalink $t.id }
  foreach ($t in $tasks.Values) {
    $o = $rowOf[$t.id]
    if (-not $o) { continue }
    $sup = @($t.superTaskIds | Where-Object { $taskNum[$_] })
    $proj = @($t.parentIds | Where-Object { $projNum[$_] })
    $pid_ = if ($sup.Count) { $taskNum[$sup[0]] } elseif ($proj.Count) { $projNum[$proj[0]] } else { $null }
    if ($pid_) { $o | Add-Member -NotePropertyName parent_source_id -NotePropertyValue $pid_ -Force }
  }

  # --- 5. tasks split off a Wrike item in the hub -> subtasks in Wrike (only ever adds; never edits or deletes)
  if (-not $ws['made']) { $ws['made'] = @{} }
  $numToTask = @{}; foreach ($k in $taskNum.Keys) { $numToTask[$taskNum[$k]] = $tasks[$k] }
  $numToProj = @{}; foreach ($k in $projNum.Keys) { $numToProj[$projNum[$k]] = $k }
  $roleOf = @{}; foreach ($p in $people) { $roleOf[[string]$p['username']] = [string]$p['role'] }
  $changesDir = Join-Path $HubFolder 'changes'
  $splits = @()
  if (Test-Path $changesDir) {
    foreach ($f in Get-ChildItem -Path $changesDir -Filter '*.jsonl' -File -ErrorAction SilentlyContinue) {
      foreach ($line in [System.IO.File]::ReadAllLines($f.FullName)) {
        if ($line -notmatch '"item\.split"') { continue }
        try { $ev = $line | ConvertFrom-Json -AsHashtable } catch { continue }
        if ($ev['type'] -ne 'item.split' -or "$($ev['item'])" -notmatch '^Wrike:(\d+)$') { continue }
        $num = $Matches[1]
        # The change file's owner wrote it; only the team (not viewers) can split work.
        $author = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
        if ($roleOf[$author] -notin @('manager', 'analyst')) { continue }
        foreach ($t in @($ev['data']['tasks'])) { if ($t -and $t['id'] -and $t['title']) { $splits += @{ parent = $num; task = $t } } }
      }
    }
  }
  foreach ($sp in $splits) {
    $hubId = [string]$sp.task['id']
    if ($ws['made'][$hubId]) { continue }
    $parentTask = $numToTask[$sp.parent]
    $parentProj = $numToProj[$sp.parent]
    if (-not $parentTask -and -not $parentProj) { continue }   # parent not in the team folder (yet)
    $title = ([string]$sp.task['title']).Trim()
    if ($ReadOnly) { $log.Add("Wrike (read-only): would add subtask '$(Hide-Numbers $title)' under Wrike $($sp.parent)"); continue }
    $body = @{ title = $title; description = 'Split off in the Core Work Hub.' }
    $cid = if ($sp.task['owner']) { $contactFor[[string]$sp.task['owner']] } else { $null }
    if ($cid) { $body['responsibles'] = (ConvertTo-Json -Compress -InputObject @($cid)) }
    try {
      if ($parentProj) { $made = @(W-Send 'Post' "/folders/$parentProj/tasks" $body)[0] }
      else {
        $dest = @($parentTask.parentIds | Select-Object -First 1)[0]
        if (-not $dest) { $dest = $FolderId }
        $body['superTasks'] = (ConvertTo-Json -Compress -InputObject @($parentTask.id))
        $made = @(W-Send 'Post' "/folders/$dest/tasks" $body)[0]
      }
      $mnum = NumId $made.permalink $made.id
      $ws['made'][$hubId] = @{ num = $mnum; id = $made.id; at = $now.ToString('o') }
      $o = [ordered]@{ source = 'Wrike'; source_id = $mnum; source_url = $made.permalink; title = Hide-Numbers $title; source_status = 'Active'; created = $now.ToString('o'); source_space = $Space; parent_source_id = $sp.parent }
      if ($cid) { $o['source_owner'] = & $nameOf $cid }
      $rows.Add([pscustomobject]$o)
      $log.Add("Wrike: added subtask '$(Hide-Numbers $title)' under Wrike $($sp.parent)")
    } catch { $log.Add("Wrike: WARN could not add subtask '$(Hide-Numbers $title)': $($_.Exception.Message)") }
  }
  # Every Wrike item the hub asked for carries the hub task's id, so the hub keeps one card for it.
  $hubFor = @{}; foreach ($k in $ws['made'].Keys) { $hubFor[[string]$ws['made'][$k]['num']] = $k }
  foreach ($r in $rows) { if ($hubFor[[string]$r.source_id]) { $r | Add-Member -NotePropertyName hub_id -NotePropertyValue $hubFor[[string]$r.source_id] -Force } }

  $log.Add("Wrike: read $($rows.Count) items from $Space/$Folder")
  [pscustomobject]@{ Rows = @($rows); Log = @($log); FolderId = $FolderId }
}
