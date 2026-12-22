#!/usr/bin/env node
// Marks a pull request's last commit as reviewed (/adversarial-review) or verified (/verify): a commit
// status on GitHub, shown with the PR's checks and gone again as soon as another commit is pushed.
//
//   node tools/stamp.ts review 144 "7 findings, 4 stood, all fixed"
//   node tools/stamp.ts verify 144 "Fired the flak gun on two ships; the shells burst where they should"
//
// It refuses when GitHub doesn't have what the stamp stands for: the review posted on the PR, or the
// "Verified" line in its description. It needs GitHub's `gh`, signed in with the right to push.

import { execFileSync } from 'node:child_process';

const REPO = 'repos/sskirby/kirby-melee';
/** GitHub's limit on a status's description. */
const MAX_NOTE = 140;

export type Stamp = 'review' | 'verify';

/** What a stamp is judged on. */
export interface Evidence {
  /** The PR's last commit on GitHub, the commit checked out here, and whether files here differ from it. */
  prHead: string;
  localHead: string;
  dirty: boolean;
  prBody: string;
  /** The texts of the reviews posted on the PR. */
  reviews: string[];
}

/** Why this commit can't have this stamp, or null if it can. */
export function whyNot(stamp: Stamp, e: Evidence): string | null {
  if (e.dirty) return 'There are uncommitted changes here: commit and push them first, since the stamp is for what is on GitHub.';
  if (e.localHead !== e.prHead) return `The PR's last commit is ${e.prHead.slice(0, 7)}, but ${e.localHead.slice(0, 7)} is checked out here: push or pull first.`;
  if (stamp === 'review' && !e.reviews.some((r) => /^\W*adversarial review/i.test(r))) return 'No review that starts with "Adversarial review" is posted on the PR (/adversarial-review, step 4).';
  if (stamp === 'verify' && !/^\W*verified\b/im.test(e.prBody)) return 'The PR\'s description has no line that starts with "Verified" (/verify, step 4).';
  return null;
}

function run(cmd: string, ...args: string[]): string {
  return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
}

function main([stamp, number, ...words]: string[]): void {
  const note = words.join(' ').trim();
  if ((stamp !== 'review' && stamp !== 'verify') || !/^\d+$/.test(number ?? '') || !note) {
    console.error('Usage: node tools/stamp.ts review|verify <PR number> "<what came of it, in a line>"');
    process.exit(2);
  }
  const pr = JSON.parse(run('gh', 'api', `${REPO}/pulls/${number}`)) as { head: { sha: string }; body: string | null; html_url: string };
  const reviews = JSON.parse(run('gh', 'api', `${REPO}/pulls/${number}/reviews?per_page=100`)) as { body: string }[];
  const problem = whyNot(stamp, {
    prHead: pr.head.sha,
    localHead: run('git', 'rev-parse', 'HEAD'),
    dirty: run('git', 'status', '--porcelain') !== '',
    prBody: pr.body ?? '',
    reviews: reviews.map((r) => r.body),
  });
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  run('gh', 'api', `${REPO}/statuses/${pr.head.sha}`, '-f', 'state=success', '-f', `context=${stamp}`,
    '-f', `description=${note.length > MAX_NOTE ? `${note.slice(0, MAX_NOTE - 1)}…` : note}`, '-f', `target_url=${pr.html_url}`);
  console.log(`Stamped ${pr.head.sha.slice(0, 7)} as ${stamp === 'review' ? 'reviewed' : 'verified'}.`);
}

if (import.meta.main) main(process.argv.slice(2));
