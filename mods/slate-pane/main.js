// Slate pane bar: drawn over the top of a pane while the pointer is on it (the layout's header
// with reveal "hover"), so the terminal keeps every row. The pane's program, folder and branch on
// the left; its status and buttons (split right, split down, swap, zoom, close) on the right. The
// middle stays empty: the app's grip appears there to drag the pane elsewhere.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { home, panes, props, run, theme } from "herdr";

const ICON = name => `mods/slate-pane/icons/${name}.svg`;

function place(cwd) {
  if (!cwd) return "";
  const h = home().replace(/\\/g, "/"), c = cwd.replace(/\\/g, "/");
  const short = c === h ? "~" : c.startsWith(h + "/") ? "~" + c.slice(h.length) : c;
  const parts = short.split("/");
  return parts.length > 3 ? "…/" + parts.slice(-2).join("/") : short;
}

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
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "Terminal";
    const where = [place(p.cwd), p.branch].filter(Boolean).join(" · ");
    const pic = p.program?.icon ? (p.program.tint ? svg(p.program.icon).size(13).text_color(t.foreground) : image(p.program.icon).size(13)) : null;
    return h_flex().id(`slate-pane-${pane}`).size_full().pl(10).pr(5).gap(8).items_center()
      .bg(t.popover).border_b_1().border_color(t.border).text_size(12)
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), el => el.child(div().flex_none().child(pic)))
      .child(div().flex_none().max_w(200).truncate().font_medium().text_color(t.foreground).child(name))
      .when(Boolean(where), el => el.child(div().flex_initial().min_w(0).max_w(260).truncate().text_color(t.dim).child(where)))
      .child(div().flex_1().min_w(40))
      .when(p.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .when(p.status === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5)
        .bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(p.status === "done", el => el.child(div().size(6).flex_none().rounded(3).bg(t.done)))
      .child(h_flex().flex_none().gap(1).ml(4)
        .child(this.button(t, `sp-r-${pane}`, "split-right", "Split right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `sp-d-${pane}`, "split-down", "Split down", "pane.split", { direction: "down", pane }))
        .when(Boolean(next), el => el.child(this.button(t, `sp-s-${pane}`, "swap", "Swap with the next pane", "pane.swap", { pane, target: next?.pane })))
        .when(siblings.length > 1 || p.zoomed, el => el.child(this.button(t, `sp-z-${pane}`, p.zoomed ? "unzoom" : "zoom", p.zoomed ? "Show all panes" : "Zoom", "pane.zoom", { pane })))
        .child(this.button(t, `sp-x-${pane}`, "close", "Close pane", "pane.close", { pane })));
  }
}
