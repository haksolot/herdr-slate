// Claude subscription quotas, as Claude Code hands them to its status line: Slate's status line
// command (see the README) only copies that JSON to a file, and this reads it back. Nothing
// asks Anthropic anything; the numbers move while a Claude Code session is running.

import { readTextFile, home } from "herdr";

export const QUOTA_FILE = () => `${home()}/.cache/slate/claude-status.json`;
// The windows Claude Code reports, in the order they show.
export const WINDOWS = [
  { key: "five_hour", short: "5h", label: "Session (5 hours)" },
  { key: "seven_day", short: "7d", label: "Week (all models)" },
];

// The last quotas the file held, or `prev` when it has none: a status line payload without
// rate_limits (an API key session) or caught half written leaves the last good one.
export async function readQuota(prev) {
  const text = await readTextFile(QUOTA_FILE()).catch(() => null);
  if (!text) return prev;
  try {
    const limits = JSON.parse(text)?.rate_limits;
    if (!limits) return prev;
    const q = {};
    for (const { key } of WINDOWS) {
      const w = limits[key];
      if (w && Number.isFinite(w.used_percentage)) q[key] = { used: w.used_percentage, resets: w.resets_at ?? null };
    }
    return Object.keys(q).length ? q : prev;
  } catch {
    return prev;
  }
}

// A window whose reset time has passed starts again from nothing.
export function shown(q, key) {
  const w = q?.[key];
  if (!w) return null;
  if (w.resets && w.resets * 1000 <= Date.now()) return { used: 0, resets: null };
  return w;
}

// The theme color for a share used: the usual text, yellow from 70 %, red from 90 %.
export function tone(t, used) {
  return used >= 90 ? t.ansi1 : used >= 70 ? t.ansi3 : null;
}

// "2h 25m", "3d 4h", "12m" until a reset time in unix seconds.
export function until(resets) {
  if (!resets) return "";
  const m = Math.max(0, Math.round((resets * 1000 - Date.now()) / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), min = m % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${String(min).padStart(2, "0")}m` : `${min}m`;
}

// "Thu 08:00" for a reset more than a day away, "14:10" otherwise.
export function at(resets) {
  if (!resets) return "";
  const when = new Date(resets * 1000);
  const time = `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  return resets * 1000 - Date.now() > 86400000 ? `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][when.getDay()]} ${time}` : time;
}
