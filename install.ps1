# Copies Slate into herdr-app's config folder and switches to it.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$dest = if ($env:HERDR_APP_CONFIG) { $env:HERDR_APP_CONFIG } else { Join-Path $HOME ".config/herdr-app" }
foreach ($d in "layouts", "themes", "mods") { New-Item -ItemType Directory -Force (Join-Path $dest $d) | Out-Null }
Copy-Item (Join-Path $here "layouts/*.json") (Join-Path $dest "layouts") -Force
Copy-Item (Join-Path $here "themes/*.json") (Join-Path $dest "themes") -Force
Copy-Item (Join-Path $here "mods/*") (Join-Path $dest "mods") -Recurse -Force
# Pane gaps of 8, unless a value is already set for the layout.
$settings = Join-Path $dest "settings.json"
$s = if (Test-Path $settings) { Get-Content $settings -Raw | ConvertFrom-Json -AsHashtable } else { @{} }
if (-not $s.ContainsKey("layouts")) { $s["layouts"] = @{} }
if (-not $s["layouts"].ContainsKey("slate")) { $s["layouts"]["slate"] = @{} }
if (-not $s["layouts"]["slate"].ContainsKey("pane_gaps")) { $s["layouts"]["slate"]["pane_gaps"] = "8" }
$s | ConvertTo-Json -Depth 32 | Set-Content $settings -Encoding utf8
Write-Host "Slate installed in $dest"
if (Get-Command herdr-app -ErrorAction SilentlyContinue) {
  herdr-app do layout.switch '{"name":"slate"}' | Out-Null
  Write-Host "Switched to Slate."
}
