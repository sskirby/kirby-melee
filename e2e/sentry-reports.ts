// Reads what the game sent to Sentry, for the browser tests: the bodies of its requests, which are envelopes (a line of
// header, then two lines for each item: its header and what it holds).

const itemsOf = (bodies: string[], type: string): string[] => bodies.flatMap((body) => {
  const lines = body.split('\n');
  return lines.filter((_, i) => i > 1 && i % 2 === 0 && JSON.parse(lines[i - 1]).type === type);
});

/** The messages of the errors sent. */
export const errorsSent = (bodies: string[]): string[] =>
  itemsOf(bodies, 'event').flatMap((e) => (JSON.parse(e).exception?.values ?? []).map((ex: { value: string }) => ex.value));

/** The lines sent to its logs. */
export interface SentLog { level: string; body: string; attributes: Record<string, { value: unknown }> }
export const logsSent = (bodies: string[]): SentLog[] => itemsOf(bodies, 'log').flatMap((l) => JSON.parse(l).items);
