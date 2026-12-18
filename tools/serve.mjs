#!/usr/bin/env node
// Serve the game from this checkout on the first free port.
//
// Every git worktree can run its own copy side by side: the first one gets
// port 8000, the next 8001, and so on. Pass a port (or set PORT) to pin one.
//
//   node tools/serve.mjs          # first free port from 8000
//   node tools/serve.mjs 8005     # exactly this port
//
// Responses are sent with caching off, so a plain reload always shows the
// files currently on disk.

import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIRST_PORT = 8000;
const PORTS_TO_TRY = 100;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  let rawPath, path;
  try {
    rawPath = new URL(req.url, 'http://localhost').pathname;
    path = decodeURIComponent(rawPath);
  } catch {
    return send(res, 400, 'Bad request');
  }
  // Answer only to names for this machine, so a web page can't reach the
  // server through DNS rebinding.
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return send(res, 403, 'Forbidden');
  // Never serve dotfiles such as .git or .env.
  if (path.split('/').some((part) => part.startsWith('.'))) return send(res, 404, 'Not found');
  let file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden');
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      if (!path.endsWith('/')) {
        // Redirect with the still-encoded path, collapsing leading slashes so
        // the Location can never become protocol-relative (//other-host/).
        const location = '/' + rawPath.replace(/^[\/\\]+/, '') + '/';
        res.writeHead(301, { Location: location, 'Cache-Control': 'no-store' });
        return res.end();
      }
      file = join(file, 'index.html');
      info = await stat(file);
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  } catch {
    send(res, 404, 'Not found');
  }
}

function branchName() {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

// Node binds with SO_REUSEADDR, so on macOS a listen() on 127.0.0.1 can
// succeed even when another server holds the port on all interfaces. Ask
// first: if anything answers on the port, it's taken.
function answers(port, host) {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.setTimeout(300);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

async function isTaken(port) {
  return (await answers(port, '127.0.0.1')) || (await answers(port, '::1'));
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = createServer(handle);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function open() {
  const pinned = process.argv[2] ?? process.env.PORT;
  if (pinned) {
    try {
      if (await isTaken(Number(pinned))) throw Object.assign(new Error(), { code: 'EADDRINUSE' });
      return await listen(Number(pinned));
    } catch (err) {
      console.error(`Can't use port ${pinned}: ${err.code}. Leave the port out to take the first free one.`);
      process.exit(1);
    }
  }
  for (let port = FIRST_PORT; port < FIRST_PORT + PORTS_TO_TRY; port++) {
    if (await isTaken(port)) continue;
    try {
      return await listen(port);
    } catch (err) {
      if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
    }
  }
  console.error(`No free port between ${FIRST_PORT} and ${FIRST_PORT + PORTS_TO_TRY - 1}`);
  process.exit(1);
}

const server = await open();
console.log(`Kirby Melee (${branchName()}) at http://localhost:${server.address().port}/`);
