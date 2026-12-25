# Source Control for Herdr

**VS Code's Source Control view, as a panel in the [Herdr](https://herdr.dev) desktop app.**

![Source Control in Herdr: commit box, staged and changed files, commit graph, and a diff tab](preview.png)

- Staged, changed and merge files, with open, discard and stage buttons on hover
- Commit, amend, push, pull, sync, fetch and publish
- A commit graph with branches, merges, tags and remotes
- Diffs of files and commits in a reused tab
- Optional: commit messages written by Claude Code

It follows the focused terminal's folder and your Herdr theme.

## Install

Paste this into an agent running in Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod and show it in place of the Changes panel: github.com/cozaczlek/herdr-source-control
```

<details>
<summary>By hand</summary>

1. Copy the three folders in `mods/` to `~/.config/herdr-app/mods/`.
2. Use a layout of your own. Herdr rewrites its shipped ones, so copy one first: `herdr-app do layout.clone --name main --as my-layout`.
3. In `~/.config/herdr-app/layouts/<your layout>.json`, find the block with `"id": "changes"` and change its `"mod": "changes"` to `"mod": "source-control"`. Keep the id: the Changes button uses it.

To go back, change that line to `"changes"` again.
</details>

## Good to know

- **Commit** takes the staged files. With nothing staged, it stages and commits everything.
- **Discard** asks first. Edits to tracked files are lost for good. On a Mac, untracked files go to the Trash; on Linux and on remote machines they are deleted.
- **The sparkle button** runs `claude -p` with the Haiku model. It sends the diff and the last five commit subjects to Anthropic, using your account. Nothing is sent until you click it.
- Git never asks for a password here. Set up a credential helper or an SSH agent for push and pull.
- Tested on macOS. Linux should work but is untested. Windows is not supported.
- Not included: resizing the split between the files and the graph, side-by-side diffs, and stashes.

## Development

```sh
node --test mods/source-control/git.test.js mods/source-control-diff/diff.test.js
herdr-app check ~/.config/herdr-app/mods/source-control
```

The tests need Node 22.7 or newer and Git.

## License

[MIT](LICENSE). Icons and some code come from other projects: see [THIRD-PARTY.md](THIRD-PARTY.md). Not made or endorsed by Microsoft or Herdr.
