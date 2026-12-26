// AI models as authors of pilots (pilots/authors/): the rounds, the cap on what a run costs, and what the authors are told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { askAll, enter } from '../pilots/authors/ask.ts';
import { practise } from '../pilots/authors/practise.ts';
import { brief, report } from '../pilots/authors/brief.ts';
import { CONTESTANTS, costOf, mostItCosts, ROUNDS } from '../pilots/authors/contestants.ts';
import { codeIn, isDone, loadEntries, spentOn } from '../pilots/authors/entries.ts';
import { ask as askModel, Failed, type Answer, type Ask } from '../pilots/authors/models.ts';
import { PRACTICE_SHIPS, RATED_SHIPS, type Result } from '../pilots/bouts.ts';

const [opus] = CONTESTANTS, astra = CONTESTANTS.find((c) => c.via === 'openrouter')!;
const says = (text: string, more: Partial<Answer> = {}): Answer => ({ text, cut: null, message: { role: 'assistant', content: text }, dollars: 0.01, written: 10, ...more });
const program = (code: string) => `Here it is.\n\n\`\`\`js\n${code}\n\`\`\`\n`;

async function withFolder(what: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(path.join(tmpdir(), 'authors-'));
  try { await what(folder); } finally { await rm(folder, { recursive: true }); }
}

test('authors answer, see how their pilot fought, and answer again, and the last program counts', () => withFolder(async (folder) => {
  await enter(folder, [opus.id, astra.id], 1);
  const seen: string[][] = [];
  const ask: Ask = async (c, messages) => {
    const round = (messages.length + 1) / 2;
    if (c === opus) seen.push(messages.map((m) => JSON.stringify(m)));
    // One loses its last round, and the other has a mistake in its second.
    if (c === astra) return says(round === ROUNDS ? 'I am happy with it.' : program(`function think() { log('astra ${round}'); }`));
    return says(program(round === 2 ? 'function think() { return nothing; }' : `function think() { log('opus ${round}'); return { thrust: true }; }`));
  };
  for (let round = 1; round <= ROUNDS; round++) {
    assert.deepEqual(await askAll(folder, 100, ask), { answered: 2, problems: [] });
    assert.equal(await practise(folder, 1), round < ROUNDS ? 2 : 0);
  }
  assert.deepEqual(await askAll(folder, 100, ask), { answered: 0, problems: [] });
  // What was said before never changes, or a model couldn't use its earlier thoughts.
  for (let n = 1; n < ROUNDS; n++) assert.deepEqual(seen[n].slice(0, seen[n - 1].length), seen[n - 1]);
  const told = (n: number) => (JSON.parse(seen[n].at(-1)!) as { content: string }).content;
  assert.match(told(1), /After round 1 of 5[\s\S]*computer: hard[\s\S]*Your code never went wrong[\s\S]*opus 1[\s\S]*you have 3 rounds left/);
  assert.match(told(2), /went wrong in \d+ decisions\. The first, at 0\.0 s: 'nothing' is not defined/);
  assert.match(told(4), /Now send your last version, the one that counts/);
  const final = await Promise.all((await readdir(path.join(folder, 'final'))).sort().map((f) => readFile(path.join(folder, 'final', f), 'utf8')));
  assert.deepEqual(final.map((code) => /'(.*)'/.exec(code)![1]), ['opus 5', 'astra 4']);
  const entries = await loadEntries(folder);
  assert.ok(entries.every(isDone) && Math.abs(spentOn(entries) - 2 * ROUNDS * 0.01) < 1e-9);
}));

test('a run never costs more than its cap, whatever the answers cost', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 6);
  const [{ messages }] = await loadEntries(folder), most = mostItCosts(opus, messages), cap = most * 2.5;
  let out = 0, worst = 0;
  const { answered, problems } = await askAll(folder, cap, async () => {
    worst = Math.max(worst, ++out);
    await new Promise((go) => setTimeout(go, 5));
    out--;
    return says('', { dollars: most * 0.9 });
  });
  assert.deepEqual([answered, worst, problems.length], [2, 2, 4]);
  assert.match(problems[0], /not asked, as it could cost \$1\.\d\d, and \$2\.\d\d of the \$/);
  assert.ok(spentOn(await loadEntries(folder)) <= cap);
}));

test('a question that broke off counts for all it can have cost, one that was turned away for nothing, and both are asked again', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 2);
  const [{ messages }] = await loadEntries(folder), most = mostItCosts(opus, messages);
  let n = 0;
  const { answered, problems } = await askAll(folder, 100, async () => { throw n++ ? new Failed('no such key', false) : new Failed('broke off', true); });
  assert.deepEqual([answered, problems.sort()], [0, [`${opus.id}-1: broke off`, `${opus.id}-2: no such key`]]);
  assert.equal(spentOn(await loadEntries(folder)), most);
  assert.equal((await askAll(folder, 100, async () => says(''))).answered, 2);
}));

test('the program of an answer is its last block with a think in it', () => {
  assert.equal(codeIn(`${program('function think() { 1 }')} or ${program('function think() { 2 }')}\n\`\`\`\nthe log\n\`\`\``), 'function think() { 2 }\n');
  assert.equal(codeIn('```js\nfunction think() { cut'), null);
  assert.equal(codeIn('No.'), null);
});

test('the brief has the guide, the abilities and the practice ships, and doesn\'t name the ships that count', async () => {
  const text = await brief();
  for (const part of ['# Writing a pilot', '### `summon`', '"stepsPerDecision"', '"powerUps"', ...PRACTICE_SHIPS.map((id) => `"id":"${id}"`)]) assert.ok(text.includes(part), part);
  for (const id of RATED_SHIPS) assert.ok(!text.includes(id), id);
  assert.doesNotMatch(text, /config-reference\.md/);
});

test('a report counts from the side of the pilot, wherever it sat, and says when a round was lost', () => {
  const lost = { crew: 0, killer: 'centralBody' as const }, lived = { crew: 5, killer: null }, no = { count: 0, first: null };
  const fight = (seats: [number, number], points: number): Result => ({ seats, points, ship: 'iron_swarm', seed: 1, arena: 0, seconds: 9, body: 'star', ends: points ? [lived, lost] : [lost, lived], faults: [no, no], logs: [[], []] });
  const said = report({ code: null, cut: 'length', dollars: 0, written: 0 }, 2, [fight([0, 1], 1), fight([1, 0], 1)], 0, () => 'easy', true);
  assert.match(said, /cut off at 64000 tokens.*The round is lost\. The fights below are of the version before/);
  assert.match(said, /\| easy \| 1 \| 0 \| 1 \|/);
  assert.match(said, /1 time it flew into the body in the middle\./);
  assert.match(said, /disqualified/);
  assert.match(said, /Lost after 9\.0 s\. Your ship flew into the body in the middle\. The enemy lived, with 5 crew left/);
});

test('a price counts what is read again, and a long request', () => {
  assert.ok(Math.abs(costOf(opus, { read: 1000, stored: 2000, cached: 10_000, written: 500 }) - (4000 + 10_000 + 2000 + 10_000) / 1e6) < 1e-12);
  const haiku = CONTESTANTS.find((c) => c.long)!;
  assert.ok(Math.abs(costOf(haiku, { read: 200_000, written: 1000 }) - (100_000 + 2500) / 1e6) < 1e-12);
});

/** A service that answers each request with the next of these. */
async function serve(replies: { status?: number; events: unknown[]; named?: boolean }[], what: (asked: { url: string; body: Record<string, unknown> }[]) => Promise<void>): Promise<void> {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (d: Buffer) => { body += d.toString(); }).on('end', () => {
      asked.push({ url: request.url!, body: JSON.parse(body) as Record<string, unknown> });
      const { status = 200, events, named } = replies.shift()!;
      response.writeHead(status, { 'content-type': status === 200 ? 'text/event-stream' : 'application/json' });
      // In pieces that end anywhere, as they come over a network.
      const all = status === 200 ? events.map((e) => `${named ? `event: ${(e as { type: string }).type}\n` : ': busy\n'}data: ${JSON.stringify(e)}\n\n`).join('') : JSON.stringify(events[0]);
      for (let n = 0; n < all.length; n += 50) response.write(all.slice(n, n + 50));
      response.end();
    });
  });
  await new Promise<void>((go) => { server.listen(0, '127.0.0.1', go); });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, real = globalThis.fetch;
  globalThis.fetch = (url, init) => real(String(url instanceof Request ? url.url : url).replace(/^https:\/\/[^/]+/, at), init);
  const keys = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY };
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'test', OPENROUTER_API_KEY: 'test' });
  try { await what(asked); } finally {
    globalThis.fetch = real;
    for (const [name, was] of Object.entries(keys)) if (was === undefined) delete process.env[name]; else process.env[name] = was;
    server.close();
  }
}

const hello = [{ role: 'user', content: 'Hello' }];

test('OpenRouter is asked with a limit on the price, and its answer is put together, thoughts and all', () => serve([
  { events: [
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hm' }] } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'm.', signature: 'abc' }] } }] },
    { choices: [{ delta: { content: 'Hi ' } }] }, { choices: [{ delta: { content: 'you' }, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 20, cost: 0.5 } },
  ] },
  { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'length' }] }, { usage: { prompt_tokens: 1000, completion_tokens: 1000 } }] },
  { events: [{ choices: [{ delta: { content: 'Hi' } }] }] },
  { status: 402, events: [{ error: 'no credit' }] },
], async (asked) => {
  assert.deepEqual(await askModel(astra, hello), { text: 'Hi you', cut: null, written: 20, dollars: 0.5, message: { role: 'assistant', content: 'Hi you', reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hmm.', signature: 'abc' }] } });
  const { model, provider, messages, reasoning } = asked[0].body;
  assert.deepEqual([model, messages, reasoning], [astra.model, hello, { effort: 'high' }]);
  assert.ok((provider as { max_price: { completion: number } }).max_price.completion <= astra.price.written * 1.1);
  const { cut, dollars } = await askModel(astra, hello);
  assert.deepEqual([cut, dollars], ['length', (astra.price.read + astra.price.written) / 1000]);
  await assert.rejects(askModel(astra, hello), (e: Failed) => e.charged && /broke off/.test(e.message));
  await assert.rejects(askModel(astra, hello), (e: Failed) => !e.charged && /402.*no credit/.test(e.message));
}));

const claudeSays = (stop_reason: string, text: string) => ({ named: true, events: [
  { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: opus.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 10_000, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'abc' } }, { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } }, { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 500 } }, { type: 'message_stop' },
] });

test('Claude\'s answer goes back with its thoughts, and one that it refused doesn\'t', () => serve([
  claudeSays('end_turn', 'Hi'), claudeSays('refusal', ''), { status: 400, events: [{ type: 'error', error: { type: 'invalid_request_error', message: 'no such model' } }] },
], async (asked) => {
  const { text, cut, message, dollars } = await askModel(opus, hello);
  assert.deepEqual([text, cut], ['Hi', null]);
  assert.deepEqual((message as { content: { type: string; signature?: string }[] }).content.map((b) => [b.type, b.signature]), [['thinking', 'abc'], ['text', undefined]]);
  assert.ok(Math.abs(dollars - (4000 + 2000 + 10_000) / 1e6) < 1e-12);
  assert.deepEqual([asked[0].body.model, asked[0].body.output_config, asked[0].body.fallbacks], [opus.model, { effort: 'high' }, undefined]);
  const refused = await askModel(opus, hello);
  assert.deepEqual([refused.cut, refused.message], ['refused', null]);
  await assert.rejects(askModel(opus, hello), (e: Failed) => !e.charged && /no such model/.test(e.message));
}));
