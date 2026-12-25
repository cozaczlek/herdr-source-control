// node --test ~/.config/herdr-app/mods/source-control/git.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseStatus, parseLog, lanes, LOG, stage, unstage, discard, commit, push, BLUE } from "./git.js";

function repo(t) {
  const root = mkdtempSync(join(tmpdir(), "sc-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = async args => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const status = async () => parseStatus(await git(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"]));
  return { root, git, status, write: (name, text) => writeFileSync(join(root, name), text), read: name => readFileSync(join(root, name), "utf8") };
}
const trashIn = root => async paths => paths.forEach(p => rmSync(join(root, p)));

test("stage, unstage, commit and discard touch only the given files", async t => {
  const { root, git, status, write, read } = repo(t);
  await git(["init", "-q", "-b", "main"]);
  write("a [x].txt", "one\n"); write("żółw.txt", "z\n");
  let s = await status();
  assert.equal(s.branch, "main");
  assert.deepEqual(s.changes.map(f => f.status), ["U", "U"]);
  await stage(git, ["a [x].txt"]);
  s = await status();
  assert.deepEqual([s.staged.length, s.changes.length], [1, 1]);
  await unstage(git, ["a [x].txt"], false); // no HEAD yet
  assert.equal((await status()).staged.length, 0);
  await stage(git, ["a [x].txt"]);
  await commit(git, await status(), "first", false); // staged only
  s = await status();
  assert.deepEqual(s.changes.map(f => f.path), ["żółw.txt"]);

  write("a [x].txt", "staged\n"); await stage(git, ["a [x].txt"]); write("a [x].txt", "later\n");
  write("keep.txt", "keep\n");
  s = await status();
  await discard(git, s.changes.filter(f => f.path !== "keep.txt"), trashIn(root));
  assert.equal(read("a [x].txt"), "staged\n");
  assert.equal(existsSync(join(root, "żółw.txt")), false);
  assert.equal(existsSync(join(root, "keep.txt")), true);
  await unstage(git, ["a [x].txt"], true);
  await commit(git, await status(), "everything", false); // nothing staged: all
  s = await status();
  assert.equal(s.changes.length + s.staged.length, 0);
  await commit(git, s, "", true); // amend keeps the message
  assert.equal(parseLog(await git(LOG))[0].subject, "everything");
});

test("push publishes, then reports ahead; conflicts block a commit", async t => {
  const { git, status, write } = repo(t), remote = repo(t);
  await remote.git(["init", "-q", "--bare"]);
  await git(["init", "-q", "-b", "main"]);
  write("a", "1"); await git(["add", "-A"]); await git(["commit", "-qm", "1"]);
  await assert.rejects(push(git, await status()), /no remote/);
  await git(["remote", "add", "origin", remote.root]);
  await push(git, await status());
  assert.equal((await status()).upstream, "origin/main");
  await git(["checkout", "-qb", "side"]); write("a", "2"); await git(["commit", "-qam", "2"]);
  await git(["checkout", "-q", "main"]); write("a", "3"); await git(["commit", "-qam", "3"]);
  assert.equal((await status()).ahead, 1);
  await git(["merge", "side"]).catch(() => {});
  const s = await status();
  assert.equal(s.conflicts.length, 1);
  await assert.rejects(commit(git, s, "x", false), /merge changes/);
  write("a", "4"); await stage(git, ["a"]); await commit(git, await status(), "merged", false);

  const log = parseLog(await git(LOG)), rows = lanes(log, "origin/main");
  assert.ok(log[0].head && log[0].refs[0].current);
  assert.equal(log[0].parents.length, 2);
  assert.deepEqual(rows.map(r => r.after.length), [2, 2, 2, 0]);
  assert.deepEqual([rows[0].color, rows[3].before.length, rows[3].column], [BLUE, 2, 0]);
});

test("status header variants", () => {
  assert.deepEqual(parseStatus("## a...b/a [ahead 2, behind 3]\0").ahead, 2);
  assert.equal(parseStatus("## a...b/a [gone]\0").upstream, null);
  assert.equal(parseStatus("## HEAD (no branch)\0").branch, null);
  assert.equal(parseStatus("## No commits yet on main\0").branch, "main");
});
