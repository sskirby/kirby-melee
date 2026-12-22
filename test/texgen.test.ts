import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planetPixels, PLANET_H, PLANET_W } from '../src/texgen.ts';
import { facing, galaxyPixels, GALAXY_TYPES, NEBULA_KINDS, plan, skyPixels, texture, TEXTURE_WARP, towards } from '../src/skygen.ts';
import { makeRng } from '../src/util.ts';
import { skyPalettes } from '../src/views/sky.ts';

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

test('a slope is lit when it faces the stars', () => {
  // A hill at (0, 0) with the light up and to its right: the ground falls away to the right on its right side.
  const to = towards({ x: 3, y: 4 }, 0, 0);
  assert.deepEqual(to, { dx: 0.6, dy: 0.8, dist: 5 });
  assert.ok(facing(to, -1, 0) > 0, 'its right side');
  assert.ok(facing(to, 0, -1) > 0, 'its top side');
  assert.ok(facing(to, 1, 0) < 0, 'its left side');
});

for (const kind of ['pillars', 'horsehead'] as const) {
  test(`the lumps in the dust of a sky of ${kind} are painted brighter on the side that faces the stars`, () => {
    const H = 270, W = 480, spec = { kind, palettes: [['#1a0b3a', '#c04f9e', '#ff9a8b']], seed: 5 };
    const px = skyPixels(spec, 0, H, H), { broad, light, aspect } = plan(spec), { lumps } = texture(spec.seed);
    // Does brightness go with facing the stars, among the dust that light reaches? (1: always, -1: the other way round.)
    let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const o = (j * W + i) * 4, bright = px[o] + px[o + 1] + px[o + 2];
      if (px[o + 3] < 235 || bright < 60) continue;
      const at = (i: number, j: number) => {
        const x = (i / W - 0.5) * aspect, y = j / H - 0.5, { warpX, warpY } = broad(x, y);
        return lumps(x + warpX * TEXTURE_WARP, y + warpY * TEXTURE_WARP);
      };
      const here = at(i, j), faces = facing(towards(light, (i / W - 0.5) * aspect, j / H - 0.5), at(i + 1, j) - here, at(i, j + 1) - here);
      n++; a += bright; b += faces; aa += bright * bright; bb += faces * faces; ab += bright * faces;
    }
    const together = (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b));
    assert.ok(n > 500, `${n} pixels to go by`);
    assert.ok(together > 0.15, `brightness goes with facing the stars: ${together}`);
  });
}

test('with no colour sets picked for a match, all of them get their turn in every part of the sky', () => {
  const all = ['#100000', '#200000', '#300000', '#400000', '#500000'].map((c) => [c]), rng = makeRng(1);
  const seen = [0, 1, 2].map(() => new Set<string>());
  for (let i = 0; i < 100; i++) skyPalettes(all, null, rng).slice(0, 3).forEach((p, part) => seen[part].add(p[0]));
  assert.deepEqual(seen.map((s) => s.size), [5, 5, 5]);
  assert.deepEqual(skyPalettes(all, [3, 0], rng), [all[3], all[0]]);
  assert.deepEqual(skyPalettes([], null, rng), []);
});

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
