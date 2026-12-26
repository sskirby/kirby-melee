// Asks a model for its next answer: Claude through Anthropic's library, the others through OpenRouter. This is the only
// part of the arena that has access to anybody's account, and it never runs what the models write.

import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { costOf, EFFORT, MOST_WRITTEN, type Contestant } from './contestants.ts';

export interface Answer {
  text: string;
  /** Why it stopped, if not because it was done: it ran out of tokens, or wouldn't answer. */
  cut: 'length' | 'refused' | null;
  /** The answer as the model wants it back with the next question, its thinking included. Null if there is nothing to give back. */
  message: unknown;
  dollars: number;
  written: number;
}

/** A question that failed. `charged` says whether it can have cost something. */
export class Failed extends Error {
  readonly charged: boolean;
  constructor(message: string, charged: boolean) { super(message); this.charged = charged; }
}

export type Ask = (c: Contestant, messages: readonly unknown[]) => Promise<Answer>;

export const ask: Ask = (c, messages) => (c.via === 'claude' ? askClaude : askOpenRouter)(c, messages);

/** There was no connection, so nobody can have charged for it. */
function neverSent(e: unknown): boolean {
  for (let at = e as { code?: string; cause?: unknown } | undefined; at; at = at.cause as typeof at) if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(at.code ?? '')) return true;
  return false;
}

let claude: Anthropic | undefined;

/** It signs in with what it finds: a profile of `ant auth login`, say, or a GitHub job's identity. */
async function askClaude(c: Contestant, messages: readonly unknown[]): Promise<Answer> {
  // (No model may stand in for one that refuses: the pilot would be somebody else's.)
  let begun = false;
  try {
    claude ??= new Anthropic({ maxRetries: 6 });
    const stream = claude.messages.stream({
      model: c.model, max_tokens: MOST_WRITTEN, thinking: { type: 'adaptive' }, output_config: { effort: EFFORT },
      cache_control: { type: 'ephemeral' }, messages: messages as Anthropic.MessageParam[],
    });
    stream.on('streamEvent', () => { begun = true; });
    const { content, stop_reason, usage } = await stream.finalMessage();
    const cut = stop_reason === 'max_tokens' ? 'length' : stop_reason === 'refusal' ? 'refused' : null;
    return {
      text: content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n'), cut,
      message: cut === 'refused' || !content.length ? null : { role: 'assistant', content },
      dollars: costOf(c, { read: usage.input_tokens, stored: usage.cache_creation_input_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0, written: usage.output_tokens }),
      written: usage.output_tokens,
    };
  } catch (e) {
    const turnedAway = !begun && (!(e instanceof APIError) || e.status !== undefined || neverSent(e));
    throw new Failed((e as Error).message, !turnedAway);
  }
}

interface Piece { type: string; index?: number; text?: string; summary?: string; data?: string }
interface Chunk {
  choices?: { delta?: { content?: string | null; refusal?: string | null; reasoning_details?: Piece[] }; finish_reason?: string | null }[];
  usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
  error?: { message?: string };
}

/** Waits before trying again when it is busy, in milliseconds. */
const WAITS = [5_000, 20_000, 60_000];

async function askOpenRouter(c: Contestant, messages: readonly unknown[], tries = 0): Promise<Answer> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Failed('there is no OPENROUTER_API_KEY', false);
  // (A company that sells the model for much more than its maker is passed over.)
  const max_price = { prompt: c.price.read * 1.1, completion: c.price.written * 1.1 };
  const body = JSON.stringify({ model: c.model, max_tokens: MOST_WRITTEN, reasoning: { effort: EFFORT }, stream: true, provider: { max_price }, messages });
  let response: Response;
  try {
    response = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body });
  } catch (e) { throw new Failed(String((e as Error).cause ?? e), !neverSent(e)); }
  if (!response.ok || !response.body) {
    const busy = response.status === 429 || response.status >= 500;
    if (!busy || tries >= WAITS.length) throw new Failed(`${response.status}: ${(await response.text()).slice(0, 300)}`, false);
    await response.body?.cancel();
    await new Promise((go) => setTimeout(go, WAITS[tries]));
    return askOpenRouter(c, messages, tries + 1);
  }
  let text = '', finish: string | null = null, usage: Chunk['usage'];
  const thoughts: Piece[] = [];
  try {
    for await (const line of linesOf(response.body)) {
      if (!line.startsWith('data: ') || line === 'data: [DONE]') continue; // (the others only keep the line open)
      const chunk = JSON.parse(line.slice(6)) as Chunk, [choice] = chunk.choices ?? [];
      if (chunk.error) throw new Error(chunk.error.message);
      text += choice?.delta?.content ?? '';
      for (const piece of choice?.delta?.reasoning_details ?? []) addPiece(thoughts, piece);
      if (choice?.delta?.refusal) finish = 'content_filter';
      finish ??= choice?.finish_reason ?? null;
      usage = chunk.usage ?? usage;
    }
  } catch (e) { throw new Failed((e as Error).message, true); }
  if (!usage || !finish) throw new Failed('the answer broke off', true);
  const cut = finish === 'length' ? 'length' : finish === 'content_filter' ? 'refused' : null;
  return {
    text, cut, written: usage.completion_tokens,
    message: cut === 'refused' || !text ? null : { role: 'assistant', content: text, ...(thoughts.length ? { reasoning_details: thoughts } : {}) },
    dollars: usage.cost ?? costOf(c, { read: usage.prompt_tokens, written: usage.completion_tokens }),
  };
}

async function* linesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n');
    rest = lines.pop()!;
    yield* lines.map((l) => l.trimEnd());
  }
  if (rest) yield rest;
}

/** A thought comes in pieces, which have to go back as one. */
function addPiece(thoughts: Piece[], piece: Piece): void {
  const begun = thoughts.find((t) => t.type === piece.type && t.index === piece.index);
  if (!begun) { thoughts.push({ ...piece }); return; }
  const { text, summary, data } = begun;
  Object.assign(begun, Object.fromEntries(Object.entries(piece).filter(([, v]) => v != null)));
  if (piece.text !== undefined) begun.text = (text ?? '') + (piece.text ?? '');
  if (piece.summary !== undefined) begun.summary = (summary ?? '') + (piece.summary ?? '');
  if (piece.data !== undefined) begun.data = (data ?? '') + (piece.data ?? '');
}
