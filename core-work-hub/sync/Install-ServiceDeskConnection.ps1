<#
.SYNOPSIS
  Sets up one PC so its user can click "Connect Service Desk" in the Core Work Hub. Run once per person, on
  their PC, signed in as them (Windows PowerShell 5.1 or PowerShell 7 both work).

.DESCRIPTION
  The hub saves updates and pick-ups to Service Desk under each person's OWN name. For that, each person
  signs in to Zoho once from the hub ("Connect Service Desk"). This script stores the team's Zoho app
  details (Client ID, Client Secret, addresses) in this Windows user's Credential Manager as
  'CoreWorkHub-SDP-App'. The person's own sign-in is stored separately ('CoreWorkHub-SDP-User') when
  they click Connect.

  Nothing is written to the shared folder, the hub page, the logs or the code. Don't email or paste the
  Client Secret anywhere: type it in here, on the person's PC.

  Before the first run: register the app once (see SERVICE-DESK-WRITES.md). Use the same Client ID and
  Secret on every PC.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Install-ServiceDeskConnection.ps1
  powershell -ExecutionPolicy Bypass -File .\Install-ServiceDeskConnection.ps1 -Remove
#>
param(
  [string] $ServiceDeskUrl = 'https://servicedesk.additionfi.com/app/itdesk',
  # Zoho accounts server for your data centre: .com (US), .eu, .in, .com.au, .jp, .ca
  [string] $AccountsUrl = 'https://accounts.zoho.com',
  [string] $RedirectUri = 'http://localhost:47600/callback',
  [string] $CredentialName = 'CoreWorkHub-SDP-App',
  # Take the app details off this PC (also disconnects this person: their sign-in is useless without them).
  [switch] $Remove
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# Keep the window open at the end (and on any error), so a double-click or "Run with PowerShell" shows the result.
function Wait-Close { try { [void](Read-Host 'Press Enter to close') } catch { } }
trap { Write-Host ''; Write-Host "Stopped: $($_.Exception.Message)" -ForegroundColor Red; Write-Host 'Nothing was saved. Fix that and run this again.'; Wait-Close; exit 1 }

# -MemberDefinition already imports System.Runtime.InteropServices; adding it again fails on PowerShell 7.6+.
Add-Type -Namespace CoreWorkHub -Name SdAppCred -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
  public int Flags; public int Type; public string TargetName; public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
  public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredWrite([In] ref CREDENTIAL credential, int flags);
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredDelete(string target, int type, int flags);
public static void Write(string target, string user, string secret) {
  byte[] b = System.Text.Encoding.Unicode.GetBytes(secret);
  var c = new CREDENTIAL();
  c.Type = 1;            // CRED_TYPE_GENERIC
  c.Persist = 2;         // CRED_PERSIST_LOCAL_MACHINE: this Windows user on this PC, survives sign-out
  c.TargetName = target;
  c.UserName = user;
  c.CredentialBlobSize = b.Length;
  c.CredentialBlob = Marshal.AllocHGlobal(b.Length);
  try {
    Marshal.Copy(b, 0, c.CredentialBlob, b.Length);
    if (!CredWrite(ref c, 0)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  } finally { Marshal.FreeHGlobal(c.CredentialBlob); }
}
public static bool Delete(string target) { return CredDelete(target, 1, 0); }
'@

if ($Remove) {
  $a = [CoreWorkHub.SdAppCred]::Delete($CredentialName)
  $u = [CoreWorkHub.SdAppCred]::Delete('CoreWorkHub-SDP-User')
  Write-Host ($(if ($a -or $u) { 'Removed. The hub can no longer save to Service Desk from this PC.' } else { 'Nothing to remove on this PC.' })) -ForegroundColor Green
  Wait-Close
  return
}

function Assert-Https([string] $url, [string] $what) {
  $u = $null
  if (-not [Uri]::TryCreate($url, [UriKind]::Absolute, [ref] $u) -or $u.Scheme -ne 'https') { throw "$what must be an https:// address: $url" }
}
Assert-Https $ServiceDeskUrl 'The Service Desk address'
Assert-Https $AccountsUrl 'The Zoho accounts address'
if ($RedirectUri -notmatch '^http://(localhost|127\.0\.0\.1):\d{2,5}/callback$') { throw "The redirect address must look like http://localhost:47600/callback (got $RedirectUri)." }

Write-Host ''
Write-Host "Core Work Hub - let $env:USERNAME save to Service Desk from the hub" -ForegroundColor Cyan
Write-Host "Service Desk:  $ServiceDeskUrl"
Write-Host "Zoho accounts: $AccountsUrl"
Write-Host "Redirect:      $RedirectUri   (must match the app registration exactly)"
Write-Host ''
Write-Host 'From the Zoho API Console -> Core Work Hub (Server-based Application) -> Client Secret tab:'
$clientId = (Read-Host 'Client ID').Trim()
$sec = Read-Host 'Client Secret (typing is hidden)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $clientSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
if (-not $clientId -or -not $clientSecret) { throw 'Client ID and Client Secret are both needed.' }
if ($clientId -notmatch '^1000\.[A-Za-z0-9]+$') { Write-Warning 'That Client ID doesn''t look like a Zoho one (they start with 1000.). Saving anyway.' }

$json = @{
  client_id     = $clientId
  client_secret = $clientSecret
  accounts      = $AccountsUrl.TrimEnd('/')
  base_url      = $ServiceDeskUrl.TrimEnd('/')
  redirect_uri  = $RedirectUri
} | ConvertTo-Json -Compress
[CoreWorkHub.SdAppCred]::Write($CredentialName, 'zoho-app', $json)
$clientSecret = $null

Write-Host ''
Write-Host "Done. Saved in Windows Credential Manager as '$CredentialName' (this Windows user on this PC only)." -ForegroundColor Green
Write-Host ''
Write-Host 'This PC is set up, but you are NOT connected yet. Two more steps:' -ForegroundColor Yellow
Write-Host '  1. Double-click "Restart Core Work Hub.bat" in the hub folder (once, after the update).'
Write-Host '  2. In the hub: My work -> Connect (or your picture -> Service Desk connection -> Connect Service Desk).'
Write-Host '     A Zoho tab opens: sign in, click Accept, then go back to the hub. It says Connected.'
Wait-Close
