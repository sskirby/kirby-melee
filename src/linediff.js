// Line diff for the config editor's change markers. Pure, so it runs under Node too.

/**
 * Which lines of `after` are new or changed compared with `before`, and which
 * lines of `before` were removed (reported at the line of `after` they sat above).
 * @returns {{ changed: Map<number, string[]>, removed: Map<number, string[]> }}
 *   changed: line index in `after` -> the `before` lines it replaced (may be empty for an added line)
 *   removed: line index in `after` (can be after.length) -> `before` lines deleted just above it
 */
export function diffLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  // Skip the common start and end: edits are usually small.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const n = endA - start, m = endB - start;

  // Longest common subsequence over what's left.
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }

  const changed = new Map();
  const removed = new Map();
  let i = 0, j = 0, gone = [];
  const flush = (at) => {
    if (!gone.length) return;
    removed.set(at, [...(removed.get(at) ?? []), ...gone]);
    gone = [];
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) { flush(start + j); i++; j++; continue; }
    // Take removals first, so the added lines that follow can say what they replaced.
    if (i < n && (j >= m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) {
      gone.push(a[start + i]);
      i++;
    } else {
      changed.set(start + j, gone);
      gone = [];
      j++;
    }
  }
  flush(start + m);
  return { changed, removed };
}
