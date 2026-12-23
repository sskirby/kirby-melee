// The build's own settings (vite.config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';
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
