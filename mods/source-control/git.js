// Git reading and writing for the panel. `git(args)` runs git in the repo and resolves with stdout, or throws.

export function parseStatus(text) {
  const head = { branch: null, upstream: null, ahead: 0, behind: 0 }, conflicts = [], staged = [], changes = [];
  for (const entry of text.split("\0")) {
    if (entry.startsWith("## ")) {
      const line = entry.slice(3).replace(/^(No commits yet|Initial commit) on /, "");
      if (line.startsWith("HEAD (no branch)")) continue;
      const [, branch, upstream, track = ""] = /^(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(line);
      const gone = track === "gone";
      Object.assign(head, { branch, upstream: gone ? null : upstream ?? null,
        ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0), behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0) });
      continue;
    }
    if (entry.length < 4) continue;
    const x = entry[0], y = entry[1], path = entry.slice(3);
    if (x === "U" || y === "U" || (x === y && (x === "A" || x === "D"))) conflicts.push({ path, status: "!", group: "conflicts" });
    else if (x === "?") changes.push({ path, status: "U", group: "changes" });
    else {
      if (x !== " ") staged.push({ path, status: x, group: "staged" });
      if (y !== " ") changes.push({ path, status: y, group: "changes" });
    }
  }
  return { ...head, conflicts, staged, changes };
}

export const LOG = ["log", "--topo-order", "--decorate=full", "-z", "--format=%H%x1f%P%x1f%an%x1f%ad%x1f%D%x1f%s", "--date=format:%Y-%m-%d %H:%M"];

export function parseLog(text) {
  return text.split("\0").filter(Boolean).map(entry => {
    const [hash, parents, author, date, decorations, subject] = entry.split("\x1f");
    let head = false;
    const refs = [];
    for (let name of decorations.split(", ").filter(Boolean)) {
      if (name === "HEAD") { head = true; continue; }
      const current = name.startsWith("HEAD -> ");
      if (current) { head = true; name = name.slice(8); }
      if (name.startsWith("refs/heads/")) refs.push({ kind: "local", name: name.slice(11), current });
      else if (name.startsWith("tag: refs/tags/")) refs.push({ kind: "tag", name: name.slice(15) });
      else if (name.startsWith("refs/remotes/") && !name.endsWith("/HEAD")) refs.push({ kind: "remote", name: name.slice(13) });
    }
    return { hash, parents: parents.split(" ").filter(Boolean), author, date, refs, head, subject };
  });
}

export const BLUE = "#59a4f9", PURPLE = "#b180d7", LANES = ["#ffb000", "#dc267f", "#994f00", "#40b0a6", "#b66dff"];

// VS Code's swimlanes: each row keeps the lanes entering at its top (before) and leaving at its bottom (after).
export function lanes(commits, upstream) {
  let after = [], next = 0;
  const fresh = commit => {
    if (commit?.head) return BLUE;
    if (commit?.refs.some(ref => ref.kind === "remote" && ref.name === upstream)) return PURPLE;
    return LANES[next++ % LANES.length];
  };
  const byHash = new Map(commits.map(commit => [commit.hash, commit]));
  return commits.map(commit => {
    const before = after, found = before.findIndex(lane => lane.id === commit.hash);
    const column = found < 0 ? before.length : found;
    const color = commit.head ? BLUE : found < 0 ? fresh(commit) : before[found].color;
    after = [];
    before.forEach((lane, i) => {
      if (lane.id !== commit.hash) after.push({ ...lane, from: i });
      else if (i === found && commit.parents.length) after.push({ id: commit.parents[0], color, from: null });
    });
    if (found < 0 && commit.parents.length) after.push({ id: commit.parents[0], color, from: null });
    for (const id of commit.parents.slice(1)) after.push({ id, color: fresh(byHash.get(id)), from: null });
    return { commit, before, after, column, color };
  });
}

// Paths go in batches, so a huge change never exceeds the system's argument limit.
async function each(paths, run) {
  for (let i = 0; i < paths.length; i += 500) await run(paths.slice(i, i + 500));
}
const LITERAL = "--literal-pathspecs";

export const stage = (git, paths) => each(paths, some => git([LITERAL, "add", "-A", "--", ...some]));

export const unstage = (git, paths, hasHead) => each(paths, some =>
  git(hasHead ? [LITERAL, "reset", "-q", "HEAD", "--", ...some] : [LITERAL, "rm", "-q", "--cached", "--", ...some]));

// `trash(paths)` removes untracked files; tracked ones go back to what is staged, else to HEAD.
export async function discard(git, files, trash) {
  await each(files.filter(f => f.status !== "U").map(f => f.path), some => git([LITERAL, "restore", "--worktree", "--", ...some]));
  await each(files.filter(f => f.status === "U").map(f => f.path), trash);
}

// Like VS Code: commits what is staged, or everything when nothing is.
export async function commit(git, status, message, amend) {
  if (status.conflicts.length) throw new Error("Resolve and stage the merge changes first.");
  if (!status.staged.length && !amend) await git(["add", "-A"]);
  await git(["commit", ...(amend ? ["--amend"] : []), ...(message ? ["-m", message] : ["--no-edit"])]);
}

export async function push(git, status) {
  if (status.upstream) return git(["push"]);
  const remote = (await git(["remote"])).split("\n").filter(Boolean);
  if (!remote.length) throw new Error("This repository has no remote to push to.");
  return git(["push", "-u", remote.includes("origin") ? "origin" : remote[0], "HEAD"]);
}
