// Slate pane buttons: the layout's header with reveal "hover", drawn over the top of a pane so the
// terminal keeps every row. Nothing shows while the pointer is elsewhere on the pane: only when it
// comes near the top right corner do the buttons appear there (split right, split down, swap, zoom,
// close), in a small card. The rest of the row stays empty and draws nothing over the terminal; the
// app's grip appears in its middle to drag the pane elsewhere.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme } from "herdr";

const ICON = name => `mods/slate-pane/icons/${name}.svg`;
// The corner that reveals the buttons: a little wider than the card, so they show as the pointer
// comes near rather than only once it is on them.
const ZONE = 56;

export default class PaneBar extends View {
  button(t, id, icon, tip, command, args) {
    return h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(6).text_color(t.muted)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); run(command, args); })
      .child(svg(ICON(icon)).size(13));
  }

  render() {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find(x => x.pane === pane);
    if (!p) return div();
    const t = theme();
    const siblings = all.filter(x => x.tab === p.tab);
    const next = siblings.length > 1 ? siblings[(siblings.indexOf(p) + 1) % siblings.length] : null;
    const zoom = siblings.length > 1 || p.zoomed;
    const count = 3 + (next ? 1 : 0) + (zoom ? 1 : 0);
    const card = h_flex().flex_none().h(26).px(2).gap(1).items_center().rounded(8)
      .bg(t.popover).border_1().border_color(t.border)
      .child(this.button(t, `sp-r-${pane}`, "split-right", "Split right", "pane.split", { direction: "right", pane }))
      .child(this.button(t, `sp-d-${pane}`, "split-down", "Split down", "pane.split", { direction: "down", pane }))
      .when(Boolean(next), el => el.child(this.button(t, `sp-s-${pane}`, "swap", "Swap with the next pane", "pane.swap", { pane, target: next?.pane })))
      .when(zoom, el => el.child(this.button(t, `sp-z-${pane}`, p.zoomed ? "unzoom" : "zoom", p.zoomed ? "Show all panes" : "Zoom", "pane.zoom", { pane })))
      .child(this.button(t, `sp-x-${pane}`, "close", "Close pane", "pane.close", { pane }));
    return h_flex().id(`slate-pane-${pane}`).size_full().justify_end()
      .child(h_flex().id(`slate-pane-corner-${pane}`).h_full().w(count * 23 + 6 + ZONE).flex_none().justify_end().items_center().pr(4)
        .on_hover((hovered, cx) => { if (hovered !== this.hot) { this.hot = hovered; cx.notify(); } })
        .when(Boolean(this.hot), el => el.child(card)));
  }
}
