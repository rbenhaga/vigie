# Sonde du mod vigie. Lecture seule : ne supprime, ne deplace et n'arrete rien.
# -Mode fast : memoire vive, processus, ports en ecoute (1 a 3 secondes).
# -Mode disk : taille des dossiers que Claude remplit (peut durer plus d'une minute).
# Ecrit un seul objet JSON sur la sortie standard.
param(
  [ValidateSet('fast', 'disk')]
  [string]$Mode = 'fast'
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function ToMb([double]$bytes) { [int][math]::Round($bytes / 1MB) }

if ($Mode -eq 'fast') {
  $os = Get-CimInstance Win32_OperatingSystem
  $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, WorkingSetSize, CreationDate)

  # Tout ce qui descend d'un claude.exe : ce que Claude a lance lui-meme.
  # Windows reutilise les numeros de processus : un enfant ne compte que s'il
  # est ne apres son parent, sinon le lien de parente est un faux.
  $born = @{}
  foreach ($p in $all) { $born[[int]$p.ProcessId] = $p.CreationDate }
  $children = @{}
  foreach ($p in $all) {
    $key = [int]$p.ParentProcessId
    if (-not $children.ContainsKey($key)) { $children[$key] = New-Object System.Collections.ArrayList }
    [void]$children[$key].Add($p)
  }
  $tree = @{}
  $queue = New-Object System.Collections.Queue
  foreach ($p in $all) {
    if ($p.Name -ieq 'claude.exe') { $tree[[int]$p.ProcessId] = $true; $queue.Enqueue([int]$p.ProcessId) }
  }
  while ($queue.Count -gt 0) {
    $id = $queue.Dequeue()
    if ($children.ContainsKey($id)) {
      foreach ($c in $children[$id]) {
        $cid = [int]$c.ProcessId
        if ($tree.ContainsKey($cid)) { continue }
        if (($null -eq $c.CreationDate) -or ($null -eq $born[$id]) -or ($c.CreationDate -lt $born[$id])) { continue }
        $tree[$cid] = $true
        $queue.Enqueue($cid)
      }
    }
  }

  $watch = 'claude', 'node', 'bun', 'deno', 'python', 'pythonw', 'chrome', 'msedge', 'chromedriver',
    'powershell', 'pwsh', 'bash', 'sh', 'conhost', 'cmd', 'git', 'esbuild', 'rg', 'java', 'php', 'ruby', 'dotnet'
  $groups = @{}
  $treeCount = 0
  $treeBytes = 0.0
  foreach ($p in $all) {
    $name = ($p.Name -replace '\.exe$', '').ToLowerInvariant()
    $inTree = $tree.ContainsKey([int]$p.ProcessId)
    if ($inTree) { $treeCount++; $treeBytes += [double]$p.WorkingSetSize }
    if (($watch -notcontains $name) -and (-not $inTree)) { continue }
    if (-not $groups.ContainsKey($name)) { $groups[$name] = @{ name = $name; count = 0; bytes = 0.0; underClaude = 0; claudeBytes = 0.0 } }
    $g = $groups[$name]
    $g.count++
    $g.bytes += [double]$p.WorkingSetSize
    if ($inTree) { $g.underClaude++; $g.claudeBytes += [double]$p.WorkingSetSize }
  }
  $procs = @($groups.Values | Sort-Object { $_.bytes } -Descending | Select-Object -First 14 | ForEach-Object {
      [ordered]@{ name = $_.name; count = $_.count; mb = (ToMb $_.bytes); underClaude = $_.underClaude; claudeMb = (ToMb $_.claudeBytes) }
    })

  $names = @{}
  foreach ($p in $all) { $names[[int]$p.ProcessId] = ($p.Name -replace '\.exe$', '').ToLowerInvariant() }
  $dev = 'claude', 'node', 'bun', 'deno', 'python', 'pythonw', 'esbuild', 'java', 'php', 'ruby', 'dotnet', 'chromedriver', 'chrome', 'msedge'
  $seen = @{}
  $ports = New-Object System.Collections.ArrayList
  $others = 0
  foreach ($c in @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -ge 1024 } | Sort-Object LocalPort)) {
    $k = "$($c.LocalPort)/$($c.OwningProcess)"
    if ($seen.ContainsKey($k)) { continue }
    $seen[$k] = $true
    $owner = [int]$c.OwningProcess
    $name = if ($names.ContainsKey($owner)) { $names[$owner] } else { '?' }
    $inTree = $tree.ContainsKey($owner)
    if (($dev -contains $name) -or $inTree) {
      [void]$ports.Add([ordered]@{ port = [int]$c.LocalPort; name = $name; pid = $owner; underClaude = $inTree })
    } else { $others++ }
  }

  [ordered]@{
    mode        = 'fast'
    ramTotalMb  = [int][math]::Round($os.TotalVisibleMemorySize / 1KB)
    ramFreeMb   = [int][math]::Round($os.FreePhysicalMemory / 1KB)
    treeCount   = $treeCount
    treeMb      = (ToMb $treeBytes)
    procs       = $procs
    ports       = @($ports | Select-Object -First 20)
    otherPorts  = $others
  } | ConvertTo-Json -Depth 5 -Compress
  exit 0
}

# ---- Mode disk -------------------------------------------------------------
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;

public static class VigieWalk
{
    static readonly HashSet<string> Scripts = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        ".ps1", ".py", ".js", ".mjs", ".cjs", ".ts", ".sh", ".cmd", ".bat"
    };

    // Renvoie { octets, fichiers, scripts } sans suivre les liens et sans s'arreter a un refus d'acces.
    public static long[] Measure(string root)
    {
        long bytes = 0, files = 0, scripts = 0;
        var stack = new Stack<string>();
        if (Directory.Exists(root)) stack.Push(root);
        while (stack.Count > 0)
        {
            string dir = stack.Pop();
            try
            {
                foreach (var f in new DirectoryInfo(dir).EnumerateFiles())
                {
                    try
                    {
                        bytes += f.Length;
                        files++;
                        if (Scripts.Contains(f.Extension)) scripts++;
                    }
                    catch { }
                }
            }
            catch { }
            try
            {
                foreach (var d in new DirectoryInfo(dir).EnumerateDirectories())
                {
                    try
                    {
                        if ((d.Attributes & FileAttributes.ReparsePoint) == 0) stack.Push(d.FullName);
                    }
                    catch { }
                }
            }
            catch { }
        }
        return new long[] { bytes, files, scripts };
    }
}
'@

$started = Get-Date
$claudeHome = Join-Path $env:USERPROFILE '.claude'
$temp = [System.IO.Path]::GetTempPath().TrimEnd('\')

function Measure-Dir([string]$path) {
  $r = [VigieWalk]::Measure($path)
  [ordered]@{ mb = (ToMb $r[0]); files = [long]$r[1]; scripts = [long]$r[2] }
}

# ~/.claude, dossier par dossier
$homeRows = New-Object System.Collections.ArrayList
$homeMb = 0; $homeFiles = 0
foreach ($d in @(Get-ChildItem -LiteralPath $claudeHome -Directory -Force)) {
  $m = Measure-Dir $d.FullName
  $homeMb += $m.mb; $homeFiles += $m.files
  [void]$homeRows.Add([ordered]@{ name = $d.Name; mb = $m.mb; files = $m.files; scripts = $m.scripts })
}
$homeTop = @($homeRows | Sort-Object { $_.mb } -Descending | Select-Object -First 5)

# Dossier temporaire, dossier par dossier
$profilePatterns = '^(pw-|scoped_dir|playwright|puppeteer|chrome_|\.org\.chromium)'
$tempRows = New-Object System.Collections.ArrayList
$tempMb = 0; $tempFiles = 0; $tempScripts = 0
$profCount = 0; $profMb = 0
$now = Get-Date
foreach ($d in @(Get-ChildItem -LiteralPath $temp -Directory -Force)) {
  $m = Measure-Dir $d.FullName
  $tempMb += $m.mb; $tempFiles += $m.files; $tempScripts += $m.scripts
  $isProfile = $d.Name -match $profilePatterns
  if ($isProfile) { $profCount++; $profMb += $m.mb }
  [void]$tempRows.Add([ordered]@{
      name = $d.Name; mb = $m.mb; files = $m.files; scripts = $m.scripts
      days = [int]($now - $d.LastWriteTime).TotalDays; isProfile = [bool]$isProfile
    })
}
$looseBytes = 0.0; $looseFiles = 0; $looseScripts = 0
foreach ($f in @(Get-ChildItem -LiteralPath $temp -File -Force)) {
  $looseBytes += $f.Length; $looseFiles++
  if ('.ps1', '.py', '.js', '.mjs', '.cjs', '.ts', '.sh', '.cmd', '.bat' -contains $f.Extension) { $looseScripts++ }
}
$tempMb += (ToMb $looseBytes); $tempFiles += $looseFiles; $tempScripts += $looseScripts
# Regroupe les dossiers par prefixe : "build-test-Ab12" et "build-x-Cd34" vont ensemble.
$byPrefix = @{}
foreach ($r in $tempRows) {
  $prefix = $r.name -replace '[-_0-9].*$', ''
  if ($prefix -eq '') { $prefix = $r.name }
  if (-not $byPrefix.ContainsKey($prefix)) {
    $byPrefix[$prefix] = @{ name = $r.name; prefix = $prefix; count = 0; mb = 0; files = 0; days = $r.days }
  }
  $g = $byPrefix[$prefix]
  $g.count++; $g.mb += $r.mb; $g.files += $r.files
  if ($r.days -lt $g.days) { $g.days = $r.days }
}
$tempTop = @($byPrefix.Values | Sort-Object { $_.mb }, { $_.count } -Descending | Select-Object -First 10 | ForEach-Object {
    [ordered]@{
      name  = if ($_.count -gt 1) { $_.prefix + '*' } else { $_.name }
      count = $_.count; mb = $_.mb; files = $_.files; days = $_.days
    }
  })
$tempCrowd = @($byPrefix.Values | Where-Object { $_.count -ge 50 } | Sort-Object { $_.count } -Descending | Select-Object -First 6 | ForEach-Object {
    [ordered]@{ name = $_.prefix + '*'; count = $_.count; mb = $_.mb; files = $_.files; days = $_.days }
  })
$claudeTemp = $tempRows | Where-Object { $_.name -eq 'claude' } | Select-Object -First 1

# Donnees de l'application de bureau
$app = Measure-Dir (Join-Path $env:APPDATA 'Claude')

# Corbeille de l'utilisateur, sur chaque disque fixe
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$binMb = 0; $binFiles = 0
foreach ($drive in @([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady })) {
  $m = Measure-Dir (Join-Path $drive.Name ('$Recycle.Bin\' + $sid))
  $binMb += $m.mb; $binFiles += $m.files
}

$sys = New-Object System.IO.DriveInfo ($env:SystemDrive)

[ordered]@{
  mode         = 'disk'
  tookSec      = [int]((Get-Date) - $started).TotalSeconds
  diskTotalGb  = [int][math]::Round($sys.TotalSize / 1GB)
  diskFreeGb   = [int][math]::Round($sys.AvailableFreeSpace / 1GB)
  homeMb       = $homeMb
  homeFiles    = $homeFiles
  homeTop      = $homeTop
  appMb        = $app.mb
  appFiles     = $app.files
  tempMb       = $tempMb
  tempFiles    = $tempFiles
  tempScripts  = $tempScripts
  tempDirs     = $tempRows.Count
  looseMb      = (ToMb $looseBytes)
  looseFiles   = $looseFiles
  claudeTempMb = if ($claudeTemp) { $claudeTemp.mb } else { 0 }
  claudeTempFiles = if ($claudeTemp) { $claudeTemp.files } else { 0 }
  claudeTempScripts = if ($claudeTemp) { $claudeTemp.scripts } else { 0 }
  tempTop      = $tempTop
  tempCrowd    = $tempCrowd
  profileCount = $profCount
  profileMb    = $profMb
  binMb        = $binMb
  binFiles     = $binFiles
} | ConvertTo-Json -Depth 5 -Compress
