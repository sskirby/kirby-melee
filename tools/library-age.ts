#!/usr/bin/env node
// Refuses library versions that came out too recently. Most hijacked npm packages are found and taken down within days,
// so a version has to have been out for as long as `min-release-age` in .npmrc says before we use it.
//
//   node tools/library-age.ts <commit>   # what the lockfiles have now that they didn't have in that commit
//
// npm keeps to .npmrc by itself when it picks versions, but only from npm 11.10 on: an older one ignores it and says
// nothing. So CI runs this whenever a lockfile changes, on all it names: the libraries of our libraries too.
//
// A fix for a critical security hole needn't wait: name its package in `min-release-age-exclude[]` in the same .npmrc,
// which npm and this tool both read, and take the line out once the version is old enough ("Libraries" in CLAUDE.md).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The folders with a lockfile and an .npmrc of their own. */
export const FOLDERS = ['', 'leaderboard/'];
const REGISTRY = 'https://registry.npmjs.org/';
const DAY = 24 * 60 * 60 * 1000;

interface Lockfile { packages: Record<string, { name?: string; version?: string; resolved?: string }> }
export interface Library { name: string; version: string; resolved: string }

/** The days a version waits, and the packages that don't, from an .npmrc. */
export function rules(npmrc: string): { days: number; exempt: string[] } {
  const days = Number(/^min-release-age=(\d+)$/m.exec(npmrc)?.[1]);
  if (!days) throw new Error('.npmrc has no min-release-age');
  return { days, exempt: [...npmrc.matchAll(/^min-release-age-exclude\[\]=(\S+)$/gm)].map((m) => m[1]) };
}

/** What a lockfile installs that an earlier one didn't. */
export function added(before: string | undefined, after: string): Library[] {
  const libraries = (lock: string) => Object.entries((JSON.parse(lock) as Lockfile).packages).filter(([path]) => path).map(([path, p]) => ({
    name: p.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length), version: p.version ?? '', resolved: p.resolved ?? '',
  }));
  const id = (l: Library) => `${l.name} ${l.version} ${l.resolved}`;
  const known = new Set(before ? libraries(before).map(id) : []);
  return [...new Map(libraries(after).filter((l) => !known.has(id(l))).map((l) => [id(l), l])).values()];
}

/** Why a library can't be used yet, or undefined if it can. `published` is when npm says each of its versions came out. */
export function problem(library: Library, published: Record<string, string>, { days, exempt }: ReturnType<typeof rules>, now: number): string | undefined {
  const { name, version, resolved } = library, what = `${name} ${version}`;
  // From anywhere else, npm's date would be about another file.
  if (!resolved.startsWith(`${REGISTRY}${name}/-/`)) return `${what} doesn't come from npm's registry, but from ${resolved || 'nowhere'}`;
  if (!published[version]) return `${what} isn't on npm (any more)`;
  const ready = Date.parse(published[version]) + days * DAY;
  if (!(now >= ready) && !exempt.includes(name)) return `${what} is less than ${days} days old: it can be used from ${new Date(ready).toISOString()}`;
}

async function publishedVersions(name: string): Promise<Record<string, string>> {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(REGISTRY + name.replace('/', '%2f'), { signal: AbortSignal.timeout(20_000) });
      if (res.status === 404) return {};
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { time, versions } = (await res.json()) as { time: Record<string, string>; versions: Record<string, unknown> };
      return Object.fromEntries(Object.entries(time).filter(([v]) => v in versions)); // (`time` keeps versions that were taken down)
    } catch (e) {
      if (tries === 3) throw new Error(`Can't ask npm about ${name}`, { cause: e });
    }
  }
}

if (import.meta.main) {
  const commit = process.argv[2];
  if (!commit) throw new Error('Say which commit to compare the lockfiles with');
  let bad = 0;
  for (const folder of FOLDERS) {
    const file = `${folder}package-lock.json`;
    const isNew = !execFileSync('git', ['ls-tree', '--name-only', commit, file], { cwd: ROOT, encoding: 'utf8' });
    const before = isNew ? undefined : execFileSync('git', ['show', `${commit}:${file}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 });
    const rule = rules(readFileSync(`${ROOT}${folder}.npmrc`, 'utf8')), libraries = added(before, readFileSync(ROOT + file, 'utf8'));
    const problems = (await Promise.all(libraries.map(async (l) => problem(l, await publishedVersions(l.name), rule, Date.now())))).filter((p) => p !== undefined);
    for (const p of problems) console.error(`${file}: ${p}`);
    console.log(`${file}: ${libraries.length} new versions, ${problems.length} refused${rule.exempt.length ? ` (needn't wait: ${rule.exempt.join(', ')})` : ''}`);
    bad += problems.length;
  }
  if (bad) process.exitCode = 1;
}
