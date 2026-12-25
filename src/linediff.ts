// Line diff for the config editor's change markers. Pure, so it runs under Node too.

import { diffArrays } from 'diff';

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
  const changed = new Map<number, string[]>(), removed = new Map<number, string[]>();
  let at = 0, gone: string[] = [];
  for (const { value, added, removed: isGone } of diffArrays(before.split('\n'), after.split('\n'))) {
    if (isGone) { gone = value; continue; } // (what is added in its place comes next)
    if (added) value.forEach((_, i) => changed.set(at + i, i ? [] : gone));
    else if (gone.length) removed.set(at, gone);
    gone = [];
    at += value.length;
  }
  if (gone.length) removed.set(at, gone);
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
