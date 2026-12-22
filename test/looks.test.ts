// Names of looks come from the config, so any text at all can turn up in one. (Drones need a page to be built in: e2e/ability-fx.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildProjectile } from '../src/props.ts';
import { HeldBeam, instantBeam, type FxHost } from '../src/fx/beams.ts';
import { loadConfig } from '../src/config.ts';
import { readJson } from './helpers.ts';
import { World } from '../src/sim.ts';
import type { ChannelAbility } from '../src/types.ts';

test('a look named like something every object has is drawn as any other unknown one', async () => {
  const { game, ships } = await loadConfig(readJson);
  const { arena } = new World(game, [ships[0], ships[1]], { seed: 1 });
  const host: FxHost = { root: new THREE.Object3D(), sprite: new THREE.Texture(), rng: () => 0.5, particles: () => {}, arena };
  const color = '#ff0000';
  const held = (look: string) => { const b = new HeldBeam(host); b.setLook({ type: 'channel', color, damagePerSecond: 0, look } as ChannelAbility); return b.mat.uniforms.uGlow.value; };
  const beamTime = (look: string) => instantBeam(host, { x: 0, y: 0, angle: 0, length: 9, color, width: 2, duration: 1, look }).duration;
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.equal(buildProjectile(name, color), null, name);
    assert.equal(held(name), held('nonsense'), name);
    assert.equal(beamTime(name), beamTime('nonsense'), name);
  }
});
