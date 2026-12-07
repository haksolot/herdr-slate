#!/bin/sh
# Copies Slate into herdr-app's config folder and switches to it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
# The app reads HERDR_APP_HOME when set (a Scoop install points it at its persist folder).
dest="${HERDR_APP_HOME:-${HERDR_APP_CONFIG:-$HOME/.config/herdr-app}}"
mkdir -p "$dest/layouts" "$dest/themes" "$dest/mods"
cp "$here"/layouts/*.json "$dest/layouts/"
cp "$here"/themes/*.json "$dest/themes/"
# Each mod.json first: herdr-app reads the folder live, and a new mod seen before its mod.json
# gets the default place, a 320 px panel added to the layout.
for m in "$here"/mods/*/; do
  n=$(basename "$m"); mkdir -p "$dest/mods/$n"; cp "$m/mod.json" "$dest/mods/$n/"
done
cp -R "$here"/mods/. "$dest/mods/"
# Pane gaps of 8, unless a value is already set for the layout.
py=
for cand in python3 python; do
  if command -v "$cand" >/dev/null 2>&1 && "$cand" -c "import json" >/dev/null 2>&1; then py=$cand; break; fi
done
if [ -n "$py" ]; then
  "$py" - "$dest/settings.json" "$here/keys.json" <<'PY'
import json, os, sys
p = sys.argv[1]
s = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
s.setdefault("layouts", {}).setdefault("slate", {}).setdefault("pane_gaps", "8")
json.dump(s, open(p, "w", encoding="utf-8"), indent=2)
# Slate's keys, only where the layout's section doesn't bind them already.
k = os.path.join(os.path.dirname(p), "keys.json")
# No keys.json yet: herdr-app writes its defaults on first start; one made here would replace them.
if not os.path.exists(k):
    print("Open herdr-app once, then run this again to add Ctrl+Shift+P.")
    sys.exit(0)
keys = json.load(open(k, encoding="utf-8"))
ours = json.load(open(sys.argv[2], encoding="utf-8"))
for section, binds in ours.items():
    for key, action in binds.items():
        keys.setdefault(section, {}).setdefault(key, action)
json.dump(keys, open(k, "w", encoding="utf-8"), indent=2)
PY
else
  echo "No Python: set the layout's pane gaps to 8 in Settings, and merge keys.json by hand."
fi
echo "Slate installed in $dest"
if command -v herdr-app >/dev/null 2>&1; then
  herdr-app do layout.switch '{"name":"slate"}' >/dev/null 2>&1 && echo "Switched to Slate." || true
fi
