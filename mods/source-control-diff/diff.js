// Parts adapted and modified from Herdr's `changes` mod (Apache-2.0), see THIRD-PARTY.md in the repository.

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = text => text.replace(/[^\t]*\t/g, s => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each line of a unified diff. Outside a hunk (headers, a commit message) lines are plain text.
export function diffRows(lines) {
  let old = 0, next = 0, oldLeft = 0, nextLeft = 0;
  return lines.map(line => {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (match && oldLeft <= 0 && nextLeft <= 0) {
      old = +match[1]; oldLeft = +(match[2] ?? 1); next = +match[3]; nextLeft = +(match[4] ?? 1);
      return { kind: "@", text: line };
    }
    const kind = line[0], text = untab(line.slice(1));
    if (oldLeft <= 0 && nextLeft <= 0 || !["-", "+", " "].includes(kind)) return { kind: "", text: untab(line) };
    if (kind !== "+") oldLeft--;
    if (kind !== "-") nextLeft--;
    if (kind === "-") return { kind, number: old++, text };
    if (kind === " ") old++;
    return { kind, number: next++, text };
  });
}
