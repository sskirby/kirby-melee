import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchStats, telemetryOn } from '../src/telemetry.ts';

test('only the live site reports, unless the address says otherwise', () => {
  const at = (hostname: string, search = '') => ({ hostname, search });
  assert.equal(telemetryOn(at('sskirby.github.io'), false), true);
  assert.equal(telemetryOn(at('localhost'), false), false);
  assert.equal(telemetryOn(at('sskirby.github.io'), true), false, 'browser tests and bots stay out');
  assert.equal(telemetryOn(at('localhost', '?telemetry'), true), true);
  assert.equal(telemetryOn(at('sskirby.github.io', '?notelemetry'), false), false);
});

test('match stats count drawn frames and stutter, not hidden-tab gaps', () => {
  const s = new MatchStats({ mode: 'duel' });
  for (let i = 0; i < 60; i++) s.frame(1000 / 60);
  s.frame(50); // a stutter
  s.frame(5000); // the tab was hidden: not a frame
  assert.equal(s.frames, 61);
  assert.equal(s.slow, 1);
  assert.equal(s.worst, 50);
  assert.ok(Math.abs(s.seconds - 1.05) < 1e-9);
  assert.ok(Math.abs(s.fps - 61 / 1.05) < 1e-9);
});
