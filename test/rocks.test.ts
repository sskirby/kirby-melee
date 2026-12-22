import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ballNormals, pickRock, ROCKS, ROCK_H, ROCK_W, rockPixels, rockSphere } from '../src/rockgen.ts';

const ball = rockSphere();
const made = ROCKS.map((spec) => ({ name: `${spec.kind} ${spec.seed}`, ...rockPixels(spec) }));

test('every rock has full, opaque pictures', () => {
  for (const rock of made) for (const layer of ['map', 'normal', 'finish', 'heat'] as const) {
    assert.equal(rock[layer].length, ROCK_W * ROCK_H * 4);
    assert.ok(rock[layer].every((v, i) => i % 4 !== 3 || v === 255), `${rock.name} ${layer} has holes`);
  }
});

test('a rock is the same every time it is made', () => {
  const again = rockPixels(ROCKS[0]);
  for (const layer of ['position', 'map', 'normal', 'finish', 'heat'] as const) assert.deepEqual(again[layer], made[0][layer]);
});

test('rocks are drawn about the size they are hit at', () => {
  for (const { name, position } of made) {
    const reach = Array.from({ length: position.length / 3 }, (_, i) => Math.hypot(...position.subarray(i * 3, i * 3 + 3)));
    const average = reach.reduce((a, b) => a + b) / reach.length;
    assert.ok(Math.abs(average - 1) < 1e-3, `${name}: ${average}`);
    assert.ok(Math.min(...reach) > 0.4 && Math.max(...reach) < 1.6, `${name} reaches from ${Math.min(...reach)} to ${Math.max(...reach)}`);
  }
});

test('every mesh is closed and faces outwards', () => {
  for (const triangles of [ball.fine, ball.coarse, ball.chunk]) {
    // Every face of a ball looks away from its middle, and together they hold about what a ball does.
    let volume = 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => ball.position.subarray(triangles[i + k] * 3, triangles[i + k] * 3 + 3));
      const part = (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      assert.ok(part > 0, `triangle ${i / 3} is inside out`);
      volume += part;
    }
    const whole = 4 / 3 * Math.PI;
    assert.ok(volume > whole * 0.85 && volume < whole, `${volume}`);
  }
});

test('the pictures line up with the mesh: a corner of the ball faces the way its spot in the normal map says', () => {
  const normals = ballNormals();
  for (let i = 0; i < ball.uv.length / 2; i++) {
    const x = Math.round(ball.uv[i * 2] * ROCK_W - 0.5), y = Math.round(ball.uv[i * 2 + 1] * ROCK_H - 0.5), px = (y * ROCK_W + x) * 4;
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(normals[px + k] / 127.5 - 1 - ball.position[i * 3 + k]) < 0.03, `corner ${i}`);
  }
});

test('any roll picks a rock, and a piece gets one of its own kind', () => {
  const picked = new Set(Array.from({ length: 100 }, (_, i) => pickRock(i / 100)));
  assert.equal(picked.size, ROCKS.length);
  for (const { kind } of ROCKS) for (const roll of [0, 0.5, 0.999]) assert.equal(ROCKS[pickRock(roll, kind)].kind, kind);
});
