#!/usr/bin/env node
// Marks a pull request's last commit as reviewed (/adversarial-review) or verified (/verify), with a
// line in the PR's description that names the commit, so that it stops counting at the next push:
//
//   node tools/stamp.ts review 144 "7 findings, 4 stood, all fixed"
//   node tools/stamp.ts verify 144 "Fired the flak gun on two ships; the shells burst where they should"
//
// Changing the description starts .github/workflows/stamps.yml, whose check ("Reviewed and verified")
// passes when the last commit has both:
//
//   node tools/stamp.ts check 144
//
// It is a record kept by whoever did the work, not proof. It needs GitHub's `gh`, signed in.

import { execFileSync } from 'node:child_process';

const PULLS = 'repos/sskirby/kirby-melee/pulls';

const WORDS = { review: 'Reviewed', verify: 'Verified' };
export type Stamp = keyof typeof WORDS;

/** The start of a stamp's line, up to the commit. */
const start = (stamp: Stamp) => `**${WORDS[stamp]}** at `;

/** Whether a PR description has this stamp for this commit. */
export function hasStamp(body: string, stamp: Stamp, commit: string): boolean {
  return body.split(/\r?\n/).some((line) => line.startsWith(`${start(stamp)}${commit}: `));
}

/** The description with this stamp, in place of an older one of its kind or as a new paragraph at the top. */
export function withStamp(body: string, stamp: Stamp, commit: string, note: string): string {
  const stamped = `${start(stamp)}${commit}: ${note.replace(/\s+/g, ' ').trim()}`;
  const lines = body.split(/\r?\n/), old = lines.findIndex((line) => line.startsWith(start(stamp)));
  if (old < 0) return `${stamped}\n\n${body}`;
  lines[old] = stamped;
  return lines.join('\n');
}

/** What a PR's last commit still lacks, in words (nothing: it is ready). */
export function missing(body: string, commit: string, reviews: string[]): string[] {
  const out: string[] = [];
  if (!reviews.some(isReview)) out.push('no review that starts with "Adversarial review" is posted (/adversarial-review, step 4)');
  for (const stamp of ['review', 'verify'] as const) if (!hasStamp(body, stamp, commit)) out.push(`no "${WORDS[stamp]}" stamp for ${commit.slice(0, 7)}`);
  return out;
}

/** Whether the text of a review posted on a PR is one of /adversarial-review's. */
export function isReview(text: string): boolean { return /^\W*adversarial review/i.test(text); }

const run = (cmd: string, ...args: string[]): string => execFileSync(cmd, args, { encoding: 'utf8' }).trim();

function fail(why: string): never {
  console.error(why);
  process.exit(1);
}

function main([what, number, ...words]: string[]): void {
  const note = words.join(' ').trim();
  if (!/^\d+$/.test(number ?? '') || !(what === 'check' || ((what === 'review' || what === 'verify') && note))) {
    fail('Usage: node tools/stamp.ts review|verify <PR number> "<what came of it, in a line>"\n       node tools/stamp.ts check <PR number>');
  }
  const pr = JSON.parse(run('gh', 'api', `${PULLS}/${number}`)) as { head: { sha: string }; body: string | null };
  const commit = pr.head.sha, body = pr.body ?? '';
  const reviews = (JSON.parse(run('gh', 'api', `${PULLS}/${number}/reviews?per_page=100`)) as { body: string }[]).map((r) => r.body);

  if (what === 'check') {
    const lacks = missing(body, commit, reviews);
    if (lacks.length) fail(`Not ready to merge: ${lacks.join('; ')}.`);
    console.log(`${commit.slice(0, 7)} is reviewed and verified.`);
    return;
  }
  const stamp = what as Stamp;
  // The stamp is for what is on GitHub, so that has to be what was looked at here.
  if (run('git', 'status', '--porcelain')) fail('There are uncommitted changes here: commit and push them first.');
  const here = run('git', 'rev-parse', 'HEAD');
  if (here !== commit) fail(`The PR's last commit is ${commit.slice(0, 7)}, but ${here.slice(0, 7)} is checked out here: push or pull first.`);
  if (stamp === 'review' && !reviews.some(isReview)) fail('No review that starts with "Adversarial review" is posted on the PR (/adversarial-review, step 4).');
  run('gh', 'api', '-X', 'PATCH', `${PULLS}/${number}`, '-f', `body=${withStamp(body, stamp, commit, note)}`);
  console.log(`Stamped ${commit.slice(0, 7)}: ${WORDS[stamp].toLowerCase()}.`);
}

if (import.meta.main) main(process.argv.slice(2));
