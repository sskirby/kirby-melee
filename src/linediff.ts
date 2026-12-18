// Line diff for the config editor's change markers. Pure, so it runs under Node too.

/** A change that can be put back on its own: lines [start, end) of `after` replaced the `before` lines in `old`. */
export interface Hunk { start: number; end: number; old: string[] }

export interface LineDiff {
  /** Line index in `after` -> the `before` lines it replaced (may be empty for an added line). */
  changed: Map<number, string[]>;
  /** Line index in `after` (can be after.length) -> `before` lines deleted just above it. */
  removed: Map<number, string[]>;
}

/**
 * Which lines of `after` are new or changed compared with `before`, and which
 * lines of `before` were removed (reported at the line of `after` they sat above).
 */
export function diffLines(before: string, after: string): LineDiff {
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

  const changed = new Map<number, string[]>();
  const removed = new Map<number, string[]>();
  let i = 0, j = 0, gone: string[] = [];
  const flush = (at: number) => {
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

/**
 * Group a diffLines() result into changes that can each be put back on their own:
 * lines [start, end) of `after` replace the `before` lines in `old` (start === end for a pure removal).
 */
export function diffHunks({ changed, removed }: LineDiff): Hunk[] {
  const hunks: Hunk[] = [];
  for (const i of [...changed.keys()].sort((x, y) => x - y)) {
    const last = hunks.at(-1);
    if (last && last.end === i) { last.end++; last.old.push(...changed.get(i)!); }
    else hunks.push({ start: i, end: i + 1, old: [...changed.get(i)!] });
  }
  for (const [at, lines] of removed) {
    const touching = hunks.find((h) => h.end === at);
    if (touching) touching.old.push(...lines);
    else hunks.push({ start: at, end: at, old: [...lines] });
  }
  return hunks.sort((a, b) => a.start - b.start);
}

/** Put one hunk back: `after` with lines [start, end) replaced by the hunk's old lines. */
export function revertHunk(after: string, { start, end, old }: Hunk): string {
  const lines = after.split('\n');
  lines.splice(start, end - start, ...old);
  return lines.join('\n');
}
