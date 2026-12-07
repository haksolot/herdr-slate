import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, checking, run, openOverlay, theme, window, shared, setShared, layout, layoutOptions, settings, home, nextCommand, closeOverlay, hc, terminals, notify } from "herdr";

// "~/Documents/Projects/x" for a tab's tooltip.
function place(cwd) {
  if (!cwd) return "";
  const norm = (x) => x.replace(/\\/g, "/").replace(/\/+$/, "");
  const c = norm(cwd), h = norm(home() ?? "");
  return h && (c === h || c.toLowerCase().startsWith(h.toLowerCase() + "/")) ? "~" + c.slice(h.length) : c;
}
import { WINDOWS, readQuota, shown as quotaShown, tone, until, at } from "./quota.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";


// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 26; // an island, centred in the row
const MONITOR = "slate-monitor"; // the btop terminal's name

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    // "slate-tabs.palette" (Ctrl+Shift+P in keys.json, the sidebar's search): the palette as a
    // dialog, centred on both axes. Herdr's own app.palette sits at the top of the window.
    if (!checking()) cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        // "slate-tabs.chat": swap the terminals (main) for the focused agent's chat, and back.
        if (command === "chat") { this.toggleChat(); continue; }
        // "slate-tabs.monitor" (Ctrl+Shift+M): btop in a floating window, and away again.
        if (command === "monitor") { await this.toggleMonitor(); continue; }
        if (command !== "palette") continue;
        if (layoutOptions().centred_palette === false) { run("app.palette"); continue; }
        // Pressed again while open: close it (the dialog doesn't see the key, the binding does).
        const open = shared("slate.palette");
        if (open?.id && Date.now() - open.at < 1000) {
          setShared("slate.palette", null);
          closeOverlay(open.id);
        } else openOverlay({ mod: "slate-palette", kind: "dialog", width: 620, height: 408 });
      }
    });
    this.scroll = ScrollHandle.new();
    // Claude quotas from the status line file: read now, then every 30 s while the window shows.
    this.quota = null;
    if (!checking()) {
      const refresh = async (cx) => {
        const q = await readQuota(this.quota);
        if (JSON.stringify(q) !== JSON.stringify(this.quota)) { this.quota = q; cx.notify(); }
      };
      cx.spawn(refresh);
      cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.spawn(refresh); });
    }
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  toggleChat() {
    const chat = findNode(layout(), "chat");
    if (!chat) return;
    if (chat.hidden) { setShared("slate.chat.opened", Date.now()); run("layout.show", { id: "chat" }); run("layout.hide", { id: "main" }); }
    else { run("layout.show", { id: "main" }); run("layout.hide", { id: "chat" }); }
  }

  // btop in a floating window over everything, with slate-monitor as its title bar. It runs in a
  // terminal of its own with no pane, only while the window is open: closing the window ends it,
  // and it ending (q) closes the window. Nothing samples the machine the rest of the time.
  monitorTerminal() {
    const live = (x) => x.state === "live" && (x.name === MONITOR || x.labels?.slate === "monitor");
    return terminals().filter(live);
  }

  async toggleMonitor() {
    if (this.monitorBusy) return;
    this.monitorBusy = true;
    try {
      const open = this.monitor && this.monitorTerminal().find((x) => x.address === this.monitor.terminal);
      if (open) {
        run("terminal.kill", { terminal: this.monitor.terminal });
        closeOverlay(this.monitor.overlay);
        this.monitor = null;
        return;
      }
      // One left from before a restart (the window and its kill didn't make it): end it first,
      // which also frees its name.
      for (const old of this.monitorTerminal()) await hc(["kill", old.address]);
      const r = await hc(["run", "--bg", "--json", "--no-parent", "--rm", "--no-notify",
        "--name", MONITOR, "--label", "slate=monitor", "--cwd", home(), "btop"]);
      const terminal = r.code === 0 ? JSON.parse(r.stdout || "{}").address : null;
      if (!terminal) {
        notify({ title: "System monitor", body: `btop didn't start: ${(r.stderr || r.stdout).trim() || "is it installed?"}`, level: "error" });
        return;
      }
      const overlay = openOverlay({
        kind: "window", key: "slate-monitor", width: 0.72, height: 0.78,
        layout: { type: "column", children: [
          { type: "block", size: { px: 34 }, content: { mod: "slate-monitor", props: { terminal } } },
          { type: "block", content: { terminal } },
        ] },
      });
      this.monitor = { terminal, overlay };
    } catch (e) {
      notify({ title: "System monitor", body: String(e?.message ?? e), level: "error" });
    } finally {
      this.monitorBusy = false;
    }
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The first space follows the saved layout clicks. Only a space switch
  // restores a panel from the tab row's own store.
  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    // Keep choices for panels available in a different composition.
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 24 : 20) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    // Sidebar open: the first island starts flush with the sheet's left edge. Closed: the restore button takes that margin.
    const left = sidebar?.hidden ? Math.max(compact ? 4 : 11, lightsPadding) : lightsPadding;
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28;
    // Keep room for the active tab before giving any of it to the panels.
    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);
    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32 + 3 * 24 + 13;
    const panelLabels = false;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 20 : 24) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).cursor_pointer().on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/slate-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const paneCount = id => allPanes.filter(p => p.tab === id).length;
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).pl(squeeze ? 4 : 8).pr(squeeze ? 4 : c.active ? 5 : 8).gap(squeeze ? 4 : 7).rounded(8).items_center().flex_none().text_size(12.5)
        .border_1().border_color(c.active ? t.border : "#00000000")
        .when(c.active, el => el.bg(t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18)))))
        .tooltip(lead?.cwd ? `${name} · ${place(lead.cwd)}` : name)
        .when(!c.active, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink).cursor_pointer()
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "slate-menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        // Split tabs say how many panes they hold.
        .when(!squeeze && paneCount(c.id) > 1, el => el.child(h_flex().flex_none().h(16).px(4).gap(3).items_center().rounded(4)
          .bg(t.hover).text_size(10.5).font_medium().text_color(t.dim)
          .child(svg("mods/pane/split-right.svg").size(10)).child(String(paneCount(c.id)))))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().p(2).rounded(4).text_color(t.dim).hover(s => s.bg(t.hover).text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none().pr(4)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .child(tab)
;
    };
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    this.syncPanel(space, panel, body, enabled, cx);
    const panelButton = (id, label, icon) => {
      const panelLabels = false;
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(24).w(24).justify_center().gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(label).when(!panelLabels, el => el.tooltip(label))
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .cursor_pointer().on_click((_e, cx) => this.choosePanel(space, on ? null : id, cx)).child(svg(icon).size(14)).when(panelLabels, el => el.child(label));
    };
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 24 : 20;
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pt(1).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h_full().flex_none().items_center().mr(8)
        .child(Button.new("restore-sidebar").size(24).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .cursor_pointer().on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_center().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item)))
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))
      .child(div().h_full().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => layoutOptions().slate_new_menu === false
          ? openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })
          : openOverlay({ mod: "slate-new-menu", kind: "popup", width: 250, height: 640 })))
)
      .child(div().flex_1())
      .child(h_flex().h_full().flex_none().items_center()
        // Split the focused pane: hidden in the chat view, which shows no panes.
        .when(panelIcons && selected && findNode(root, "chat")?.hidden !== false, el => el
          .child(button("split-right", svg("mods/pane/split-right.svg").size(14), "Split right", () => run("pane.split", { direction: "right" })))
          .child(button("split-down", svg("mods/pane/split-down.svg").size(14), "Split down", () => run("pane.split", { direction: "down" })))
          .child(div().w(1).h(14).mx(6).bg(t.border)))
        // Claude quotas: the 5 h and weekly shares used, a popup with their resets on click.
        .when(panelIcons && Boolean(this.quota), el => {
          const parts = WINDOWS.map(win => ({ win, w: quotaShown(this.quota, win.key) })).filter(p => p.w);
          const tip = parts.map(({ win, w }) => `${win.label}: ${Math.round(w.used)} %${w.resets ? ` · resets in ${until(w.resets)}` : ""}`).join(" · ");
          return el.child(h_flex().id("panel-quota").h(24).px(7).mr(4).gap(8).flex_none().items_center().rounded(7)
            .text_size(11.5).text_color(t.muted).hover(s => s.bg(t.hover)).tooltip(tip).on_mouse_down("left", stop).cursor_pointer()
            .on_click(() => openOverlay({ mod: "slate-quota", kind: "popup", width: 280, height: 220, props: { rows: WINDOWS.map(win => {
              const w = quotaShown(this.quota, win.key);
              return { label: win.label, used: w ? Math.round(w.used) : null, note: !w ? "No figure yet" : w.resets ? `Resets in ${until(w.resets)} · ${at(w.resets)}` : "Starts again with your next message" };
            }) } }))
            .children(parts.map(({ win, w }) => h_flex().gap(4).items_center()
              .child(div().text_color(t.dim).child(win.short))
              .child(div().font_medium().text_color(tone(t, w.used) ?? t.foreground).child(`${Math.round(w.used)}%`)))));
        })
        .when(panelIcons, el => {
          const on = Boolean(this.monitor) && this.monitorTerminal().some(x => x.address === this.monitor.terminal);
          return el.child(h_flex().id("panel-monitor").h(24).w(24).justify_center().flex_none().items_center().rounded(7)
            .tooltip(on ? "Close the system monitor" : "System monitor (btop)").when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
            .hover(s => s.bg(t.hover)).on_mouse_down("left", stop).cursor_pointer()
            .on_click(() => run("slate-tabs.monitor")).child(svg("mods/slate-monitor/icons/activity.svg").size(14)));
        })
        .when(Boolean(findNode(root, "chat")), el => {
          const on = !findNode(root, "chat").hidden;
          return el.child(h_flex().id("panel-chat").h(24).w(24).justify_center().flex_none().items_center().rounded(7)
            .tooltip(on ? "Terminal view" : "Chat view").when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
            .hover(s => s.bg(t.hover)).on_mouse_down("left", stop).cursor_pointer()
            .on_click(() => this.toggleChat()).child(svg("mods/slate-chat/icons/chat.svg").size(14)));
        })
        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
