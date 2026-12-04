# slate-chat's helper: what a mod can't do itself on Windows.
#   locate -Root <pid>     the Claude Code session running under a terminal's process
#   tail -Path <file> -Offset <n> -Max <n>   the bytes of a growing file from an offset
param([string]$Mode, [int]$Root = 0, [string]$Path = "", [long]$Offset = -1, [long]$Max = 524288)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

if ($Mode -eq "locate") {
  $sessions = Join-Path $HOME ".claude/sessions"
  $procs = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
  $children = @{}
  foreach ($p in $procs) {
    $k = [int]$p.ParentProcessId
    if (-not $children.ContainsKey($k)) { $children[$k] = [System.Collections.Generic.List[int]]::new() }
    $children[$k].Add([int]$p.ProcessId)
  }
  # Breadth first from the terminal's process: the nearest Claude Code session wins.
  $queue = [System.Collections.Generic.Queue[int]]::new(); $queue.Enqueue($Root); $seen = @{}
  while ($queue.Count -gt 0) {
    $id = $queue.Dequeue(); if ($seen.ContainsKey($id)) { continue }; $seen[$id] = $true
    $file = Join-Path $sessions "$id.json"
    if ($id -ne $Root -and (Test-Path $file)) {
      $s = Get-Content $file -Raw | ConvertFrom-Json
      $projects = Join-Path $HOME ".claude/projects"
      $slug = ($s.cwd -replace '[^A-Za-z0-9]', '-')
      $transcript = Join-Path (Join-Path $projects $slug) "$($s.sessionId).jsonl"
      if (-not (Test-Path $transcript)) {
        $found = Get-ChildItem $projects -Directory | ForEach-Object { Join-Path $_.FullName "$($s.sessionId).jsonl" } | Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($found) { $transcript = $found } else { $transcript = $null }
      }
      @{ agent = "claude"; pid = $id; session = $s.sessionId; cwd = $s.cwd; transcript = $transcript } | ConvertTo-Json -Compress
      exit 0
    }
    if ($children.ContainsKey($id)) { foreach ($c in $children[$id]) { $queue.Enqueue($c) } }
  }
  '{"agent":null}'
  exit 0
}

if ($Mode -eq "tail") {
  $fs = [System.IO.File]::Open($Path, "Open", "Read", "ReadWrite")
  try {
    $size = $fs.Length
    # A first read, or a file that shrank: start Max bytes from the end.
    $start = if ($Offset -lt 0 -or $Offset -gt $size) { [Math]::Max(0, $size - $Max) } else { $Offset }
    $count = [int][Math]::Min($size - $start, 8MB)
    [void]$fs.Seek($start, [System.IO.SeekOrigin]::Begin)
    $buf = New-Object byte[] $count
    $read = 0; while ($read -lt $count) { $n = $fs.Read($buf, $read, $count - $read); if ($n -le 0) { break }; $read += $n }
    # Stop at the last full line: a line still being written is read next time.
    $end = $read; while ($end -gt 0 -and $buf[$end - 1] -ne 10) { $end-- }
    $text = [System.Text.Encoding]::UTF8.GetString($buf, 0, $end)
    # Lines past 120 KB hold pictures (screenshots read by the agent): nothing a chat shows.
    $text = (($text -split "`n") | Where-Object { $_.Length -lt 122880 }) -join "`n"
    @{ size = $size; start = $start; next = $start + $end; partial_start = ($start -gt 0 -and ($Offset -lt 0 -or $Offset -gt $size)); text = $text } | ConvertTo-Json -Compress
  } finally { $fs.Close() }
  exit 0
}
Write-Error "mode: locate or tail"
