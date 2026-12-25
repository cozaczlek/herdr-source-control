// VS Code's Source Control view: commit box, staged and changed files, and the commit graph.
// Parts adapted and modified from Herdr's `changes` mod (Apache-2.0), see THIRD-PARTY.md in the repository.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, watchFolder, theme, window, props, run, shared, setShared, openOverlay, nextCommand } from "herdr";
import { parseStatus, parseLog, lanes, LOG, BLUE, PURPLE, stage, unstage, discard, commit, push } from "./git.js";
import { EXT, NAMES, FILE } from "./file-icons.js";

const ROW = 22, LANE = 11, MAX_LANES = 12, PAGE = 100, MAX_ROWS = 1000, BUTTON = "#40799f";
const DIFF = "source-control-diff", EMPTY = parseStatus("");
const GROUPS = { conflicts: "Merge Changes", staged: "Staged Changes", changes: "Changes" };
// Reads write nothing under .git: the folder watch would see it and start the next refresh.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false"];

const glyph = (name, size = 16) => svg(`mods/source-control/icons/${name}.svg`).size(size).flex_none();
const stop = (_e, cx) => cx.stop_propagation();
const mac = () => window()?.platform === "macos";

function fileIcon(name) {
  const lower = name.toLowerCase(), parts = lower.split(".");
  if (NAMES[lower]) return NAMES[lower];
  for (let i = 1; i < parts.length; i++) {
    const icon = EXT[parts.slice(i).join(".")];
    if (icon) return icon;
  }
  return FILE;
}

export default class SourceControl extends View {
  init(_props, cx) {
    this.status = EMPTY; this.rows = []; this.graph = []; this.closed = new Set(); this.limit = PAGE;
    this.scroll = ScrollHandle.new();
    this.makeInput(null);
    this.refresh(cx);
    cx.timer.every(500, cx => this.tick(cx));
    cx.spawn(async cx => { for (;;) this.command(await nextCommand(), cx); });
  }

  // The placeholder names the branch and is fixed at creation, so a branch switch makes a new field.
  makeInput(branch) {
    const value = this.input?.value() ?? "";
    this.input?.release();
    this.inputBranch = branch;
    this.input = TextareaState.new({ value, placeholder: `Message (⌘Enter to commit${branch ? ` on "${branch}"` : ""})` });
    this.input.set_auto_grow(1, 6);
    this.input.on("submit", (e, cx) => { if (e.secondary) this.command("commit", cx); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
  }

  // The focused terminal's folder. A pane without one (the diff tab) keeps the folder shown before.
  location() {
    const space = spaces().find(s => s.active), f = focused();
    const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
    if (f && f.pane === null && f.terminal) return { cwd: f.cwd, on: f.terminal.includes("/") ? f.terminal.split("/")[0] : null };
    if (pane?.cwd) this.last = { space: space?.id, cwd: pane.cwd };
    const cwd = this.last && this.last.space === space?.id ? this.last.cwd
      : panes().find(p => p.cwd && space?.tabs.some(t => t.id === p.tab))?.cwd || space?.folder;
    return { cwd, on: space?.machine ?? null };
  }
  key() { return JSON.stringify(this.location()); }
  current(context) { return this.context === context && context.key === this.key(); }

  tick(cx) {
    const context = this.context, now = Date.now();
    if (!context || window()?.active === false || this.loading || this.busy) return;
    if ((context.dirty && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watching) return;
    context.watching = true;
    cx.spawn(async () => {
      try {
        while (this.context === context) {
          context.watch = watchFolder(root);
          if ((await context.watch).length) context.dirty = true;
        }
      } catch { context.watching = false; } // The 10 second poll still runs.
    });
  }

  refresh(cx) {
    const { cwd, on } = this.location(), key = this.key();
    if (key !== this.context?.key) {
      this.context?.watch?.cancel();
      this.context = { key, on, pollAt: 0, watchAt: 0 };
      this.root = null; this.status = EMPTY; this.graph = []; this.error = null; this.note = null; this.limit = PAGE; this.loading = false;
      this.input.set_value("");
      this.layoutRows();
    } else if (this.loading || this.busy) return;
    const context = this.context, started = Date.now();
    if (!cwd) { context.pollAt = started + 10000; return; }
    this.loading = true; context.dirty = false;
    cx.spawn(async cx => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.status = EMPTY; this.graph = []; this.layoutRows(); this.error = "This folder is not a git repository."; return; }
        const root = top.stdout.replace(/\r?\n$/, "");
        const git = async args => {
          const r = await exec("git", [...READ, ...args], { cwd: root, on, timeout: 60000 });
          if (r.code !== 0) throw new Error(r.stderr.trim());
          return r.stdout;
        };
        this.watch(root, context, cx);
        const status = parseStatus(await git(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"]));
        const hasHead = (await exec("git", ["rev-parse", "-q", "--verify", "HEAD"], { cwd: root, on })).code === 0;
        const hasRemote = Boolean((await git(["remote"])).trim());
        const refs = [...(hasHead ? ["HEAD"] : []), ...(this.all ? ["--branches", "--remotes", "--tags"] : status.upstream ? [status.upstream] : [])];
        const commits = refs.length ? parseLog(await git([...LOG, "-n", String(this.limit), ...refs, "--"])) : [];
        if (!this.current(context)) return;
        Object.assign(this, { root, on, status, hasHead, hasRemote, graph: lanes(commits, status.upstream), error: null });
        if (status.branch !== this.inputBranch) this.makeInput(status.branch);
        this.layoutRows();
      } catch (e) { if (this.current(context)) this.error = String(e.message ?? e); }
      finally {
        // A slow repository waits longer before the next scan.
        const finished = Date.now(), wait = Math.min(60000, 5 * (finished - started));
        context.watchAt = finished + Math.max(500, wait); context.pollAt = finished + Math.max(10000, wait);
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  layoutRows() {
    this.rows = Object.keys(GROUPS).flatMap(group => {
      const files = this.status[group];
      if (!files.length && group !== "changes") return [];
      return [{ group, files }, ...(this.closed.has(group) ? [] : files.map(file => ({ file })))];
    });
  }

  toggle(id, cx) {
    if (!this.closed.delete(id)) this.closed.add(id);
    this.layoutRows();
    cx.notify();
  }

  // Runs one change to the repository at a time; its error stays visible until the next one.
  act(cx, label, work) {
    if (this.busy || !this.root || !this.current(this.context)) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = label; this.note = null;
    const git = async args => {
      // No terminal here to answer a password prompt: fail instead of waiting.
      const r = await exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: root, on, timeout: 600000 });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
      return r.stdout;
    };
    cx.spawn(async cx => {
      try { await work(git, { root, on, context }); }
      catch (e) { if (this.context === context) this.note = String(e.message ?? e); }
      finally { this.busy = null; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  command(name, cx) {
    const { status, hasHead } = this, every = [...status.changes, ...status.conflicts].map(f => f.path);
    const pull = git => git(["pull", "--no-edit"]);
    if (name === "refresh") { this.note = null; this.refresh(cx); cx.notify(); }
    else if (name === "stage-all") this.act(cx, "Staging…", git => stage(git, every));
    else if (name === "unstage-all") this.act(cx, "Unstaging…", git => unstage(git, status.staged.map(f => f.path), hasHead));
    else if (name === "discard-all") this.askDiscard(status.changes);
    else if (name === "discard") {
      const pending = this.pending;
      this.pending = null;
      if (pending && pending.root === this.root && pending.on === this.on) this.act(cx, "Discarding…", (git, at) => discard(git, pending.files, async paths => {
        // On this Mac untracked files go to the Trash, as in VS Code; elsewhere git deletes them.
        if (at.on || !mac()) return git(["--literal-pathspecs", "clean", "-fq", "--", ...paths]);
        const r = await exec("/usr/bin/trash", paths.map(path => `${at.root}/${path}`));
        if (r.code !== 0) throw new Error(r.stderr.trim() || "Could not move the files to the Trash.");
      }));
    }
    else if (name === "fetch") this.act(cx, "Fetching…", git => git(["fetch", "--all", "--prune"]));
    else if (name === "pull") this.act(cx, "Pulling…", pull);
    else if (name === "push") this.act(cx, "Pushing…", git => push(git, status));
    else if (name === "sync") this.act(cx, "Syncing…", async git => { if (status.upstream) await pull(git); await push(git, status); });
    else if (name === "auto" || name === "all") { this.all = name === "all"; this.limit = PAGE; if (this.context) this.context.pollAt = 0; this.tick(cx); }
    else if (["commit", "amend", "commit-push", "commit-sync"].includes(name)) this.commit(name, cx);
    else if (name === "message") this.suggest(cx);
  }

  commit(name, cx) {
    const { status } = this, amend = name === "amend", message = this.input.value().trim();
    if (!this.root || this.busy) return;
    if (!message && !amend) { this.note = "Write a commit message first."; this.input.focus(); cx.notify(); return; }
    this.act(cx, "Committing…", async (git, { context }) => {
      await commit(git, status, message, amend);
      if (this.current(context)) this.input.set_value("");
      if (name === "commit-sync" && status.upstream) await git(["pull", "--no-edit"]);
      if (name === "commit-push" || name === "commit-sync") await push(git, status);
    });
  }

  suggest(cx) {
    const prompt = "Write a git commit message for this diff: one imperative subject line under 72 characters, in the language of the recent commit subjects. Reply with the message only.";
    const script = 'set -e; { git log -5 --format="recent: %s" 2>/dev/null || true; git status --short; if git diff --cached --quiet; then git diff; else git diff --cached; fi; } | head -c 60000 | claude -p --safe-mode --no-session-persistence --model haiku --tools "" -- "$1"';
    this.act(cx, "Writing a message…", async (_git, { root, on, context }) => {
      const r = await exec("sh", ["-c", script, "sh", prompt], { cwd: root, on, timeout: 120000 });
      if (r.code !== 0 || !r.stdout.trim()) throw new Error(r.stderr.trim() || r.stdout.trim() || "Claude did not return a message.");
      if (this.current(context)) this.input.set_value(r.stdout.trim());
    });
  }

  askDiscard(files) {
    if (!files.length || !this.root) return;
    this.pending = { files, root: this.root, on: this.on };
    const count = status => files.filter(f => f.status === status).length;
    const fresh = count("U"), gone = count("D"), edited = files.length - fresh - gone;
    const what = files.length === 1 ? `"${files[0].path}"` : `${files.length} files`;
    openOverlay({ mod: "confirm", kind: "dialog", width: 420, height: 190, props: {
      title: `Discard changes in ${what}?`,
      detail: [edited && `Edits to ${edited} tracked file${edited > 1 ? "s" : ""} will be lost for good.`,
        gone && (gone > 1 ? `${gone} deleted files will be restored.` : "The deleted file will be restored."),
        fresh && `${fresh} untracked file${fresh > 1 ? "s" : ""} will be ${this.on || !mac() ? "deleted for good" : "moved to the Trash"}.`].filter(Boolean).join(" "),
      command: { name: "source-control.discard" } } });
  }

  // One diff tab per space, reused like VS Code's preview tab.
  show(target, title) {
    const space = spaces().find(s => s.active);
    if (!space) return;
    setShared(DIFF, { ...shared(DIFF), [space.id]: { root: this.root, on: this.on, hasHead: this.hasHead, title, ...target } });
    const open = panes().find(p => p.mod === DIFF && space.tabs.some(t => t.id === p.tab)), tab = space.tabs.find(t => t.id === open?.tab);
    if (!tab) return run("tab.new", { name: title, space: space.id, mod: DIFF, props: { space: space.id } });
    run("tab.select", { id: tab.id });
    if (tab.panes === 1) run("tab.rename", { id: tab.id, name: title });
  }

  menu(items, width = 220) {
    openOverlay({ mod: "source-control-menu", kind: "popup", width, height: items.reduce((n, item) => n + (item ? 26 : 9), 10), props: { items } });
  }
  gitMenu() {
    this.menu([["Commit", "commit"], ["Commit (Amend)", "amend"], null, ["Pull", "pull"], ["Push", "push"], ["Sync", "sync"], ["Fetch", "fetch"], null,
      ["Stage All Changes", "stage-all"], ["Unstage All Changes", "unstage-all"], ["Discard All Changes", "discard-all"]]);
  }

  button(id, icon, tip, onClick, enabled = true) {
    const t = theme();
    return h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(5).text_color(enabled ? t.foreground : t.dim).tooltip(tip)
      .on_mouse_down("left", stop)
      .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
      .on_click((_e, cx) => { cx.stop_propagation(); if (enabled) onClick(cx); })
      .child(glyph(icon));
  }

  section(id, title, buttons) {
    return h_flex().id(`section-${id}`).h(28).flex_none().pl(8).pr(10).gap(3).items_center().cursor_pointer().on_click((_e, cx) => this.toggle(id, cx))
      .child(glyph(this.closed.has(id) ? "right" : "down"))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(title)).children(buttons);
  }

  commitButton() {
    const t = theme(), { status } = this, clean = !status.staged.length && !status.changes.length && !status.conflicts.length;
    const sync = clean && status.upstream && status.ahead + status.behind > 0, publish = clean && this.hasHead && status.branch && !status.upstream && this.hasRemote;
    const [icon, label, name] = sync ? ["refresh", `Sync Changes${status.behind ? ` ${status.behind}↓` : ""}${status.ahead ? ` ${status.ahead}↑` : ""}`, "sync"]
      : publish ? ["push", "Publish Branch", "push"] : ["check", "Commit", "commit"];
    const enabled = Boolean(this.root) && !this.busy && (!clean || sync || publish);
    const white = "#ffffff", hover = s => s.bg("#ffffff1c");
    return h_flex().h(26).flex_none().rounded(4).overflow_hidden().bg(BUTTON).text_color(white).opacity(enabled || this.busy ? 1 : 0.5)
      .child(h_flex().id("commit").flex_1().min_w(0).h_full().gap(5).items_center().justify_center().when(enabled, el => el.cursor_pointer().hover(hover))
        .on_click((_e, cx) => { if (enabled) this.command(name, cx); })
        .when(!this.busy, el => el.child(glyph(icon))).child(div().truncate().child(this.busy ?? label)))
      .child(div().w(1).h(16).bg("#ffffff66"))
      .child(h_flex().id("commit-more").w(25).h_full().items_center().justify_center().tooltip("More Actions...").when(!this.busy, el => el.cursor_pointer().hover(hover))
        .on_click(() => { if (!this.busy) this.menu([["Commit", "commit"], ["Commit (Amend)", "amend"], null, ["Commit & Push", "commit-push"], ["Commit & Sync", "commit-sync"]], 180); })
        .child(glyph("down")));
  }

  changeRow(row, t) {
    const hovered = id => (on, cx) => { const next = on ? id : this.hover === id ? null : this.hover; if (next !== this.hover) { this.hover = next; cx.notify(); } };
    const base = id => h_flex().id(id).h(ROW).w_full().flex_none().pr(8).items_center().rounded(4).cursor_pointer().hover(s => s.bg(t.hover)).on_hover(hovered(id));
    if (row.group) {
      const { group, files } = row, id = `group-${group}`, paths = files.map(f => f.path);
      return base(id).pl(10).gap(3).on_click((_e, cx) => this.toggle(group, cx))
        .child(glyph(this.closed.has(group) ? "right" : "down")).child(div().flex_1().min_w(0).truncate().child(GROUPS[group]))
        .when(this.hover === id && files.length > 0, el => el.children(group === "staged"
          ? [this.button("unstage-all", "remove", "Unstage All Changes", cx => this.command("unstage-all", cx))]
          : [...(group === "changes" ? [this.button("discard-all", "discard", "Discard All Changes", () => this.askDiscard(files))] : []),
            this.button(`stage-${group}`, "add", "Stage All Changes", cx => this.act(cx, "Staging…", git => stage(git, paths)))]))
        .child(h_flex().h(18).min_w(18).px(5).rounded(9).flex_none().items_center().justify_center().bg(BUTTON).text_color("#ffffff").text_size(11).child(String(files.length)));
    }
    const { file } = row, id = `${file.group}-${file.path}`, folders = file.path.split("/"), name = folders.pop() || folders.pop(), [icon, tint] = fileIcon(name);
    const color = { U: t.ansi2, A: t.ansi2, D: t.ansi1, "!": t.ansi1 }[file.status] ?? t.ansi3;
    return base(id).pl(18).tooltip(file.path)
      .on_click(() => this.show({ kind: file.group === "staged" ? "staged" : file.status === "U" ? "untracked" : "changes", path: file.path }, name))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(svg(`mods/source-control/files/${icon}.svg`).size(18).mx(3).flex_none().text_color(tint))
      .child(h_flex().flex_1().min_w(0).gap(6).overflow_hidden()
        .child(div().min_w(0).truncate().when(file.status === "D", el => el.line_through()).child(name))
        .child(div().min_w(0).flex_shrink(1000).truncate().text_size(12).text_color(t.dim).child(folders.join("/"))))
      .when(this.hover === id, el => el
        .when(!this.on && mac() && file.status !== "D", x => x.child(this.button("open", "open", "Open File", cx => cx.spawn(async cx => {
          const r = await exec("open", [`${this.root}/${file.path}`]);
          if (r.code !== 0) { this.note = r.stderr.trim(); cx.notify(); }
        }))))
        .when(file.group === "changes", x => x.child(this.button("discard", "discard", "Discard Changes", () => this.askDiscard([file]))))
        .child(file.group === "staged"
          ? this.button("unstage", "remove", "Unstage Changes", cx => this.act(cx, "Unstaging…", git => unstage(git, [file.path], this.hasHead)))
          : this.button("stage", "add", "Stage Changes", cx => this.act(cx, "Staging…", git => stage(git, [file.path])))))
      .child(div().w(18).flex_none().text_right().font_semibold().text_size(12).text_color(color).child(file.status));
  }

  // shortcut: lanes past MAX_LANES are cut off, make the graph scroll sideways if someone needs them.
  lanesOf({ commit, before, after, column, color }, t) {
    const x = i => LANE * (i + 1), mid = ROW / 2, parts = [];
    const line = (tint, left, top, height) => parts.push(div().absolute().left(left - 0.5).top(top).w(1).h(height).bg(tint));
    const box = (tint, from, to, top) => div().absolute().left(from - 0.5).top(top).w(to - from + 1).h(mid + 0.5).border_color(tint);
    before.forEach((lane, i) => {
      if (lane.id === commit.hash) {
        if (i === column) line(lane.color, x(i), 0, mid);
        else parts.push(box(lane.color, x(column), x(i), 0).border_r(1).border_b(1).rounded_br(6));
        return;
      }
      const to = after.findIndex(next => next.from === i), center = (x(i) + x(to)) / 2;
      if (to === i) line(lane.color, x(i), 0, ROW);
      else parts.push(box(lane.color, center, x(i), 0).border_r(1).border_b(1).rounded_br(5), box(lane.color, x(to), center, mid - 0.5).border_l(1).border_t(1).rounded_tl(5));
    });
    after.forEach((lane, i) => {
      if (lane.from !== null) return;
      if (i === column) line(lane.color, x(i), mid, mid);
      else parts.push(box(lane.color, x(column), x(i), mid - 0.5).border_r(1).border_t(1).rounded_tr(6));
    });
    const dot = (size, el) => el.absolute().left(x(column) - size / 2).top(mid - size / 2).size(size).rounded(size / 2);
    if (commit.head) parts.push(dot(12, div()).bg(t.background).border(2).border_color(color));
    else if (commit.parents.length > 1) parts.push(dot(10, div()).bg(t.background).border(1).border_color(color), dot(5, div()).bg(color));
    else parts.push(dot(8, div()).bg(color));
    const count = Math.min(MAX_LANES, Math.max(before.length, after.length, column + 1));
    return div().relative().w(LANE * (count + 1)).h(ROW).flex_none().overflow_hidden().children(parts);
  }

  graphRow(row, t) {
    if (row.more) return h_flex().id("graph-more").h(ROW).w_full().pl(24).items_center().rounded(4).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { this.limit += PAGE; this.refresh(cx); }).child("Load more commits…");
    const { commit } = row, locals = new Set(commit.refs.filter(r => r.kind === "local").map(r => r.name));
    const badge = ref => {
      const bg = ref.current ? BLUE : ref.kind === "remote" ? PURPLE : row.color, icon = ref.current ? "target" : { local: "branch", remote: "cloud", tag: "tag" }[ref.kind];
      const paired = ref.kind === "remote" && locals.has(ref.name.slice(ref.name.indexOf("/") + 1));
      return h_flex().h(18).max_w(130).flex_none().gap(2).px(paired ? 2 : 4).items_center().rounded(9).bg(bg).text_color("#1a1b1d").text_size(12)
        .child(glyph(icon, 14)).when(!paired, el => el.child(div().min_w(0).truncate().child(ref.name)));
    };
    return h_flex().id(`commit-${commit.hash}`).h(ROW).w_full().flex_none().pr(6).gap(4).items_center().rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip(`${commit.subject}\n${commit.author}, ${commit.date}\n${commit.hash.slice(0, 8)}${commit.refs.length ? `\n${commit.refs.map(r => r.name).join(", ")}` : ""}`)
      .on_click(() => this.show({ kind: "commit", hash: commit.hash }, commit.hash.slice(0, 8)))
      .child(this.lanesOf(row, t))
      .child(h_flex().flex_1().min_w(0).gap(6).overflow_hidden().items_center()
        .child(div().min_w(0).truncate().when(commit.head, el => el.font_bold()).child(commit.subject))
        .child(div().min_w(0).flex_shrink(1000).truncate().text_size(12).text_color(t.dim).child(commit.author)))
      .children(commit.refs.slice(0, 3).map(badge));
  }

  // A virtual list allows no click handlers in its rows, so this is a plain scroll area with a cap.
  list(id, rows, draw) {
    const cut = rows.length > MAX_ROWS;
    return div().flex_1().min_h(0).relative()
      .child(v_flex().id(id).absolute().inset_0().px(6).pb(6).overflow_y_scroll().when(id === "sc-graph", el => el.track_scroll(this.scroll))
        .children(rows.slice(0, MAX_ROWS).map(draw)).when(cut, el => el.child(div().px(18).py(4).flex_none().text_color(theme().dim).child(`Showing the first ${MAX_ROWS} rows`))))
      .child(Scrollbar.vertical(id === "sc-graph" ? this.scroll : id).absolute().inset_0());
  }

  render(cx) {
    if (this.key() !== this.context?.key) this.refresh(cx);
    const t = theme(), { status } = this, bare = props()?.bare === true;
    const graph = this.graph.length >= this.limit ? [...this.graph, { more: true }] : this.graph;
    const ready = Boolean(this.root) && !this.busy, on = name => cx => this.command(name, cx);
    const message = text => div().px(14).py(6).text_color(t.dim).child(text);
    const open = id => !this.closed.has(id);
    return v_flex().id("source-control").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .on_key_down((e, cx) => { if (e.keystroke === "escape" && this.typing) { this.input.blur(); cx.stop_propagation(); } })
      .child(h_flex().h(35).flex_none().pl(14).pr(10).items_center().child(div().flex_1().font_semibold().child("Source Control"))
        .child(this.button("views", "more", "Views and More Actions...", () => this.gitMenu(), ready)))
      .child(v_flex().min_h(0).when(open("scm"), el => el.flex_1()).when(!open("scm"), el => el.flex_none())
        .child(this.section("scm", "Changes", [this.button("sc-commit", "check", "Commit", on("commit"), ready), this.button("sc-refresh", "refresh", "Refresh", on("refresh")),
          this.button("sc-more", "more", "More Actions...", () => this.gitMenu(), ready)]))
        .when(open("scm") && !this.root, el => el.child(message(this.error ?? (this.loading ? "Loading…" : "No folder"))))
        .when(open("scm") && Boolean(this.root), el => el
          .child(v_flex().flex_none().px(14).pt(4).pb(5).gap(9)
            .child(h_flex().id("sc-message").min_h(26).items_start().rounded(4).border_1().border_color(this.typing ? BUTTON : t.border).bg(t.surface).cursor_text()
              .child(div().flex_1().min_w(0).px(7).py(3).child(Textarea.new(this.input).text_size(13).text_color(t.foreground)))
              .child(this.button("suggest", "sparkle", "Generate Commit Message with Claude", on("message"), ready && this.rows.some(r => r.file))))
            .child(this.commitButton())
            .when(Boolean(this.note ?? this.error), x => x.child(div().id("sc-note").max_h(90).overflow_y_scroll().text_size(12).text_color(t.ansi1).child(this.note ?? this.error))))
          .child(this.list("sc-changes", this.rows, row => this.changeRow(row, t)))))
      .child(v_flex().min_h(0).border_t(1).border_color(t.border).when(open("graph"), el => el.flex_1()).when(!open("graph"), el => el.flex_none())
        .child(this.section("graph", "Graph", [
          h_flex().id("graph-refs").h(22).px(4).gap(2).flex_none().items_center().rounded(5).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover)).tooltip("Branches Shown in the Graph")
            .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.menu([["Auto (current branch)", "auto"], ["All Branches", "all"]], 190); })
            .child(glyph("branch")).child(this.all ? "All" : "Auto"),
          this.button("graph-head", "target", "Go to Current Commit", () => { const i = this.graph.findIndex(row => row.commit.head); if (i >= 0) this.scroll.scroll_to_item(i); }, this.graph.length > 0),
          this.button("graph-fetch", "fetch", "Fetch From All Remotes", on("fetch"), ready && this.hasRemote),
          this.button("graph-pull", "pull", `Pull${status.behind ? ` ${status.behind} commits` : ""}`, on("pull"), ready && status.behind > 0),
          this.button("graph-push", "push", status.upstream ? `Push${status.ahead ? ` ${status.ahead} commits` : ""}` : "Publish Branch", on("push"), ready && this.hasRemote && this.hasHead && (!status.upstream || status.ahead > 0)),
          this.button("graph-refresh", "refresh", "Refresh", on("refresh")),
          this.button("graph-more-actions", "more", "More Actions...", () => this.gitMenu(), ready),
        ]))
        .when(open("graph"), el => el.child(graph.length ? this.list("sc-graph", graph, row => this.graphRow(row, t)) : message(this.root && !this.loading ? "No commits yet" : ""))));
  }
}
