// Runs tools/pr.ts with a stand-in for GitHub's `gh`, whose answers come from the test.
//
// pr.ts asks gh dozens of times for one merge. A stand-in written in JavaScript took most of these tests' time to
// start up, so this one is a few lines of shell that pass the question on to a server in the test's own process.

import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const PR = fileURLToPath(new URL('../../tools/pr.ts', import.meta.url));

/** Prints what the server answers, as gh does: an error goes to stderr. */
const GH = `#!/bin/sh
said="$0.$$"
status=$(printf '%s\\0' "$@" | curl --silent --noproxy '*' --unix-socket "$0.sock" --data-binary @- --output "$said" --write-out '%{http_code}' http://gh/)
[ "$status" = 200 ] && exec cat "$said"
cat "$said" >&2
exit 1
`;

/**
 * Runs `pr.ts` with these arguments, using `folder` for the stand-in's files. `answer` gets gh's arguments and returns what it
 * prints, or throws what it complains about. What changes something on GitHub happens `slow` milliseconds later, so that a
 * request that pr.ts doesn't wait for comes too late. Returns whether pr.ts succeeded, and what it printed.
 */
export async function runPr(folder: string, answer: (args: string[]) => string, args: string[], { cwd = path.dirname(path.dirname(PR)), env = process.env, slow = 0 } = {}): Promise<{ ok: boolean; said: string }> {
  const program = path.join(folder, 'gh');
  writeFileSync(program, GH, { mode: 0o755 });
  const server = createServer(async (request, response) => {
    let asked = '';
    for await (const some of request.setEncoding('utf8')) asked += some;
    const gh = asked.split('\0').slice(0, -1);
    if (slow && gh.some((a) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(a))) await sleep(slow);
    try { response.end(answer(gh)); } catch (e) { response.writeHead(500).end(`${(e as Error).message}\n`); }
  });
  await once(server.listen(`${program}.sock`), 'listening');
  try {
    return await new Promise((resolve) => {
      execFile(process.execPath, [PR, ...args], { cwd, env: { ...env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, PR_POLL_SECONDS: '0.01' }, timeout: 40_000 }, (error, out, err) => resolve({ ok: !error, said: out + err }));
    });
  } finally { server.close(); }
}
