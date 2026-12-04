// Cuts a message's Markdown into the parts the chat draws itself: fenced code (an Editor, in the
// terminal's font and colors), tables (a grid), and the prose between them (a TextView). In the
// prose, inline code that names a file becomes a link the chat colors and copies on click.

const FENCE = /^(\s{0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

// "| a | b |" -> ["a", "b"]; a pipe inside `code` or escaped as \| stays in its cell.
function cells(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out = [];
  let cur = "", code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function blocks(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const out = [];
  let prose = [];
  const flush = () => {
    const md = prose.join("\n").replace(/^\n+|\n+$/g, "");
    if (md.trim()) out.push({ kind: "md", text: md });
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[2], indent = fence[1].length, body = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (l.trim().startsWith(mark[0].repeat(mark.length)) && /^[`~]+\s*$/.test(l.trim())) break;
        body.push(indent ? l.replace(new RegExp(`^ {0,${indent}}`), "") : l);
      }
      flush();
      out.push({ kind: "code", lang: fence[3].toLowerCase(), code: body.join("\n") });
      i = j;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && RULE.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map(c => c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left");
      const rows = [];
      let j = i + 2;
      for (; j < lines.length && lines[j].includes("|") && lines[j].trim(); j++) rows.push(cells(lines[j]));
      flush();
      out.push({ kind: "table", head, align, rows: rows.map(r => head.map((_, c) => r[c] ?? "")) });
      i = j - 1;
      continue;
    }
    prose.push(line);
  }
  flush();
  return out;
}

// `src/main.js`, `main.js:12`, `mods/slate-chat/`: a path or a file name with an extension.
const PATHY = /^(?:[~.]{0,2}\/)?(?:[\w@.+-]+\/)*[\w@+-][\w@.+-]*(?:\.[a-zA-Z][\w]{0,7}(?::\d+(?::\d+)?)?|\/)$/;
const SKIP = /^(?:\d+(?:\.\d+)+|v\d[\w.]*|e\.g\.|i\.e\.|[a-z]+\.[a-z]+\(\))$/i;

export function isPath(s) {
  if (!s || s.length > 160 || /\s/.test(s)) return false;
  if (SKIP.test(s)) return false;
  if (/^https?:/.test(s)) return false;
  return PATHY.test(s) && (s.includes("/") || /\.[a-zA-Z]{1,8}(?::\d+)?(?::\d+)?$/.test(s));
}

// Inline code naming a file -> a link with the slate-file: scheme, outside fenced code.
export function linkFiles(md) {
  return md.replace(/(^|[^`\]])`([^`\n]+)`(?![\]`(])/g, (all, pre, inner) =>
    isPath(inner) ? `${pre}[\`${inner}\`](slate-file:${encodeURIComponent(inner)})` : all);
}

// Markdown fence names -> the editor's languages.
const LANG = {
  js: "js", javascript: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", typescript: "js", tsx: "js",
  py: "python", python: "python", rs: "rust", rust: "rust", go: "go", golang: "go",
  sh: "bash", bash: "bash", shell: "bash", zsh: "bash", console: "bash", ps1: "bash", powershell: "bash",
  json: "json", jsonc: "json", yaml: "yaml", yml: "yaml", toml: "yaml", html: "html", xml: "html", svg: "html",
  css: "css", scss: "css", md: "markdown", markdown: "markdown", sql: "sql", c: "c", h: "c",
  cpp: "cpp", "c++": "cpp", java: "java", rb: "ruby", ruby: "ruby", diff: "diff", patch: "diff",
};
export const language = lang => LANG[lang] ?? (lang || "text");
