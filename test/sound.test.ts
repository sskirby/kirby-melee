// Picking sounds for events (src/audio.ts). The synth itself needs a browser: e2e/sound.spec.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sound } from '../src/audio.ts';

test('a weapon hit plays the most specific sound the events list has', () => {
  const s = new Sound({ enabled: false, events: { hit: 'thud', 'hit.kinetic': 'clang', 'hit.beam': 'sizzle', 'hit.claw': 'grab' } });
  assert.equal(s.weaponSound('hit'), 'thud');
  assert.equal(s.weaponSound('hit', { look: 'bolt', kinetic: false }), 'thud');
  assert.equal(s.weaponSound('hit', { look: 'slug', kinetic: true }), 'clang');
  assert.equal(s.weaponSound('hit', { look: 'claw', kinetic: true }), 'grab');
  assert.equal(s.weaponSound('hit', { look: 'beam', kinetic: false }), 'sizzle');
  assert.equal(s.weaponSound('impact', { look: 'slug', kinetic: true }), undefined);
});
