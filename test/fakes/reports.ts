// What the game reports, for the tests of it in Node: counts (GoatCounter) and errors and logs (Sentry). Importing
// this turns reporting on, so import it before anything of the game: src/telemetry.ts reads the address as it loads.
// It takes the place of Sentry's library too: the game's import of that gets this file.
import { registerHooks } from 'node:module';

/** The events counted, by name, oldest first. */
export const counted: string[] = [];
/** The errors reported, each with its tags. */
export const errors: { err: Error; tags: Record<string, string> }[] = [];
/** The lines sent to Sentry's logs. */
export const logs: { line: string; attributes: Record<string, string> }[] = [];
/** Forget them all. */
export function clearReports(): void { for (const list of [counted, errors, logs]) list.length = 0; }

registerHooks({
  resolve: (name, context, next) => (name === '@sentry/browser' ? { url: import.meta.url, shortCircuit: true } : next(name, context)),
});

// What the game uses of the page to report.
Object.assign(globalThis, {
  location: new URL('http://localhost/?telemetry'),
  window: new EventTarget(),
  screen: { width: 1400, height: 900 },
  devicePixelRatio: 1,
  matchMedia: () => ({ matches: false }),
  /** GoatCounter is told by loading a picture. */
  Image: class { set src(to: string) { counted.push(new URL(to).searchParams.get('p')!); } },
});

// What it uses of Sentry's library.
export const init = (): void => {};
export const setTag = (): void => {};
export const browserTracingIntegration = (): object => ({});
export function captureException(err: Error, { tags = {} }: { tags?: Record<string, string> } = {}): void { errors.push({ err, tags }); }
const log = (line: string, attributes: Record<string, string>): void => { logs.push({ line, attributes }); };
export const logger = { info: log, warn: log };
export const metrics = { count(): void {}, distribution(): void {} };
export const startInactiveSpan = () => ({ end(): void {} });
