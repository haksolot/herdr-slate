// Claude Code: the session running in a terminal, read from the transcript it writes as it goes
// (~/.claude/projects/<folder>/<session>.jsonl, one JSON record per line), with `hc file read`.

import { hc, home, terminals } from "herdr";
import { readdir, readFile, exists } from "fs/promises";

const join = (...p) => p.join("/").replace(/\\/g, "/");

// `hc file read` a range of lines: { first, last, lines (the file's count), text }.
async function readLines(path, offset, limit) {
  const r = await hc(["file", "read", "--json", "--offset", String(offset), "--limit", String(limit), path]);
  const d = JSON.parse(r.stdout || r.stderr || "{}");
  if (d.error) {
    // Past the end: nothing new. The message says how many lines there are.
    const m = /has (\d+) lines/.exec(d.error.message ?? "");
    if (m) return { first: offset, last: offset - 1, lines: Number(m[1]), text: "" };
    throw new Error(d.error.message ?? "can't read the transcript");
  }
  return d;
}

// Live Claude Code sessions on this computer: ~/.claude/sessions/<pid>.json.
async function sessions() {
  const dir = join(home(), ".claude", "sessions");
  const names = (await readdir(dir).catch(() => [])).filter(n => /^\d+\.json$/.test(n));
  const out = [];
  for (const n of names) {
    try { out.push(JSON.parse(await readFile(join(dir, n), "utf8"))); } catch { /* being written */ }
  }
  return out;
}

// What a tool call did, in a few words.
function summary(name, input = {}) {
  const base = p => String(p ?? "").split(/[\\/]/).pop();
  switch (name) {
    case "Bash": case "PowerShell": return input.description || input.command || "";
    case "Read": case "Write": case "Edit": case "NotebookEdit": return base(input.file_path || input.notebook_path);
    case "Grep": return input.pattern ? `"${input.pattern}"` : "";
    case "Glob": return input.pattern || "";
    case "Agent": case "Task": return input.description || "";
    case "WebFetch": return input.url || "";
    case "WebSearch": return input.query || "";
    case "Skill": return input.skill || "";
    default: return "";
  }
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(c => c?.text ?? "").join("\n");
  return "";
}

export const claude = {
  id: "claude",
  label: "Claude Code",

  matches(info) {
    const app = (info?.app ?? "").toLowerCase();
    const name = (info?.program?.name ?? "").toLowerCase();
    return app === "claude-code" || name.includes("claude");
  },

  // The transcript of the Claude Code session in this terminal.
  // A session started in a terminal starts after it: each terminal, newest first, takes the
  // earliest session that started after it and that a newer terminal didn't take.
  async locate(terminal) {
    if (terminal.includes("/")) return { error: "Chat works for agents on this computer for now." };
    const all = await sessions();
    if (!all.length) return { error: "No Claude Code session is running." };
    const terms = terminals().filter(t => !String(t.address).includes("/") && t.created_ms)
      .sort((a, b) => b.created_ms - a.created_ms);
    const taken = new Set();
    let mine = null;
    for (const t of terms) {
      const s = all.filter(s => !taken.has(s.sessionId) && s.startedAt >= t.created_ms)
        .sort((a, b) => a.startedAt - b.startedAt)[0];
      if (!s) continue;
      taken.add(s.sessionId);
      if (t.address === terminal) { mine = s; break; }
    }
    if (!mine) return { error: "No Claude Code session found for this terminal." };
    const projects = join(home(), ".claude", "projects");
    let path = join(projects, String(mine.cwd).replace(/[^A-Za-z0-9]/g, "-"), `${mine.sessionId}.jsonl`);
    if (!(await exists(path))) {
      path = null;
      for (const d of await readdir(projects).catch(() => [])) {
        const p = join(projects, d, `${mine.sessionId}.jsonl`);
        if (await exists(p)) { path = p; break; }
      }
    }
    if (!path) return { error: "Claude Code hasn't written this session's transcript yet." };
    return { path, folder: path.replace(/\/[^/]+$/, ""), session: mine.sessionId };
  },

  // New lines after line `offset` (-1: the last 600). Returns { next, lines, fresh }.
  // `hc file read` stops at 8 MB: a short answer is read on from where it stopped.
  async read(path, offset) {
    let fresh = false;
    if (offset < 0) {
      const head = await readLines(path, 1, 1);
      offset = Math.max(0, head.lines - 600);
      fresh = true;
    }
    const lines = [];
    for (let i = 0; i < 20; i++) {
      const d = await readLines(path, offset + 1, 400);
      if (d.lines < offset) return { next: -1, lines: [], fresh: false }; // the file shrank: start over
      // Lines past 120 KB hold pictures (screenshots the agent read): nothing a chat shows.
      if (d.text) lines.push(...d.text.split("\n").filter(l => l && l.length < 122880));
      offset = Math.max(offset, d.last);
      if (offset >= d.lines) break;
    }
    return { next: offset, lines, fresh };
  },

  // Adds records to the conversation: [{ kind: "user"|"assistant"|"tool", ... }].
  // Claude Code sometimes writes an old record again further down: each uuid counts once, and
  // the conversation is kept in time order.
  apply(messages, tools, lines) {
    const seen = tools.seen ?? (tools.seen = new Set());
    let late = false;
    for (const line of lines) {
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      if (rec.isSidechain || rec.isMeta) continue;
      if (rec.uuid) { if (seen.has(rec.uuid)) continue; seen.add(rec.uuid); }
      const last = messages[messages.length - 1];
      if (last?.at && rec.timestamp && rec.timestamp < last.at) late = true;
      const content = rec.message?.content;
      if (rec.type === "user") {
        if (typeof content === "string") {
          // Slash commands, hook output and reminders come wrapped in tags: not something you typed.
          if (!content.trim() || content.trimStart().startsWith("<")) continue;
          messages.push({ kind: "user", text: content, at: rec.timestamp });
        } else if (Array.isArray(content)) {
          for (const c of content) {
            if (c.type === "tool_result") {
              const tool = tools.get(c.tool_use_id);
              if (tool) { tool.done = true; tool.error = Boolean(c.is_error); tool.result = resultText(c.content).slice(0, 4000); }
            } else if (c.type === "text" && c.text?.trim() && !c.text.trimStart().startsWith("<")) {
              messages.push({ kind: "user", text: c.text, at: rec.timestamp });
            }
          }
        }
      } else if (rec.type === "assistant" && Array.isArray(content)) {
        for (const c of content) {
          if (c.type === "text" && c.text?.trim()) {
            const last = messages[messages.length - 1];
            // One reply streamed as several records reads as one message.
            if (last?.kind === "assistant" && last.id === rec.message.id) last.text += "\n\n" + c.text;
            else messages.push({ kind: "assistant", id: rec.message.id, text: c.text, at: rec.timestamp });
          } else if (c.type === "tool_use") {
            const tool = { kind: "tool", id: c.id, name: c.name, summary: summary(c.name, c.input), done: false, error: false, at: rec.timestamp };
            tools.set(c.id, tool);
            messages.push(tool);
          }
        }
      }
    }
    if (late) messages.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  },
};
