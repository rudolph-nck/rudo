#Requires -Version 7.0
<#
.SYNOPSIS
  Saves the Wrike permanent access token in Windows Credential Manager (CoreWorkHub-Wrike) for this Windows user,
  then runs the read-only API check. The token is typed at a hidden prompt: it never appears on screen, in the
  command history, or in any file.
#>
param([string] $CredentialName = 'CoreWorkHub-Wrike')

# -MemberDefinition already imports System.Runtime.InteropServices; adding it again fails on PowerShell 7.6+.
Add-Type -Namespace CoreWorkHub -Name WCredWriter -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
  public int Flags; public int Type; public string TargetName; public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
  public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredWrite([In] ref CREDENTIAL credential, int flags);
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
'@

Write-Host ''
Write-Host 'Core Work Hub - save the Wrike token' -ForegroundColor Cyan
Write-Host 'Paste the permanent access token from Wrike (Apps & Integrations > API). Nothing shows as you paste.'
$token = (Read-Host 'Wrike token' -AsSecureString | ConvertFrom-SecureString -AsPlainText).Trim()
if ($token.Length -lt 20) { throw 'That is too short to be a Wrike permanent token (it is a long string). Nothing was saved.' }
[CoreWorkHub.WCredWriter]::Write($CredentialName, 'token', $token)
$token = $null
Write-Host "Saved in Credential Manager as $CredentialName." -ForegroundColor Green
Write-Host ''
$check = Join-Path $PSScriptRoot 'Test-WrikeAccess.ps1'
if (Test-Path $check) { & $check -CredentialName $CredentialName } else { Write-Host "Now run: pwsh -File $check" }
