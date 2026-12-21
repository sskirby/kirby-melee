// Picking sounds for events (src/audio.ts). The synth itself needs a browser: e2e/sound.spec.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sound } from '../src/audio.ts';
import { fakeSound } from './fakes/synth.ts';
import { duel, run } from './arena.ts';
import type { World } from '../src/sim.ts';
import type { Input } from '../src/types.ts';

test('a weapon hit plays the most specific sound the events list has', () => {
  const s = new Sound({ enabled: false, events: { hit: 'thud', 'hit.kinetic': 'clang', 'hit.beam': 'sizzle', 'hit.claw': 'grab' } });
  assert.equal(s.weaponSound('hit'), 'thud');
  assert.equal(s.weaponSound('hit', { look: 'bolt', kinetic: false }), 'thud');
  assert.equal(s.weaponSound('hit', { look: 'slug', kinetic: true }), 'clang');
  assert.equal(s.weaponSound('hit', { look: 'claw', kinetic: true }), 'grab');
  assert.equal(s.weaponSound('hit', { look: 'beam', kinetic: false }), 'sizzle');
  assert.equal(s.weaponSound('impact', { look: 'slug', kinetic: true }), undefined);
});

/** A fight heard through a fake synth: `play` steps it, a frame at a time, with player 1's keys. */
function heard(a: string, b: string) {
  const { w, s, t } = duel(a, b);
  const { sound, synth, clock } = fakeSound({ events: { charge: 'whine', spool: 'whine' }, sounds: { whine: {} } });
  w.onEvent = (ev, world: World) => sound.onEvent(ev, world);
  const play = (seconds: number, input: Partial<Input> = {}) => {
    for (let i = 0; i < seconds / w.dt; i++) { run(w, w.dt, [input]); clock.currentTime += w.dt; sound.update(w); }
  };
  return { w, s, t, sound, synth, play };
}

test('a charge sound stops when the shot is let go, so quick taps never stack them', () => {
  const { s, synth, play } = heard('red_marlin', 'iron_swarm');
  for (let i = 0; i < 3; i++) {
    s.energy = s.cfg.energy.max;
    play(0.1, { primary: true });
    assert.equal(synth.sounding().length, 1, 'one while it charges');
    play(0.3);
    assert.equal(synth.sounding().length, 0, 'none once the shot is off');
  }
  assert.equal(synth.played.length, 3);
});

test('a charge held to the end plays its sound out', () => {
  const { s, synth, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(3, { primary: true });
  play(0.1);
  assert.equal(synth.played.length, 1);
  assert.equal(synth.played[0].fadedAt, null);
});

test('a jump that comes off plays its spool-up out; one lost to a shutdown, or to the ship blowing up, falls silent', () => {
  const spooling = () => {
    const h = heard('chrome_raider', 'iron_swarm');
    h.s.energy = h.s.cfg.energy.max;
    h.play(0.05, { secondary: true });
    assert.equal(h.synth.sounding().length, 1);
    return h;
  };
  const jumped = spooling();
  jumped.play(1);
  assert.equal(jumped.synth.played[0].fadedAt, null);

  const shutDown = spooling();
  shutDown.s.spool = null;
  shutDown.play(0.02);
  assert.equal(shutDown.synth.sounding().length, 0);

  const dead = spooling();
  dead.w.damageShip(dead.s, 999);
  dead.play(0.02);
  assert.equal(dead.synth.sounding().length, 0);
});

test('a pause or a new match silences a charge', () => {
  const { s, sound, synth, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(0.1, { primary: true });
  sound.reset();
  assert.equal(synth.sounding().length, 0);
});
