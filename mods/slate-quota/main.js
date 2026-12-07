// The Claude quotas popup slate-tabs opens from its quota pill: each window's share used as a
// bar, and when it starts again. Props: { rows: [{ label, used (0-100 or null), note }], overlay }.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { props, theme } from "herdr";

// Yellow from 70 %, red from 90 % (the same as the pill in the tab row).
const tone = (t, used) => (used >= 90 ? t.ansi1 : used >= 70 ? t.ansi3 : null);

export default class QuotaPopup extends View {
  row(t, r, i) {
    const used = r.used ?? 0;
    return v_flex().id(`quota-${i}`).gap(6)
      .child(h_flex().items_center().gap(8).text_size(12)
        .child(div().flex_1().truncate().text_color(t.foreground).font_medium().child(r.label))
        .child(div().flex_none().font_semibold().text_color(tone(t, used) ?? t.muted).child(r.used === null ? "—" : `${used} %`)))
      .child(div().h(6).w_full().rounded(3).bg(t.hover)
        .child(div().h_full().rounded(3).bg(tone(t, used) ?? t.accent).w(`${Math.min(100, Math.max(0, used))}%`)))
      .child(div().text_size(11).text_color(t.dim).child(r.note));
  }

  render() {
    const t = theme();
    const rows = props()?.rows ?? [];
    return v_flex().size_full().p(14).gap(14)
      .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("Claude plan usage"))
      .children(rows.map((r, i) => this.row(t, r, i)))
      .child(div().text_size(10.5).text_color(t.dim).child("From Claude Code's status line: it moves while a session runs."));
  }
}
