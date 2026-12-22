#!/usr/bin/env node
// Runs a check of the /verify skill (a script in .verify/ that uses tools/verify-kit.ts) on the game as it was
// before this branch and as it is here, and joins each still and clip of the same name side by side, before on the left:
//
//   node tools/before-after.ts .verify/flak.ts
//
// For each clip there is also a sheet of its frames, to look at in one picture. Everything goes in .verify/flak/.
// It needs ffmpeg. The check has to give its stills and clips no folder of its own (`out`), and to run on both
// games: `process.env.VERIFY_SIDE` is 'before' or 'after', if it has to tell them apart.

import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Pixels from top to bottom of a joined picture. */
const HEIGHT = 720;

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });

/** Checks out the commit this branch left main at, in `folder`, ready to run. */
function checkOutBefore(folder: string): void {
  git('fetch', '--quiet', 'origin', 'main');
  git('worktree', 'add', '--quiet', '--detach', folder, git('merge-base', 'HEAD', 'FETCH_HEAD'));
  const lock = (at: string) => readFileSync(path.join(at, 'package-lock.json'), 'utf8');
  if (lock(folder) === lock(ROOT)) symlinkSync(path.join(ROOT, 'node_modules'), path.join(folder, 'node_modules'));
  else execFileSync('npm', ['ci', '--silent'], { cwd: folder });
}

/** Builds and serves the game in a folder. Returns the server and its address. */
async function serve(folder: string): Promise<{ server: ChildProcess; url: string }> {
  const server = spawn(process.execPath, ['tools/serve.ts', '--built'], { cwd: folder, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  for await (const chunk of server.stdout!) {
    said += chunk;
    const url = /at (http:\/\/localhost:\d+\/)/.exec(said)?.[1];
    if (url) return { server, url };
  }
  throw new Error(`The game from before didn't start:\n${said}`);
}

/** Runs the check on the game at this address, or on this checkout's. Its own words are shown only if it fails. */
function check(script: string, side: 'before' | 'after', out: string, url?: string): Promise<void> {
  const env = { ...process.env, VERIFY_OUT: path.join(out, side), VERIFY_SIDE: side, VERIFY_URL: url }; // (undefined leaves it out)
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { said += chunk; });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code ? reject(new Error(`The check failed on the game ${side}:\n${said.split('\n').slice(-20).join('\n')}`)) : resolve()));
  });
}

/** Joins the two sides' pictures of the same name, and prints what it made. */
function join(out: string): void {
  const pictures = (side: string) => (existsSync(path.join(out, side)) ? readdirSync(path.join(out, side)).sort() : []);
  const before = pictures('before'), after = pictures('after');
  for (const file of after.filter((f) => before.includes(f))) {
    const joined = path.join(out, file), film = file.endsWith('.mp4');
    ffmpeg('-i', path.join(out, 'before', file), '-i', path.join(out, 'after', file), '-filter_complex',
      `[0]scale=-2:${HEIGHT},pad=iw+8:ih:0:0:white[a];[1]scale=-2:${HEIGHT}[b];[a][b]hstack`,
      ...(film ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart'] : ['-q:v', '3']), joined);
    console.log(joined);
    if (!film) continue;
    const sheet = joined.replace(/\.mp4$/, '-frames.jpg');
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', joined], { encoding: 'utf8' }));
    // Two frames a second, one second to a row, up to six.
    ffmpeg('-i', joined, '-vf', `fps=2,scale=800:-2,tile=2x${Math.min(6, Math.max(1, Math.ceil(seconds)))}`, '-frames:v', '1', sheet);
    console.log(sheet);
  }
  for (const [side, files, others] of [['before', before, after], ['after', after, before]] as const) {
    const alone = files.filter((f) => !others.includes(f));
    if (alone.length) console.log(`Only ${side}: ${alone.map((f) => path.join(out, side, f)).join(', ')}`);
  }
}

async function main(script: string): Promise<void> {
  const out = path.join(ROOT, '.verify', path.basename(script, '.ts'));
  rmSync(out, { recursive: true, force: true });
  const temporary = mkdtempSync(path.join(tmpdir(), 'kirby-before-')), folder = path.join(temporary, 'game');
  let server: ChildProcess | undefined;
  try {
    checkOutBefore(folder);
    const before = await serve(folder);
    server = before.server;
    // One after the other: both draw with every core.
    await check(script, 'before', out, before.url);
    await check(script, 'after', out);
  } finally {
    server?.kill();
    if (existsSync(folder)) git('worktree', 'remove', '--force', folder);
    rmSync(temporary, { recursive: true, force: true });
  }
  join(out);
}

const script = process.argv[2];
if (!script || !existsSync(script)) {
  console.error('Usage: node tools/before-after.ts .verify/<check>.ts');
  process.exit(1);
}
main(path.resolve(script)).catch((e: Error) => {
  console.error(e.message);
  process.exitCode = 1;
});
