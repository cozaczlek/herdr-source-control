# Source Control

VS Code's Source Control view as a Herdr side panel: a commit box on top, the staged and changed files under it, and the commit graph in the lower half. Clicking a file or a commit opens its diff in a tab.

![Source Control](preview.png)

## What you see

A panel made for about 368px of width, 13px text, in the person's theme (`background`, `border`, `foreground`, `dim`, `hover`). It has a 10px radius and a 1px border unless `props.bare` is true. Top to bottom:

1. **Title**, 35px: "Source Control" and a `…` button.
2. **Changes section header**, 28px: chevron, "Changes", then commit, refresh and `…` buttons (22px squares, 16px icons).
3. **Message box**: grows from 1 to 6 lines, 4px radius, `#40799f` border while typing, placeholder `Message (⌘Enter to commit on "main")`, a sparkle button on the right.
4. **Commit button**, 26px, `#40799f` with white text: check icon and "Commit", a thin line, and a 25px chevron that opens more commit actions. With no changes it becomes "Sync Changes 1↓ 2↑" when ahead or behind, or "Publish Branch" without an upstream.
5. **Groups**, 22px rows: "Merge Changes", "Staged Changes" and "Changes", each with a round `#40799f` count. Files sit along a 1px guide line: colored file icon, name, dim folder, status letter. Letters: `U` untracked and `A` added in `ansi2`, `M` in `ansi3`, `D` in `ansi1` with the name struck through, `!` for a conflict.
6. **Graph section**, the lower half: chevron, "Graph", then "Auto" or "All", go to current commit, fetch, pull, push, refresh and `…`. Rows are 22px with 11px lanes: a dot per commit, a ring for the current one, a ringed dot for a merge, rounded 1px curves between lanes. Then the subject, the dim author and ref pills: current branch `#59a4f9`, remotes `#b180d7`, others in their lane's color. A remote on the same commit as its local branch shows only a cloud.

The **diff tab** has a 30px header (path and "Working Tree", "Index", "Untracked" or "Commit") above a unified diff in the terminal font, with line numbers and tinted added and removed rows.

## How it behaves

It shows no agent statuses.

- The panel follows the focused terminal's folder, on its machine. In a pane without a folder, such as the diff tab, it keeps the last one.
- It refreshes when files change (local folders) and every 10 seconds, only while the window is active, and waits longer after slow scans.
- Hovering a file shows Open File (local macOS only), Discard and Stage, or Unstage for a staged file. Hovering a group shows the same for all its files.
- Commit takes the staged files, or stages everything when nothing is staged. An empty message shows a note and focuses the box. Unresolved conflicts stop the commit.
- ⌘Enter commits. Escape leaves the message box.
- Discard opens Herdr's `confirm` dialog first. Tracked files are restored from the index. Untracked files go to the Trash on a local Mac and are deleted elsewhere.
- One Git action runs at a time and its label replaces "Commit". Errors stay under the button until the next action.
- Sparkle fills the message box from the staged diff, or from the whole diff when nothing is staged. It never commits.
- Clicking a file or commit opens the space's diff tab, or reuses it and renames it. A shown file diff reloads every 3 seconds.
- The graph shows the current branch and its upstream ("Auto"), or all branches. It loads 100 commits at a time.

## Built from

Three mods, all `"place": "none"`:

- `source-control`: the panel. `git.js` parses `git status --porcelain=v1 -z -b` and `git log`, computes the graph lanes and makes every change to the repository. `file-icons.js` maps file names to `files/*.svg`; button icons are in `icons/`. Optional prop: `bare`.
- `source-control-diff`: the diff tab. Its prop `space` picks its entry in `shared("source-control-diff")`, which the panel writes.
- `source-control-menu`: the popup. Its prop `items` is a list of `[label, command]`, or `null` for a line. It runs `source-control.<command>`.

It uses the shipped `confirm` mod. From `herdr`: `spaces`, `panes`, `focused`, `exec`, `readTextFile`, `watchFolder`, `theme`, `settings`, `window`, `props`, `run`, `shared`, `setShared`, `openOverlay`, `closeOverlay`, `nextCommand`. App commands: `tab.new`, `tab.select`, `tab.rename`.

Programs it runs: `git` (through `env GIT_TERMINAL_PROMPT=0` for changes), `/usr/bin/trash` and `open` on macOS, and, only for the sparkle button, `sh` with `claude -p`, which sends the diff to Anthropic. Fetch, pull and push reach the repository's remotes.

**To install:** copy the three folders. In the person's own layout, change the content of the block with id `changes` from `{ "mod": "changes" }` to `{ "mod": "source-control" }`. If they use a shipped layout, run `layout.clone` first and tell them. Leave the block's id alone, because the tab bar's Changes button uses it. No shortcuts are added.

## Watch out

- `v_virtual_list` rows can't have click handlers. The file and commit lists are plain scroll areas, capped at 1,000 rows. The diff is a virtual list.
- Icon fonts did not load on macOS, so the glyphs are SVG files.
- A mod can't import from another mod's folder.
- Read Git with `--no-optional-locks` and `core.fsmonitor=false`. Otherwise each refresh touches `.git`, and the folder watch starts the next one.
- Pass paths with `--literal-pathspecs`: names like `[x].txt` are patterns otherwise.
- In `claude -p … --tools "" -- "<prompt>"` the `--` is needed, or `--tools` swallows the prompt.
- Renames show as a deletion and an addition. The graph draws at most 12 lanes.
- Tested on macOS only. The `env` call rules out Windows.

## Done when

- `herdr-app check` passes for all three mods, and `node --test mods/source-control/git.test.js mods/source-control-diff/diff.test.js` passes.
- In a repository with a staged, an edited, a deleted and a new file, the groups, counts and letters match `git status`.
- With one file staged, Commit leaves the other files uncommitted.
- Discard on a new file asks first, and on a Mac the file is then in the Trash.
- A merged branch leaves the main lane and returns to it in the graph.
- Clicking two files in a row leaves one diff tab, showing the second.
