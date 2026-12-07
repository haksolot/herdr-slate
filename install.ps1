# Copies Slate into herdr-app's config folder and switches to it.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
# The app reads HERDR_APP_HOME when set (a Scoop install points it at its persist folder).
$dest = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } elseif ($env:HERDR_APP_CONFIG) { $env:HERDR_APP_CONFIG } else { Join-Path $HOME ".config/herdr-app" }
foreach ($d in "layouts", "themes", "mods") { New-Item -ItemType Directory -Force (Join-Path $dest $d) | Out-Null }
Copy-Item (Join-Path $here "layouts/*.json") (Join-Path $dest "layouts") -Force
Copy-Item (Join-Path $here "themes/*.json") (Join-Path $dest "themes") -Force
# Each mod.json first: herdr-app reads the folder live, and a new mod seen before its mod.json
# gets the default place, a 320 px panel added to the layout.
foreach ($m in Get-ChildItem (Join-Path $here "mods") -Directory) {
  $to = Join-Path $dest "mods/$($m.Name)"
  New-Item -ItemType Directory -Force $to | Out-Null
  Copy-Item (Join-Path $m.FullName "mod.json") $to -Force
}
Copy-Item (Join-Path $here "mods/*") (Join-Path $dest "mods") -Recurse -Force
# Pane gaps of 8, unless a value is already set for the layout.
$settings = Join-Path $dest "settings.json"
$s = if (Test-Path $settings) { Get-Content $settings -Raw | ConvertFrom-Json -AsHashtable } else { @{} }
if (-not $s.ContainsKey("layouts")) { $s["layouts"] = @{} }
if (-not $s["layouts"].ContainsKey("slate")) { $s["layouts"]["slate"] = @{} }
if (-not $s["layouts"]["slate"].ContainsKey("pane_gaps")) { $s["layouts"]["slate"]["pane_gaps"] = "8" }
$s | ConvertTo-Json -Depth 32 | Set-Content $settings -Encoding utf8
# Slate's keys, only where the layout's section doesn't bind them already.
$keysFile = Join-Path $dest "keys.json"
# No keys.json yet: herdr-app writes its defaults on first start; one made here would replace them.
if (-not (Test-Path $keysFile)) {
  Write-Host "Open herdr-app once, then run this again to add Ctrl+Shift+P."
} else {
  $k = Get-Content $keysFile -Raw | ConvertFrom-Json -AsHashtable
  $ours = Get-Content (Join-Path $here "keys.json") -Raw | ConvertFrom-Json -AsHashtable
  foreach ($section in $ours.Keys) {
    if (-not $k.ContainsKey($section)) { $k[$section] = @{} }
    foreach ($key in $ours[$section].Keys) { if (-not $k[$section].ContainsKey($key)) { $k[$section][$key] = $ours[$section][$key] } }
  }
  $k | ConvertTo-Json -Depth 32 | Set-Content $keysFile -Encoding utf8
}
Write-Host "Slate installed in $dest"
if (Get-Command herdr-app -ErrorAction SilentlyContinue) {
  herdr-app do layout.switch '{"name":"slate"}' | Out-Null
  Write-Host "Switched to Slate."
}
