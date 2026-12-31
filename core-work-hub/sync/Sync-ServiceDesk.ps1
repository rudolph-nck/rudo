#Requires -Version 7.0
<#
.SYNOPSIS
  Core Work Hub — Service Desk Plus read sync (Phase 1). Runs on Nick's PC only.

.DESCRIPTION
  Reads open requests in the Core group queues, plus requests closed in the last 400 days (-ClosedDays), from the
  Service Desk Plus REST API v3 and writes tickets.json into the shared hub folder.

  * Read-only: never writes to Service Desk.
  * The API credential is read from Windows Credential Manager on this PC. It is never written to the
    shared folder, the page, the logs or the code. Store it once with:
        On-premises:  cmdkey /generic:CoreWorkHub-SDP /user:token /pass:<the read-only technician key>
        Cloud (Zoho): pwsh -File Connect-ZohoServiceDesk.ps1   (stores a refresh token; each run gets a
                      fresh 1-hour access token from it)
  * Metadata only: ID, subject, requester, status, priority, technician, group, category, dates.
    Descriptions are never requested; for notes only the time of the latest one is kept, never its text. Card/account-number patterns in subjects are masked.
  * Keeps non-Service-Desk rows already in tickets.json (e.g. a Wrike CSV import).
  * Remembers the last value of technician and priority per ticket in a local state file, so the hub
    can tell when Service Desk changed a field after the hub did (sync conflict -> source wins, logged).

.EXAMPLE
  # Day-one check: can the token read the queues? Writes nothing.
  pwsh -File Sync-ServiceDesk.ps1 -HubFolder '\\server\share\CoreWorkHub' -BaseUrl 'https://servicedesk.example.com' -Groups 'IT Core' -Test

.EXAMPLE
  # Cloud: BaseUrl is the Service Desk address up to and including the portal name.
  pwsh -File Sync-ServiceDesk.ps1 -HubFolder '\\server\share\CoreWorkHub' -BaseUrl 'https://sdpondemand.manageengine.com/app/itdesk' -Edition Cloud -Groups 'Core Team' -Test

.EXAMPLE
  pwsh -File Sync-ServiceDesk.ps1 -HubFolder '\\server\share\CoreWorkHub' -BaseUrl 'https://servicedesk.example.com' -Groups 'IT Core','IT Core - Network'
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $HubFolder,
  [Parameter(Mandatory)] [string] $BaseUrl,
  # Not needed with -ListGroups.
  [string[]] $Groups = @(),
  # OnPrem: header "authtechnician: <key>". Cloud (Zoho SDP On-Demand): "Authorization: Zoho-oauthtoken <token>".
  [ValidateSet('OnPrem', 'Cloud')] [string] $Edition = 'OnPrem',
  [string] $CredentialName = 'CoreWorkHub-SDP',
  # Closed history to keep: covers this year and last, for rankings and yearly goals on Panda HQ.
  [int] $ClosedDays = 400,
  # Link pattern for a ticket. {id} = request number (e.g. INC-157761), {num} = its digits (157761),
  # {rid} = Service Desk's long internal ID (e.g. 160433000056590076), which Cloud ticket pages use.
  [string] $TicketUrl = '',
  [string] $StateFile = (Join-Path $env:LOCALAPPDATA 'CoreWorkHub\sync-state.json'),
  [string] $LogFile = (Join-Path $env:LOCALAPPDATA 'CoreWorkHub\sync.log'),
  # Read each open ticket's latest requester-visible note so the hub can enforce the communication standard.
  # One extra API call per open ticket; turn off with -SkipNotes if the API is rate-limited.
  [switch] $SkipNotes,
  [switch] $Test,
  # Write tickets.json even when Service Desk returned far fewer tickets than last time (normally that stops the run,
  # so a renamed group or a lost permission can't empty everyone's board).
  [switch] $Force,
  # Lists the group names on the 200 most recent requests (with counts), to find the exact name for -Groups. Writes nothing.
  [switch] $ListGroups,
  # Change approvals (CAB): read open changes and who still has to approve them, so the hub can show
  # "Waiting on your approval". Read-only; approving stays in Service Desk. Needs the SDPOnDemand.changes.READ
  # scope on Cloud. If that's missing, the ticket sync still runs and the log says so.
  [switch] $SkipChanges,
  # Prints open changes with their stage, status and approvers, to check what the hub will show. Writes nothing.
  [switch] $ListChanges,
  # Most open changes to read approvals for (2 API calls each).
  [int] $MaxChanges = 60,
  # Link pattern for a change. {rid} = Service Desk's long internal ID. Default: <BaseUrl>/ChangeDetails.cc?CHANGEID={rid}.
  # If change links don't open, open a change in Service Desk, copy the address bar, and put {rid} where its long ID is.
  [string] $ChangeUrl = '',
  # Prints every technician on the group's last 500 requests: their exact Service Desk name, ID and email, and how
  # many tickets they have. Use it to check how a person appears in Service Desk. Writes nothing.
  [switch] $ListTechnicians,
  # Prints one ticket's group, site and technician (give the ticket number, e.g. 159101). Writes nothing.
  [string] $Ticket,
  # Wrike (project work): runs when WrikeSync.ps1 is beside this script and the CoreWorkHub-Wrike credential exists
  # (Save-WrikeToken.ps1). Reads the team folder (-WrikeSpace / -WrikeFolder), files work assigned to the team in other
  # spaces into it, and makes a Wrike project there from each ticket moved to project. -WrikeReadOnly only reads and
  # logs what it would do. A Wrike failure never stops the ticket sync: the last Wrike items are kept.
  [switch] $SkipWrike,
  [string] $WrikeCredential = 'CoreWorkHub-Wrike',
  [string] $WrikeSpace = 'IT Core',
  [string] $WrikeFolder = 'Projects',
  [string] $WrikeFolderId = '',
  # Wrike user groups that stand for the team: work assigned to them (no person yet) comes into Intake.
  [string[]] $WrikeTeamGroups = @(),
  [switch] $WrikeReadOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $TicketUrl) {
  $TicketUrl = if ($Edition -eq 'Cloud') { "$($BaseUrl.TrimEnd('/'))/ui/requests/{rid}/details" } else { "$($BaseUrl.TrimEnd('/'))/WorkOrder.do?woMode=viewWO&woID={id}" }
}

function Write-Log([string] $Message) {
  $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $Message  # local time
  Write-Host $line
  $dir = Split-Path $LogFile
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  Add-Content -Path $LogFile -Value $line
}

# Anything unexpected below stops the run with a line in the log (otherwise a broken run leaves no trace and the
# board just goes stale). Only the message is logged: it never holds a token.
trap {
  try { Write-Log "FAILED: $($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))" } catch { }
  exit 1
}

# --- Windows Credential Manager (generic credential), via advapi32. No extra modules needed.
# -MemberDefinition already imports System.Runtime.InteropServices; adding it again fails on PowerShell 7.6+.
Add-Type -Namespace CoreWorkHub -Name Cred -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
  public int Flags; public int Type; public string TargetName; public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
  public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
[DllImport("advapi32.dll")] public static extern void CredFree(IntPtr buffer);
public static string Read(string target) {
  IntPtr p;
  if (!CredRead(target, 1, 0, out p)) return null;
  try {
    var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
    return Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2);
  } finally { CredFree(p); }
}
'@

$token = [CoreWorkHub.Cred]::Read($CredentialName)
if (-not $token) {
  if ($Edition -eq 'Cloud') { throw "No credential '$CredentialName' in Windows Credential Manager. Run Connect-ZohoServiceDesk.ps1 first." }
  throw "No credential '$CredentialName' in Windows Credential Manager. Run: cmdkey /generic:$CredentialName /user:token /pass:<key>"
}

$headers = @{ Accept = 'application/vnd.manageengine.sdp.v3+json' }
if ($Edition -eq 'OnPrem') {
  $headers['authtechnician'] = $token
} else {
  # Cloud: the stored credential is the refresh token from Connect-ZohoServiceDesk.ps1. Swap it for a
  # 1-hour access token now (Zoho allows about 10 of these per 10 minutes; a 15-minute sync uses 1).
  try { $z = $token | ConvertFrom-Json } catch { $z = $null }
  if (-not $z -or -not $z.PSObject.Properties['refresh_token']) {
    throw "'$CredentialName' doesn't hold a Zoho refresh token (an access token expires after an hour). Run Connect-ZohoServiceDesk.ps1."
  }
  $tok = Invoke-RestMethod -Method Post -Uri "$($z.accounts)/oauth/v2/token" -TimeoutSec 30 -Body @{
    grant_type = 'refresh_token'; refresh_token = $z.refresh_token; client_id = $z.client_id; client_secret = $z.client_secret
  }
  if ($tok.PSObject.Properties['error'] -or -not $tok.PSObject.Properties['access_token']) {
    $e = if ($tok.PSObject.Properties['error']) { $tok.error } else { 'no access token returned' }
    throw "Zoho refused the refresh token ($e). If the Self Client was deleted or access revoked, run Connect-ZohoServiceDesk.ps1 again."
  }
  $headers['Authorization'] = "Zoho-oauthtoken $($tok.access_token)"
  Remove-Variable tok, z
}
$api = "$($BaseUrl.TrimEnd('/'))/api/v3/requests"

function Get-Requests([hashtable] $SearchCriteria, [int] $MaxRows = 20000) {
  $start = 1
  $all = [System.Collections.Generic.List[object]]::new()
  $total = $null
  do {
    $listInfo = @{
      row_count       = 100
      start_index     = $start
      sort_field      = 'created_time'
      sort_order      = 'desc'
      get_total_count = $true
      fields_required = @('id', 'display_id', 'subject', 'requester', 'status', 'priority', 'technician', 'group', 'category', 'subcategory', 'item', 'created_time', 'completed_time', 'resolved_time', 'responded_time', 'last_updated_time', 'due_by_time')
    }
    if ($SearchCriteria) { $listInfo['search_criteria'] = $SearchCriteria }
    $inputData = @{ list_info = $listInfo } | ConvertTo-Json -Depth 10 -Compress
    $uri = "$api`?input_data=$([uri]::EscapeDataString($inputData))"
    $resp = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers -TimeoutSec 60
    if ($resp -is [string]) {
      throw "Service Desk sent back a web page instead of API data. Check -BaseUrl: it must end at the portal name (e.g. .../app/itdesk). If your company uses its own Service Desk address, try -BaseUrl 'https://sdpondemand.manageengine.com/app/<portal>' instead."
    }
    $rs = Get-Val $resp 'response_status'
    $st = @($rs)[0]
    if ($st -and (Get-Val $st 'status') -ne 'success' -and (Get-Val $st 'status_code') -ne 2000) {
      throw "Service Desk error: $($rs | ConvertTo-Json -Compress -Depth 5)"
    }
    foreach ($r in @(Get-Val $resp 'requests')) { if ($r) { $all.Add($r) } }
    $start += 100
    $more = Get-Val (Get-Val $resp 'list_info') 'has_more_rows'
    $tc = Get-Val (Get-Val $resp 'list_info') 'total_count'
    if ($null -ne $tc) { $total = [int]$tc }
  } while ($more -and $start -lt $MaxRows)
  # Service Desk says how many match. Far fewer read than that means the paging stopped early: don't publish it.
  if ($null -ne $total -and $total -le $MaxRows -and $all.Count -lt [Math]::Floor($total * 0.9)) {
    throw "read $($all.Count) of $total matching requests (the list stopped early)"
  }
  return $all
}

function Get-Val($obj, [string] $name) {
  if ($null -eq $obj) { return $null }
  $p = $obj.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return $p.Value
}
function Get-Name($obj) { $n = Get-Val $obj 'name'; if ($n) { return [string]$n }; return $null }
function Get-Time($obj) {
  $v = Get-Val $obj 'value'
  if (-not $v) { return $null }
  return [DateTimeOffset]::FromUnixTimeMilliseconds([long]$v).UtcDateTime.ToString('o')
}
function Hide-Numbers([string] $Text) {
  if (-not $Text) { return $Text }
  return [regex]::Replace($Text, '\b\d(?:[ -]?\d){7,18}\b', { param($m) '••••' + (($m.Value -replace '\D', '')[-4..-1] -join '') })
}

# Latest note on a request that the requester can see (show_to_requester), as ISO time. $null if none or on error.
function Get-LastRequesterNote([string] $RequestId) {
  if (-not $RequestId) { return $null }
  try {
    $li = @{ list_info = @{ row_count = 20; start_index = 1; sort_field = 'created_time'; sort_order = 'desc' } } | ConvertTo-Json -Depth 5 -Compress
    $resp = Invoke-RestMethod -Method Get -Uri "$api/$RequestId/notes?input_data=$([uri]::EscapeDataString($li))" -Headers $headers -TimeoutSec 30
    foreach ($n in @(Get-Val $resp 'notes')) {
      if (-not $n) { continue }
      $public = Get-Val $n 'show_to_requester'
      if ($public -eq $false) { continue }
      $t = Get-Time (Get-Val $n 'created_time')
      if ($t) { return $t }
    }
  } catch {
    Write-Log "WARN: could not read notes for request $RequestId : $($_.Exception.Message)"
  }
  return $null
}

# --- Change approvals (CAB). Field names follow the SDP v3 changes API; anything missing is skipped, not fatal.
$changesApi = "$($BaseUrl.TrimEnd('/'))/api/v3/changes"
if (-not $ChangeUrl) { $ChangeUrl = "$($BaseUrl.TrimEnd('/'))/ChangeDetails.cc?CHANGEID={rid}" }
$DoneChange = '^(completed|closed|cancell?ed|rejected|denied|resolved)$'

function Invoke-SdpGet([string] $Uri, [hashtable] $ListInfo) {
  if ($ListInfo) { $Uri += "?input_data=$([uri]::EscapeDataString((@{ list_info = $ListInfo } | ConvertTo-Json -Depth 8 -Compress)))" }
  $resp = Invoke-RestMethod -Method Get -Uri $Uri -Headers $headers -TimeoutSec 60
  if ($resp -is [string]) { throw 'Service Desk sent back a web page instead of API data (check -BaseUrl).' }
  return $resp
}

function Get-ApprovalStatus($a) {
  $s = Get-Val $a 'status'
  $n = (Get-Name $s) ?? ([string]$s)
  if (-not $n) { $n = Get-Name (Get-Val $a 'approval_status') }
  return $n
}

function Get-OpenChanges([int] $Max = 200) {
  $resp = Invoke-SdpGet $changesApi @{ row_count = [Math]::Min($Max, 100); start_index = 1; sort_field = 'created_time'; sort_order = 'desc' }
  $all = @(Get-Val $resp 'changes' | Where-Object { $_ })
  if ($Max -gt 100 -and (Get-Val (Get-Val $resp 'list_info') 'has_more_rows')) {
    $resp = Invoke-SdpGet $changesApi @{ row_count = 100; start_index = 101; sort_field = 'created_time'; sort_order = 'desc' }
    $all += @(Get-Val $resp 'changes' | Where-Object { $_ })
  }
  return @($all | Where-Object {
      $st = Get-Name (Get-Val $_ 'status'); $sg = Get-Name (Get-Val $_ 'stage')
      -not ($st -match $DoneChange) -and -not ($sg -match '^close')
    })
}

# Who raised a change. The change list often leaves this out, so read the change itself when it's missing.
function Get-ChangeRequester($c, [string] $rid) {
  foreach ($src in @($c, $null)) {
    if ($null -eq $src) {
      try { $src = Get-Val (Invoke-SdpGet "$changesApi/$rid" $null) 'change' } catch { return $null }
      if (-not $src) { return $null }
    }
    foreach ($f in 'change_requester', 'requester', 'requested_by', 'created_by') {
      $n = Get-Name (Get-Val $src $f)
      if ($n) { return $n }
    }
  }
  return $null
}

# One change as the hub sees it, with every approver at every approval level.
function Read-Change($c) {
  $rid = [string](Get-Val $c 'id')
  $approvers = [System.Collections.Generic.List[object]]::new()
  $levels = @(Get-Val (Invoke-SdpGet "$changesApi/$rid/approval_levels" $null) 'approval_levels' | Where-Object { $_ })
  foreach ($lvl in $levels) {
    $lid = [string](Get-Val $lvl 'id')
    if (-not $lid) { continue }
    $lvlName = (Get-Val $lvl 'name') ?? ("Level " + ((Get-Val $lvl 'level') ?? ''))
    $lvlStage = Get-Name (Get-Val $lvl 'stage')
    foreach ($a in @(Get-Val (Invoke-SdpGet "$changesApi/$rid/approval_levels/$lid/approvals" $null) 'approvals' | Where-Object { $_ })) {
      $who = Get-Val $a 'approver'
      $email = (Get-Val $who 'email_id') ?? (Get-Val $a 'email_id') ?? (Get-Val $who 'email')
      $o = [ordered]@{
        name   = (Get-Name $who) ?? ([string]$email)
        status = (Get-ApprovalStatus $a) ?? 'Pending'
        level  = [string]$lvlName
      }
      if ($email) { $o['email'] = [string]$email }
      if ($lvlStage) { $o['stage'] = $lvlStage }
      $sent = (Get-Time (Get-Val $a 'sent_on')) ?? (Get-Time (Get-Val $a 'sent_time'))
      if ($sent) { $o['sent'] = $sent }
      $acted = (Get-Time (Get-Val $a 'action_taken_on')) ?? (Get-Time (Get-Val $a 'action_taken_time'))
      if ($acted) { $o['acted'] = $acted }
      $approvers.Add([pscustomobject]$o)
    }
  }
  # display_id is {display_value, value} on changes ("CH-12"); a plain value on older builds.
  $dv = Get-Val $c 'display_id'
  $id = if ($dv -and $dv.PSObject.Properties['display_value']) { [string]$dv.display_value } elseif ($dv) { [string]$dv } else { $rid }
  $o = [ordered]@{
    id        = $id
    rid       = $rid
    url       = $ChangeUrl.Replace('{rid}', [uri]::EscapeDataString($rid))
    title     = Hide-Numbers ([string](Get-Val $c 'title'))
    status    = Get-Name (Get-Val $c 'status')
    stage     = Get-Name (Get-Val $c 'stage')
    requester = Get-ChangeRequester $c $rid
    owner     = Get-Name (Get-Val $c 'change_owner')
    created   = Get-Time (Get-Val $c 'created_time')
    approvers = @($approvers)
  }
  $ss = Get-Time (Get-Val $c 'scheduled_start_time'); if ($ss) { $o['start'] = $ss }
  $se = Get-Time (Get-Val $c 'scheduled_end_time'); if ($se) { $o['end'] = $se }
  $ty = Get-Name (Get-Val $c 'change_type'); if ($ty) { $o['type'] = $ty }
  $ri = Get-Name (Get-Val $c 'risk'); if ($ri) { $o['risk'] = $ri }
  $ap = Get-Name (Get-Val $c 'approval_status'); if ($ap) { $o['approval_status'] = $ap }
  return [pscustomobject]$o
}

function Get-ScopeHint($err) {
  $m = $err.Exception.Message
  if ($m -match '401|403|scope|OAUTH_SCOPE|unauthori[sz]ed|forbidden') { return " Most likely the connection can't read changes yet: run Connect-ZohoServiceDesk.ps1 again with the scope SDPOnDemand.requests.READ,SDPOnDemand.changes.READ." }
  return ''
}

if ($ListChanges) {
  Write-Log 'Reading open changes and their approvals (nothing is written)...'
  try { $open = @(Get-OpenChanges 200) } catch { Write-Log "FAILED to read changes: $($_.Exception.Message)$(Get-ScopeHint $_)"; exit 1 }
  Write-Log "Open changes: $($open.Count). Showing up to 15:"
  foreach ($c in ($open | Select-Object -First 15)) {
    try { $x = Read-Change $c } catch { Write-Log "  could not read approvals for change $(Get-Val $c 'id'): $($_.Exception.Message)$(Get-ScopeHint $_)"; continue }
    Write-Log ("  #{0}  {1}  [stage: {2} | status: {3}{4}]" -f $x.id, $x.title, $x.stage, $x.status, $(if ($x.approval_status) { " | approval: $($x.approval_status)" } else { '' }))
    Write-Log ("      raised by: {0}   link: {1}" -f $(if ($x.requester) { $x.requester } else { '(not known)' }), $x.url)
    if (-not $x.approvers.Count) { Write-Log '      (no approvers yet)' }
    foreach ($a in $x.approvers) { Write-Log ("      {0} <{1}>  {2}  ({3})" -f $a.name, $a.email, $a.status, $a.level) }
  }
  Write-Log 'Nothing was written. If your name shows with a pending status above, the hub will list it on your My work page.'
  return
}

$groupCrit = @{ field = 'group.name'; condition = 'is'; values = $Groups }
$sinceMs = [DateTimeOffset]::UtcNow.AddDays(-$ClosedDays).ToUnixTimeMilliseconds()

if ($ListTechnicians -or $Ticket) {
  Write-Log "Reading the 500 most recent '$($Groups -join "', '")' requests (nothing is written)..."
  try { $recent = @(Get-Requests $groupCrit 500) } catch { Write-Log "FAILED: $($_.Exception.Message)$(Get-ScopeHint $_)"; exit 1 }
  if ($ListTechnicians) {
    Write-Log "Technicians on $($recent.Count) requests (name | Service Desk ID | email | tickets):"
    $recent | ForEach-Object { Get-Val $_ 'technician' } | Where-Object { $_ } |
      Group-Object { [string](Get-Val $_ 'id') } | Sort-Object Count -Descending | ForEach-Object {
        $t = $_.Group[0]
        Write-Log ("  {0,-32} | {1,-20} | {2,-34} | {3}" -f (Get-Name $t), (Get-Val $t 'id'), ((Get-Val $t 'email_id') ?? ''), $_.Count)
      }
    Write-Log 'Compare the names with the hub (Settings > people > Service Desk name). Someone missing here has no tickets in this group yet.'
  }
  if ($Ticket) {
    $num = ($Ticket -replace '\D', '')
    $hit = $recent | Where-Object { ([string](Get-Val $_ 'display_id') -replace '\D', '') -eq $num } | Select-Object -First 1
    $rid = if ($hit) { [string](Get-Val $hit 'id') } elseif ($num.Length -ge 10) { $num } else { $null }
    if (-not $rid) { Write-Log "Ticket $Ticket isn't in the last 500 '$($Groups -join "', '")' requests. Is it in another group? (Run again with -Ticket and its long ID from the address bar.)"; return }
    try { $full = Get-Val (Invoke-SdpGet "$api/$rid" $null) 'request' } catch { Write-Log "FAILED to read ticket ${Ticket}: $($_.Exception.Message)$(Get-ScopeHint $_)"; exit 1 }
    $tech = Get-Val $full 'technician'
    Write-Log "Ticket $Ticket (ID $rid):"
    Write-Log "  Group:      $((Get-Name (Get-Val $full 'group')) ?? '(none)')"
    Write-Log "  Site:       $((Get-Name (Get-Val $full 'site')) ?? '(none)')"
    Write-Log "  Status:     $(Get-Name (Get-Val $full 'status'))"
    Write-Log "  Technician: $(if ($tech) { '{0} (ID {1}, {2})' -f (Get-Name $tech), (Get-Val $tech 'id'), (Get-Val $tech 'email_id') } else { '(none)' })"
    Write-Log 'In Service Desk, the technician must belong to this group (and to this site, if it has one).'
  }
  Write-Log 'Nothing was written.'
  return
}

if ($ListGroups) {
  Write-Log 'Reading the 200 most recent requests (any group, any status) to list group names...'
  $recent = @(Get-Requests $null 200)
  Write-Log "Found $($recent.Count) requests. Groups (copy the exact name into -Groups):"
  $recent | ForEach-Object { $g = Get-Name (Get-Val $_ 'group'); if ($g) { $g } else { '(no group)' } } |
    Group-Object | Sort-Object Count -Descending | ForEach-Object { Write-Log ("  {0,4}  '{1}'" -f $_.Count, $_.Name) }
  Write-Log 'Nothing was written.'
  return
}
if (-not $Groups -or -not @($Groups | Where-Object { $_ }).Count) { throw 'Give -Groups with your team''s Service Desk group name(s). Not sure of the name? Run with -ListGroups first.' }

if ($Test) {
  Write-Log "TEST: reading one page of open requests in: $($Groups -join ', ')"
  $open = @(Get-Requests @{ field = 'status.in_progress'; condition = 'is'; value = $true; children = @(@{ logical_operator = 'AND' } + $groupCrit) })
  Write-Log "TEST: OK — $($open.Count) open requests visible. Sample subjects (masked):"
  $open | Select-Object -First 5 | ForEach-Object { Write-Log ("  #{0}  {1}  [{2}]" -f ((Get-Val $_ 'display_id') ?? (Get-Val $_ 'id')), (Hide-Numbers ([string](Get-Val $_ 'subject'))), (Get-Name (Get-Val $_ 'status'))) }
  if ($open.Count -eq 0) {
    $any = @(Get-Requests $groupCrit 100)
    if ($any.Count -eq 0) {
      Write-Log "TEST: Service Desk answered, but no requests at all are in the group(s): $($Groups -join ', '). The name probably doesn't match: run with -ListGroups to see the exact names."
    } else {
      $sts = ($any | ForEach-Object { Get-Name (Get-Val $_ 'status') } | Group-Object | ForEach-Object { "$($_.Name) ($($_.Count))" }) -join ', '
      Write-Log "TEST: the group matches ($($any.Count) recent requests; statuses: $sts) but none counted as open. Send this line to whoever set up the hub."
    }
  }
  Write-Log 'TEST: nothing was written.'
  return
}

try {
  $openCrit = @{ field = 'status.in_progress'; condition = 'is'; value = $true; children = @(@{ logical_operator = 'AND' } + $groupCrit) }
  $closedCrit = @{ field = 'completed_time'; condition = 'greater than'; value = "$sinceMs"; children = @(@{ logical_operator = 'AND' } + $groupCrit) }
  $rows = @(Get-Requests $openCrit) + @(Get-Requests $closedCrit)
} catch {
  Write-Log "FAILED to read Service Desk: $($_.Exception.Message)"
  exit 1
}

# --- previous state (per-field change timestamps for conflict detection)
$state = @{}
if (Test-Path $StateFile) {
  try {
    $old = Get-Content $StateFile -Raw | ConvertFrom-Json -AsHashtable
    if ($old -isnot [System.Collections.IDictionary]) { throw 'it is empty' }
    $old.GetEnumerator() | ForEach-Object { $state[$_.Key] = $_.Value }
  } catch {
    # A run that was cut off can leave this file broken. With writing to Wrike on, it is the record of what was
    # already created there, so stop instead of guessing (and risk duplicates). Otherwise set it aside and go on.
    $bad = "$StateFile.bad-$(Get-Date -Format yyyyMMdd-HHmmss)"
    if (-not $SkipWrike -and -not $WrikeReadOnly -and (Test-Path (Join-Path $PSScriptRoot 'wrike-writes-on'))) {
      Write-Log "FAILED: the sync's memory file ($StateFile) can't be read: $($_.Exception.Message). It records what was already created in Wrike. Restore it, or run once with -WrikeReadOnly to rebuild it without touching Wrike."
      exit 1
    }
    Move-Item -LiteralPath $StateFile -Destination $bad -Force
    Write-Log "WARN: the sync's memory file couldn't be read ($($_.Exception.Message)); set aside as $bad and started fresh."
  }
}
function Save-State {
  # Whole file or nothing: written beside the real one, then swapped in.
  $dir = Split-Path $StateFile
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $t = "$StateFile.tmp"
  $state | ConvertTo-Json -Depth 6 | Set-Content -Path $t -Encoding utf8NoBOM
  Move-Item -LiteralPath $t -Destination $StateFile -Force
}
$now = [DateTime]::UtcNow.ToString('o')

$seen = @{}
$items = foreach ($r in $rows) {
  $id = [string]((Get-Val $r 'display_id') ?? (Get-Val $r 'id'))
  if ($seen.ContainsKey($id)) { continue }
  $seen[$id] = $true
  $owner = Get-Name (Get-Val $r 'technician')
  $prio = Get-Name (Get-Val $r 'priority')
  $status = (Get-Name (Get-Val $r 'status')) ?? 'Open'
  $prev = $state[$id]
  $changed = if ($prev -and $prev['changed']) { @{} + $prev['changed'] } else { @{} }
  if ($prev) {
    if ([string]$prev['owner'] -ne [string]$owner) { $changed['source_owner'] = $now }
    if ([string]$prev['priority'] -ne [string]$prio) { $changed['source_priority'] = $now }
    # When the status last changed (e.g. went to "Waiting for requester"): the close-out policy counts from here.
    if ($prev.ContainsKey('status') -and [string]$prev['status'] -ne [string]$status) { $changed['source_status'] = $now }
  }
  $state[$id] = @{ owner = $owner; priority = $prio; status = $status; changed = $changed }
  $closed = (Get-Time (Get-Val $r 'completed_time')) ?? (Get-Time (Get-Val $r 'resolved_time'))
  $o = [ordered]@{
    source          = 'SD'
    source_id       = $id
    source_rid      = [string](Get-Val $r 'id')
    source_url      = $TicketUrl.Replace('{rid}', [uri]::EscapeDataString([string](Get-Val $r 'id'))).Replace('{num}', [uri]::EscapeDataString(($id -replace '\D', ''))).Replace('{id}', [uri]::EscapeDataString($id))
    title           = Hide-Numbers ([string](Get-Val $r 'subject'))
    requester       = Get-Name (Get-Val $r 'requester')
    source_status   = $status
    source_priority = $prio
    source_owner    = $owner
    source_owner_id = [string](Get-Val (Get-Val $r 'technician') 'id')
    group           = Get-Name (Get-Val $r 'group')
    category        = Get-Name (Get-Val $r 'category')
    subcategory     = Get-Name (Get-Val $r 'subcategory')
    sd_item         = Get-Name (Get-Val $r 'item')
    created         = (Get-Time (Get-Val $r 'created_time')) ?? $now
  }
  if ($closed) { $o['closed'] = $closed }
  # Communication standard inputs: first response, last change, last requester-visible note.
  $responded = Get-Time (Get-Val $r 'responded_time')
  if ($responded) { $o['responded'] = $responded }
  $modified = Get-Time (Get-Val $r 'last_updated_time')
  if ($modified) { $o['last_modified'] = $modified }
  $dueBy = Get-Time (Get-Val $r 'due_by_time')
  if ($dueBy) { $o['due_by'] = $dueBy }
  if (-not $SkipNotes -and -not $closed) {
    $note = Get-LastRequesterNote ([string](Get-Val $r 'id'))
    if ($note) { $o['last_note'] = $note }
  }
  if ($changed.Count) { $o['changed'] = $changed }
  [pscustomobject]$o
}

# --- keep rows from other sources (Wrike CSV import etc.)
$ticketsPath = Join-Path $HubFolder 'tickets.json'
$keep = @()
$prevChanges = $null
$prevFile = $null
if (Test-Path $ticketsPath) {
  # Someone may be writing it this second (a CSV import): try a few times. If it still can't be read, stop: going on
  # would drop the rows that come from elsewhere (Wrike, imports) and the last change-approval list.
  $why = ''
  for ($i = 1; $i -le 5 -and -not $prevFile; $i++) {
    try {
      $p = Get-Content $ticketsPath -Raw | ConvertFrom-Json -AsHashtable
      if ($p -isnot [System.Collections.IDictionary]) { throw 'it is empty' }
      $prevFile = $p
    } catch { $why = $_.Exception.Message; Start-Sleep -Seconds 2 }
  }
  if (-not $prevFile) {
    if (-not $Force) {
      Write-Log "FAILED: the existing tickets.json can't be read ($why), so it was left alone. If the file really is damaged, run once with -Force to replace it."
      exit 1
    }
    Write-Log "WARN: the existing tickets.json can't be read ($why); replacing it (-Force)."
    $prevFile = @{ items = @() }
  }
  $keep = @($prevFile['items'] | Where-Object { $_ -and $_['source'] -ne 'SD' })
  if ($prevFile.ContainsKey('changes')) { $prevChanges = $prevFile['changes'] }
  # A sudden drop means something changed in Service Desk (group renamed, the sync account lost access), not that
  # the team closed half its work in 15 minutes. Keep the board as it was and say so.
  $prevSd = @($prevFile['items'] | Where-Object { $_ -and $_['source'] -eq 'SD' }).Count
  $nowSd = @($items).Count
  if (-not $Force -and $prevSd -ge 20 -and $nowSd -lt ($prevSd / 2)) {
    Write-Log "FAILED: Service Desk returned $nowSd tickets, down from $prevSd. tickets.json was left as it was. Check the group name (-ListGroups) and the sync account's access; if the drop is real, run once with -Force."
    exit 1
  }
}

# --- Wrike: the team's project folder. Replaces the Wrike rows kept above; on failure the last ones stay.
$wrikeFile = Join-Path $PSScriptRoot 'WrikeSync.ps1'
if (-not $SkipWrike -and (Test-Path $wrikeFile)) {
  $wrikeToken = [CoreWorkHub.Cred]::Read($WrikeCredential)
  if (-not $wrikeToken) { Write-Log "Wrike: no '$WrikeCredential' credential (run Save-WrikeToken.ps1); skipped." }
  else {
    try {
      . $wrikeFile
      # Changes to Wrike (filing tasks, making projects) start once the file 'wrike-writes-on' is beside this script,
      # after Nick has seen the preview (Get-WrikePreview). Until then it only reads.
      $wrikeWrites = -not $WrikeReadOnly -and (Test-Path (Join-Path $PSScriptRoot 'wrike-writes-on'))
      $wr = Invoke-WrikeSync -Token $wrikeToken -HubFolder $HubFolder -SdItems @($items) -State $state -Space $WrikeSpace -Folder $WrikeFolder -FolderId $WrikeFolderId -TeamGroups $WrikeTeamGroups -ReadOnly:(-not $wrikeWrites)
      if (-not $wrikeWrites) { $wr.Log = @($wr.Log | Where-Object { $_ -notlike 'Wrike (read-only): would*' }) + "Wrike: reading only (no 'wrike-writes-on' file), nothing changed in Wrike" }
      $wr.Log | ForEach-Object { Write-Log $_ }
      $keep = @($keep | Where-Object { $_['source'] -ne 'Wrike' }) + @($wr.Rows)
    } catch {
      Write-Log "WARN: Wrike sync failed, keeping the last Wrike items: $($_.Exception.Message)"
    }
    # Remember what was created in Wrike now, not at the end: if the rest of this run is cut off, the next run
    # must not create the same projects and subtasks again.
    try { Save-State } catch { Write-Log "WARN: couldn't save the sync's memory file: $($_.Exception.Message)" }
  }
}
# Tickets already made into Wrike projects stay linked even when this run couldn't reach Wrike.
if ($state.ContainsKey('_wrike') -and $state['_wrike']['map']) {
  foreach ($row in $items) {
    $m = $state['_wrike']['map'][[string]$row.source_id]
    if ($m -and -not $row.PSObject.Properties['moved_to']) { $row | Add-Member -NotePropertyName moved_to -NotePropertyValue "Wrike:$($m['num'])" }
  }
}

# --- change approvals (CAB). A failure here never stops the ticket sync: the last good list is kept.
$changes = $null
$changesError = $null
if (-not $SkipChanges) {
  try {
    $openChanges = @(Get-OpenChanges 200)
    if ($openChanges.Count -gt $MaxChanges) { Write-Log "WARN: $($openChanges.Count) open changes; reading approvals for the newest $MaxChanges (-MaxChanges)." }
    $changes = @(foreach ($c in ($openChanges | Select-Object -First $MaxChanges)) {
        try { Read-Change $c } catch {
          # Keep what we knew about this change, so an approver's "waiting on you" doesn't vanish on a bad run.
          $cid = [string](Get-Val $c 'id')
          Write-Log "WARN: could not read approvals for change ${cid}: $($_.Exception.Message)"
          $changesError = 'Some change approvals could not be refreshed; showing the last known ones.'
          @($prevChanges | Where-Object { $_ -and [string]$_['rid'] -eq $cid }) | Select-Object -First 1
        }
      })
  } catch {
    $changesError = "Could not read changes: $($_.Exception.Message)"
    Write-Log "WARN: $changesError$(Get-ScopeHint $_) Tickets still synced; keeping the last change list."
  }
}

$snapshot = [ordered]@{
  generatedAt = $now
  generatedBy = "sync@$env:COMPUTERNAME"
  mode        = 'api'
  items       = @($keep) + @($items)
}
if ($null -ne $changes) {
  $snapshot['changes'] = @($changes)
  $snapshot['changesAt'] = $now
} elseif ($null -ne $prevChanges) {
  $snapshot['changes'] = @($prevChanges)
  if ($prevFile.ContainsKey('changesAt')) { $snapshot['changesAt'] = $prevFile['changesAt'] }
}
if ($changesError) { $snapshot['changesError'] = $changesError }

# Write to a temp file beside the target, then swap it in, so the page never reads half a file.
# Windows refuses the swap while anyone has tickets.json open (a hub reading it over the share, Explorer's preview,
# antivirus), so retry for a few seconds, then write it in place. The temp file is always removed.
# Leftovers from older runs (before this retry existed, or a run that was killed) are cleared after 10 minutes.
Get-ChildItem -Path $HubFolder -Filter 'tickets.json.tmp-*' -File -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-10) } |
  Remove-Item -Force -ErrorAction SilentlyContinue
$tmp = Join-Path $HubFolder ('tickets.json.tmp-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
try {
  $snapshot | ConvertTo-Json -Depth 8 | Set-Content -Path $tmp -Encoding utf8NoBOM
  $swapped = $false
  for ($i = 1; $i -le 60 -and -not $swapped; $i++) {
    try { Move-Item -Path $tmp -Destination $ticketsPath -Force; $swapped = $true }
    catch { Start-Sleep -Milliseconds ([Math]::Min(200 * $i, 500)) }
  }
  if (-not $swapped) {
    # Still locked: write the same bytes into tickets.json (open for writing with others still allowed to read).
    $bytes = [IO.File]::ReadAllBytes($tmp)
    $fs = [IO.File]::Open($ticketsPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
    try { $fs.Write($bytes, 0, $bytes.Length); $fs.SetLength($bytes.Length); $fs.Flush($true) } finally { $fs.Dispose() }
    Write-Log "tickets.json was in use, so it was written in place"
  }
} finally {
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
}

Save-State
Write-Log "OK: wrote $(@($items).Count) Service Desk items (+$(@($keep).Count) other)$(if ($null -ne $changes) { ", $(@($changes).Count) open changes" }) to $ticketsPath"
