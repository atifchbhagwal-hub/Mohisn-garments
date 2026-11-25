# mg-label.ps1 - Mohsin Garments label printer program v1.0 (2026-11-25)
# App (Chrome) "Items -> Barcode -> Print" ka RAW data (EPL / ZPL) is program ko deti hai, yeh seedha label printer ko bhejta hai.
# Koi print khirki nahi. Sirf isi PC (127.0.0.1:47920) par sunta hai, sirf Mohsin Garments ki website ko jawab deta hai.
# Sirf woh printer chhoota hai jo app bheje (label printer) - bill wala Epson waise hi rehta hai.
# Windows PowerShell 5.1. File sirf ASCII + CRLF rakhein (5.1 bina BOM ki file ANSI parhta hai).
$ErrorActionPreference = 'Continue'
$VER = '1.0'
$PORT = 47920
$ALLOW = @('https://atifchbhagwal-hub.github.io')
$DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$LOG = Join-Path $DIR 'mg-label.log'
$IS_WIN = ($env:OS -eq 'Windows_NT')

function Log([string]$m) {
  try {
    Add-Content -LiteralPath $LOG -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) -Encoding UTF8
    $fi = Get-Item -LiteralPath $LOG -ErrorAction SilentlyContinue
    if ($fi -and $fi.Length -gt 512KB) { Move-Item -LiteralPath $LOG -Destination ($LOG + '.old') -Force }
  } catch {}
}

if ($IS_WIN) {
  try { Add-Type -AssemblyName System.Drawing } catch {}
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class MgRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  public static string Send(string printer, byte[] data, string doc) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "Printer nahi khula (" + Marshal.GetLastWin32Error() + ")";
    try {
      DOCINFO di = new DOCINFO(); di.pDocName = doc; di.pDataType = "RAW";
      if (StartDocPrinter(h, 1, di) == 0) return "Print job shuru nahi hua (" + Marshal.GetLastWin32Error() + ")";
      try {
        StartPagePrinter(h);
        int w;
        bool ok = WritePrinter(h, data, data.Length, out w);
        EndPagePrinter(h);
        if (!ok || w != data.Length) return "Data poora nahi gaya (" + Marshal.GetLastWin32Error() + ")";
        return "";
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
}

# JSON string (sirf ASCII bahar - baqi \uXXXX)
function J([string]$s) {
  if ($null -eq $s) { return 'null' }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  foreach ($ch in $s.ToCharArray()) {
    $c = [int]$ch
    if ($ch -eq '"') { [void]$sb.Append('\"') }
    elseif ($ch -eq '\') { [void]$sb.Append('\\') }
    elseif ($c -lt 32 -or $c -gt 126) { [void]$sb.Append('\u' + $c.ToString('x4')) }
    else { [void]$sb.Append($ch) }
  }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Get-Printers {
  $list = New-Object System.Collections.ArrayList
  if ($env:MG_FAKE_PRINTERS) { foreach ($p in ($env:MG_FAKE_PRINTERS -split ';')) { if ($p) { [void]$list.Add($p) } }; return $list.ToArray() }
  try { $t = [type]'System.Drawing.Printing.PrinterSettings'; foreach ($p in $t::InstalledPrinters) { [void]$list.Add([string]$p) } } catch {}
  if ($list.Count -eq 0 -and $IS_WIN) { try { foreach ($p in (Get-CimInstance Win32_Printer -ErrorAction Stop)) { [void]$list.Add([string]$p.Name) } } catch {} }
  return $list.ToArray()
}

function Send-Raw([string]$printer, [byte[]]$bytes, [string]$doc) {
  if ($IS_WIN) { return [MgRaw]::Send($printer, $bytes, $doc) }
  # Windows ke ilawa (sirf jaanch): file mein likh do
  try { [System.IO.File]::WriteAllBytes((Join-Path $DIR ('test-print-' + (Get-Date -Format 'HHmmssfff') + '.bin')), $bytes); return '' } catch { return $_.Exception.Message }
}

function Origin-Ok([string]$o) {
  if (-not $o) { return $false }
  if ($ALLOW -contains $o) { return $true }
  if ($o -match '^http://(localhost|127\.0\.0\.1)(:\d+)?$') { return $true }   # isi PC ka page (jaanch)
  return $false
}

function Read-Req($client) {
  try { return (Read-Req2 $client) } catch { return $null }   # der / toota rabta = chup (log nahi bharta)
}
function Read-Req2($client) {
  $client.ReceiveTimeout = 3000
  $st = $client.GetStream()
  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 16384
  $hEnd = -1
  $txt = ''
  while ($hEnd -lt 0) {
    $n = $st.Read($buf, 0, $buf.Length)
    if ($n -le 0) { break }
    $ms.Write($buf, 0, $n)
    if ($ms.Length -gt 4MB) { return $null }
    $txt = [System.Text.Encoding]::ASCII.GetString($ms.ToArray())
    $hEnd = $txt.IndexOf("`r`n`r`n")
  }
  if ($hEnd -lt 0) { return $null }
  $lines = $txt.Substring(0, $hEnd) -split "`r`n"
  $first = $lines[0] -split ' '
  if ($first.Count -lt 2) { return $null }
  $req = @{ method = $first[0].ToUpper(); path = ($first[1] -split '\?')[0]; h = @{}; body = ''; st = $st }
  for ($i = 1; $i -lt $lines.Count; $i++) {
    $k = $lines[$i].IndexOf(':')
    if ($k -gt 0) { $req.h[$lines[$i].Substring(0, $k).Trim().ToLower()] = $lines[$i].Substring($k + 1).Trim() }
  }
  $len = 0
  if ($req.h.ContainsKey('content-length')) { [void][int]::TryParse([string]$req.h['content-length'], [ref]$len) }
  if ($len -lt 0 -or $len -gt 4MB) { return $null }
  $all = $ms.ToArray()
  $body = New-Object System.IO.MemoryStream
  $have = $all.Length - ($hEnd + 4)
  if ($have -gt 0) { $body.Write($all, $hEnd + 4, $have) }
  while ($body.Length -lt $len) {
    $n = $st.Read($buf, 0, $buf.Length)
    if ($n -le 0) { break }
    $body.Write($buf, 0, $n)
  }
  $req.body = [System.Text.Encoding]::UTF8.GetString($body.ToArray())
  return $req
}

function Send-Resp($st, [int]$code, [string]$json, [string]$origin) {
  $names = @{ 200 = 'OK'; 204 = 'No Content'; 400 = 'Bad Request'; 403 = 'Forbidden'; 404 = 'Not Found' }
  $b = [System.Text.Encoding]::UTF8.GetBytes($json)
  $h = "HTTP/1.1 $code " + $names[$code] + "`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: " + $b.Length + "`r`nCache-Control: no-store`r`nConnection: close`r`n"
  if ($origin) { $h += "Access-Control-Allow-Origin: $origin`r`nVary: Origin`r`nAccess-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type`r`nAccess-Control-Allow-Private-Network: true`r`nAccess-Control-Max-Age: 600`r`n" }
  $h += "`r`n"
  $hb = [System.Text.Encoding]::ASCII.GetBytes($h)
  $st.Write($hb, 0, $hb.Length)
  if ($b.Length -gt 0) { $st.Write($b, 0, $b.Length) }
  $st.Flush()
}

function Handle($client) {
  $req = Read-Req $client
  if ($null -eq $req) { return }
  $st = $req.st
  $o = [string]$req.h['origin']
  $ok = Origin-Ok $o
  $ao = ''
  if ($ok) { $ao = $o }
  if ($o -and -not $ok) { Log ('ROKA (website allowed nahi): ' + $o); Send-Resp $st 403 '{"ok":false,"err":"Yeh website allowed nahi"}' ''; return }
  if ($req.method -eq 'OPTIONS') { Send-Resp $st 204 '' $ao; return }
  if ($req.method -eq 'GET' -and ($req.path -eq '/ping' -or $req.path -eq '/')) {
    $pr = @(Get-Printers)
    $names = @()
    foreach ($p in $pr) { $names += (J $p) }
    Send-Resp $st 200 ('{"ok":true,"v":' + (J $VER) + ',"pc":' + (J $env:COMPUTERNAME) + ',"printers":[' + ($names -join ',') + ']}') $ao
    return
  }
  if ($req.method -eq 'POST' -and $req.path -eq '/print') {
    if (-not $ok) { Send-Resp $st 403 '{"ok":false,"err":"Sirf app se"}' ''; return }
    $j = $null
    try { $j = $req.body | ConvertFrom-Json } catch {}
    if ($null -eq $j) { Send-Resp $st 400 '{"ok":false,"err":"Ghalat data"}' $ao; return }
    $printer = [string]$j.printer
    $doc = [string]$j.doc
    if (-not $doc) { $doc = 'MG labels' }
    $pr = @(Get-Printers)
    if (-not $printer -or -not ($pr -contains $printer)) {
      Send-Resp $st 200 ('{"ok":false,"err":' + (J ('Printer "' + $printer + '" is PC par nahi mila')) + '}') $ao
      return
    }
    $bytes = $null
    try { $bytes = [Convert]::FromBase64String([string]$j.data) } catch {}
    if ($null -eq $bytes -or $bytes.Length -lt 2 -or $bytes.Length -gt 3MB) { Send-Resp $st 400 '{"ok":false,"err":"Label ka data ghalat"}' $ao; return }
    $err = Send-Raw $printer $bytes $doc
    if ($err) {
      Log ('PRINT NAHI ' + $printer + ' ' + $bytes.Length + 'B: ' + $err)
      Send-Resp $st 200 ('{"ok":false,"err":' + (J $err) + '}') $ao
    } else {
      Log ('PRINT ok ' + $printer + ' ' + $bytes.Length + 'B ' + $doc)
      Send-Resp $st 200 ('{"ok":true,"bytes":' + $bytes.Length + '}') $ao
    }
    return
  }
  Send-Resp $st 404 '{"ok":false,"err":"Nahi mila"}' $ao
}

$listener = New-Object System.Net.Sockets.TcpListener -ArgumentList ([System.Net.IPAddress]::Loopback), $PORT
try { $listener.Start() } catch { Log ('Port ' + $PORT + ' pehle se istemal mein (program shayad pehle se chal raha hai) - yeh wala band'); exit 0 }
Log ('mg-label v' + $VER + ' chal raha hai - 127.0.0.1:' + $PORT)
while ($true) {
  $client = $null
  try {
    $client = $listener.AcceptTcpClient()
    Handle $client
  } catch {
    Log ('Ghalti: ' + $_.Exception.Message)
  } finally {
    if ($client) { try { $client.Close() } catch {} }
  }
}
