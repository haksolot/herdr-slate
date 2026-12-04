#!/bin/sh
# Copies Slate into herdr-app's config folder and switches to it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
dest="${HERDR_APP_CONFIG:-$HOME/.config/herdr-app}"
mkdir -p "$dest/layouts" "$dest/themes" "$dest/mods"
cp "$here"/layouts/*.json "$dest/layouts/"
cp "$here"/themes/*.json "$dest/themes/"
cp -R "$here"/mods/. "$dest/mods/"
# Pane gaps of 8, unless a value is already set for the layout.
py=
for cand in python3 python; do
  if command -v "$cand" >/dev/null 2>&1 && "$cand" -c "import json" >/dev/null 2>&1; then py=$cand; break; fi
done
if [ -n "$py" ]; then
  "$py" - "$dest/settings.json" <<'PY'
import json, os, sys
p = sys.argv[1]
s = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
s.setdefault("layouts", {}).setdefault("slate", {}).setdefault("pane_gaps", "8")
json.dump(s, open(p, "w", encoding="utf-8"), indent=2)
PY
else
  echo "No Python: set the layout's pane gaps to 8 in Settings."
fi
echo "Slate installed in $dest"
if command -v herdr-app >/dev/null 2>&1; then
  herdr-app do layout.switch '{"name":"slate"}' >/dev/null 2>&1 && echo "Switched to Slate." || true
fi
