// The title bar of the system monitor window: btop in a floating window that slate-tabs opens
// (Ctrl+Shift+M, the pulse button in the tab row, the palette). btop runs only while the window
// is open: ✕, q in btop, or the window closing any other way (a layout switch, quitting) ends it,
// so nothing keeps polling the machine in the background. Props: { terminal, overlay }.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { props, run, theme, closeOverlay } from "herdr";

const ICON = (name) => `mods/slate-monitor/icons/${name}.svg`;

export default class MonitorBar extends View {
  // The window went (✕, a layout switch, quitting): end btop with it.
  close() {
    const terminal = props()?.terminal;
    if (terminal) run("terminal.kill", { terminal });
  }

  render() {
    const t = theme();
    const { terminal, overlay } = props() ?? {};
    return h_flex()
      .size_full()
      .pl(12)
      .pr(6)
      .gap(8)
      .items_center()
      .bg(t.surface)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .child(svg(ICON("activity")).size(14).flex_none().text_color(t.accent))
      .child(div().truncate().font_semibold().text_color(t.foreground).child("System monitor"))
      .child(div().truncate().text_color(t.dim).child("btop · q or Ctrl+Shift+M to close"))
      .child(div().flex_1())
      .child(h_flex().id("monitor-close").size(24).flex_none().items_center().justify_center().rounded(6)
        .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Close")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => {
          // Ending btop closes the window too; close it now rather than wait for that.
          if (terminal) run("terminal.kill", { terminal });
          closeOverlay(overlay);
        })
        .child(svg(ICON("x")).size(14)));
  }
}
