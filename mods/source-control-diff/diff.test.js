// node --test ~/.config/herdr-app/mods/source-control-diff/diff.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { diffRows } from "./diff.js";

test("numbers hunk lines and leaves headers plain", () => {
  const rows = diffRows(["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -3,2 +3,2 @@ fn", " same", "--- was a comment", "+new", "diff --git a/y b/y", "--- a/y"]);
  assert.deepEqual(rows.map(r => [r.kind, r.number]), [["", undefined], ["", undefined], ["", undefined], ["@", undefined], [" ", 3], ["-", 4], ["+", 4], ["", undefined], ["", undefined]]);
});
