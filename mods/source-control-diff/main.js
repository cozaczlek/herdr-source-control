// The diff tab the source-control panel opens. What to show comes from shared("source-control-diff")[props.space].
// Parts adapted and modified from Herdr's `changes` mod (Apache-2.0), see THIRD-PARTY.md in the repository.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, readTextFile, theme, settings, window, props, shared, spaces, panes } from "herdr";
import { diffRows } from "./diff.js";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "--literal-pathspecs"];
const FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color"];
const MAX_LINES = 20000;

export default class SourceControlDiff extends View {
  init(_props, cx) {
    this.rows = [];
    // The file can change while its tab is shown; a commit cannot.
    cx.timer.every(3000, cx => { if (window()?.active && this.target()?.kind !== "commit" && this.shown()) this.load(cx); });
  }
  target() { return shared("source-control-diff")?.[props()?.space]; }
  shown() {
    const space = spaces().find(s => s.active), tab = space?.tabs.find(t => t.active);
    return space?.id === props()?.space && panes().some(p => p.mod === "source-control-diff" && p.tab === tab?.id);
  }

  async read({ root, on, kind, path, hash, hasHead }) {
    if (kind === "untracked") {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) return "Cannot preview this file (removed, binary or over 1 MB)";
      if (text.includes("\0")) return "Binary file";
      const lines = text.replace(/\n$/, "").split("\n");
      return `@@ -0,0 +1,${lines.length} @@\n${lines.map(line => `+${line}`).join("\n")}`;
    }
    const args = kind === "commit" ? ["show", "--format=commit %H%nAuthor: %an <%ae>%nDate: %ad%n%n%B", "--stat", "--patch", "-m", "--first-parent", ...FLAGS, hash, "--"]
      : ["diff", ...FLAGS, ...(kind === "staged" ? ["--cached"] : []), ...(kind === "staged" && hasHead ? ["HEAD"] : []), "--", path];
    const r = await exec("git", [...READ, ...args], { cwd: root, on });
    if (r.code !== 0) throw new Error(r.stderr.trim());
    if (kind === "commit") return r.stdout;
    const start = r.stdout.search(/^@@/m);
    return start >= 0 ? r.stdout.slice(start) : r.stdout ? "Binary file changed" : "No changes left in this file";
  }

  load(cx) {
    const target = this.target(), key = JSON.stringify(target);
    if (!target || (this.loading && this.key === key)) return;
    if (key !== this.key) { this.rows = []; this.text = null; }
    this.key = key; this.loading = true;
    cx.spawn(async cx => {
      let text;
      try { text = await this.read(target); } catch (e) { text = `Cannot show this diff: ${e.message ?? e}`; }
      if (this.key !== key) return;
      this.loading = false;
      if (text === this.text) return;
      this.text = text;
      const all = text.replace(/\n$/, "").split("\n");
      this.rows = diffRows(all.slice(0, MAX_LINES).map(line => line.length > 4000 ? line.slice(0, 4000) + "…" : line));
      if (all.length > MAX_LINES) this.rows.push({ kind: "@", text: `Showing the first ${MAX_LINES} of ${all.length} lines` });
      this.columns = this.rows.reduce((n, row) => Math.max(n, row.text.length), 0);
      cx.notify();
    });
  }

  row({ kind, number, text }, t, size, height, gutter) {
    if (kind === "@") return div().w_full().h(height).px(12).flex_none().bg(t.raised).text_color(t.dim).whitespace_nowrap().child(text || " ");
    if (kind === "") return div().w_full().h(height).px(12).flex_none().text_color(t.muted).whitespace_nowrap().child(text || " ");
    return h_flex().w_full().h(height).flex_none().gap(12).when(kind === "+", el => el.bg(t.ansi2 + "18")).when(kind === "-", el => el.bg(t.ansi1 + "18"))
      .child(div().w(gutter).flex_none().text_right().text_color(t.dim).child(String(number)))
      .child(div().flex_1().whitespace_nowrap().child(text || " "));
  }

  render(cx) {
    const target = this.target();
    if (JSON.stringify(target) !== this.key) this.load(cx);
    const t = theme(), size = settings().font_size, height = Math.ceil(size * 1.8), gutter = Math.ceil(size * 0.64 * 6);
    const label = { staged: "Index", changes: "Working Tree", untracked: "Untracked", commit: "Commit" }[target?.kind];
    return v_flex().id("source-control-diff").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(30).px(12).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
        .child(div().min_w(0).truncate().child(target?.path ?? target?.title ?? "Pick a file in Source Control")).child(div().flex_none().text_color(t.dim).child(label ? `(${label})` : "")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("sc-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w((this.columns ?? 0) * size * 0.64 + gutter + 24).h_full()
            .child(v_virtual_list("sc-diff", this.rows.length, height, i => String(i), range => this.rows.slice(range.start, range.end).map(row => this.row(row, t, size, height, gutter))).size_full())))
        .child(Scrollbar.vertical("sc-diff").viewport_from_layout().absolute().inset_0()));
  }
}
