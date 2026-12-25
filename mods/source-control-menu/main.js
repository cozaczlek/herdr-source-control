// The source-control panel's popup menu: props.items is [label, source-control command] or null for a line.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, run, closeOverlay, theme } from "herdr";

export default class SourceControlMenu extends View {
  render() {
    const t = theme(), { items = [], overlay } = props() ?? {};
    return v_flex().id("source-control-menu").size_full().p(4).bg(t.popover).text_color(t.foreground).text_size(13)
      .children(items.map(item => item
        ? h_flex().id(item[1]).h(26).px(9).flex_none().items_center().rounded(5).cursor_pointer().hover(s => s.bg(t.selected))
          .on_click(() => { closeOverlay(overlay); run(`source-control.${item[1]}`); }).child(item[0])
        : div().h(1).my(4).flex_none().bg(t.border)));
  }
}
