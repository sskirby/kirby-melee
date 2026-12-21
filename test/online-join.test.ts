// Hosting and joining (NetLink): each way it can fail says which step failed and why,
// in words a player can act on. PeerJS is replaced by a stand-in the tests drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { NetLink, JoinError, joinError, NO_GAME, KEYS_BUFFER_LIMIT, type BrokerState, type JoinStage } from '../src/net.ts';
import type { NetConfig } from '../src/types.ts';
import { withoutInviteCode } from '../src/telemetry.ts';
import type { Peer as PeerType } from 'peerjs';
import type { NetMessage } from '../src/protocol.ts';

/** PeerJS's emitter ignores an 'error' nobody listens for; Node's would throw. */
class Emitter extends EventEmitter {
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'error' && !this.listenerCount('error')) return false;
    return super.emit(event, ...args);
  }
}

/** The keys channel NetLink adds on the connection: it opens with it. */
class FakeChannel extends EventTarget {
  readyState: RTCDataChannelState = 'connecting';
  bufferedAmount = 0;
  sent: string[] = [];
  send(m: string): void { this.sent.push(m); }
  opens(): void { this.readyState = 'open'; this.dispatchEvent(new Event('open')); }
  closes(): void { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); }
}

class FakeConn extends Emitter {
  open = false;
  sent: unknown[] = [];
  keys: FakeChannel | null = null;
  peerConnection = { createDataChannel: () => (this.keys = new FakeChannel()) };
  send(m: unknown): void { this.sent.push(m); }
  close(): void { if (this.open) { this.open = false; this.emit('close'); } }
  /** The connection gets through: PeerJS's channel, and the keys channel beside it. */
  opens(): void { this.open = true; this.emit('open'); this.keys?.opens(); }
}

/** What the next peer does once made: the test's script for the matchmaking server. */
let server: (peer: FakePeer) => void = (peer) => peer.emit('open');

class FakePeer extends Emitter {
  static made: FakePeer[] = [];
  id: string | undefined;
  destroyed = false;
  disconnected = false;
  reconnects = 0;
  conns: FakeConn[] = [];
  constructor(id?: unknown) {
    super();
    this.id = typeof id === 'string' ? id : undefined;
    FakePeer.made.push(this);
    queueMicrotask(() => server(this));
  }
  connect(): FakeConn {
    const c = new FakeConn();
    this.conns.push(c);
    return c;
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('close');
  }
  reconnect(): void { this.disconnected = false; this.reconnects++; }
  /** The link to the matchmaking server drops: PeerJS reports a network error, then disconnects. */
  drop(): void {
    this.emit('error', { type: 'network', message: 'Lost connection to server.' });
    this.disconnected = true;
    this.emit('disconnected');
  }
}

const NET: NetConfig = {
  peerjs: {}, roomPrefix: 'test-', roomCodeLength: 5, roomCodeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  inputDelayMs: 100, adaptiveDelay: true, minInputDelayMs: 50, maxInputDelayMs: 300, delayMarginMs: 30, delayWindowSeconds: 10,
  hashCheckSeconds: 1, waitingNoticeSeconds: 0.5, connectTimeoutSeconds: 0.05, pingSeconds: 1, maxSpectators: 8,
};

class TestLink extends NetLink {
  stages: JoinStage[] = [];
  constructor(net: NetConfig = NET) {
    super(net);
    this.onStage = (s) => this.stages.push(s);
  }
  override async load(): Promise<typeof PeerType> {
    this.onStage('library');
    return FakePeer as unknown as typeof PeerType;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Join, and give the test the guest's peer and connection once they exist. */
async function joining(link: TestLink, code = 'ABCDE') {
  FakePeer.made = [];
  const result = link.join(code);
  result.catch(() => {});
  await tick(); await tick();
  const peer = FakePeer.made.at(-1)!;
  return { result, peer, conn: peer.conns[0] };
}

async function failure(p: Promise<unknown>): Promise<JoinError> {
  const err = await p.then(() => assert.fail('should not have connected'), (e: unknown) => e);
  assert.ok(err instanceof JoinError, `a JoinError, not ${String(err)}`);
  return err;
}

test('a code nobody hosts: the broker says so, and so do we', async () => {
  const link = new TestLink();
  const { result, peer } = await joining(link);
  peer.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer test-ABCDE' });
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind, err.message], ['connect', 'peer-unavailable', NO_GAME]);
  assert.deepEqual(link.stages, ['library', 'server', 'connect']);
});

test('no route between the two networks fails at once, not after the timeout, and says why', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const { result, conn } = await joining(link);
  conn.emit('error', { type: 'negotiation-failed', message: 'Negotiation of connection to test-ABCDE failed.' });
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'negotiation-failed']);
  assert.match(err.message, /direct connection/);
});

test('a connection that closes before it opens is a connection that could not get through', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const { result, conn } = await joining(link);
  conn.emit('close');
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'closed']);
});

test('a connection that never opens times out at the connect step', async () => {
  const { result } = await joining(new TestLink());
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'timeout']);
  assert.match(err.message, /direct connection/);
});

test('the matchmaking server: no answer, or an error, fail at the server step', async () => {
  server = () => {}; // never opens
  let err = await failure(new TestLink().join('ABCDE'));
  assert.deepEqual([err.stage, err.kind], ['server', 'timeout']);
  assert.ok(FakePeer.made.at(-1)!.destroyed);

  server = (peer) => peer.emit('error', { type: 'network', message: 'Lost connection to server.' });
  err = await failure(new TestLink().join('ABCDE'));
  assert.deepEqual([err.stage, err.kind], ['server', 'network']);
  assert.match(err.message, /internet connection/);

  server = (peer) => peer.emit('error', { type: 'browser-incompatible', message: '' });
  err = await failure(new TestLink().join('ABCDE'));
  assert.match(err.message, /This browser cannot/);
  server = (peer) => peer.emit('open');
});

test('the host\'s answer: welcome, full, an older build, or silence', async () => {
  for (const [answer, expected] of [
    [{ type: 'welcome', role: 'watch' }, 'watch'],
    [{ type: 'full' }, 'full'],
    [{ type: 'hello', v: 1, config: 'x' }, 'version'],
    [null, 'timeout'],
  ] as const) {
    const link = new TestLink();
    const { result, conn } = await joining(link);
    conn.opens();
    await tick();
    if (answer) conn.emit('data', answer);
    if (expected === 'watch') {
      assert.deepEqual(await result, { code: 'ABCDE', role: 'watch' });
      continue;
    }
    const err = await failure(result);
    assert.deepEqual([err.stage, err.kind], ['answer', expected]);
    assert.deepEqual(link.stages, ['library', 'server', 'connect', 'answer']);
  }
});

test('an empty code is turned down before anything is loaded', async () => {
  const link = new TestLink();
  const err = await failure(link.join(' - '));
  assert.deepEqual([err.kind, link.stages], ['empty-code', []]);
});

test('the host gets its room back after the matchmaking server drops, and says when it can\'t', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 0.2 });
  const states: BrokerState[] = [];
  link.onBroker = (s) => states.push(s);
  FakePeer.made = [];
  await link.host(() => {});
  const peer = FakePeer.made.at(-1)!;

  peer.drop();
  await tick();
  assert.equal(peer.reconnects, 1, 'tries to get the code back at once');
  peer.emit('open');
  assert.deepEqual(states, ['lost', 'back']);
  assert.equal(peer.destroyed, false, 'the connection to the other player would go with it');

  peer.drop();
  await tick();
  peer.drop(); // that try failed too
  await sleep(250);
  assert.deepEqual(states, ['lost', 'back', 'lost', 'gone']);

  link.close();
  assert.deepEqual(states, ['lost', 'back', 'lost', 'gone'], 'hanging up ourselves is not news');
});

test('a host whose code was taken while it was away hears that it is gone', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const states: BrokerState[] = [];
  link.onBroker = (s) => states.push(s);
  FakePeer.made = [];
  await link.host(() => {});
  const peer = FakePeer.made.at(-1)!;
  peer.drop();
  peer.emit('error', { type: 'unavailable-id', message: 'taken' });
  assert.deepEqual(states, ['lost', 'gone']);
  link.close();
});

test('the host hears about a caller who could not get through, and the seat stays free for the next', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  let joined = 0;
  FakePeer.made = [];
  await link.host(() => joined++);
  const peer = FakePeer.made.at(-1)!;

  const first = new FakeConn();
  peer.emit('connection', first);
  first.emit('error', { type: 'negotiation-failed', message: 'failed' });
  await tick();
  assert.deepEqual(failed.map((e) => [e.stage, e.kind]), [['connect', 'negotiation-failed']]);
  assert.equal(link.seat, null);

  const second = new FakeConn();
  peer.emit('connection', second);
  second.opens();
  await tick();
  assert.equal(joined, 1);
  assert.deepEqual(second.sent, [{ type: 'welcome', role: 'play' }]);
  link.close();
});

test('a joiner who tries again while their first knock is still opening gets the seat, not "full"', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  let joined = 0;
  FakePeer.made = [];
  await link.host(() => joined++);
  const peer = FakePeer.made.at(-1)!;
  const first = new FakeConn(), second = new FakeConn();
  peer.emit('connection', first);
  peer.emit('connection', second);
  second.opens();
  await tick();
  assert.deepEqual([joined, second.sent], [1, [{ type: 'welcome', role: 'play' }]]);
  first.opens(); // the abandoned try gets through after all: it doesn't take over
  await tick();
  assert.deepEqual([joined, first.sent, failed], [1, [], []]);
  assert.equal(link.conn, second as unknown);
  link.close();
});

/** A guest that has joined a game as a player. */
async function joined() {
  const link = new TestLink();
  const { result, conn } = await joining(link);
  conn.opens();
  await tick();
  conn.emit('data', { type: 'welcome', role: 'play' });
  await result;
  return { link, conn, keys: conn.keys! };
}

test('the keys channel closing ends the link, as the connection closing does', async () => {
  const { link, conn, keys } = await joined();
  let closed = 0;
  link.onClose = () => closed++;
  keys.closes();
  assert.equal(closed, 1);
  assert.equal(link.conn, null);
  assert.equal(conn.open, false, 'the connection beside it is closed too');
});

test('keys are not queued behind a choked link: the next frame\'s message says it all again', async () => {
  const { link, keys } = await joined();
  const msg: NetMessage = { type: 'in', w: 1, t: 12, b: [1], at: 0, ack: 12 };
  keys.bufferedAmount = KEYS_BUFFER_LIMIT + 1;
  link.send(msg);
  assert.equal(keys.sent.length, 0);
  keys.bufferedAmount = KEYS_BUFFER_LIMIT;
  link.send(msg);
  assert.equal(keys.sent.length, 1);
  link.close();
});

test('anything else PeerJS throws keeps its own words', () => {
  const e = joinError('server', { type: 'invalid-key', message: 'API KEY "x" is invalid' });
  assert.deepEqual([e.stage, e.kind], ['server', 'invalid-key']);
  assert.match(e.message, /API KEY/);
  assert.equal(joinError('connect', new Error('boom')).kind, 'error');
});

test('invite codes stay out of addresses sent in reports', () => {
  assert.equal(withoutInviteCode('https://x/kirby-melee/?join=ABCDE'), 'https://x/kirby-melee/');
  assert.equal(withoutInviteCode('https://x/?join=ABCDE&telemetry'), 'https://x/?telemetry');
  assert.equal(withoutInviteCode('https://x/?a=1&join=AB&b=2#h'), 'https://x/?a=1&b=2#h');
  assert.equal(withoutInviteCode('https://x/?quality=low'), 'https://x/?quality=low');
});
