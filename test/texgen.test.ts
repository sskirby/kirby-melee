import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planetPixels, PLANET_H, PLANET_W } from '../src/texgen.ts';
import { galaxyPixels, GALAXY_TYPES, NEBULA_KINDS, skyPixels } from '../src/skygen.ts';

// The planet's rows are shared out among several workers and joined back together.
for (const look of ['terran', 'magma', 'gas'] as const) {
  test(`a ${look} planet made in bands matches one made whole`, () => {
    const spec = { look, colors: ['#223355', '#556644', '#aa9966', '#ffffff'], clouds: 0.6 };
    const whole = planetPixels(spec, 7);
    const cuts = [0, 100, 257, PLANET_H];
    for (const layer of ['surface', 'clouds', 'glow'] as const) {
      const full = whole[layer];
      const bands = cuts.slice(1).map((y1, i) => planetPixels(spec, 7, cuts[i], y1)[layer]);
      if (!full) { assert.ok(bands.every((b) => b === null), `${layer} should be missing`); continue; }
      assert.equal(full.length, PLANET_W * PLANET_H * 4);
      const joined = new Uint8ClampedArray(full.length);
      bands.forEach((b, i) => joined.set(b!, cuts[i] * PLANET_W * 4));
      assert.ok(Buffer.from(joined).equals(Buffer.from(full)), `${layer} differs`);
    }
    assert.equal(whole.glow !== null, look === 'magma');
  });
}

for (const kind of NEBULA_KINDS) {
  test(`a sky of ${kind} made in bands matches one made whole, with gas, dust and bare sky in it`, () => {
    const H = 135, spec = { kind, palettes: [['#1a0b3a', '#c04f9e', '#ff9a8b'], ['#06213a', '#b8f3e0']], seed: 5 };
    const whole = skyPixels(spec, 0, H, H), cuts = [0, 40, 41, H];
    const joined = Buffer.concat(cuts.slice(1).map((y1, i) => Buffer.from(skyPixels(spec, cuts[i], y1, H))));
    assert.ok(joined.equals(Buffer.from(whole)));
    assert.ok(!joined.equals(Buffer.from(skyPixels({ ...spec, seed: 6 }, 0, H, H))), 'another seed is another sky');
    let gas = 0, dust = 0, bare = 0, glaring = 0;
    for (let i = 0; i < whole.length; i += 4) {
      const light = (whole[i] + whole[i + 1] + whole[i + 2]) / 3;
      if (whole[i + 3] > 200) dust++; else if (light > 60) gas++; else if (light < 25) bare++;
      if (light > 200) glaring++;
    }
    const share = (n: number) => n / (whole.length / 4);
    assert.ok(share(gas) > 0.03, `gas ${share(gas)}`);
    assert.ok(share(dust) > 0.02, `dust ${share(dust)}`);
    assert.ok(share(bare) > 0.1, `bare sky ${share(bare)}`);
    assert.ok(share(glaring) < 0.01, `ships stand out against it: ${share(glaring)} glares`);
  });
}

test('a sky can be painted from a single colour', () => {
  const px = skyPixels({ kind: 'lanes', palettes: [['#ff0000']], seed: 1 }, 0, 27, 27);
  assert.ok(px.some((v, i) => i % 4 === 0 && v > 60));
});

for (const type of GALAXY_TYPES) {
  test(`a galaxy (${type}) is bright in the middle and black at its picture's edge`, () => {
    const size = 64, light = (px: Uint8ClampedArray, x: number, y: number) => { const i = (y * size + x) * 4; return px[i] + px[i + 1] + px[i + 2]; };
    for (const seed of [1, 2, 3]) {
      const px = galaxyPixels({ type, tint: '#bcd4ff', seed, size });
      for (let i = 0; i < size; i++) for (const [x, y] of [[i, 0], [i, size - 1], [0, i], [size - 1, i]]) assert.ok(light(px, x, y) <= 6, `edge ${x},${y}: ${light(px, x, y)}`);
      let middle = 0;
      for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) middle = Math.max(middle, light(px, x, y));
      assert.ok(middle > 200, `middle ${middle}`);
    }
  });
}

test('surface textures are full, opaque and the same every time', async () => {
  const { skinPixels, SKIN_SIZE, SKIN_KINDS } = await import('../src/surfacegen.ts');
  const { platingPixels, PLATING_SIZE, PLATING_KINDS } = await import('../src/plating.ts');
  const check = (name: string, size: number, make: () => object) => {
    const again = make() as Record<string, Uint8ClampedArray | null>;
    for (const [layer, px] of Object.entries(make()) as [string, Uint8ClampedArray | null][]) {
      if (!px) { assert.equal(name, 'rock', `${name} has no ${layer}`); continue; }
      assert.equal(px.length, size * size * 4);
      assert.ok(px.every((v, i) => i % 4 !== 3 || v === 255), `${name} ${layer} has holes`);
      assert.ok(Buffer.from(px).equals(Buffer.from(again[layer]!)), `${name} ${layer} changes between runs`);
    }
  };
  for (const kind of PLATING_KINDS) check(kind, PLATING_SIZE, () => platingPixels(kind));
  for (const kind of SKIN_KINDS) check(kind, SKIN_SIZE, () => skinPixels(kind));
});
