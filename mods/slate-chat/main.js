// Slate chat: the focused agent's conversation as a chat, in place of its terminal. The agent
// keeps running in its terminal; this reads the transcript it writes (adapters/) and types what
// you send into the terminal. A question the agent asks there (a permission, a choice) shows as
// a card whose buttons press the answer's key.
//
// slate-tabs' Chat button swaps the layout's `main` block (the terminals) for this `chat` block.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, ScrollHandle, TextView, TextareaState, Textarea } from "gpui-base";
import { agents, checking, focused, hc, layoutOptions, pickFiles, run, settings, shared, theme, watchFolder } from "herdr";
import { blocks, language, linkFiles } from "./markdown.js";
import { adapterFor, screenPrompt } from "./adapters/index.js";

const KEEP = 400; // messages kept in view
const ICON = name => `mods/slate-chat/icons/${name}.svg`;
const EDITORS = 60; // code blocks drawn in an editor, the latest ones; older ones are plain
const CODE_LINES = 24; // a taller block scrolls inside

// The chat's look, from the layout's options (Settings > Look) and the app's fonts.
// a over b by share (0..1), both #rrggbb: the text color eased toward the background.
function mix(a, b, share) {
  const p = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  if (x.some(isNaN) || y.some(isNaN)) return a;
  return "#" + x.map((v, i) => Math.round(v * share + y[i] * (1 - share)).toString(16).padStart(2, "0")).join("");
}

function look() {
  const o = layoutOptions() ?? {}, s = settings() ?? {};
  const mono = s.font_family ?? s.font ?? "monospace";
  const size = Number(o.chat_size ?? 14) || 14;
  const font = o.chat_font === "terminal" ? mono : o.chat_font === "serif" ? "Georgia" : (s.ui_font_family ?? s.ui_font ?? null);
  const width = { narrow: 640, normal: 760, wide: 960, full: null }[o.chat_width ?? "normal"] ?? 760;
  const codeSize = Math.max(11, size - 1.5);
  // Spacing: line height, room between messages and between a message's parts, bubble padding.
  const room = { compact: [1.45, 10, 8, 7], comfortable: [1.65, 20, 12, 10], airy: [1.85, 30, 16, 13] }[o.chat_spacing ?? "comfortable"]
    ?? [1.65, 20, 12, 10];
  return { font, size, line: Math.round(size * room[0]), gap: room[1], partGap: room[2], bubbleY: room[3],
    soft: (o.chat_contrast ?? "soft") === "soft", width, mono, codeSize, codeLine: codeSize * 1.78, // the editor's own line spacing, measured
    lineNumbers: o.chat_line_numbers === true, tools: o.chat_tools ?? "show" };
}

export default class Chat extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Message the agent…" });
    this.input.set_auto_grow(1, 8);
    this.input.on("submit", (_e, cx) => { if (this.suggest?.items.length) this.pick(this.suggest.items[this.suggest.at], cx); else this.send(cx); });
    this.input.on("change", (_e, cx) => this.updateSuggest(cx));
    // A picture pasted here goes to the agent's terminal, which keeps it for the next message.
    this.input.on("paste_other", (_e, cx) => {
      if (!this.term || !this.adapter?.pasteImage) return;
      this.adapter.pasteImage(this.term);
      this.images++;
      cx.notify();
    });
    this.reset(null);
    this.gen = 0;
    this.editors = new Map(); // code block id -> EditorState
    this.wanted = [];
    this.copied = null;
    if (checking()) return;
    // Questions on screen: checked while the agent waits for you.
    cx.timer.every(1500, async cx => {
      // A command (/model, a skill) leaves no message of yours in the transcript: its note goes after a while.
      const before = this.pending.length;
      this.pending = this.pending.filter(p => Date.now() - p.sent < (p.command ? 6000 : 60000));
      if (this.pending.length !== before) cx.notify();
      const a = this.agent();
      if (a?.status !== "blocked" || !this.term) { if (this.prompt) { this.prompt = null; cx.notify(); } return; }
      const p = await screenPrompt(this.term).catch(() => null);
      if (JSON.stringify(p) !== JSON.stringify(this.prompt)) { this.prompt = p; cx.notify(); }
    });
  }

  reset(term) {
    this.term = term;
    this.messages = [];
    this.tools = new Map();
    this.error = null;
    this.loading = Boolean(term);
    this.prompt = null;
    this.openTools = new Set();
    this.watch?.cancel();
    this.watch = null;
    this.adapter = null;
    this.cwd = null;
    this.fileList = null;
    this.commandList = null;
    this.attachments = [];
    this.images = 0;
    this.suggest = null;
    this.modelMenu = false;
    // Sent but not yet in the transcript: shown at once, dropped when the agent's copy arrives.
    this.pending = [];
    this.keys = 0;
  }

  agent() {
    return this.term ? agents().find(a => a.address === this.term) ?? null : null;
  }

  // Follow the focused terminal: a new one starts a new read loop.
  follow(cx) {
    const term = focused()?.terminal ?? null;
    if (term === this.term) return;
    this.reset(term);
    const gen = ++this.gen;
    if (!term || checking()) { this.loading = false; return; }
    const info = this.agent();
    const adapter = adapterFor(info);
    this.adapter = adapter;
    if (!adapter) {
      this.loading = false;
      this.error = info ? `No chat view for ${info.program?.name ?? "this agent"} yet.` : "This terminal isn't running an agent.";
      return;
    }
    cx.spawn(async cx => {
      const where = await adapter.locate(term).catch(e => ({ error: String(e?.message ?? e) }));
      if (gen !== this.gen) return;
      if (where.error) { this.loading = false; this.error = where.error; cx.notify(); return; }
      this.cwd = where.cwd ?? null;
      let offset = -1;
      for (;;) {
        try {
          const got = await adapter.read(where.path, offset);
          if (gen !== this.gen) return;
          if (got.fresh) { this.messages = []; this.tools = new Map(); }
          adapter.apply(this.messages, this.tools, got.lines);
          // A key of its own per message: the list is cut to KEEP, so a position names a
          // different message after each read, and a text view keyed by it keeps the old text.
          for (const m of this.messages) if (m.key == null) m.key = ++this.keys;
          this.settle();
          if (this.messages.length > KEEP) this.messages = this.messages.slice(-KEEP);
          const grew = got.lines.length > 0 || this.loading;
          offset = got.next;
          this.loading = false;
          this.error = null;
          if (grew) { this.stick = this.atBottom(); cx.notify(); }
        } catch (e) {
          if (gen !== this.gen) return;
          this.loading = false;
          this.error = `Couldn't read the conversation: ${e?.message ?? e}`;
          cx.notify();
        }
        // Wait for the transcript's folder to change, or 2 s at most: the runtime's own sleep,
        // since a watch can be reclaimed without a word and a page timer never fires here.
        this.watch = watchFolder(where.folder);
        await Promise.race([this.watch, cx.sleep(2000)]);
        this.watch?.cancel();
        if (gen !== this.gen) return;
      }
    });
  }

  atBottom() {
    const view = this.scroll.viewport_size().height, content = this.scroll.content_size().height;
    return !view || this.scroll.offset().y + view >= content - 48;
  }

  send(cx) {
    if (!this.term) return;
    const typed = this.input.value().trim();
    const text = this.adapter?.withFiles ? this.adapter.withFiles(typed, this.attachments) : typed;
    if (!text && !this.images) return;
    this.input.set_value("");
    this.attachments = [];
    this.suggest = null;
    this.stick = true;
    this.pending.push({ text: text || "Picture", sent: Date.now(), command: text.startsWith("/"), images: this.images });
    // A pasted picture alone: the terminal already holds it, Enter sends it.
    if (!text) run("terminal.send_key", { keys: "enter", terminal: this.term });
    else hc(["send", this.term, text]).catch(() => {});
    this.images = 0;
    cx?.notify();
  }

  // Drops the pending messages the transcript now has (same text, spaces aside).
  settle() {
    if (!this.pending.length) return;
    const norm = t => String(t ?? "").replace(/\s+/g, " ").trim();
    const recent = this.messages.filter(m => m.kind === "user").slice(-10).map(m => norm(m.text));
    this.pending = this.pending.filter(p => p.command || !recent.some(r => r === norm(p.text) || r.startsWith(norm(p.text))));
  }

  // ----- the composer's / and @ lists -----

  // The word being typed at the cursor, when it starts with / (first word) or @.
  token() {
    const value = this.input.value();
    const cursor = this.input.selected_range()?.end ?? value.length;
    const before = value.slice(0, cursor);
    const m = /(^|\s)([\/@])([^\s]*)$/.exec(before);
    if (!m) return null;
    const start = before.length - m[2].length - m[3].length;
    if (m[2] === "/" && before.slice(0, start).trim()) return null;
    return { kind: m[2], query: m[3].toLowerCase(), start, cursor, value };
  }

  updateSuggest(cx) {
    const tok = this.token();
    if (!tok || !this.adapter) { if (this.suggest) { this.suggest = null; cx.notify(); } return; }
    const list = tok.kind === "/" ? this.commandList : this.fileList;
    if (!list) {
      // Loaded once per session, on first use.
      const load = tok.kind === "/" ? this.adapter.commands?.(this.cwd) : this.adapter.files?.(this.cwd);
      if (!load) return;
      const term = this.term;
      cx.spawn(async cx => {
        const got = await load.catch(() => []);
        if (term !== this.term) return;
        if (tok.kind === "/") this.commandList = got; else this.fileList = got;
        this.updateSuggest(cx);
      });
      this.suggest = { kind: tok.kind, items: [], at: 0, loading: true };
      cx.notify();
      return;
    }
    const q = tok.query;
    let items;
    if (tok.kind === "/") {
      items = list.filter(c => c.name.toLowerCase().includes(q))
        .sort((a, b) => (b.name.toLowerCase().startsWith(q) ? 1 : 0) - (a.name.toLowerCase().startsWith(q) ? 1 : 0))
        .slice(0, 8).map(c => ({ label: "/" + c.name, detail: c.detail, source: c.source, insert: "/" + c.name + " " }));
    } else {
      // Paths whose name starts with the query first, then anywhere in the path.
      const name = p => p.replace(/\/$/, "").split("/").pop().toLowerCase();
      items = list.filter(p => p.toLowerCase().includes(q))
        .sort((a, b) => (name(b).startsWith(q) ? 1 : 0) - (name(a).startsWith(q) ? 1 : 0) || a.length - b.length)
        .slice(0, 8).map(p => ({ label: p, folder: p.endsWith("/"), insert: "@" + p + " " }));
    }
    this.suggest = { kind: tok.kind, items, at: Math.min(this.suggest?.at ?? 0, Math.max(0, items.length - 1)) };
    cx.notify();
  }

  pick(item, cx) {
    const tok = this.token();
    if (!tok || !item) return;
    const next = tok.value.slice(0, tok.start) + item.insert + tok.value.slice(tok.cursor);
    this.input.set_value(next);
    const at = tok.start + item.insert.length;
    this.input.set_selected_range({ start: at, end: at });
    this.input.focus();
    this.suggest = null;
    cx?.notify();
  }

  async attach(cx) {
    const paths = await pickFiles({ prompt: "Attach files", multiple: true }).catch(() => null);
    if (!paths?.length) return;
    this.attachments = [...new Set([...this.attachments, ...paths])];
    cx.notify();
  }

  answer(key) {
    if (!this.term) return;
    run("terminal.send_key", { keys: key, terminal: this.term });
    this.prompt = null;
  }

  // ----- drawing -----

  // ----- rich text: prose, code, tables -----

  // A message's parts, cut once per text.
  parts(m) {
    if (m.parts?.text !== m.text) m.parts = { text: m.text, list: blocks(m.text) };
    return m.parts.list;
  }

  rich(t, L, m, id) {
    const list = this.parts(m);
    if (list.length === 1 && list[0].kind === "md") return this.prose(t, L, list[0].text, id);
    return v_flex().w_full().gap(L.partGap).children(list.map((b, j) =>
      b.kind === "code" ? this.code(t, L, b, `${id}-${j}`)
        : b.kind === "table" ? this.table(t, L, b, `${id}-${j}`)
          : this.prose(t, L, b.text, `${id}-${j}`)));
  }

  // A file name in inline code is a slate-file: link: clicking copies its path.
  links(view) {
    return view.on_link_click((url, cx) => {
      if (url.startsWith("slate-file:")) { cx.write_to_clipboard(decodeURIComponent(url.slice(11))); this.flash("path", cx); }
      else cx.open_url(url);
    });
  }

  prose(t, L, md, id) {
    return this.links(TextView.markdown(`${id}-${md.length}`, linkFiles(md)).selectable());
  }

  flash(what, cx) {
    this.copied = what;
    cx.notify();
    cx.timer.after(1400, cx => { if (this.copied === what) { this.copied = null; cx.notify(); } });
  }

  syntax(t) {
    return { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1,
      constant: t.ansi6, boolean: t.ansi6, operator: t.muted, punctuation: t.muted, variable: t.foreground, "string.escape": t.ansi6 };
  }

  // Fenced code: a read-only editor in the terminal's font, colored from the terminal's palette.
  code(t, L, b, id) {
    const lines = b.code.split("\n").length;
    const sig = `${id}|${b.code.length}|${L.mono}|${L.codeSize}|${L.lineNumbers}|${t.ansi5}|${t.background}`;
    this.wanted.push({ sig, b });
    const state = this.editors.get(sig);
    const height = Math.min(lines, CODE_LINES) * L.codeLine + 16;
    const copyId = `copy-${id}`;
    return v_flex().w_full().rounded(10).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
      .child(h_flex().h(30).pl(12).pr(6).gap(8).items_center().border_b_1().border_color(t.border)
        .child(div().text_size(11.5).font_family(L.mono).text_color(t.dim).child(b.lang || "text"))
        .child(div().flex_1())
        .child(h_flex().id(copyId).h(22).px(7).gap(5).items_center().rounded(6).text_size(11.5).text_color(t.muted)
          .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.write_to_clipboard(b.code); this.flash(copyId, cx); })
          .child(svg(ICON(this.copied === copyId ? "check" : "copy")).size(12))
          .child(this.copied === copyId ? "Copied" : "Copy")))
      .child(state
        ? div().w_full().h(height).py(8).child(Editor.new(state).font_family(L.mono).text_size(L.codeSize).size_full())
        : div().w_full().px(12).py(8).max_h(height).overflow_hidden().font_family(L.mono).text_size(L.codeSize)
          .line_height(`${L.codeLine}px`).text_color(t.foreground).child(b.code));
  }

  // Editors are made out of render, for the latest code blocks; the rest are let go.
  makeEditors(cx) {
    const want = this.wanted.slice(-EDITORS);
    this.wanted = [];
    const keep = new Set(want.map(w => w.sig));
    for (const [sig, st] of this.editors) if (!keep.has(sig)) { st.release(); this.editors.delete(sig); }
    const missing = want.filter(w => !this.editors.has(w.sig));
    if (!missing.length || this.making) return;
    this.making = true;
    cx.timer.after(0, cx => {
      this.making = false;
      const t = theme(), L = look();
      for (const { sig, b } of missing.slice(0, 12)) {
        if (this.editors.has(sig)) continue;
        this.editors.set(sig, EditorState.new({ language: language(b.lang), value: b.code, readonly: true,
          line_numbers: L.lineNumbers, folding: false, soft_wrap: false, font_family: L.mono, font_size: L.codeSize,
          syntax: this.syntax(t) }));
        // The caret starts at the end, which scrolls the block to its last lines.
        this.editors.get(sig).set_selected_range({ start: 0, end: 0 });
      }
      cx.notify();
    });
  }

  // A table: a header tinted with the accent, then rows striped, cells as Markdown.
  table(t, L, b, id) {
    const n = b.head.length;
    const cell = (text, c, r, head) => div().flex_1().min_w(0).px(12).py(7)
      .when(c < n - 1, el => el.border_r_1().border_color(head ? t.accent + "33" : t.border))
      .when(b.align[c] === "right", el => el.text_right())
      .when(head, el => el.font_semibold().text_color(t.foreground))
      .child(this.links(TextView.markdown(`${id}-${r}-${c}-${text.length}`, linkFiles(text))));
    return v_flex().w_full().rounded(10).border_1().border_color(t.border).overflow_hidden().text_size(L.size - 1)
      .child(h_flex().w_full().bg(t.accent + "1a").border_b_1().border_color(t.accent + "40")
        .children(b.head.map((h, c) => cell(h, c, "h", true))))
      .children(b.rows.map((row, r) => h_flex().w_full()
        .when(r % 2 === 1, el => el.bg(t.hover))
        .when(r < b.rows.length - 1, el => el.border_b_1().border_color(t.border))
        .children(row.map((v, c) => cell(v, c, r, false)))));
  }

  // The text's color: the theme's, or eased 12% toward the background to read longer.
  ink(t) {
    return this.L?.soft ? mix(t.foreground, t.background, 0.88) : t.foreground;
  }

  user(t, m, i) {
    const L = this.L;
    return h_flex().w_full().justify_end().child(
      div().max_w(Math.round((L.width ?? 900) * 0.75)).px(L.bubbleY + 5).py(L.bubbleY).rounded(14).bg(t.selected).text_color(this.ink(t))
        .text_size(L.size).line_height(`${L.line}px`)
        .child(this.rich(t, L, m, `chat-u-${m.key}`)));
  }

  // Yours, on its way: the same bubble, lighter, with a word under it.
  pendingRow(t, p, i) {
    if (p.command) {
      return h_flex().w_full().justify_center().child(h_flex().gap(6).items_center().px(10).h(24).rounded(12).bg(t.hover)
        .text_size(12).text_color(t.muted).child(svg(ICON("slash")).size(11)).child(`${p.text.slice(1)} sent`));
    }
    return v_flex().w_full().items_end().gap(4)
      .child(div().max_w(560).px(14).py(9).rounded(14).bg(t.selected).opacity(0.7).text_color(t.foreground).text_size(13.5).line_height("20px")
        .child(TextView.markdown(`chat-p-${p.sent}`, p.text).selectable()))
      .child(h_flex().gap(5).items_center().pr(4).text_size(11).text_color(t.dim)
        .child(svg("mods/workspace-chrome/spinner.svg").size(10).spin(900)).child("Sending…"));
  }

  assistant(t, m, i) {
    const L = this.L;
    return div().w_full().text_color(this.ink(t)).text_size(L.size).line_height(`${L.line}px`)
      .child(this.rich(t, L, m, `chat-a-${m.key}`));
  }

  tool(t, m, i, live) {
    const open = this.openTools.has(m.id);
    const mark = !m.done
      ? (live ? svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900) : div().size(6).rounded_full().bg(t.done))
      : div().size(6).rounded_full().bg(m.error ? t.blocked : t.done);
    return v_flex().w_full()
      .child(h_flex().id(`chat-t-${m.key}`).h(26).px(8).gap(8).items_center().rounded(7).text_size(12.5)
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { open ? this.openTools.delete(m.id) : this.openTools.add(m.id); cx.notify(); })
        .child(h_flex().size(12).flex_none().items_center().justify_center().child(mark))
        .child(div().flex_none().font_medium().text_color(t.muted).child(m.name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(m.summary))
        .when(Boolean(m.result), el => el.child(svg(ICON(open ? "chevron-down" : "chevron-right")).size(12).flex_none().text_color(t.dim))))
      .when(open && Boolean(m.result), el => el.child(
        div().ml(28).mr(8).mb(4).px(10).py(8).rounded(8).bg(t.surface).text_size(12).line_height("17px")
          .text_color(t.muted).font_family("monospace").max_h(260).overflow_hidden().child(m.result)));
  }

  promptCard(t) {
    const p = this.prompt;
    return v_flex().w_full().gap(8).p(12).rounded(12).border_1().border_color(t.blocked + "66").bg(t.blocked + "14")
      .child(h_flex().gap(8).items_center()
        .child(div().size(7).rounded_full().bg(t.blocked))
        .child(div().text_size(12.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(Boolean(p.question), el => el.child(div().text_size(13).text_color(t.foreground).child(p.question)))
      .child(v_flex().gap(4).children(p.options.map(o =>
        h_flex().id(`chat-opt-${o.key}`).h(30).px(10).gap(10).items_center().rounded(8).text_size(13)
          .bg(o.current ? t.selected : t.background).border_1().border_color(t.border)
          .text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.answer(o.key); cx.notify(); })
          .child(div().w(14).flex_none().text_color(t.dim).text_size(12).child(o.key))
          .child(div().flex_1().min_w(0).truncate().child(o.label)))))
      .child(h_flex().id("chat-to-terminal").gap(6).items_center().text_size(12).text_color(t.dim)
        .cursor_pointer().hover(s => s.text_color(t.foreground))
        .on_click(() => run("slate-tabs.chat"))
        .child("Answer in the terminal instead"));
  }

  suggestions(t) {
    const sg = this.suggest;
    const head = sg.kind === "/" ? "Commands and skills" : "Files and folders";
    return v_flex().absolute().bottom_full().left(20).right(20).mb(6).p(4).rounded(12)
      .bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .child(div().px(8).pt(4).pb(2).text_size(11).text_color(t.dim).child(sg.loading ? "Loading…" : sg.items.length ? head : "Nothing matches"))
      .children(sg.items.map((it, i) => h_flex().id(`chat-sg-${i}`).h(30).px(8).gap(10).items_center().rounded(8).text_size(13)
        .when(i === sg.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.pick(it, cx); })
        .child(svg(sg.kind === "/" ? ICON("slash") : it.folder ? "mods/files/folder.svg" : "mods/files/file.svg").size(13).flex_none().text_color(t.dim))
        .child(div().flex_none().max_w(260).truncate().text_color(t.foreground).child(it.label))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(it.detail ?? ""))
        .when(Boolean(it.source), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(it.source)))));
  }

  // Each row: the name over one line saying what it's for. Rows size to that text, 4 px apart,
  // inside the same 4 px padding as the / and @ lists.
  modelPicker(t) {
    const models = this.adapter?.models ?? [];
    const current = this.tools.model ?? null;
    return v_flex().absolute().bottom_full().left(20).mb(6).w(280).p(4).gap(2).rounded(12)
      .bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .child(div().px(10).pt(6).pb(4).text_size(11).text_color(t.dim).child("Model"))
      .children(models.map(m => {
        const on = current === m.id;
        return h_flex().id(`chat-model-${m.id}`).w_full().px(10).py(7).gap(10).items_center().rounded(8)
          .when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => { this.modelMenu = false; this.adapter.setModel(this.term, m.id); cx.notify(); })
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().text_size(13).line_height("17px").text_color(t.foreground).child(m.label))
            .child(div().text_size(11.5).line_height("15px").text_color(t.dim).truncate().child(m.detail)))
          .child(h_flex().size(14).flex_none().items_center().justify_center()
            .when(on, el => el.child(svg(ICON("check")).size(13).text_color(t.accent))));
      }));
  }

  chip(t, id, icon, label, onRemove) {
    return h_flex().id(id).h(26).pl(8).pr(onRemove ? 4 : 8).gap(6).items_center().rounded(8).bg(t.hover).text_size(12).text_color(t.muted)
      .child(svg(icon).size(12).flex_none())
      .child(div().max_w(220).truncate().child(label))
      .when(Boolean(onRemove), el => el.child(h_flex().id(`${id}-x`).size(18).items_center().justify_center().rounded(5)
        .cursor_pointer().hover(s => s.bg(t.selected).text_color(t.foreground)).tooltip("Remove")
        .on_click((_e, cx) => { onRemove(); cx.notify(); }).child(svg(ICON("x")).size(11))));
  }

  toolButton(t, id, icon, tip, onClick, label) {
    return h_flex().id(id).h(28).px(label ? 8 : 0).when(!label, el => el.w(28)).gap(6).flex_none().items_center().justify_center()
      .rounded(8).text_size(12).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).on_click(onClick).child(svg(icon).size(14))
      .when(Boolean(label), el => el.child(label));
  }

  composer(t, live) {
    const name = p => p.split(/[\\/]/).pop();
    const model = this.adapter?.modelName?.(this.tools.model) ?? "Model";
    const chips = [
      ...this.attachments.map((p, i) => this.chip(t, `chat-file-${i}`, /\.(png|jpe?g|gif|webp|bmp)$/i.test(p) ? ICON("image") : "mods/files/file.svg",
        name(p), () => { this.attachments = this.attachments.filter(x => x !== p); })),
      ...(this.images ? [this.chip(t, "chat-clip", ICON("image"), this.images === 1 ? "Pasted picture" : `${this.images} pasted pictures`, null)] : []),
    ];
    const L = this.L ?? look();
    return v_flex().w_full().when(Boolean(L.width), el => el.max_w(L.width + 40)).mx_auto().px(20).pb(16).pt(8).flex_none().relative()
      .when(Boolean(this.suggest), el => el.child(this.suggestions(t)))
      .when(this.modelMenu && !this.suggest, el => el.child(this.modelPicker(t)))
      .child(v_flex().id("chat-box").w_full().gap(6).p(8).pl(12).rounded(14).border_1().border_color(t.border).bg(t.background)
        // Arrows and Tab move in the / and @ lists; Escape closes them.
        .on_key_down((e, cx) => {
          const sg = this.suggest;
          if (!sg?.items.length) { if (e.key === "escape" && this.modelMenu) { this.modelMenu = false; cx.notify(); } return; }
          if (e.key === "down") sg.at = (sg.at + 1) % sg.items.length;
          else if (e.key === "up") sg.at = (sg.at - 1 + sg.items.length) % sg.items.length;
          else if (e.key === "tab") this.pick(sg.items[sg.at], cx);
          else if (e.key === "escape") this.suggest = null;
          else return;
          cx.stop_propagation();
          cx.notify();
        })
        .when(chips.length > 0, el => el.child(h_flex().flex_wrap().gap(6).children(chips)))
        .child(div().w_full().py(2).text_size(13.5).child(Textarea.new(this.input).w_full()))
        .child(h_flex().w_full().gap(2).items_center()
          .child(this.toolButton(t, "chat-attach", ICON("paperclip"), "Attach files (or drop them here)", (_e, cx) => this.attach(cx)))
          .child(this.toolButton(t, "chat-at", ICON("at-sign"), "Mention a file or folder", (_e, cx) => {
            const v = this.input.value();
            this.input.set_value(v + (v && !/\s$/.test(v) ? " @" : "@"));
            this.input.focus();
            this.updateSuggest(cx);
          }))
          .child(this.toolButton(t, "chat-slash", ICON("slash"), "Commands and skills", (_e, cx) => {
            if (!this.input.value().startsWith("/")) this.input.set_value("/" + this.input.value());
            this.input.set_selected_range({ start: 1, end: 1 });
            this.input.focus();
            this.updateSuggest(cx);
          }))
          .when(Boolean(this.adapter?.models), el => el.child(this.toolButton(t, "chat-model", ICON("sparkles"), "Change the model",
            (_e, cx) => { this.modelMenu = !this.modelMenu; this.suggest = null; cx.notify(); }, model)))
          .child(div().flex_1())
          .child(h_flex().id("chat-send").size(30).flex_none().items_center().justify_center().rounded(9)
            .bg(t.accent).text_color(t.accent_foreground ?? t.background).cursor_pointer().hover(s => s.opacity(0.85)).tooltip("Send")
            .on_click((_e, cx) => this.send(cx))
            .child(svg(ICON("arrow-up")).size(15)))))
      .child(h_flex().pt(6).px(4).gap(6).text_size(11.5).text_color(t.dim)
        .when(live, el => el.child(svg("mods/workspace-chrome/spinner.svg").size(10).text_color(t.working).spin(900)).child("Working"))
        .when(!live, el => el.child(this.agent()?.status === "blocked" ? "Waiting for you" : "Ready"))
        .child(div().flex_1())
        .child("/ commands and skills · @ files · paste or drop pictures"));
  }

  empty(t, text, sub) {
    return v_flex().size_full().items_center().justify_center().gap(6).px(24)
      .child(svg(ICON("chat")).size(22).text_color(t.dim))
      .child(div().text_size(13.5).text_color(t.muted).child(text))
      .when(Boolean(sub), el => el.child(div().text_size(12).text_color(t.dim).child(sub)));
  }

  render(cx) {
    const t = theme();
    this.follow(cx);
    // Shown again (slate-tabs' Chat button stamps it): the rows lay out anew, first shorter
    // than they are, so the end is sought again on each frame for about a second.
    const opened = shared("slate.chat.opened") ?? 0;
    if (opened !== this.opened) { this.opened = opened; this.toEnd = 16; }
    const a = this.agent();
    const live = a?.status === "working";
    const L = this.L = look();
    // A new size or width moves everything: back to the end, as on opening.
    const lookSig = JSON.stringify(L);
    if (this.lookSig && lookSig !== this.lookSig) this.toEnd = 16;
    this.lookSig = lookSig;
    // Its own 1 px border with the 11 px corners the layout cuts: the card a terminal pane is.
    const shell = v_flex().size_full().min_h(0).bg(t.background).when(Boolean(L.font), el => el.font_family(L.font)).rounded(11).border_1().border_color(t.border).overflow_hidden()
      // Files dropped anywhere on the chat are attached to the next message.
      .on_drop((e, cx) => { this.attachments = [...new Set([...this.attachments, ...(e.paths ?? [])])]; cx.notify(); });
    if (!this.term) return shell.child(this.empty(t, "No terminal in focus", "Pick a tab with an agent."));
    if (this.error) return shell.child(this.empty(t, this.error, "The terminal view still works: press Chat again."));
    if (this.loading) return shell.child(this.empty(t, "Reading the conversation…"));

    // Only the tools after the last text can still be running: a result too big to read (a
    // picture) leaves an earlier one without its end.
    let lastText = -1;
    this.messages.forEach((m, i) => { if (m.kind !== "tool") lastText = i; });
    this.wanted = [];
    const shownMessages = L.tools === "hide" ? this.messages.filter(m => m.kind !== "tool") : this.messages;
    const rows = shownMessages.map((m, i) => m.kind === "user" ? this.user(t, m, i)
      : m.kind === "assistant" ? this.assistant(t, m, i) : this.tool(t, m, i, live && i > lastText));
    this.makeEditors(cx);
    this.pending.forEach((p, i) => rows.push(this.pendingRow(t, p, i)));
    if (this.prompt && a?.status === "blocked") rows.push(this.promptCard(t));
    if ((this.stick || this.toEnd > 0) && rows.length) {
      this.scroll.scroll_to_item(rows.length - 1);
      this.stick = false;
      if (this.toEnd > 0 && --this.toEnd > 0) cx.timer.after(70, cx => cx.notify());
    }

    return shell
      .child(div().flex_1().min_h(0).relative()
        // Rows are the scroll area's direct children, so scroll_to_item can reach the last one.
        .child(v_flex().id("chat-scroll").size_full().px(20).pt(24).pb(12).gap(L.gap).overflow_y_scroll().track_scroll(this.scroll)
          .when(rows.length === 0, el => el.child(this.empty(t, "No messages yet", "Write below: it goes to the agent's terminal.")))
          .children(rows.map(r => div().w_full().when(Boolean(L.width), el => el.max_w(L.width)).mx_auto().flex_none().child(r)))))
      .child(this.composer(t, live));
  }
}
