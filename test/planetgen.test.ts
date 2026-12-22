import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceDirection, PLANET_FACES, planetPixels, type PlanetPixels, type PlanetSpec } from '../src/planetgen.ts';
import { rollTheme } from '../src/theme.ts';
import { loadConfig } from '../src/config.ts';
import { readJson } from './helpers.ts';

const SIZE = 48;
const LOOKS = ['terran', 'water', 'ice', 'magma', 'gas'];
const COLORS = ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'];
const whole = (spec: PlanetSpec, seed = 7): PlanetPixels[] => Array.from({ length: PLANET_FACES }, (_, f) => planetPixels(spec, seed, f, SIZE));

/** Where the GPU looks in a cube map for a direction (the table in the OpenGL ES 3.0 specification, section 3.8.10). */
function lookedUp([x, y, z]: [number, number, number], size: number): { face: number; i: number; j: number } {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  const [face, s, t, m] = ax >= ay && ax >= az ? (x > 0 ? [0, -z, -y, ax] : [1, z, -y, ax])
    : ay >= az ? (y > 0 ? [2, x, z, ay] : [3, x, -z, ay])
    : (z > 0 ? [4, x, -y, az] : [5, -x, -y, az]);
  return { face, i: Math.floor((s / m + 1) / 2 * size), j: Math.floor((t / m + 1) / 2 * size) };
}

test("each pixel of a planet's pictures is made for the direction the GPU looks it up by", () => {
  for (let face = 0; face < PLANET_FACES; face++) for (const [i, j] of [[0, 0], [5, 1], [2, 6], [7, 7]]) {
    assert.deepEqual(lookedUp(faceDirection(face, 8, i, j, [0, 0, 0]), 8), { face, i, j });
  }
});

for (const look of LOOKS) {
  test(`a ${look} planet is the same every time, faces outwards, and has no seams`, () => {
    const spec = { look, colors: COLORS, clouds: 0.6 }, faces = whole(spec);
    assert.deepEqual(planetPixels(spec, 7, 3, SIZE), faces[3]);
    assert.notDeepEqual(planetPixels(spec, 8, 3, SIZE).surface, faces[3].surface, 'another seed is another world');
    let inside = 0, across = 0, edges = 0, steps = 0;
    const apart = (a: Uint8ClampedArray, p: number, b: Uint8ClampedArray, q: number) => Math.abs(a[p] - b[q]) + Math.abs(a[p + 1] - b[q + 1]) + Math.abs(a[p + 2] - b[q + 2]);
    faces.forEach(({ surface, relief }, f) => {
      for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
        const px = (j * SIZE + i) * 4, d = faceDirection(f, SIZE, i, j, [0, 0, 0]);
        const out = d.reduce((sum, x, k) => sum + x * (relief[px + k] / 127.5 - 1), 0);
        assert.ok(out > 0.2, `the ground at face ${f} (${i}, ${j}) faces ${out} outwards`);
        if (i + 1 < SIZE) { inside += apart(surface, px, surface, px + 4); steps++; continue; }
        // Over the edge: the pixel next to this one is on another face.
        const n = lookedUp(faceDirection(f, SIZE, i + 1, j, [0, 0, 0]), SIZE);
        assert.notEqual(n.face, f);
        across += apart(surface, px, faces[n.face].surface, (n.j * SIZE + n.i) * 4); edges++;
      }
    });
    assert.ok(across / edges < inside / steps * 1.6, `a step over an edge changes the colour by ${across / edges}, one elsewhere by ${inside / steps}`);
  });
}

test('seas glint, and what lights up at night suits the world', () => {
  const share = (faces: PlanetPixels[], layer: 'surface' | 'relief', over = 128) => {
    let n = 0;
    for (const f of faces) for (let i = 3; i < f[layer].length; i += 4) if (f[layer][i] > over) n++;
    return n / (faces.length * SIZE * SIZE);
  };
  const terran = whole({ look: 'terran', colors: COLORS }), water = whole({ look: 'water', colors: COLORS }), gas = whole({ look: 'gas', colors: COLORS });
  assert.ok(share(terran, 'surface') > 0.2 && share(water, 'surface') > share(terran, 'surface'), 'open water');
  assert.ok(share(whole({ look: 'terran', colors: COLORS, land: 0.3 }), 'surface') < share(terran, 'surface'), 'more land is less sea');
  assert.equal(share(gas, 'surface', 0), 0);
  assert.equal(share(gas, 'relief', 0), 0);
  assert.ok(share(whole({ look: 'magma', colors: COLORS }), 'relief') > 0.05, 'lava');
  for (const f of terran) for (let i = 3; i < f.surface.length; i += 4) assert.ok(f.surface[i] < 128 || f.relief[i] === 0, 'no city stands in the sea');
});

test('clouds come with the setting: none at 0, more the higher it is', () => {
  const cover = (clouds: number) => whole({ look: 'terran', colors: COLORS, clouds }).map((f) => f.clouds!.reduce((a, b) => a + b, 0)).reduce((a, b) => a + b, 0);
  assert.equal(planetPixels({ look: 'terran', clouds: 0 }, 7, 0, 8).clouds, null);
  assert.ok(cover(0.2) < cover(0.5) && cover(0.5) < cover(0.9));
});

test('a mod can leave everything out or name a look that does not exist', () => {
  assert.deepEqual(planetPixels({ look: 'constructor' }, 7, 0, 8), planetPixels({}, 7, 0, 8));
  assert.equal(planetPixels({ look: 'ice', colors: ['#334455'] }, 7, 0, 8).surface.length, 8 * 8 * 4);
});

test('rings come as often as the type says, and change nothing else about a match', async () => {
  const { game } = await loadConfig(readJson), types = game.variety!.centralBodyTypes!;
  const rolled = (rings: number | undefined) => {
    game.variety!.centralBodyTypes = types.map((t) => ({ ...t, rings }));
    return Array.from({ length: 200 }, (_, seed) => rollTheme(game, seed));
  };
  const count = (themes: ReturnType<typeof rolled>) => themes.filter((t) => t.centralBody.rings).length;
  const never = rolled(undefined), half = rolled(0.5), always = rolled(1);
  assert.equal(count(never), 0);
  assert.equal(count(always), 200);
  assert.ok(count(half) > 70 && count(half) < 130, `${count(half)} of 200`);
  const plain = (themes: ReturnType<typeof rolled>) => themes.map((t) => ({ ...t, centralBody: { ...t.centralBody, rings: false } }));
  assert.deepEqual(plain(always), plain(never));
});
