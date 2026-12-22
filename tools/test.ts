#!/usr/bin/env node
// Runs the unit tests (`npm test`, `mise run test`), printing only what went wrong and a line of totals:
//
//   node tools/test.ts                                     # all of them
//   node tools/test.ts test/beams.test.ts                  # only these files
//   node tools/test.ts --test-name-pattern="tractor beam"  # any of `node --test`'s options, with a `=`
//
// On CI (or with CI=1) it prints a line for each test too, which shows how long each took and is
// what tools/pr.ts reads. Node's own short format, `dot`, leaves out why a file didn't load.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const options = args.filter((a) => a.startsWith('-')), files = args.filter((a) => !a.startsWith('-'));
const whole = !!process.env.CI;
const child = spawn(process.execPath, ['--test', '--test-reporter=spec', ...options, ...(files.length ? files : ['test/*.test.ts'])], { stdio: ['inherit', whole ? 'inherit' : 'pipe', 'inherit'] });

// Stopped by hand, node names the files that were still running. Ctrl-C reaches it by itself.
process.on('SIGINT', () => {});
process.on('SIGTERM', () => child.kill('SIGINT'));

if (child.stdout) {
  const totals: string[] = [];
  for await (const line of createInterface({ input: child.stdout })) {
    const total = /^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)$/.exec(line);
    if (total) { if (total[2] !== '0') totals.push(total[1] === 'duration_ms' ? `${Math.round(Number(total[2]) / 1000)}s` : `${total[1]} ${total[2]}`); }
    else if (line.trim() && !/^\s*✔ /.test(line)) console.log(line);
  }
  console.log(totals.join(', '));
}
const code = child.exitCode ?? await new Promise<number | null>((resolve) => { child.on('close', resolve); });
process.exit(code ?? 1);
