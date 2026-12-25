// The build's own settings (vite.config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, loadConfigFromFile, type Rolldown } from 'vite';
import { rulesHash } from '../src/gauntlet.ts';
import { loadConfig } from '../src/config.ts';
import { balanceOf } from '../tools/balance.ts';
import { readJson } from './helpers.ts';

const FILE = fileURLToPath(new URL('../vite.config.ts', import.meta.url));

test('the dev server neither restarts at an edit of config/ nor needs it to be right, and a release knows its rules', async (t) => {
  const { GITHUB_SHA } = process.env;
  t.after(() => { if (GITHUB_SHA === undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA = GITHUB_SHA; });
  const rules = async () => {
    const { config, dependencies } = (await loadConfigFromFile({ command: 'build', mode: 'production' }, FILE))!;
    assert.deepEqual(dependencies.filter((d) => /(^|\/)(src|config|schemas)\//.test(d)), [], 'files that restart it');
    assert.equal(config.define!.__BALANCE__, JSON.stringify(balanceOf(path.dirname(FILE))));
    return config.define!.__RULES__;
  };
  delete process.env.GITHUB_SHA;
  assert.equal(await rules(), '""');
  process.env.GITHUB_SHA = 'a'.repeat(40);
  assert.equal(await rules(), JSON.stringify(rulesHash(await loadConfig(readJson))));
});

/** The scripts of a build, which writes nothing. `edited`: with a line of the game's code added. */
async function scripts(edited = false): Promise<Rolldown.OutputChunk[]> {
  const edit = { name: 'edit', transform: (code: string, id: string) => (id.endsWith('/src/boot.ts') ? `${code}\nconsole.debug('an edited line');` : undefined) };
  const { output } = (await build({ configFile: FILE, logLevel: 'silent', build: { write: false, sourcemap: false }, plugins: edited ? [edit] : [] })) as Rolldown.RolldownOutput;
  const chunks = output.filter((f) => f.type === 'chunk');
  assert.equal(chunks.some((f) => f.code.includes('an edited line')), edited, 'the edit is in the build');
  return chunks;
}

test('a release that changes only the game leaves players the libraries they have, and Sentry comes without what the game never uses', async () => {
  const before = await scripts(), after = (await scripts(true)).map((f) => f.fileName);
  assert.deepEqual(before.filter((f) => !after.includes(f.fileName)).map((f) => f.name), ['index'], 'files to download again');
  const used = (f: Rolldown.OutputChunk) => Object.entries(f.modules).filter(([, m]) => m.renderedLength).map(([id]) => id);
  assert.deepEqual(used(before.find((f) => f.name === 'index')!).filter((id) => id.includes('/node_modules/')), [], 'libraries in the game\'s own file');
  assert.deepEqual(before.flatMap(used).filter((id) => /@sentry\/(replay|feedback)/.test(id)), []);
});
