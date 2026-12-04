// Claude Code: the session running in a terminal, read from the transcript it writes as it goes
// (~/.claude/projects/<folder>/<session>.jsonl, one JSON record per line), with `hc file read`.

import { exec, hc, home, run, terminals } from "herdr";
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

// The front matter of a skill or command file: the name: and description: lines between ---.
function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z_-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

// Skills (<dir>/<name>/SKILL.md) and commands (<dir>/<name>.md) under a .claude folder.
async function slashFrom(base, source) {
  const out = [];
  for (const name of await readdir(join(base, "skills")).catch(() => [])) {
    const text = await readFile(join(base, "skills", name, "SKILL.md"), "utf8").catch(() => null);
    if (text === null) continue;
    const fm = frontMatter(text);
    out.push({ name: fm.name || name.replace(/@$/, ""), detail: fm.description || "", source });
  }
  for (const file of await readdir(join(base, "commands")).catch(() => [])) {
    if (!file.endsWith(".md")) continue;
    const fm = frontMatter(await readFile(join(base, "commands", file), "utf8").catch(() => ""));
    out.push({ name: file.slice(0, -3), detail: fm.description || "", source });
  }
  return out;
}

// Claude Code's own commands that make sense from a chat.
const BUILT_IN = [
  ["clear", "Start a new conversation"], ["compact", "Summarize the conversation to free context"],
  ["context", "Show how much context is used"], ["cost", "Show this session's cost"],
  ["model", "Change the model"], ["review", "Review a pull request"], ["init", "Write a CLAUDE.md for this project"],
  ["memory", "Edit memory files"], ["resume", "Resume an earlier conversation"], ["help", "Claude Code's help"],
];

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

  // The current models, by the ID /model accepts. Default: the account's own choice.
  models: [
    { id: "default", label: "Default", detail: "Your account's recommended model" },
    { id: "claude-fable-5-2", label: "Fable 5.2", detail: "Most capable, for the hardest work" },
    { id: "claude-opus-5-5", label: "Opus 5.5", detail: "Deep reasoning and long tasks" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5", detail: "Fast and capable, for everyday work" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5", detail: "Fastest, for quick tasks" },
  ],

  // "claude-opus-5-5" -> "Opus 5.5".
  modelName(id) {
    const m = /claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id ?? "");
    if (!m) return id ?? null;
    return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length < 3 ? "." + m[3] : ""}`;
  },

  setModel(terminal, id) {
    return hc(["send", terminal, `/model ${id}`]);
  },

  // Slash commands: Claude Code's own, then skills and commands (personal, then the project's).
  async commands(cwd) {
    const found = [
      ...BUILT_IN.map(([name, detail]) => ({ name, detail, source: "Claude Code" })),
      ...await slashFrom(join(home(), ".claude"), "Personal"),
      ...(cwd ? await slashFrom(join(cwd, ".claude"), "Project") : []),
    ];
    const seen = new Set();
    return found.filter(c => !seen.has(c.name) && seen.add(c.name));
  },

  // Files and folders under the session's folder, for @ mentions: git's list when it's a repo.
  async files(cwd) {
    if (!cwd) return [];
    let list = [];
    try {
      const r = await exec("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd, timeout: 8000 });
      if (r.code === 0) list = r.stdout.split("\n").map(l => l.trim()).filter(Boolean).slice(0, 20000);
    } catch { /* not a repo, or no git */ }
    if (!list.length) {
      const names = await readdir(cwd, { withFileTypes: true }).catch(() => []);
      return names.filter(d => !d.name.startsWith(".")).map(d => d.isDirectory() ? d.name + "/" : d.name);
    }
    const folders = new Set();
    for (const f of list) {
      const parts = f.split("/");
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/") + "/");
    }
    return [...folders, ...list];
  },

  // A picture in the clipboard: Claude Code reads it on Ctrl+V and keeps it for the next message.
  pasteImage(terminal) {
    run("terminal.send_key", { keys: "ctrl-v", terminal });
  },

  // Files attached to a message: their paths, which Claude Code reads (pictures included).
  withFiles(text, paths) {
    if (!paths.length) return text;
    return [text, ...paths.map(p => `@${p.includes(" ") ? `"${p}"` : p}`)].filter(Boolean).join(" ");
  },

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
    return { path, folder: path.replace(/\/[^/]+$/, ""), session: mine.sessionId, cwd: mine.cwd };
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
        if (rec.message?.model && !rec.message.model.startsWith("<")) tools.model = rec.message.model;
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
