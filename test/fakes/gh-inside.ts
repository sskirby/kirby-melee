// Loaded into tools/pr.ts before it starts (gh.ts): answers its calls of `gh` without starting a program.
// Any other program, such as git, is started as ever.

import childProcess from 'node:child_process';
import type { ExecFileSyncOptions } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';

const { default: answer } = await import(process.env.GH_ANSWERS!) as { default: (args: string[]) => string };

/** What gh prints. More than the caller has room for is an error, as it is with a real program. */
function gh(args: string[], { maxBuffer = 1024 * 1024 }: Pick<ExecFileSyncOptions, 'maxBuffer'> = {}): string {
  const said = answer(args);
  if (Buffer.byteLength(said) > maxBuffer) throw Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS' });
  return said;
}

const { execFile, execFileSync } = childProcess, started = promisify(execFile);
childProcess.execFileSync = ((cmd: string, args: string[], options: ExecFileSyncOptions) => (cmd === 'gh' ? gh(args, options) : execFileSync(cmd, args, options))) as typeof execFileSync;
// pr.ts only calls it through `promisify`.
childProcess.execFile = Object.assign(() => { throw new Error('Not in this stand-in: execFile with a callback'); }, {
  [promisify.custom]: async (cmd: string, args: string[], options: ExecFileSyncOptions) => (cmd === 'gh' ? { stdout: gh(args, options), stderr: '' } : started(cmd, args, options)),
}) as unknown as typeof execFile;
syncBuiltinESMExports();
