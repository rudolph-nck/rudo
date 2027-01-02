# Core Work Hub — Administrator Setup Guide

For the person setting up the hub for IT Core (shared folder, permissions, Service Desk API key, scheduled sync, Teams). Allow about an hour. Nothing is hosted: the hub is one web page in a shared folder. Each person opens it from a **desktop icon** that starts a small Python helper on their own PC; the helper reads and writes the shared folder for the page. (Opening the page directly in Edge still works as a view-only fallback, see step 5b.)

---

## 1. What's in the package

```
CoreWorkHub-v1.x/
  CoreWorkHub/                 ← copy this folder to the shared drive
    index.html                 the app (one self-contained file, no internet needed)
    Core Work Hub.bat          starts the hub (what the desktop icon runs)
    Install desktop icon.bat   each person double-clicks this once
    Restart Core Work Hub.bat  stops a stuck helper and starts a fresh one (also in the Start menu)
    Stop Core Work Hub.bat     stops the helper on this PC (also in the Start menu)
    Switch Core Work Hub version.bat  checks a version and makes it live; also the rollback (managers)
    versions/<build>/          each version kept whole, with SHA256SUMS.txt and RELEASE.json
    app/hub_server.py          the local helper (Python standard library only)
    app/Install-DesktopIcon.ps1, app/CoreWorkHub.ico, app/Update-Hub.ps1
    hub-config.json            settings: people, roles, rotation, standards (edit this)
    changes/                   each person's change file is created here automatically
  Setup/
    ADMIN-GUIDE.md             this guide
    USER-GUIDE.md              one page for the team
    sync/Sync-ServiceDesk.ps1  reads Service Desk every 15 minutes (runs on one PC)
    sync/Connect-ZohoServiceDesk.ps1  one-time Zoho sign-in (Service Desk Plus Cloud only)
    sync/Register-SyncTask.ps1 schedules it in Task Scheduler
    sync/Copy-ExportToHub.ps1, Register-ExportCopyTask.ps1   interim: hourly export from SharePoint → hub
    sync/Save-WrikeToken.ps1   saves the Wrike token in Credential Manager (hidden prompt), then runs the check
    sync/Test-WrikeAccess.ps1  checks whether the Wrike license allows API access
    sync/WrikeSync.ps1         the Wrike part of the sync (loaded by Sync-ServiceDesk.ps1 when it's beside it)
    sync/Get-WrikePreview.ps1  shows what the Wrike sync would change, without changing anything
```

**How it works:** the desktop icon runs `app\hub_server.py` from the shared folder with the PC's Python. It listens only on `127.0.0.1` (the PC itself, not the network), opens the hub in Edge, and does the file work: it reads `tickets.json` (written by the sync) and every file in `changes/` every 20 seconds, and appends the person's changes to `changes\<Windows username>.jsonl`. The **Windows sign-in** decides who you are, so nobody picks a name. No database, no shared server; the helper stops by itself after 30 minutes with no hub tab open.

## 2. Requirements

| Item | Detail |
|---|---|
| Python | **Python 3.8 or later** on every user's PC (`python --version`). Standard library only: no `pip install`. Either the python.org installer or the Microsoft Store version works. |
| Browser | Microsoft Edge (any current version) |
| Shared folder | A folder on an internal file share the IT Core team can reach |
| Sync PC | One always-on-during-business-hours Windows PC (Nick's) with **PowerShell 7** (`winget install Microsoft.PowerShell`) |
| Service Desk | **Cloud:** a Zoho Self Client with scopes `SDPOnDemand.requests.READ,SDPOnDemand.changes.READ` (step 6A). **On-premises:** a read-only technician API key (step 6B). |
| Teams (optional) | Each person's work email (Teams sign-in), and a link to the team channel |
| Wrike (optional) | A permanent API token, if the license allows API access |

## 3. Create the shared folder and set permissions

1. Create the folder, e.g. `\\fileserver\IT\CoreWorkHub`.
2. Set NTFS permissions with `Set-HubPermissions.ps1` (in the package's `deploy` folder). Replace the group and account names. It previews first; nothing changes until you add `-Apply`.

```powershell
.\Set-HubPermissions.ps1 -HubFolder 'I:\Core\Hub' -Team 'DOMAIN\IT-Core' -Managers 'DOMAIN\nick.username' -Viewers 'DOMAIN\matt.username'
# looks right? run it again with -Apply
```

What it sets:

| Who | Can |
|---|---|
| Team | Read everything. Create their own `changes\<username>.jsonl` and add to it. They can't edit or delete anyone else's file, or delete their own. |
| Managers | Also change `index.html`, `app\`, `hub-config.json` (Settings) and `tickets.json` (CSV import, sync). The sync's scheduled task must run as a manager. |
| Team (presence) | Create and update their own `presence\<username>.json` (who's online). Nobody can change anyone else's. |
| Viewers | Read only. |
| SYSTEM, Administrators | Full control. |

So Settings, CSV import and app updates work only for managers; for everyone else the hub shows "Could not save" if they try. A lead who edits Settings must be in `-Managers`. Before changing anything, the script saves the current permissions to `%LOCALAPPDATA%\CoreWorkHub\hub-acl-backup-<time>.txt`, and prints the `-Restore` command that puts them back. Run it again after adding someone new to the team only if the team isn't a group. **Already ran it before the Team room update?** Run it again with `-Apply` once: it adds the `presence\` folder, without which analysts show as offline to everyone. Share permissions stay as they are; they must give the team at least Change.

Nobody else needs access. The folder's normal backup covers the hub; `changes/` files are append-only, so history is never overwritten.

## 4. Copy the app and configure it

1. Copy the **contents** of `CoreWorkHub/` from the package into the shared folder.
2. Open `hub-config.json` in Notepad (or VS Code) and fill in the fields below. Keep it valid JSON (commas, quotes). Nick can change most settings later in the app (WIP limits, rotation, time off, ownership map); people and roles are only changed here.

| Field | What to put |
|---|---|
| `people[].username` | The person's **Windows username** (as in `DOMAIN\username`), lowercase. The launcher signs people in with it and names their change file with it, so it must match exactly. To check: `echo %USERNAME%` on their PC. |
| `people[].name` | Display name. |
| `people[].role` | `manager` (Nick), `analyst`, or `viewer` (Matt: read-only). |
| `people[].settings` | `true` gives an analyst the Settings page and lets them change settings (WIP limits, sprints, Service Desk, features and so on). They stay an analyst everywhere else. People and roles still only change in this file, CSV import stays with managers, and every change they make is in the audit trail. |
| `people[].works` | `true` for a manager who also takes tickets (Nick). |
| `people[].sdName` | Their name exactly as it appears as *Technician* in Service Desk, e.g. `"Wesley Wilson"`. |
| `people[].email` | Work email / Teams sign-in, for “Message in Teams” buttons. |
| `people[].wipLimit` | Items allowed in Doing at once (start at 2). |
| `systems` | Ownership map: system name, Service Desk sub-categories (`aliases`), primary/secondary/third owner usernames. |
| `rotation` | Level 1 support order, shift length (`week`, `2weeks`, `month`), who is on now and their last day, escalation (`nick`), anyone out. |
| `ticketUrls.SD` | Link pattern to open a ticket from a **CSV import**: `{num}` = digits only (e.g. 79744), `{id}` = full ID (e.g. INC-79744). On-premises: copy any ticket's address and put `{num}` in place of the number. Cloud ticket pages (`…/ui/requests/160433000056590076/details`) use a long internal ID that CSV exports don't include, and Cloud rejects the old `WorkOrder.do?woID=` link. For Cloud with CSV imports use `<Base URL>/ui/requests#cwhcopy={id}`: clicking a ticket link copies its number (e.g. INC-157761) and opens Service Desk's request list to paste it into search. The API sync builds exact links itself. |
| `teamsChannelUrl` | In Teams: channel → **⋯** → **Get link to channel**. Used by “Post digest to Teams”. |
| `commStandard.holidays` | Business holidays as `"YYYY-MM-DD"`. The communication-standard clock pauses on these. |
| `commStandard.enforceFrom` | **Go-live date** (`"YYYY-MM-DD"`). Response and update clocks start no earlier than this, so tickets that went quiet before the hub existed don't all escalate on day one. Set it to the day the team starts using the hub. |
| `people[].aliases` | Other spellings of the person's name in Wrike or other exports (e.g. `["Catherine Garcia"]`). The import screen adds these for you when you match names. |
| `closedStatuses`, `statusColumns` | Already set for the Core report’s statuses. Change only if Service Desk statuses change. |

**Levels and time split** (Settings → WIP limits / Weekly time split by level): give each analyst a level (Senior / Mid / Junior). The Team page compares their logged hours with that level's weekly split, and with the **support-week** split during their shift. Defaults (hours per ~40 h week, projects / maintenance / own tickets / support / documentation): Senior 16/8/10/2/4, Mid 12/8/12/4/4, Junior 4/8/14/8/6, Support week 2/4/8/20/6. Suggested Doing limits: Senior 3 (Project 1, Maintenance 1, Support 2), Mid 3 (same), Junior 2 (Project 1, Maintenance 1, Support 2), Nick 1; team Project limit 3. Whoever is on support can't pull a Project into Doing during the shift (Nick can override).

**Priority standard** (Settings → Priority standard; stored in the change files, so no file editing): P1–P4 first response, update cadence and target to resolve; the **start date** (older tickets become the backlog with a weekly clear-down goal instead of all going overdue at once); at-risk point, bump flag, and department idle days. Defaults: P1 1 hour / hourly / same day (with **Dispatcher basics** on the built-in P1 first response is 2 business hours; a value already saved on this page wins, so check the P1 row there), P2 4 hours / daily / 3 days, P3 1 day / twice a week / 10 days, P4 1 day / weekly / 20 days.

The other `commStandard` values encode the IT Core Team Communication Standards (first response P1 2 business hours / 1 business day; updates P1 every 2 business hours / weekly; requester follow-ups 48 h; escalation to support after 1 business day, to Nick after 2). Change them here if the standard changes. With **Dispatcher basics** on, P2 to P4 ignore those two escalation values: whoever is on support sees a late one at once, and Nick one business day later. P1 keeps `p1EscalateToSupportAfterMinutes` and `p1EscalateToManagerAfterMinutes`.

## 5. Install the desktop icon (each PC, once)

1. On the team member's PC, open the shared folder in File Explorer and double-click **Install desktop icon.bat**. A **Core Work Hub** icon appears on the desktop.
2. Double-click the icon. Edge opens the hub, already signed in as that person (from Windows).
3. Drag any card and confirm `changes\<their username>.jsonl` appears in the folder.

Notes:
- The installer runs PowerShell with `-ExecutionPolicy Bypass` for that one script only (it only creates the shortcut). If PowerShell is blocked, create the shortcut by hand: right-click **Core Work Hub.bat** → **Send to → Desktop (create shortcut)**.
- “You're not on the hub yet” means that Windows username isn't in `hub-config.json` `people`. Add it.
- If Python isn't found, the .bat shows a message. Install Python 3.8+ (tick “Add python.exe to PATH”) and try again.
- Security review (for Lee): the helper binds to `127.0.0.1` only, refuses requests from other websites (Origin check) and requests without the random per-launch key, can read only `hub-config.json`, `tickets.json` and `changes\*.jsonl`, and can write only `hub-config.json` / `tickets.json` (Nick's settings, imports) and the person's **own** change file. It holds no passwords or API keys. Log: `%LOCALAPPDATA%\CoreWorkHub\launcher.log`.

### 5a. The same person on two computers (Safe on two computers)

Off until you switch it on: **Settings → Features → Safe on two computers**. While it is off the hub saves exactly as it did in 1.2.0, and the same person with the hub open on two PCs can still damage their own change file.

With it on:

- **One computer at a time.** The first PC to open the hub has it. A second PC signed in as the same person shows *Core Work Hub is open on another computer (PC-NAME). This one is view-only until that one closes.* and can read everything but save nothing. It takes over by itself: within about a minute after the hub window on the first PC is closed, about two minutes after the first PC crashes, sleeps or drops off the network. If the first PC's window is opened again after that, it is the one that waits.
- **One writer at a time.** While the helper adds to `changes\<username>.jsonl`, the file server lets no other program open that file for writing. The helper reads the file's real last line first, so the audit chain carries on from what is on disk. If another computer has the file, a save waits up to 8 seconds, then says *Another computer is saving. Try again.* Nothing is written in that case and the person's change stays on screen to send again.
- **One new file per person:** `changes\<username>.session`. It is tiny and overwritten in place, never deleted: the PC's name, the helper's process number, a time, open or closed. It is not part of the audit trail. No lock file is created; under the folder lockdown nobody can delete a file in `changes\`, so a lock file could never be removed again.
- **Everyone restarts once.** After installing this version, each person runs **Restart Core Work Hub** from the Start menu (or signs out and in) before you switch this on. A helper started before the update ignores the switch, so a PC still running one is not held back and not protected.
- `Set-HubPermissions.ps1` does not need to be run again: the marker is made in `changes\` the same way a change file is. If a PC cannot write it, the helper carries on without it (one line in `launcher.log`: `session: marker not writable`), and the one-writer rule still applies.
- Switching it off again takes effect on every open PC within a few seconds. The `.session` files stay and can be left.

**This could only be tested on one Linux computer**, with two helper programs standing in for two PCs. The part that talks to Windows about the file has never run on Windows or on the I: drive. Do this two-minute check on Sunday before the team starts, on two PCs signed in as you:

1. On both PCs: Start menu → **Restart Core Work Hub**. On one of them switch on **Safe on two computers** in Settings.
2. PC 1: open the hub and move a card. It should save as usual. This is the first time the Windows part runs: if the save fails here, switch it off again (everything is back as it was) and send `%LOCALAPPDATA%\CoreWorkHub\launcher.log`.
3. Look in `I:\Core\Hub\changes`: `<your username>.session` is there.
4. PC 2: open the hub. Within about 20 seconds it shows the view-only line naming PC 1, and **Read-only** at the bottom left. Try to move a card: it doesn't save.
5. PC 1: move another card. It saves.
6. Close the hub window on PC 1 (every hub tab). Within about a minute the line on PC 2 goes away. Move a card on PC 2: it saves.
7. On PC 2: **Audit log → Check the audit trail**. It should report no problems in your file.

What only a real share can show: whether the file server refuses the second writer the way Windows documents it (it is the same rule that makes Windows say "this file is open in another program"); how long the server keeps a crashed PC's hold on the file before letting go (usually seconds, possibly a minute or two, during which the other PC gets *Another computer is saving. Try again.*); whether each PC sees the other's marker promptly or from a stale copy; and the two PCs' clocks. Clocks up to 5 minutes apart are handled (a line is never stamped earlier than the line before it); further apart, the audit check reports "its time is earlier than the line before it" for that person's file, as it always did.

### 5b. Fallback: open the page directly in Edge (no Python, view only)

The Edge fallback can look but not change anything (the sidebar shows **Read-only**). Use it on a PC without Python, or to check the board quickly. All changes go through the desktop icon.

1. Open `\\fileserver\IT\CoreWorkHub\index.html` in Edge.
2. Click **Choose the shared folder**, select the CoreWorkHub folder, and **Allow** it to view files (tick “Allow on every visit” if offered).
3. Pick your name from the list (remembered on that PC).

**If Edge blocks it:** the File System Access API is controlled by Edge policies. Ask the endpoint team to allow it for the hub’s address, using the policy `FileSystemReadAskForUrls` (add `file:///` or the hub’s exact `file://` address), or set `DefaultFileSystemReadGuardSetting` to **Ask (3)**. Confirm current policy names in Microsoft’s Edge policy reference.

## 5c. Interim (no API yet): automatic import of the hourly export

Until the API connection is approved, the hub can import the **Core - All** report export automatically. Anything that puts the file at `<hub folder>\import\Core - All.csv` works; whenever that file changes, the first open hub imports it (same rules as **Settings → Ticket data**: metadata only, numbers masked, technicians matched) and everyone sees it within about 20 seconds. **Settings → Ticket data → Auto-import** shows when it was last exported and imported, and warns if the file is over 3 hours old.

**Easiest:** point the hourly export at the hub's `import\` folder (or have the export script also copy it there).

**If the export must stay in SharePoint:** copy it across every 15 minutes from Nick's PC.

1. In SharePoint, open the folder with the export and click **Sync** (or **Add shortcut to My files**). In File Explorer, right-click the folder → **Always keep on this device**.
2. Copy the synced folder's path from File Explorer's address bar (or right-click the file → **Copy as path**). It looks like `C:\Users\nick\<Company>\<Site> - Documents\...`. With a folder, the task takes the newest `Core - All*.csv` in it (or, failing that, the newest CSV, and logs which one).
3. In a normal PowerShell window (Windows PowerShell is fine):

```powershell
cd <package>\Setup\sync
powershell -ExecutionPolicy Bypass -File .\Register-ExportCopyTask.ps1 `
  -Source 'C:\Users\nick\<Company>\<Site> - Documents\Exports' `
  -HubFolder '\\fileserver\IT\CoreWorkHub'
```

A mapped drive letter for the hub folder (e.g. `I:\Core\Hub`) is fine: the task is set up with the network path behind it. It copies only when the export changed, skips a file still being written, and swaps the new file in whole. Log: `%LOCALAPPDATA%\CoreWorkHub\export-copy.log`. No credentials are involved; it runs as Nick, only while he's signed in.

**When the API sync goes live:** remove the task (`Unregister-ScheduledTask 'Core Work Hub - copy Service Desk export'`), delete `import\Core - All.csv`, and set `"autoImport": { "enabled": false }` in `hub-config.json`.

## 6. Service Desk API key (read-only) — on the sync PC only

The key is stored in **Windows Credential Manager on the sync PC**. It is never written to the shared folder, the page, or the code.

**Which one are you on?** If Service Desk's address is `sdpondemand.manageengine.com` (or `.eu`, `.in`, `.com.au`) or a custom domain hosted by ManageEngine/Zoho, you're on **Cloud**: follow 6A. If it's a server inside the company, follow 6B.

### 6A. Cloud (Zoho): Self Client and refresh token

Zoho access tokens last only 1 hour, so the sync stores a **refresh token** instead and gets a fresh access token on every run.

1. **Sign in to the Zoho API Console as the account the sync should act as:** https://api-console.zoho.com (`.eu`, `.in`… for other data centres). Ideally a dedicated account that can only *view* Core requests. If you use your own account, the read-only scope below still stops the sync from changing anything, but it can see whatever you can see.
2. **Choose a Client Type → Self Client → CREATE NOW → OK.** (Self Client is for a script you run yourself; none of the other types fit and none need a redirect URL.)
3. **Client Secret tab:** keep the **Client ID** and **Client Secret** handy. Treat the secret like a password.
4. **Generate Code tab:**
   - **Scope:** `SDPOnDemand.requests.READ,SDPOnDemand.changes.READ`. Read-only: requests (and the time of their latest note) and change approvals. Don't add any write scopes. Without `changes.READ` the tickets still sync, but "Waiting on your approval" stays empty and the log warns on every run (or schedule the sync with `-SkipChanges`).
   - **Time Duration:** 10 minutes
   - **Scope Description:** `Core Work Hub sync (read-only)`
   - Click **CREATE**, pick the Service Desk portal if asked, and copy the code.
5. **Straight away, on the sync PC** (the code works once and expires), in PowerShell 7:

```powershell
cd <package>\Setup\sync
pwsh -File .\Connect-ZohoServiceDesk.ps1
# EU/India/Australia data centre: add -AccountsUrl https://accounts.zoho.eu (or .in, .com.au)
```

   Paste the Client ID, Client Secret and code when asked. It prints “Connected” and stores everything in Credential Manager as `CoreWorkHub-SDP`, for this Windows user only.
6. **Find your Base URL:** open any request in Service Desk and copy the address up to and including the portal name, e.g. `https://sdpondemand.manageengine.com/app/itdesk` (custom domains look like `https://servicedesk.yourcompany.com/app/itdesk`).
7. **Test it** (reads one page of open Core requests; writes nothing):

```powershell
pwsh -File .\Sync-ServiceDesk.ps1 -HubFolder '\\fileserver\IT\CoreWorkHub' `
     -BaseUrl 'https://sdpondemand.manageengine.com/app/itdesk' -Edition Cloud -Groups 'Core Team' -Test
```

8. Ticket links: the sync links each card to `<Base URL>/ui/requests/<long internal ID>/details` by itself (the long ID, e.g. `160433000056590076`, comes from the API). `ticketUrls.SD` in `hub-config.json` is only used for CSV imports, which don't contain that long ID; see the `ticketUrls.SD` row in step 4.

Use `-Edition Cloud` in step 7 (scheduling) too. **To revoke:** API Console → Self Client → delete it (or Zoho Accounts → Connected Apps). **To reconnect:** generate a new code and run `Connect-ZohoServiceDesk.ps1` again.

### 6B. On-premises: technician API key

1. **Create a dedicated technician** in Service Desk Plus (e.g. “Core Hub Sync”) with a role that can **only view** requests in the Core group queues. No edit, close, or admin rights.
2. **Generate its API key:** sign in as that technician (or as an admin) → **Admin → Technicians** → edit the technician → **Generate API Key** (set an expiry per policy). Copy the key.
3. **Store it** on the sync PC, signed in as the account the scheduled task will run as:

```powershell
cmdkey /generic:CoreWorkHub-SDP /user:token /pass:<the API key>
```

4. **Test it** (reads one page of open Core requests; writes nothing):

```powershell
cd <package>\Setup\sync
pwsh -File .\Sync-ServiceDesk.ps1 -HubFolder '\\fileserver\IT\CoreWorkHub' `
     -BaseUrl 'https://servicedesk.yourcompany.com' -Groups 'Core Team' -Test
```

### Both

You should see “TEST: OK — N open requests visible” and sample subjects. The Core report’s group is **Core Team**; add other queue names if Core owns more.

**Run it once for real** (same command without `-Test`) and check that `tickets.json` appears in the shared folder. Open the hub: tickets appear within 20 seconds.

The sync also reads each open ticket’s first-response time and its latest requester-visible note (one extra API call per open ticket), so the hub can enforce the communication standard. Add `-SkipNotes` if the API is rate-limited.

**To rotate the key (on-premises):** generate a new one, run the `cmdkey` line again, done.

## 7. Schedule the sync

```powershell
pwsh -File .\Register-SyncTask.ps1 -HubFolder '\\fileserver\IT\CoreWorkHub' `
     -BaseUrl 'https://servicedesk.yourcompany.com' -Groups 'Core Team'      # Cloud: your /app/<portal> Base URL and -Edition Cloud
Start-ScheduledTask -TaskName 'Core Work Hub - Service Desk sync'
```

Runs every 15 minutes, 7:00–18:00, Monday–Friday, as the current user. Log: `%LOCALAPPDATA%\CoreWorkHub\sync.log`. If the sync PC is off, the hub keeps working on the last snapshot; Nick can also import a CSV in **Settings → Ticket data**.

## 7b. Saving to Service Desk from the hub (each person, as themselves)

With this on, **Log update → Post to Service Desk as you** puts the note on the ticket, and **Pick it up / Take it** assigns the ticket in Service Desk. Both happen under the person's own name, so the history in Service Desk shows who did what. Nobody does it twice.

How it stays safe:
- Each person signs in once with their own Zoho account. The hub can only do what their own Service Desk role allows.
- Scopes are `SDPOnDemand.requests.READ`, `.UPDATE` and `.CREATE`. There is **no DELETE**.
- It does three things only: add a note, pick up (assign to me), and set the technician when the manager or dispatcher assigns a ticket (Board → Assign, or the Owner list on a ticket). It never changes status or closes a ticket.
- Assigning to someone else matches them by their work email in the hub's people list, or else their Service Desk name (Settings → people). The assigner's own Service Desk role must allow assigning.
- Secrets live only in each user's Windows Credential Manager: `CoreWorkHub-SDP-App` (the team app) and `CoreWorkHub-SDP-User` (their sign-in). They never go in the shared folder, the page or the logs.
- The calls go from the person's own PC (the desktop-icon helper), not from a server.
- **Settings → Ticket data → "Let people save to Service Desk from the hub"** turns it off for everyone at once. The hub then goes back to "I posted it".

### Register the app once (Zoho API Console)
1. Go to https://api-console.zoho.com and sign in as the Service Desk admin.
2. Choose **Add Client → Server-based Applications**.
   - Client Name: `Core Work Hub`
   - Homepage URL: `http://localhost:47600`
   - Authorized Redirect URIs: `http://localhost:47600/callback` (exactly this)
3. Click **Create** and keep the tab open for the Client ID and Client Secret. Don't email them or paste them in Teams. Type them on each PC.

This is a different app from the read-only Self Client the sync uses (step 6). Leave that one alone.

### On each PC (5 minutes, signed in as that person)
1. Copy `Install-ServiceDeskConnection.ps1` to the PC. Any folder works; it is not secret.
2. Run `powershell -ExecutionPolicy Bypass -File .\Install-ServiceDeskConnection.ps1` and type the Client ID and Client Secret.
   - Different address? Add `-ServiceDeskUrl https://…/app/itdesk`.
   - EU data centre? Add `-AccountsUrl https://accounts.zoho.eu`.
3. Restart the hub from the desktop icon.
4. On My work, click **Connect**. Zoho opens. They sign in and click **Accept**. The hub says Connected.

To take it off a PC: run `Install-ServiceDeskConnection.ps1 -Remove`, or the person clicks **Disconnect** under the profile menu → Service Desk connection.

### Pilot first (Nick)
1. Set up Nick's PC only, and connect.
2. On a test ticket: Log update → Post to Service Desk as you. In Service Desk, check that the note shows under Nick's name, that the requester can see it, and that the requester email went out as normal.
3. Take an unassigned test ticket in the hub. Check in Service Desk that the technician is now Nick.
4. If anything looks wrong, untick the team switch in Settings. Everyone is back to the manual flow straight away.
5. Then roll out to the team.

If Service Desk says a technician "doesn't have permission", that person's Service Desk role can't do it by hand either. Fix the role in Service Desk.

## 8. Wrike (optional)

**Today (no API):** in Wrike, export the Projects view to Excel, then in the hub go to **Settings → Ticket data**, choose **Wrike export**, and pick the `.xlsx`. The hub reads each project’s Wrike ID from its link, skips group-heading rows and cancelled projects, and matches assignees (save any new name matches once). Re-import whenever the Wrike list changes; hub grades and ranks stay attached by Wrike ID.

**API check:**

```powershell
pwsh -File .\Save-WrikeToken.ps1    # hidden prompt for the permanent token, then runs Test-WrikeAccess.ps1
```

If any check fails, the license limits the API: Wrike items are entered by hand in the hub (**New work → Wrike task**).

**Wrike in the sync (project work).** Service Desk is where requests start; Wrike holds the team's projects, in one folder: **IT Core → Projects** (`-WrikeSpace` / `-WrikeFolder` on the sync, and `"wrike": { "space", "folder" }` in hub-config.json for the hub's wording). With `WrikeSync.ps1` beside `Sync-ServiceDesk.ps1` and the token saved, every sync:

1. **Finds the team's work in every Wrike space**: tasks assigned to anyone on the team, to Nick (a request for the team), or to a Wrike user group given with `-WrikeTeamGroups`. All of it shows in the hub, under its person, with the space it came from. Work assigned only to Nick, or only to the group, comes in with no owner: it lands in **Intake** and is graded to someone like a ticket. **Tell other teams: "assign it to Nick."** The person you grade it to owns it in the hub; Wrike's assignee isn't changed.
2. **Files that work into IT Core → Projects** as well (Wrike lets a task sit in two folders, so the team that made it still sees it where they made it).
3. **Makes a Wrike project in IT Core → Projects from each Service Desk ticket moved to project** (status "Closed - Moved to Project", which the hub sets when a ticket is graded **Project**: Triage, bulk grading or the ticket's Grade tab). Only tickets moved after the Wrike sync first ran; each one once. The hub then hides the ticket from the backlog and shows the Wrike card with the ticket's grade, owner and requester, linked both ways. To stop the hub closing project tickets, set `"wrike": { "handoff": false }`.
4. **Reads everything in IT Core → Projects** (open, plus finished in the last 90 days) into `tickets.json`, with each subtask's parent so the hub shows it under its project.
5. **Creates Wrike subtasks for work split in the hub.** When you or an analyst splits a Wrike item into tasks (**Split into tasks** on the item), the next sync adds each task in Wrike as a subtask of that item (in the project for a project), assigned to its owner. Only splits by you or an analyst count, and each task is created once. The hub card and the Wrike subtask then stay one item: Wrike's status, assignee and completion flow back to the hub card. Update the subtasks in Wrike like any other task.

**Who it belongs to.** The sync reads every assignee on a task (the creator only shows as "requested by"). The hub owner is the first team member among them, so work shared with someone outside the team is the team's. Matching people to Wrike accounts tries email, then name / Service Desk name / `aliases`, then the part of the Wrike email before the @ against the hub email or Windows username, then last name plus the first three letters of the first name; anyone it can't match is named in the sync log. Items in the folder that **only people outside the team** are on are left out of the team's work, Intake and capacity, and counted in one line at the top of the **Overview** (open it for the list with Wrike links). They come back on their own if a teammate is added in Wrike. **Intake** and **Grade in bulk** have an **All / Service Desk / Wrike** switch (remembered per computer).

Steps 2, 3 and 5 change Wrike, so they stay off until you turn them on. First see what they'd do:

```powershell
pwsh -File C:\CoreWorkHub\Sync\Get-WrikePreview.ps1      # nothing is changed
New-Item -ItemType File C:\CoreWorkHub\Sync\wrike-writes-on   # then turn writes on
```

Until then the sync only reads (steps 1 and 4), and the log says so. The sync only adds to Wrike: it never deletes, renames or reassigns. If Wrike can't be reached, Service Desk still syncs and the last Wrike items are kept. `-SkipWrike` turns the Wrike part off.

**Sprints (Plan → Sprint).** One sprint per on-call shift, numbered from about two years back (change where sprint 1 started, rename sprints, or paste the names you've already used in **Settings → Sprints**). Plan it in **Plan the sprint**: drag project work from *Ready to plan* onto a person, or pick them from **Plan for…** on the card. Putting work on someone also makes them the owner (and the Service Desk technician when you're connected; a ticket with a technician keeps it until that's changed in Service Desk). Each person's lane fills against their project hours (their level's weekly project time, minus support days and time off) and turns red when it's over. **Suggest a plan** drafts the sprint for you: highest priority first, to whoever owns it, else the system's owner, else whoever has most room, only where it fits. Move or remove suggestions, then **Keep this plan**. Set an item's size right on its card. Work added after the sprint started counts as scope creep. Support and maintenance aren't planned, only measured (tickets in and closed per day). Hours per item come from its effort grade (1–5 → 0.5, 2.5, 6, 20, 40 h).

**Match the Wrike sprint folders.** In Wrike, select the sprint folder names (for example `Sprint 26 Invulnerability (12-15 - 12-28)`), copy them, and paste them into the paste box in **Settings → Sprints** (oldest first). The preview shows each line next to the hub sprint it matches. If it says the hub's sprints start a few days earlier or later than Wrike's, press **Line up with Wrike** first (planned work stays in the same sprint). Then **Save**: the hub uses Wrike's names and numbers (by year, 01 = the first sprint ending in January) everywhere. Wrike's start and end dates are the hub sprint's first and last rotation days. Lines with no dates ("51 Cortado (Coffee)") still work the old way. **Number sprints by year, like Wrike** turns the yearly numbering on or off; the hub's own running number (shown when you hover the number) never changes, so saved plans don't move.

**Pick-up bin.** Analysts pick their own project work for this sprint or the next from the bin (Plan → Sprint), in the same order as your *Ready to plan* list: forced first, then carried over, priority, team score, rank. Rules: they can take any of the top five; going further asks why they passed the others (shown on the card as "passed over by …"); work over 20 hours (size 5) must be split first; they can't take work someone else owns; and they can't fill past their free hours (project time minus planned minus the support reserve). Unsized work gets sized by the person who picks it. Each item keeps its sprint history, so moving work to the next sprint shows as carried over, not rewritten.

**Service Desk ↔ Wrike.** On a Service Desk ticket, **Open it as a Wrike project** grades it Project, closes the ticket as moved and has the sync create the Wrike project. **Link an existing Wrike item** links a ticket to work already in Wrike (both items show the link; close the ticket as moved from the same panel). Only you and the person on support can link.

**Leadership (Insights → Leadership, managers only).** One page to steer the team and share upward: **Copy summary** (plain text for email or Teams) or **Print / PDF**. Definitions:
- *What changed*: the biggest movers since the last sprint and the last 4 weeks, written for you.
- *Open work*: open hub work plus the project backlog, excluding duplicates, child tasks and items moved to Wrike.
- *Weeks to clear*: open work ÷ (closes − arrivals) per week, 12-week average. ∞ means more arrives than closes. Closes never count tickets closed as moved to project, parked in the backlog or merged as duplicates; a Wrike project made from a ticket isn't a new arrival.
- *Say / do*: planned-at-start hours finished ÷ planned-at-start hours, last 3 finished sprints.
- *Unplanned work*: hours added mid-sprint plus project work done without being planned, ÷ hours done.
- *Project time*: share of logged hours on projects (last 4 weeks) against the capacity split by level.
- *Closed on time*: closes inside the priority's resolve target, by month.
- Also: age of open work (median, 90th percentile), hours by kind of work and by priority (time logged with no item shows as "No item"), project time by person, single points of failure (one person did 70%+ of a system's closes in 90 days, or no backup is named), work rolled through 3+ sprints, what's waiting longest, how long each size really takes, re-opens (counted from now on when work moves out of Done in the hub), and demand by department.

**Catch-up (Work → All tickets → Catch-up).** The backlog clean-up, in passes so nobody has to face the whole pile: **Duplicates** (same work twice), **Probably dead** (open 90+ days with nothing happening for 90+ days), **Asked, no answer** (marked Ask requester 7+ days ago and still open), **Really a project** (tickets sized 20 hours or more, or graded Project), **Quick wins** (sized half an hour) and **Everything old** (30+ days, oldest first, 20 at a time). Filter to everyone, one person, or unowned work. Decisions: Still needed (hidden 60 days), Ask requester (copies the message and logs a follow-up for the close-out rule; nothing is sent to requesters by the hub), Close, Make it a project. Tick rows to decide several at once: bulk close only covers hub-only items and asks first, and Service Desk tickets always close one at a time. The line at the top reads "Pile: N open, was M four weeks ago". A calm order to run it: stop new work landing ungraded (Intake → **Grade all as suggested**), then one pass a day, then oldest-first with a weekly quota. **Routine work with a home** checks your routines against the usual undocumented work (certificates, releases, patching, renewals, access reviews, restore tests, password rotation, month-end checks); **Add it** opens a filled-in routine. **Time with no ticket** shows hours logged without an item: the size of the work nobody sees.

**Allocation (Plan → Allocation).** Everyone's open work in Service Desk and in Wrike, side by side, against what they should handle a week (the split for their level, or their support week). Per person: open items and hours in each platform, how many are past the priority's target, how many have gone quiet (no activity for 14+ days), their sprint (planned hours against free project hours, whether they confirmed the plan, how much of last sprint's plan they finished) and what's in Now against their limit. Flags say what needs you: sprint over capacity, Now over the limit, work past target or gone quiet, free hours with nothing picked, plan not confirmed, rolled-over work waiting for a decision. Open a person to see their work grouped by platform and move it: **Reassign** (a Service Desk ticket is reassigned in Service Desk too when you're connected; a Wrike assignee can only be changed in Wrike, and the hub says so), **Split**, **Decide**. **No owner yet** lists graded work nobody owns, per platform. Only the team uses the hub, so every change it makes lands back in Service Desk or Wrike, where everyone else looks.

**Keeping people committed.** Each analyst presses **Confirm my plan** in their pick-up bin once their sprint is planned (shown on Allocation as "Plan confirmed"; "Sprint plan not confirmed" until then). Say / do per person (last sprint) is on Allocation; the team's is on Leadership.

**Roll-overs.** Work that rolls through **two** sprints unfinished needs a decision before it can carry again: it shows red on the Sprint page ("Rolled 2×"), in the pick-up bin ("Rolled twice: decide"), on Allocation, in the item and in Needs Nick. The owner or you choose: **Split it** into tasks that each fit a sprint, **Blocked** (what it's waiting on and when to chase; shown on the card), **Resize** (it was bigger than graded), **Back to the backlog** (out of the sprint), or **Keep going** with a reason. The decision lasts for that sprint; if it rolls again, it asks again.

**Splitting big work.** **Split into tasks** on a Wrike or hub item (owner or you): up to 15 tasks, each with a size up to 20 hours and an owner. Tasks are planned, picked and closed like any work; the parent shows "N of M done" and leaves the pick-up bin while it has open tasks. If the parent was in the sprint, its tasks take its place (not counted as scope creep). Tasks of a Wrike item become Wrike subtasks at the next sync (step 5 above; "Wrike: next sync" until then). A Service Desk ticket can't be split: open it as a Wrike project first (it's project work), then split the project.

**Service Desk vs Wrike (Leadership and Monthly report).** What's coming in where: new items a week in each platform (12 weeks), closed a week, open now, open with no owner, age, hours logged, closed on time (Service Desk by the priority's resolve target, Wrike by the due date, once there are 3+ closes) and where it comes from (Service Desk category, Wrike space). A ticket moved to a Wrike project counts as new in Service Desk only. The Monthly report has the same comparison for the month. **Copy summary** includes it.

**Duplicate work (Overview → Duplicates).** Pairs of open work with near-identical wording across Service Desk, the project backlog and Wrike. **Same work** hides the copy everywhere so it counts once (and offers to close the ticket in Service Desk); **Different work** stops the pair coming back.

## 9. Teams

- **Team room → Chat / Group chat in Teams** opens a Teams chat with that person or the whole team. Needs `email` for each person (Settings → People).
- **Message in Teams / Nudge** buttons open a Teams chat with the message already typed; the sender presses Send. Needs `email` for each person.
- **Post digest to Teams** copies a summary of late or escalated updates and opens `teamsChannelUrl` to paste it.
- **Posting straight to the channel** (Post to Teams, and the optional automatic Monday wins and daily stand-up agenda): in the channel choose **⋯ → Workflows → Post to a channel when a webhook request is received** (or a classic incoming webhook) and copy its address. On Nick's PC only, save it as the single line of `%LOCALAPPDATA%\CoreWorkHub\teams-webhook.txt`, then Restart the connection. **Settings → Teams channel posts** shows Connected and has the two automatic options. The address is a secret (anyone with it can post): never put it in the shared folder. Automatic posts go out while the hub is open on that PC.

## 10. First run

**Dispatcher basics** (Settings → Features, off until you switch it on). The rules from *How IT Core Prioritizes Work* (November 20): the Intake card shows the first reply before a Service Desk ticket is filed (**File it and get next** posts it as the signed-in person, **File without a reply** sends nothing, and **First replies owed** lists what is still waiting); the first reply is the dispatcher's whatever the priority; next-update dates by priority (P1 today, P2 next business day, P3 two business days, P4 a week); owner suggestions (P1 to the primary unless out or on support, otherwise fewer open tickets, then alternate; the dispatcher's own systems go to the secondary, then the third backup; nothing filed without an owner); projects with a hard deadline (a due date on the item; for Wrike projects, Wrike's due date) keep moving on a support shift; a written reason for every priority change and for filing against the suggestion; P1 first response 2 business hours; and late P2 to P4 updates seen by the dispatcher at once and by you one business day later. Switch it off and every rule goes back to what it was. Two things are only in `hub-config.json`: `commStandard.enforceFrom` (the day the clocks start) and `commStandard.holidays`.

**Roll it out in stages.** In **Settings → Rollout**, start the team on *Stage 1: the basics* (tickets, the dispatcher, My work, to-dos), then switch on priorities and the stand-up, then WIP limits and the P-Score, and Panda HQ last. Switched-off parts disappear from everyone's screens and come back intact. A hub that has never chosen a stage starts with **Team score** and **Insights** (Trends, Ask, Off-path) off, so the team meets fewer pages on day one; tick them in Rollout when you want them.

**Fewer pages, same information.** Plan → **Workload** holds Allocation (this sprint), Capacity (the weeks ahead) and People (person by person). Overview fits about a screen and a half: Needs you, the promise strip, Team load, then folds for charts and wins. The Needs-you number counts each ticket once and leaves out alerts you raised yourself by grading. Intake arrives with the suggested grade and owner filled in: **Send** (or Enter) files one, **Grade all N as suggested** files the queue after a confirmation. Settings sections are folded; `#/settings/<section>` links open one directly.

Everyone sees a three-screen welcome the first time ("what changes for you", "your day", "what you no longer have to do") and a getting-started checklist on My work that ticks itself off. The team can send feedback from their profile menu; it lands in **Settings → Team feedback**.

**Branded theme:** your picture → Appearance → *Addition Financial* (brand colours, Open Sans, the blue signature line), then **Make this the team default** so everyone who hasn't picked their own theme sees it.

**Clearing a backlog of ungraded tickets:** Intake → **Grade in bulk** suggests a grade for every waiting ticket (from the Service Desk priority, the system's criticality, the owner, age and wording). Review the rows, untick any you want to grade one by one, change what's wrong, and grade the rest into To Do in one go.

**Routine work and expiries** (Team → Routine work): add patching, reviews, and certificate/password expiry dates. Each becomes a ticket in Intake a set number of days before it's due (created by Nick's or the dispatcher's hub). For each one you can set:
- **Repeats**: weekly, monthly on the same date, monthly on the same weekday (e.g. the 2nd Tuesday, for Patch Tuesday), quarterly, yearly or once.
- **Who does it**: one person, **take turns** down a list (each time it comes due, the next person), or **whoever is on support** that day.
- **Takes about (hours)**: feeds the Capacity page and the "hours of routine work" totals.
- **Steps**: one per line; they go on every ticket as a checklist.
- **Create the ticket in Service Desk too**: the hub that makes the ticket (Nick's or the dispatcher's, whoever is connected to Service Desk) also creates it in Service Desk, assigned to the person, in the team's group (the group most of the team's tickets are in, or `"serviceDesk": { "group": "..." }` in hub-config.json). When that ticket syncs in, it replaces the hub's copy. If Service Desk refuses the group/technician (template rules), the ticket is created with just the subject and text, and the hub says so. Needs the desktop helper from this update (restart the hub window once).
Upcoming work is shown by week with its hours. **Make ticket now** creates one early; **Skip this one** (with a reason) skips a single occurrence, e.g. a change freeze. The dots on each routine show how the last few went: on time, late, skipped or still open.
Add a **runbook link** per system in Settings → Ownership map; it shows when a ticket for that system arrives.

**Capacity** (Team → Capacity, admins): free project hours per person for the next 6 (or 12) sprints. Project hours come from each person's level (Settings → capacity by level), minus support days (their support split) and whole days off. Then come off, in order: work planned into that sprint, project work they own that isn't in a sprint yet (filled into the earliest room, by rank; no effort = 6h), and routine work beyond their maintenance hours. Red cells are booked past their time. **Fit a project in** takes a size (hours, or Small 20 / Medium 40 / Large 80 / Extra large 160), a start sprint, a system (picks its owners) or a list of people, and how much of their free time to use (75% by default, to leave slack for interruptions), and says which sprint it would be done by and who it leans on. Nothing is saved; **Copy summary** puts the answer on the clipboard for an email or Teams.

1. Nick installs the icon, opens the hub, and imports the first **Core - All** CSV in **Settings → Ticket data** (skip if the sync already ran). He confirms the technician name matches.
2. Each team member runs **Install desktop icon.bat** once, then uses the icon. They are signed in from Windows.
3. Matt does the same; he sees everything read-only.

## 11. Training

The **Training** page has a lesson per part of the hub (what it's for, how-to steps, a guided tour on the real screen). Lesson videos are separate files: unzip **CoreWorkHub-training-videos.zip** into the hub folder so the `.mp4` files sit in `training\`. Without them, lessons still work (the tour replaces the video). Nick sees each person's progress on the Training page.

When the app changes, re-record the videos from the source: `npm run build` then `node scripts/record-training.cjs` (needs ffmpeg), and copy `build\training\*.mp4` over the old ones. Lesson text and tour steps live in `src/training/lessons.ts`.

## 12. Updating the app

Each update is one version folder, `versions\<build>\` (for example `versions\1.2.0-20261216-abc1234\`). It holds `index.html`, `app\hub_server.py`, `RELEASE.json` (the build, when it was made and which tests passed) and `SHA256SUMS.txt` (a checksum for every file). A release folder is only made after the type check, all unit tests, the build and every end-to-end test pass (`npm run release`). A trial build made without them says **NOT TESTED** in `RELEASE.json` and in the switcher.

**To update:**
1. Unzip the update into the hub folder. That adds a new folder under `versions\`; nothing live changes yet.
2. Double-click **Switch Core Work Hub version.bat** in the hub folder (as a manager) and press Enter to take the newest. It:
   - checks every file against its checksum, and stops without changing anything if one differs;
   - keeps a copy of the live version in `versions\` if one isn't there already (the first time: `versions\before-<date>`);
   - copies the new files in;
   - notes the switch in `versions\history.txt`.
3. Everyone gets it on their next reload (Ctrl+F5). If it says the helper changed, each person runs **Restart Core Work Hub** once.

**To roll back:** run the same .bat and pick the earlier version, or run `app\Update-Hub.ps1 -Rollback` to undo the last switch. `-List` shows what's kept (`*` = live).

If a switch is interrupted (the window is closed, the share drops), run it again: it compares the live files with the version's checksums and copies whatever is missing. A version whose checksum list is empty or doesn't match is refused.

`hub-config.json`, `tickets.json` and `changes\` are never touched. Desktop icons don't need reinstalling. **Settings → About this version** shows the build each person is running.

## 12a. The four switches (Settings → Features)

Each piece added in January 2027 has its own switch under Settings → Rollout → Features. All four start **off**, and off means the hub behaves as it did before they existed.

| Switch | What it turns on | Before switching on |
|---|---|---|
| Now working on | The player on My work, with the clock and Pop out | Nothing to set up. Try Done once on a test ticket (below). |
| Requester updates first | Owed updates play in the player before normal work | Needs Now working on. |
| Safe on two computers | One writer per person; a second computer is view-only | Everyone runs **Restart Core Work Hub** once after the update, then do the check in section 5a. |
| Dispatcher basics | First reply on Intake, next-update dates, owner rules, reasons for priority changes | Open Settings → Priority standard and check P1 "first reply": a value saved there earlier (1 hour) wins over the new default of 2 business hours. |

**One test ticket, five minutes (Now working on).** Use a Service Desk test ticket whose requester is a mailbox you can read.
1. Connect yourself to Service Desk (section 7b), assign the ticket to yourself and start it from My work.
2. Press Done, write a sentence you will recognise, press Send and get next.
3. In Service Desk: the ticket is closed, the resolution holds your sentence, and Conversations has no extra note.
4. In the mailbox: count the emails. One is right. Two means Service Desk's own notification rules send both a "resolved" and a "closed" email; change that in Service Desk (Admin → Automation → Notification Rules), not in the hub.
5. On a second test ticket press Stuck on "A vendor": the status changes to your waiting status and one note is posted. Count the emails again.

**Edge and sleeping tabs.** Edge puts background tabs to sleep, which stops alerts and, after 30 minutes, lets the hub's helper stop. On each computer add `127.0.0.1` to Edge → Settings → System and performance → "Never put these sites to sleep" (or set the `SleepingTabsBlockedForUrls` policy). The clock is not lost if a tab does sleep: it stops at the last moment it was seen and asks "Away N minutes. Count it?" on return.

**Settings with no page.** Holidays, work hours and the go-live date for the reply and update clocks are lines in `hub-config.json` under `commStandard`, for example `"commStandard": { "enforceFrom": "2027-01-04", "holidays": ["2027-01-18"] }`. WIP limits, levels and the start date for aging are on the Settings pages.

## 12b. The five switches added on January 3 (Settings → Features)

All five start **off**; with all of them off the hub behaves exactly as build 38bf977.

| Switch | What it turns on | Needs |
|---|---|---|
| Dispatcher's desk | The desk on My work for whoever is on support: catch, nudge, escalate, handoff, rest of the day | **Dispatcher basics** on (without it the switch does nothing). Works with the player on or off. |
| Alerts that reach people | One desktop-alert switch per person, old alerts and new | Each person answers "Turn on" once per computer. Hub tab kept open; `127.0.0.1` on Edge's never-sleep list. |
| Remember the fix | "What fixed it?" on Done, shown under Seen this before | The line is on the player's Done sheet and the desk; without the player it is added on the finished ticket. |
| Everything inside the ticket | Steps, Get approval, Escalate, ask to lower a priority | Nothing. Works with the desk off. |
| Manager's view | Overview plays one decision at a time for the manager | Manager only. Best with the desk and inside-the-ticket on, since those create the decisions. |

- **One kind of escalation.** The desk's Escalate now, a ticket's Escalate / Get approval, and the manager's cards are the same record (an Ask for help with extra fields), so an answer given in one place shows in the others. A tab still on 38bf977 shows them as ordinary help requests.
- **Escalation times** are the ones already in the communication standard: a P1 goes to the manager 30 business minutes after it was missed, everything else one business day after. Holidays and work hours are respected. A nudge answered with a date holds the count until that date.
- **What is saved in the shared folder by these pieces:** nudges and escalations carry times, people and states only; the handoff note carries ticket numbers, owners, dates and the dispatcher's one line; steps are the owner's own short notes (80 characters, numbers masked); the fix is one line (200 characters, numbers of 8–19 digits masked). A fix cannot be deleted, only corrected; the earlier wording stays in the ticket's history.
- **Alerts come from the open hub tab only.** Tab or Edge closed, or the tab asleep: no alerts until it is opened again, then one grouped alert. Windows' own Do not disturb hides alerts too, including a P1.
- **Manager's view:** Talk first is remembered on that computer only. The sidebar badge still counts tickets to grade and with no owner, so it can differ from the number of cards.
- **Restart:** the helper did not change from 38bf977. Coming from 38bf977 everyone only needs Ctrl+F5; coming from anything older, everyone runs Restart Core Work Hub once.

**Live checks (a few minutes each)**
1. *Desk:* switch on Dispatcher basics and Dispatcher's desk. As the person on support open My work: the desk shows. File one test ticket with its first reply. Nudge a teammate on a ticket; on their PC the nudge shows between tasks; they answer with a date; the answer comes back to the desk with a draft. Press Escalate now on a test ticket: it is the top row of your Needs you.
2. *Handoff:* on Support rotation press "Copy handoff note" and paste it anywhere: it lists open P1s and P2s with owners, not filed or assigned, updates promised in the next 3 business days, and waiting on a vendor.
3. *Alerts:* on two computers answer Turn on. Put the hub behind another window on A; from B mention A in a comment. Within about 20 seconds A gets "<name> mentioned you on #<number>"; clicking it opens the ticket. Start Focus on A and mention again: nothing arrives until Focus ends.
4. *Remember the fix:* in the player press Done on a low-priority test ticket and type a fix that includes a made-up 9-digit number. After the next sync, open a ticket with a similar title: Seen this before shows the line with the number masked. Open the closed ticket and press Correct it.
5. *Inside the ticket:* an analyst adds two steps, ticks one, and presses Get approval with one line. On your PC press Not yet with a reason. The analyst sees it on the ticket and in the player; nothing changed in Service Desk.
6. *Manager's view:* open Overview: "Needs your call" shows one card. Press Talk first on one (a Teams chat opens, the card leaves until the next business day) and Approve on another. Open the hub as a viewer: the old "Needs you" shows and no "Too much" mark anywhere.

## 12c. Two more switches (Settings → Features)

Both start **off** and both need **Now working on (the player)**.

| Switch | What it turns on |
|---|---|
| List view with the timer | Each person chooses Player or List on My work (remembered per computer; everyone starts on Player). Also saves how long each interruption took, in both views. |
| Small player that stays | "Pop out when I start", the small player staying open across hub pages, and the interruption shown in it. Separate because the small player depends on Edge. |

- **Interruption minutes** are saved when the person resumes after a Teams message, walk-up, phone call or email: whole minutes, 1 to 480. Nothing is saved for a break, an urgent ticket, a pause under 30 seconds, or a pause never resumed that day. The Interruptions page (manager only) shows "Time lost to interruptions"; each person sees their own in Where today went. Like every change, the minutes are also in the audit log, which managers and leadership viewers can open.
- **Not in this build:** timing help given to a teammate. It is planned with the time-off assignment rules.

**Live checks**
1. *List view:* switch it on. On My work choose List, Start a row, Pause → Phone call, wait two minutes, Resume. Where today went shows Interruptions 0h 02m, and your Interruptions page shows it under that person.
2. *Small player (real Edge):* switch it on, tick "Pop out when I start", press Start, then open the Board. The small window opens, stays on top of other programs and keeps ticking. If it does not open, leave this switch off; nothing else depends on it.

## 13. Data, privacy and security

- **Stored:** ticket metadata only (ID, subject, status, technician, dates, SLA, department, sub-category). No descriptions or notes (they can be viewed live in a ticket's details, see below, but are never saved). Card/account-number patterns in subjects are masked.
- **Token:** only in Credential Manager on the sync PC; read-only technician.
- **Access:** NTFS on the folder, set by `Set-HubPermissions.ps1`: the team reads everything and adds only to its own change file; only managers change the app, Settings and `tickets.json`; Matt reads only.
- **Identity:** with the desktop icon, from the Windows sign-in (each helper writes only its own user's file). The Edge fallback (no desktop icon) is view only: it can't make changes, because there the name is picked from a list rather than taken from the Windows sign-in. The change file’s owner on disk shows who wrote it, and the **Audit log** shows every change with before → after.
- **Tamper-evident trail:** the helper, not the page, stamps each change with the PC's clock (`_t`) and links it to the line before (`_p`, the previous line's SHA-256), to the latest line of everyone else's file (`_w`), and to itself (`_h`). The page's own clock is kept as `clientTs`. **Audit log → Check the audit trail** recomputes everything and reports a line edited after it was saved, lines removed or moved, a hand-written line slipped in, time going backwards, or a whole file rewritten (the other files no longer find the line they vouched for). Limits: there's no secret key, so someone with write access who rewrites a file and every file that vouches for it, consistently, could pass the check; the share's backups and the NTFS lockdown (each person can only add to their own file) are what stop that. Lines written before this update are counted as "older" and not judged.
- **Avatars:** people can pick a colour, emoji or photo for themselves (never for someone else). A photo is cropped and shrunk to 128 px (about 10 KB) and stored in that person's change file. “Use my Windows picture” reads only the account picture Windows keeps for the signed-in user (`C:\Users\Public\AccountPictures\<SID>` or `%APPDATA%\Microsoft\Windows\AccountPictures`); it is not uploaded anywhere else.
- **New tickets from the hub:** **Settings → Service Desk → New tickets made from the hub** sets the group (blank = the group most of the team's tickets are in) and what they're filed under (default "New Work"). The helper looks the name up in Service Desk's request templates, then request types, categories and statuses, and uses the first match (spelling as in Service Desk, any capitals). If Service Desk refuses part of it, the ticket is still created with less and the person is told what was left off. Needs the CREATE permission on each person's connection (already part of it). The form sends requester, category, sub-category and item by name (Service Desk checks them; suggestions come from tickets the sync has seen). The vendor ticket ID goes at the end of the description. Service Desk's own Impact and Priority keep their defaults; the hub's grade is the hub's. The ticket link is the Service Desk address of the ticket (Cloud: `<base>/ui/requests/<id>/details`), which requesters open through the self-service portal.
- **Service Desk notes and history:** shown in a ticket's details only when someone presses Show. Their own helper reads them live from Service Desk with their own sign-in (read access), turns the HTML into plain text, and hands it to their window. Nothing is written to the shared folder or the helper log (the log notes only that a ticket's history was read and how many entries). Card-like numbers are masked on screen. The shared folder still holds ticket metadata only.
- **Team room:** posts, replies and reactions are events in each person's change file, so they are kept and audited like everything else. Numbers that look like card or account numbers are masked before they're saved. Taking a post down hides it in the feed; the audit log keeps it. Viewers can read but not post. Keep it about work: it is not a place for member information.
- **Presence:** each person's helper overwrites `presence\<username>.json` every minute or so while the hub is open: activity (active, idle, in the background, closed), the time the helper last saw it, and any status the person set (message up to 80 characters, when it clears). With the player on it can also hold the id of the item the person has on and one of on / paused / stuck: no title, no minutes, no reason. The helper writes only its own user's file and stamps the time itself. Nothing else is recorded, no history is kept, and time-off reasons are never shown.
- **Backups:** covered by the share’s backup. Size grows slowly (a few MB a year).

## 14. Troubleshooting

| Symptom | Fix |
|---|---|
| Icon does nothing | Run `Core Work Hub.bat` from the shared folder to see the message; usually Python is missing. Check `%LOCALAPPDATA%\CoreWorkHub\launcher.log`. |
| “You're not on the hub yet” | Add their Windows username to `people` in `hub-config.json`. |
| “Lost connection to the hub helper” / blank page | The helper stopped (idle 30 min, or PC asleep). Double-click the icon again. |
| “Sync problem”, or the hub stops updating | In the hub: your picture → **Restart the connection** (a fresh helper opens a new window). If the page can't reach the helper: Start menu → **Restart Core Work Hub**, or double-click the desktop icon (it ends a helper that isn't answering and starts a new one). To stop it completely: Start menu → **Stop Core Work Hub**. Nothing is lost: changes are already saved in the shared folder. |
| “Open this page in Microsoft Edge” | Edge fallback only: it was opened in another browser. Use Edge. |
| Folder prompt every time (fallback) | Choose “Allow on every visit”; or the Edge policy resets permissions (see step 5). |
| “Could not save your change” | Moving cards etc.: the person can't write their own `changes\<username>.jsonl` (rerun `Set-HubPermissions.ps1`; Matt is read-only by design). Settings or CSV import: only managers can, by design. |
| “Read-only” in the sidebar, in Edge | The Edge fallback is view only. Open the hub from the desktop icon to make changes. |
| Auto-import shows “over 3 hours old” | The hourly export or the copy task stopped. Check `%LOCALAPPDATA%\CoreWorkHub\export-copy.log` and that OneDrive is syncing. |
| No tickets / stale tickets | Check `%LOCALAPPDATA%\CoreWorkHub\sync.log` on the sync PC; run the sync with `-Test`. |
| sync.log says “FAILED: Service Desk returned N tickets, down from M” | The sync refused to replace the board with a much shorter list (a renamed group or lost access looks exactly like this). Check the group name with `-ListGroups` and the sync account's access. If the drop is real, run the sync once with `-Force`. |
| sync.log says “FAILED: the existing tickets.json can't be read” | The file is damaged or was being written. The sync leaves it alone. Run again; if it persists, run once with `-Force` to replace it. |
| sync.log says the sync's memory file can't be read | A run was cut off while saving `sync-state.json`. With Wrike writing on, restore it from backup or run once with `-WrikeReadOnly`; otherwise it is set aside automatically and the sync carries on. |
| A toast says “Not applied: …” | The change was saved but the hub's rules turned it down (someone else took the card first, the item already exists, not your card). The reason is in the message and in the Audit log. |
| “Switch Core Work Hub version” says files don't match and puts them right | An earlier switch was cut off part-way. It finishes the job; nothing else to do. |
| Cloud: “Zoho refused: invalid_code” | The grant code expired (10 min) or was used. Generate a new one and rerun `Connect-ZohoServiceDesk.ps1` straight away. |
| Cloud: “invalid_client” | Wrong ID/secret, or wrong data centre: add `-AccountsUrl https://accounts.zoho.eu` (or `.in`, `.com.au`). |
| Cloud: “Zoho refused the refresh token” | The Self Client was deleted or access revoked. Reconnect (step 6A). |
| Sync error 401/403 | Key expired or the technician lacks view rights to the queue. Regenerate / fix the role, rerun `cmdkey`. |
| Owner shows initials only | That Service Desk technician isn’t matched to a hub person: set `sdName`, or match it in the import screen. |
| Wrong ticket links | Fix `ticketUrls.SD` (`{num}` vs `{id}`). |
| Clock seems off on holidays | Add the date to `commStandard.holidays`. |
| A line in the Audit log says “Ignored” | Someone without permission tried a change (e.g. a viewer), or a change file was edited by hand. “Unreadable change (skipped)” means a line that isn't a proper change (typed by hand, damaged, or from a different version): it is skipped and everything else carries on. |
