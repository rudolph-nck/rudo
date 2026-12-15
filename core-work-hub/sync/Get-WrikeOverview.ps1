#Requires -Version 7.0
<#
.SYNOPSIS
  Read-only overview of what the Wrike token can see, to choose what the hub should bring in: each space with its
  active / finished project counts, the busiest folders, and your own active tasks. Writes nothing to Wrike.
  Uses the token saved by Save-WrikeToken.ps1 (Credential Manager: CoreWorkHub-Wrike).
#>
param([string] $CredentialName = 'CoreWorkHub-Wrike', [string] $Host_ = 'https://www.wrike.com')

# -MemberDefinition already imports System.Runtime.InteropServices; adding it again fails on PowerShell 7.6+.
Add-Type -Namespace CoreWorkHub -Name WCred -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL { public int Flags; public int Type; public string TargetName; public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob;
  public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CredRead(string t, int type, int f, out IntPtr c);
[DllImport("advapi32.dll")] public static extern void CredFree(IntPtr b);
public static string Read(string t) { IntPtr p; if (!CredRead(t, 1, 0, out p)) return null;
  try { var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
    if (c.CredentialBlob == IntPtr.Zero || c.CredentialBlobSize == 0) return "";
    return Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2); } finally { CredFree(p); } }
'@

$token = [CoreWorkHub.WCred]::Read($CredentialName)
if (-not $token -or -not $token.Trim()) { throw "No Wrike token saved. Run: pwsh -File `"$PSScriptRoot\Save-WrikeToken.ps1`"" }
$h = @{ Authorization = "bearer $token" }
function Get-Wrike([string] $path) { (Invoke-RestMethod -Uri ($Host_ + $path) -Headers $h -TimeoutSec 60).data }

$me = @(Get-Wrike '/api/v4/contacts?me=true')[0]
Write-Host ''
Write-Host "Wrike overview for $($me.firstName) $($me.lastName)" -ForegroundColor Cyan
Write-Host ''

$finished = @('Completed', 'Cancelled')
$rows = foreach ($s in @(Get-Wrike '/api/v4/spaces')) {
  $projects = @(Get-Wrike "/api/v4/spaces/$($s.id)/folders?project=true" | Where-Object { $_.project })
  $active = @($projects | Where-Object { $finished -notcontains $_.project.status })
  $mine = @($active | Where-Object { @($_.project.ownerIds) -contains $me.id })
  [pscustomobject]@{
    Space            = $s.title
    'Active projects' = $active.Count
    'Finished'        = $projects.Count - $active.Count
    'You own (active)' = $mine.Count
  }
}
$rows | Sort-Object 'Active projects' -Descending | Format-Table -AutoSize | Out-String -Width 200 | Write-Host

$myTasks = @(Get-Wrike "/api/v4/tasks?responsibles=[`"$($me.id)`"]&status=Active&pageSize=1000")
Write-Host "Active tasks assigned to you: $($myTasks.Count)"
Write-Host ''
Write-Host 'Nothing was changed in Wrike. Copy the table above back to Claude (it has space names and counts only).' -ForegroundColor Green
