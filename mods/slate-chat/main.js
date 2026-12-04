// Slate chat: the focused agent's conversation as a chat, in place of its terminal. The agent
// keeps running in its terminal; this reads the transcript it writes (adapters/) and types what
// you send into the terminal. A question the agent asks there (a permission, a choice) shows as
// a card whose buttons press the answer's key.
//
// slate-tabs' Chat button swaps the layout's `main` block (the terminals) for this `chat` block.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, TextView, TextareaState, Textarea } from "gpui-base";
import { agents, checking, focused, hc, run, theme, watchFolder } from "herdr";
import { adapterFor, screenPrompt } from "./adapters/index.js";

const KEEP = 400; // messages kept in view
const ICON = name => `mods/slate-chat/icons/${name}.svg`;

export default class Chat extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Message the agent…" });
    this.input.set_auto_grow(1, 8);
    this.input.on("submit", (_e, cx) => this.send(cx));
    this.reset(null);
    this.gen = 0;
    if (checking()) return;
    // Questions on screen: checked while the agent waits for you.
    cx.timer.every(1500, async cx => {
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
    if (!adapter) {
      this.loading = false;
      this.error = info ? `No chat view for ${info.program?.name ?? "this agent"} yet.` : "This terminal isn't running an agent.";
      return;
    }
    cx.spawn(async cx => {
      const where = await adapter.locate(term).catch(e => ({ error: String(e?.message ?? e) }));
      if (gen !== this.gen) return;
      if (where.error) { this.loading = false; this.error = where.error; cx.notify(); return; }
      let offset = -1;
      for (;;) {
        try {
          const got = await adapter.read(where.path, offset);
          if (gen !== this.gen) return;
          if (got.fresh) { this.messages = []; this.tools = new Map(); }
          adapter.apply(this.messages, this.tools, got.lines);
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
        // Wait for the transcript's folder to change, or 5 s at most.
        this.watch = watchFolder(where.folder);
        await Promise.race([this.watch, new Promise(r => setTimeout(r, 5000))]);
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
    const text = this.input.value().trim();
    if (!text || !this.term) return;
    this.input.set_value("");
    this.stick = true;
    hc(["send", this.term, text]).catch(() => {});
    cx?.notify();
  }

  answer(key) {
    if (!this.term) return;
    run("terminal.send_key", { keys: key, terminal: this.term });
    this.prompt = null;
  }

  // ----- drawing -----

  user(t, m, i) {
    return h_flex().w_full().justify_end().child(
      div().max_w(560).px(14).py(9).rounded(14).bg(t.selected).text_color(t.foreground).text_size(13.5).line_height("20px")
        .child(TextView.markdown(`chat-u-${i}`, m.text).selectable()));
  }

  assistant(t, m, i) {
    return div().w_full().text_color(t.foreground).text_size(13.5).line_height("21px")
      .child(TextView.markdown(`chat-a-${i}`, m.text).selectable());
  }

  tool(t, m, i, live) {
    const open = this.openTools.has(m.id);
    const mark = !m.done
      ? (live ? svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900) : div().size(6).rounded_full().bg(t.done))
      : div().size(6).rounded_full().bg(m.error ? t.blocked : t.done);
    return v_flex().w_full()
      .child(h_flex().id(`chat-t-${i}`).h(26).px(8).gap(8).items_center().rounded(7).text_size(12.5)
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

  composer(t, live) {
    return v_flex().w_full().max_w(760).mx_auto().px(20).pb(16).pt(8).flex_none()
      .child(h_flex().w_full().items_end().gap(8).p(8).pl(12).rounded(14).border_1().border_color(t.border).bg(t.background)
        .child(div().flex_1().min_w(0).py(4).text_size(13.5).child(Textarea.new(this.input).w_full()))
        .child(h_flex().id("chat-send").size(30).flex_none().items_center().justify_center().rounded(9)
          .bg(t.accent).text_color(t.accent_foreground ?? t.background).cursor_pointer().hover(s => s.opacity(0.85)).tooltip("Send")
          .on_click((_e, cx) => this.send(cx))
          .child(svg(ICON("arrow-up")).size(15))))
      .child(h_flex().pt(6).px(4).gap(6).text_size(11.5).text_color(t.dim)
        .when(live, el => el.child(svg("mods/workspace-chrome/spinner.svg").size(10).text_color(t.working).spin(900)).child("Working"))
        .when(!live, el => el.child(this.agent()?.status === "blocked" ? "Waiting for you" : "Ready"))
        .child(div().flex_1())
        .child("Sent to the terminal as typed"));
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
    const a = this.agent();
    const live = a?.status === "working";
    const shell = v_flex().size_full().min_h(0).bg(t.background);
    if (!this.term) return shell.child(this.empty(t, "No terminal in focus", "Pick a tab with an agent."));
    if (this.error) return shell.child(this.empty(t, this.error, "The terminal view still works: press Chat again."));
    if (this.loading) return shell.child(this.empty(t, "Reading the conversation…"));

    // Only the tools after the last text can still be running: a result too big to read (a
    // picture) leaves an earlier one without its end.
    let lastText = -1;
    this.messages.forEach((m, i) => { if (m.kind !== "tool") lastText = i; });
    const rows = this.messages.map((m, i) => m.kind === "user" ? this.user(t, m, i)
      : m.kind === "assistant" ? this.assistant(t, m, i) : this.tool(t, m, i, live && i > lastText));
    if (this.prompt && a?.status === "blocked") rows.push(this.promptCard(t));
    if (this.stick && rows.length) { this.scroll.scroll_to_item(rows.length - 1); this.stick = false; }

    return shell
      .child(div().flex_1().min_h(0).relative()
        // Rows are the scroll area's direct children, so scroll_to_item can reach the last one.
        .child(v_flex().id("chat-scroll").size_full().px(20).pt(20).pb(8).gap(12).overflow_y_scroll().track_scroll(this.scroll)
          .when(rows.length === 0, el => el.child(this.empty(t, "No messages yet", "Write below: it goes to the agent's terminal.")))
          .children(rows.map(r => div().w_full().max_w(760).mx_auto().flex_none().child(r)))))
      .child(this.composer(t, live));
  }
}
