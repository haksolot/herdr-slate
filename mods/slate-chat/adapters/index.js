// Chat adapters: one per agent. Each tells whether it handles a terminal (`matches`), finds the
// conversation it writes (`locate`), reads what's new (`read`) and turns records into messages
// (`apply`). Add an agent by writing one and listing it here.
//
// Messages: { kind: "user", text } | { kind: "assistant", text } |
//           { kind: "tool", name, summary, done, error, result }

import { hc } from "herdr";
import { claude } from "./claude.js";

export const ADAPTERS = [claude];

export function adapterFor(info) {
  return ADAPTERS.find(a => a.matches(info)) ?? null;
}

// A question an agent asks in its terminal, read from the screen: the numbered choices of a
// permission or a question prompt, and the line that asks. Works for any agent whose prompt
// numbers its choices (Claude Code, Codex): pressing the digit answers.
export async function screenPrompt(terminal) {
  const r = await hc(["read", terminal, "--json"]);
  let text = "";
  try { text = JSON.parse(r.stdout).text ?? ""; } catch { return null; }
  const lines = text.split("\n").map(l => l.replace(/[│┃║╭╮╰╯─━]/g, " ").replace(/\s+$/, "")).slice(-40);
  const option = /^\s*(?:[❯›>▶●]\s*)?(\d)[.)]\s+(.+)$/;
  // The last run of numbered lines on screen.
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (option.test(lines[i])) { end = i; break; }
  if (end < 0) return null;
  let start = end;
  while (start > 0 && (option.test(lines[start - 1]) || (!lines[start - 1].trim() && option.test(lines[start - 2] ?? "")))) start--;
  const options = [];
  for (let i = start; i <= end; i++) {
    const m = lines[i].match(option);
    if (m) options.push({ key: m[1], label: m[2].trim(), current: /^\s*[❯›>▶●]/.test(lines[i]) });
  }
  if (options.length < 2) return null;
  // The question: the closest lines above the choices, up to a blank one.
  const ask = [];
  for (let i = start - 1; i >= 0 && ask.length < 4; i--) {
    const l = lines[i].trim();
    if (!l) { if (ask.length) break; continue; }
    ask.unshift(l);
  }
  return { question: ask.join(" "), options };
}
