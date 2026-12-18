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
  const { platingPixels, skinPixels, PLATING_SIZE, SKIN_SIZE, SKIN_KINDS } = await import('../src/surfacegen.ts');
  const opaque = (px: Uint8ClampedArray) => px.every((v, i) => i % 4 !== 3 || v === 255);
  const p = platingPixels();
  assert.equal(p.map.length, PLATING_SIZE * PLATING_SIZE * 4);
  assert.equal(p.normal.length, PLATING_SIZE * PLATING_SIZE * 4);
  assert.ok(opaque(p.map) && opaque(p.normal));
  for (const kind of SKIN_KINDS) {
    const a = skinPixels(kind);
    assert.equal(a.length, SKIN_SIZE * SKIN_SIZE * 4);
    assert.ok(opaque(a), `${kind} has holes`);
    assert.ok(Buffer.from(a).equals(Buffer.from(skinPixels(kind))), `${kind} changes between runs`);
  }
});
