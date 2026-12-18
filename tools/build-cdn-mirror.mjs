#!/usr/bin/env node
// Build a local copy of the game's CDN files, for machines where jsDelivr is
// blocked (cloud sandboxes). Fetches the packages from npm, then writes them
// as ES modules laid out like cdn.jsdelivr.net, which tools/cdn-mirror.mjs serves.
//
//   node tools/build-cdn-mirror.mjs /tmp/cdn
//   CDN_DIR=/tmp/cdn npx playwright test
//
// React is published as CommonJS only (jsDelivr's "+esm" converts it on the fly),
// so it is converted here with esbuild. Versions come from index.html's import map.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.resolve(process.argv[2] ?? 'cdn-mirror');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const map = JSON.parse(readFileSync(path.join(root, 'index.html'), 'utf8').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
const version = (name) => map[name].match(new RegExp(`/npm/${name}@([^/]+)/`))[1];

const work = path.join(out, '.build');
mkdirSync(work, { recursive: true });
writeFileSync(path.join(work, 'package.json'), '{"private":true}');
const pkgs = ['three', 'react', 'react-dom', 'htm'].map((n) => `${n}@${version(n)}`);
execFileSync('npm', ['install', '--no-audit', '--no-fund', '--silent', ...pkgs, 'esbuild'], { cwd: work, stdio: 'inherit' });
const require = createRequire(path.join(work, 'package.json'));
const esbuild = require('esbuild');

// Each CommonJS module becomes one ES module; its imports of the others stay imports, so there is one React.
const cjs = [['react', []], ['react-dom', ['react']], ['react-dom/client', ['react', 'react-dom']]];
for (const [spec, external] of cjs) {
  process.env.NODE_ENV = 'production';
  const names = Object.keys(require(spec)).filter((k) => k !== 'default' && /^[A-Za-z_$][\w$]*$/.test(k));
  const [pkg, ...sub] = spec.split('/');
  const file = path.join(out, 'npm', `${pkg}@${version(pkg)}`, ...sub, '+esm');
  await esbuild.build({
    stdin: { contents: `import M from '${spec}'; export default M; export const { ${names.join(', ')} } = M;`, resolveDir: work },
    bundle: true, format: 'esm', minify: true, outfile: file, logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'keep-imports',
      setup(b) {
        // require('react') inside react-dom: a small shim that imports the real (shared) module.
        b.onResolve({ filter: /.*/ }, (a) => (!external.includes(a.path) ? undefined
          : a.namespace === 'shim' ? { path: a.path, external: true } : { path: a.path, namespace: 'shim' }));
        b.onLoad({ filter: /.*/, namespace: 'shim' }, (a) => ({ contents: `import * as M from '${a.path}'; module.exports = M.default ?? M;` }));
      },
    }],
  });
}
const npmDir = (n) => path.join(work, 'node_modules', n);
mkdirSync(path.join(out, 'npm', `htm@${version('htm')}`), { recursive: true });
copyFileSync(path.join(npmDir('htm'), 'dist/htm.module.js'), path.join(out, 'npm', `htm@${version('htm')}`, '+esm'));
cpSync(npmDir('three'), path.join(out, 'npm', `three@${version('three')}`), { recursive: true });
console.log(`CDN mirror in ${out}`);
