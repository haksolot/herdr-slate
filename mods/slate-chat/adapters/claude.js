// Claude Code: the session running under a terminal, read from the transcript it writes as it goes
// (~/.claude/projects/<folder>/<session>.jsonl). One JSON record per line.

import { appHome, exec, hc } from "herdr";

const HELPER = () => `${appHome()}/mods/slate-chat/helper.ps1`;
let shell = null;

// pwsh starts faster than Windows PowerShell; use it when it's there.
async function powershell(args) {
  const run = cmd => exec(cmd, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", HELPER(), ...args], { timeout: 20000 });
  if (shell) return run(shell);
  for (const cmd of ["pwsh", "powershell"]) {
    try {
      const r = await run(cmd);
      if (r.code === 0 || r.stdout) { shell = cmd; return r; }
    } catch { /* not installed */ }
  }
  throw new Error("PowerShell not found");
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

  // The transcript of the Claude Code session under this terminal, or null.
  async locate(terminal) {
    if (terminal.includes("/")) return { error: "Chat works for agents on this computer for now." };
    const got = await hc(["get", terminal, "--json"]);
    const pid = JSON.parse(got.stdout || "{}").pid;
    if (!pid) return { error: "This terminal has no running program." };
    const r = await powershell(["-Mode", "locate", "-Root", String(pid)]);
    const found = JSON.parse(r.stdout.trim() || "{}");
    if (!found.agent) return { error: "No Claude Code session runs in this terminal." };
    if (!found.transcript) return { error: "Claude Code hasn't written this session's transcript yet." };
    return { path: found.transcript, folder: found.transcript.replace(/[\\/][^\\/]+$/, ""), session: found.session };
  },

  // New text since `offset` (-1: the last ~512 KB). Returns { next, lines, fresh }.
  async read(path, offset) {
    const r = await powershell(["-Mode", "tail", "-Path", path, "-Offset", String(offset), "-Max", "6291456"]);
    const d = JSON.parse(r.stdout.trim());
    let text = d.text ?? "";
    // Read from the middle of the file: the first line is cut, drop it.
    if (d.partial_start) text = text.slice(text.indexOf("\n") + 1);
    return { next: d.next, lines: text.split("\n").filter(Boolean), fresh: offset < 0 || d.partial_start };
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
