import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planetPixels, nebulaPixels, PLANET_H, PLANET_W } from '../src/texgen.ts';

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

test('nebula pixels depend only on their seed', () => {
  const a = nebulaPixels(['#000000', '#ff0000'], 5, 64), b = nebulaPixels(['#000000', '#ff0000'], 5, 64);
  assert.ok(Buffer.from(a).equals(Buffer.from(b)));
  assert.ok(!Buffer.from(a).equals(Buffer.from(nebulaPixels(['#000000', '#ff0000'], 6, 64))));
});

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
