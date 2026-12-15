#Requires -Version 7.0
<#
.SYNOPSIS
  Shows what the Wrike part of the sync WOULD do, without changing anything in Wrike: who it matched, what it would
  file into the team folder (by space and by person), and what the hub will show. Run it before turning writes on:
    New-Item -ItemType File "$PSScriptRoot\wrike-writes-on"
  Uses the token saved by Save-WrikeToken.ps1 (Credential Manager: CoreWorkHub-Wrike).
#>
param(
  [string] $HubFolder = 'I:\Core\Hub',
  [string] $CredentialName = 'CoreWorkHub-Wrike',
  [string] $Space = 'IT Core',
  [string] $Folder = 'Projects',
  [string[]] $TeamGroups = @(),
  [string] $Host_ = 'https://www.wrike.com'
)

# -MemberDefinition already imports System.Runtime.InteropServices; adding it again fails on PowerShell 7.6+.
Add-Type -Namespace CoreWorkHub -Name PCred -MemberDefinition @'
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

$token = [CoreWorkHub.PCred]::Read($CredentialName)
if (-not $token -or -not $token.Trim()) { throw "No Wrike token saved. Run: pwsh -File `"$PSScriptRoot\Save-WrikeToken.ps1`"" }
. (Join-Path $PSScriptRoot 'WrikeSync.ps1')

$r = Invoke-WrikeSync -Token $token -HubFolder $HubFolder -Space $Space -Folder $Folder -TeamGroups $TeamGroups -Host_ $Host_ -ReadOnly
Write-Host ''
Write-Host "Wrike preview: nothing was changed" -ForegroundColor Cyan
$r.Log | Where-Object { $_ -notlike 'Wrike (read-only): would*' } | ForEach-Object { Write-Host "  $_" }

$would = @($r.Log | Where-Object { $_ -like "Wrike (read-only): would file*" })
Write-Host ''
Write-Host "Would file $($would.Count) task(s) from other spaces into $Space → $Folder. By space:"
$would | ForEach-Object { if ($_ -match "\(from (.+)\) into") { $Matches[1] } } | Group-Object | Sort-Object Count -Descending |
  ForEach-Object { Write-Host ("  {0,5}  {1}" -f $_.Count, $_.Name) }

$open = @($r.Rows | Where-Object { -not $_.PSObject.Properties['closed'] })
Write-Host ''
Write-Host "The hub will show $($open.Count) open Wrike item(s). By person:"
$open | ForEach-Object { if ($_.PSObject.Properties['source_owner']) { ($_.source_owner -split ', ')[0] } else { '(no one yet: Intake)' } } |
  Group-Object | Sort-Object Count -Descending | ForEach-Object { Write-Host ("  {0,5}  {1}" -f $_.Count, $_.Name) }

Write-Host ''
Write-Host 'Copy the counts above back to Claude (names and counts only, no task titles).' -ForegroundColor Green
Write-Host "When it looks right, turn on writes:  New-Item -ItemType File `"$PSScriptRoot\wrike-writes-on`"" -ForegroundColor Green
