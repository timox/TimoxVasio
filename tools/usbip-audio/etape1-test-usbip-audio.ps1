# Vasio - Etape 1 : test de faisabilite carte son USB virtuelle via usbip-win2
# A lancer dans PowerShell "Executer en tant qu'administrateur" :
#   powershell -ExecutionPolicy Bypass -File .\etape1-test-usbip-audio.ps1
# Ne touche pas a TimoxVasio. Ne redemarre pas le PC. Rapport ecrit dans rapport-etape1.txt.

$ErrorActionPreference = 'Stop'
$UsbipTag   = 'v.0.9.8.1'
$Work       = Join-Path $env:USERPROFILE 'source\vasio-uac-test'
$Report     = Join-Path $Work 'rapport-etape1.txt'
$AudioPort  = 5000
New-Item -ItemType Directory -Force -Path $Work | Out-Null
Set-Location $Work
"Rapport etape 1 - $(Get-Date -Format s)" | Set-Content $Report
function Log($m) { Write-Host $m; Add-Content $Report $m }
# Commande native : stderr ne doit pas arreter le script sous PowerShell 5.1
function Invoke-Native([scriptblock]$sb) { $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; try { & $sb 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $old } }

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Lance ce script dans un PowerShell ouvert en tant qu'administrateur."
}

function Get-ReleaseAsset($repo, $tag, $pattern) {
    $url = if ($tag) { "https://api.github.com/repos/$repo/releases/tags/$tag" } else { "https://api.github.com/repos/$repo/releases/latest" }
    $rel = Invoke-RestMethod -Uri $url -Headers @{ 'User-Agent' = 'vasio-test' }
    $a = $rel.assets | Where-Object { $_.name -like $pattern } | Select-Object -First 1
    if (-not $a) { throw "Aucun fichier '$pattern' dans $repo $($rel.tag_name) : $($rel.assets.name -join ', ')" }
    $dst = Join-Path $Work $a.name
    if (-not (Test-Path $dst)) { Invoke-WebRequest -Uri $a.browser_download_url -OutFile $dst -UseBasicParsing }
    Log "Telecharge : $($a.name) ($($rel.tag_name))"
    return $dst
}

function Show-Sig($path) {
    $s = Get-AuthenticodeSignature $path
    $signer = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '(aucun)' }
    Log ("  {0} : {1} | {2}" -f (Split-Path $path -Leaf), $s.Status, $signer)
    return $s
}

# --- 1. usbip-win2 ---------------------------------------------------------
# Pilote reellement utilise : chemin du service Windows (dans le DriverStore), pas un fichier pris au hasard
function Find-Sys($service) { $d = Get-CimInstance Win32_SystemDriver -Filter "Name='$service'" -ErrorAction SilentlyContinue
    if ($d -and $d.PathName) { $d.PathName -replace '^\\\?\?\\', '' } else { "service $service absent" } }
$env:Path += ";$env:ProgramFiles\USBip"
$udeSys    = Find-Sys 'usbip2_ude'
$usbipExe  = Get-Command usbip.exe -ErrorAction SilentlyContinue
if ((Test-Path $udeSys) -and $usbipExe) {
    Log "usbip-win2 deja installe : $($usbipExe.Source)"
} else {
    $setup = Get-ReleaseAsset 'vadimgrn/usbip-win2' $UsbipTag 'USBip-*-x64*.exe'
    Log "Signature de l'installeur :"
    $s = Show-Sig $setup
    if ($s.Status -ne 'Valid') { throw "Installeur non signe ou signature invalide : arret." }
    Log "Installation silencieuse (composants main + client)..."
    $p = Start-Process $setup -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/COMPONENTS=main,client' -Wait -PassThru
    Log "  code retour installeur : $($p.ExitCode)"
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
}

$udeSys    = Find-Sys 'usbip2_ude'
$filterSys = Find-Sys 'usbip2_filter'
Log "Signature des pilotes installes :"
$driversOk = $true
foreach ($sys in @($udeSys, $filterSys)) {
    if (-not (Test-Path $sys)) { Log "  MANQUANT : $sys"; $driversOk = $false; continue }
    $s = Show-Sig $sys
    Log "    $sys | SHA-256 $((Get-FileHash $sys -Algorithm SHA256).Hash)"
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'Microsoft') { $driversOk = $false }
}
$ts = (bcdedit /enum '{current}' | Select-String testsigning)
Log "  Mode test-signing : $(if ($ts) { $ts.Line.Trim() } else { 'non active' })"
$rootCa = Get-ChildItem Cert:\LocalMachine\Root | Where-Object { $_.Subject -match 'USBip' }
Log "  Certificat de test USBip dans les racines de confiance : $(if ($rootCa) { 'OUI (a retirer)' } else { 'non' })"
if (-not $driversOk) { throw "Pilotes absents ou non signes par Microsoft : arret avant tout test (rien d'autre n'a ete modifie)." }
$pending = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
Log "  Redemarrage en attente : $pending"

# --- 2. VIIPER + DualSense virtuelle ---------------------------------------
# Une vraie DualSense deja branchee rendrait le test ambigu (meme nom de point de terminaison)
if (Get-PnpDevice -Class AudioEndpoint -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'DualSense|Wireless Controller' }) {
    throw "Une DualSense est deja presente : debranche-la avant le test."
}
$viiper = Get-ReleaseAsset 'Alia5/VIIPER' $null 'viiper-windows-amd64.exe'
Log "Signature de VIIPER :"; Show-Sig $viiper | Out-Null
Get-Process viiper-windows-amd64 -ErrorAction SilentlyContinue | Stop-Process -Force
$srv = Start-Process $viiper -ArgumentList 'server' -PassThru `
        -RedirectStandardOutput (Join-Path $Work 'viiper.out.log') -RedirectStandardError (Join-Path $Work 'viiper.err.log')
Start-Sleep 3

function Api($cmd) {
    $c = [Net.Sockets.TcpClient]::new('127.0.0.1', 3242); $st = $c.GetStream()
    $b = [Text.Encoding]::UTF8.GetBytes("$cmd`0"); $st.Write($b, 0, $b.Length)
    $r = [IO.StreamReader]::new($st).ReadLine(); $c.Close(); return $r
}
$bus = (Api 'bus/create' | ConvertFrom-Json).busId
$add = Api ("bus/$bus/add " + (@{ type = 'dualsense_full'; deviceSpecific = @{ audio_port = $AudioPort } } | ConvertTo-Json -Compress))
Log "Appareil cree : $add"
$dev = ($add | ConvertFrom-Json).devId
# Flux de controle a garder ouvert, sinon VIIPER retire l'appareil apres 5 s
$ctl = [Net.Sockets.TcpClient]::new('127.0.0.1', 3242)
$hs = [Text.Encoding]::ASCII.GetBytes("bus/$bus/$dev`0"); $ctl.GetStream().Write($hs, 0, $hs.Length)

Log "Attente de l'enumeration Windows (20 s)..."
Start-Sleep 20
Log "Etat usbip :"; (Invoke-Native { usbip.exe port } | Out-String).Trim() -split "`n" | ForEach-Object { Log "  $_" }

# --- 3. Points de terminaison audio ----------------------------------------
$eps = Get-PnpDevice -Class AudioEndpoint -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'DualSense|Wireless Controller' }
$media = Get-PnpDevice -Class MEDIA -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'DualSense|Wireless Controller|USB Audio' }
Log "Peripheriques audio vus :"
foreach ($d in @($media) + @($eps)) { if ($d) {
    $svc = (Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName DEVPKEY_Device_Service -ErrorAction SilentlyContinue).Data
    Log ("  [{0}] {1} | statut {2} | service {3}" -f $d.Class, $d.FriendlyName, $d.Status, $svc) } }
if (-not $eps) { Log "  AUCUN point de terminaison audio DualSense trouve." }

# --- 4. Test micro (VIIPER -> Windows) et sortie (Windows -> VIIPER) -------
$audio = [Net.Sockets.TcpClient]::new('127.0.0.1', $AudioPort); $as = $audio.GetStream()
$rx = [ref]0L
$reader = [powershell]::Create().AddScript({
    param($s, $rx) $buf = New-Object byte[] 65536
    while ($true) { try { $n = $s.Read($buf, 0, $buf.Length) } catch { break }; if ($n -le 0) { break }; $rx.Value += $n }
}).AddArgument($as).AddArgument($rx)
$h = $reader.BeginInvoke()

# Tonalite 440 Hz stereo 48 kHz 16 bits envoyee comme micro pendant 15 s
$sr = 48000; $frame = New-Object byte[] (480 * 4)
for ($i = 0; $i -lt 480; $i++) { $v = [int16](8000 * [Math]::Sin(2 * [Math]::PI * 440 * $i / $sr))
    $lo = [byte]($v -band 0xFF); $hi = [byte](($v -shr 8) -band 0xFF)
    $frame[4*$i] = $lo; $frame[4*$i+1] = $hi; $frame[4*$i+2] = $lo; $frame[4*$i+3] = $hi }
$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
$micName = $null
if ($ffmpeg) {
    $list = Invoke-Native { & $ffmpeg.Source -hide_banner -list_devices true -f dshow -i dummy } | Out-String
    $micName = ([regex]'"([^"]*(DualSense|Wireless Controller)[^"]*)"\s*\(audio\)').Match($list).Groups[1].Value
}
$sw = [Diagnostics.Stopwatch]::StartNew()
$rec = $null
if ($micName) {
    $wav = Join-Path $Work 'micro-dualsense.wav'
    $rec = Start-Process $ffmpeg.Source -ArgumentList "-hide_banner -y -f dshow -i audio=`"$micName`" -t 10 `"$wav`"" -PassThru `
           -RedirectStandardError (Join-Path $Work 'ffmpeg-rec.log')
}
# Sortie : tonalite 880 Hz jouee par Windows sur le haut-parleur DualSense (waveOut)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class TonePlayer {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CAPS { public ushort mid, pid; public uint ver; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public uint formats; public ushort channels, reserved; public uint support; }
  [StructLayout(LayoutKind.Sequential)] struct FMT { public ushort tag, ch; public uint rate, bps; public ushort align, bits, cb; }
  [StructLayout(LayoutKind.Sequential)] struct HDR { public IntPtr data; public uint len, rec; public IntPtr user; public uint flags, loops; public IntPtr next, res; }
  [DllImport("winmm.dll")] static extern uint waveOutGetNumDevs();
  [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint waveOutGetDevCapsW(UIntPtr id, ref CAPS c, uint sz);
  [DllImport("winmm.dll")] static extern uint waveOutOpen(out IntPtr h, UIntPtr id, ref FMT f, IntPtr cb, IntPtr inst, uint fl);
  [DllImport("winmm.dll")] static extern uint waveOutPrepareHeader(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint waveOutUnprepareHeader(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint waveOutWrite(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint waveOutReset(IntPtr h);
  [DllImport("winmm.dll")] static extern uint waveOutClose(IntPtr h);
  static IntPtr h, hdr, data;
  public static string Start(string match, int seconds) {
    int dev = -1; string name = null;
    for (uint i = 0; i < waveOutGetNumDevs(); i++) { var c = new CAPS(); waveOutGetDevCapsW((UIntPtr)i, ref c, (uint)Marshal.SizeOf(c));
      if (c.name.Contains(match)) { dev = (int)i; name = c.name; break; } }
    if (dev < 0) return null;
    var f = new FMT { tag = 1, ch = 2, rate = 48000, bits = 16, align = 4, bps = 192000 };
    if (waveOutOpen(out h, (UIntPtr)(uint)dev, ref f, IntPtr.Zero, IntPtr.Zero, 0) != 0) return null;
    int n = 48000 * seconds; var pcm = new short[n * 2];
    for (int i = 0; i < n; i++) pcm[2*i] = pcm[2*i+1] = (short)(8000 * Math.Sin(2 * Math.PI * 880 * i / 48000.0));
    data = Marshal.AllocHGlobal(pcm.Length * 2); Marshal.Copy(pcm, 0, data, pcm.Length);
    var hd = new HDR { data = data, len = (uint)(pcm.Length * 2) };
    hdr = Marshal.AllocHGlobal(Marshal.SizeOf(hd)); Marshal.StructureToPtr(hd, hdr, false);
    uint sz = (uint)Marshal.SizeOf(hd); waveOutPrepareHeader(h, hdr, sz); waveOutWrite(h, hdr, sz);
    return name;
  }
  public static void Stop() {
    if (h == IntPtr.Zero) return;
    waveOutReset(h); waveOutUnprepareHeader(h, hdr, (uint)Marshal.SizeOf(typeof(HDR))); waveOutClose(h);
    Marshal.FreeHGlobal(hdr); Marshal.FreeHGlobal(data); h = IntPtr.Zero;
  }
}
'@
$spk = [TonePlayer]::Start('DualSense', 12)
Log "Lecture tonalite 880 Hz sur : $(if ($spk) { $spk } else { 'haut-parleur DualSense introuvable dans waveOut' })"
while ($sw.Elapsed.TotalSeconds -lt 15) { $as.Write($frame, 0, $frame.Length); Start-Sleep -Milliseconds 10 }
[TonePlayer]::Stop()
if ($rec) { $rec.WaitForExit(15000) | Out-Null
    $stats = Invoke-Native { & $ffmpeg.Source -hide_banner -i $wav -af volumedetect -f null NUL } | Out-String
    $dur = ([regex]'Duration: ([\d:.]+)').Match($stats).Groups[1].Value
    $mean = ([regex]'mean_volume: ([-\d.]+ dB)').Match($stats).Groups[1].Value
    Log "Test micro : enregistrement '$micName' duree $dur, volume moyen $mean (attendu : ~10 s et environ -15 dB)"
} else { Log "Test micro : ffmpeg absent ou micro DualSense introuvable dans dshow, test non fait." }
Log ("Test sortie : {0} octets recus de Windows sur le port audio en 15 s (attendu : > 0 pendant la lecture)" -f $rx.Value)

# --- 5. Nettoyage (usbip-win2 reste installe) ------------------------------
$audio.Close(); $ctl.Close()
try { Api "bus/remove $bus" | Out-Null } catch {}
Start-Sleep 2; Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue
Log "Termine. Rapport : $Report"
