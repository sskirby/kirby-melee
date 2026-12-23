// Runs tools/pr.ts with a stand-in for GitHub's `gh`. What it answers is the source of a module whose default
// export takes gh's arguments and returns what it prints, or throws an error with a `stderr`.
//
// pr.ts asks gh dozens of times for one merge, and starting a program each time took most of these tests' time.
// So the answers are given inside pr.ts's own process (gh-inside.ts), unless `asCommand` puts a real `gh` in its PATH.

import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const INSIDE = new URL('./gh-inside.ts', import.meta.url).href, PR = fileURLToPath(new URL('../../tools/pr.ts', import.meta.url));

/** Runs `pr.ts` with these arguments, using `folder` for the stand-in's files. Returns whether it succeeded, and what it printed. */
export function runPr(folder: string, answers: string, args: string[], { cwd = path.dirname(path.dirname(PR)), env = process.env, asCommand = false } = {}): Promise<{ ok: boolean; said: string }> {
  const file = path.join(folder, 'gh-answers.mjs'), url = pathToFileURL(file).href;
  writeFileSync(file, answers);
  if (asCommand) {
    writeFileSync(path.join(folder, 'gh'), `#!${process.execPath}
import(${JSON.stringify(url)}).then(({ default: answer }) => process.stdout.write(answer(process.argv.slice(2)))).catch((e) => { console.error(e.stderr ?? e); process.exitCode = 1; });
`, { mode: 0o755 });
  }
  const own = asCommand ? { PATH: `${folder}${path.delimiter}${process.env.PATH}` } : { GH_ANSWERS: url };
  return new Promise((resolve) => {
    execFile(process.execPath, [...(asCommand ? [] : ['--import', INSIDE]), PR, ...args], { cwd, env: { ...env, ...own, PR_POLL_SECONDS: '0.01' }, timeout: 40_000 }, (error, out, err) => resolve({ ok: !error, said: out + err }));
  });
}
