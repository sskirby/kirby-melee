// What a star's flare and a black hole's jets look like while they build
// (src/views/hazard.ts): a slow pulse however long the match has run, and a
// marked area that fills outward until the hazard lets go.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { CentralBodyKind } from '../src/types.ts';

// Tiny: software GL pays per pixel, and a slow spec slows the ones beside it on CI.
test.use({ viewport: { width: 320, height: 200 } });

/** Pictures to take: this long into a match, at these moments (seconds into the warning), read this many pixels to the side of the hazard's middle line. */
interface Shoot { matchTime: number; moments: number[]; aside: number }

/**
 * Draw the outward half of a hazard's warning on its own. For each picture of
 * each shoot: how bright it is along the hazard's middle line (or `aside` of
 * it), from the body's centre (the start of the list) to its full reach (the end).
 */
async function drawWarning(page: Page, kind: CentralBodyKind, shoots: Shoot[]) {
  return page.evaluate(({ kind, shoots }) => {
    const k = window.kirbyMelee;
    for (let seed = 1; seed < 500; seed++) {
      k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
      if (k.world!.theme.centralBody.kind === kind) break;
    }
    const w = k.world!;
    k.setRendering(true);
    k.tick(1 / 60);
    const h = w.hazards[0], view = k.renderer.views.get(h.id)!, gl = k.renderer.gl;
    const mesh = view.obj!;
    mesh.removeFromParent();
    mesh.visible = true; // the shader gate may still be holding it back
    const reach = mesh.scale.x, { width, height } = gl.domElement;
    const camera = k.renderer.sky!.camera.clone();
    // Straight above, seeing from the body's centre (left) to the hazard's full reach (right).
    camera.layers.set(0); // the sky's camera sees only the sky
    camera.aspect = width / height;
    camera.fov = Math.atan(height / width / 2) * 2 * 180 / Math.PI;
    camera.near = 1; camera.far = reach * 2;
    camera.position.set(reach / 2, 0, reach); camera.rotation.set(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const copy = document.createElement('canvas');
    copy.width = width; copy.height = 3;
    const ctx = copy.getContext('2d', { willReadFrequently: true })!;
    h.phase = 'warning'; h.duration = 3; h.angle = 0 as typeof h.angle;
    gl.setRenderTarget(null);
    gl.setClearColor('#000000');
    return shoots.map(({ matchTime, moments, aside }) => moments.map((t) => {
      w.time = matchTime + t; h.t = h.duration - t;
      view.update(h, w, 1 / 60);
      gl.clear();
      gl.render(mesh, camera);
      // Three pixels deep: the jets' line is thin.
      ctx.drawImage(gl.domElement, 0, height / 2 - 1 - aside, width, 3, 0, 0, width, 3);
      const { data } = ctx.getImageData(0, 0, width, 3);
      const line = new Array<number>(width).fill(0);
      for (let i = 0; i < data.length; i += 4) line[(i / 4) % line.length] += data[i] + data[i + 1] + data[i + 2];
      return line;
    }));
  }, { kind, shoots });
}

/** Pictures a second of a warning. */
const RATE = 20;

/** When (seconds) these brightnesses, RATE a second, flash: peak and fall back by a tenth of the brightness around them. */
function flashes(values: number[]): number[] {
  // Against the average of the three quarters of a second around each: the whole warning brightens as it goes.
  const steady = values.map((v, i) => {
    const near = values.slice(Math.max(0, i - 7), i + 8);
    return v / (near.reduce((a, b) => a + b) / near.length);
  });
  const peaks: number[] = [];
  let rising = true, extreme = 0;
  steady.forEach((v, i) => {
    if (rising ? v > steady[extreme] : v < steady[extreme]) extreme = i;
    else if (Math.abs(v - steady[extreme]) > 0.1) {
      if (rising) peaks.push(extreme / RATE);
      rising = !rising;
      extreme = i;
    }
  });
  return peaks;
}

for (const kind of ['star', 'blackHole'] as const) {
  test(`a ${kind}'s warning pulses slowly, quickening, however long the match has run, and fills outward`, async ({ page }) => {
    await openGame(page);
    const moments = Array.from({ length: 3 * RATE }, (_, i) => i / RATE);
    const [early, late, pictures] = await drawWarning(page, kind, [
      { matchTime: 5, moments, aside: 0 },
      { matchTime: 300, moments, aside: 0 },
      { matchTime: 100, moments: [0.75, 1.5, 2.25, 2.95], aside: 10 },
    ]);
    for (const [matchTime, lines] of [[5, early], [300, late]] as const) {
      // One patch of it, a quarter of the way out.
      const seen = lines.map((line) => line.slice(line.length * 0.2, line.length * 0.3).reduce((a, b) => a + b));
      expect(Math.min(...seen), 'something is drawn').toBeGreaterThan(0);
      const peaks = flashes(seen), count = peaks.length;
      expect(count, `${matchTime} s into a match it pulses`).toBeGreaterThanOrEqual(3);
      expect(count, `${matchTime} s into a match it never flashes fast`).toBeLessThanOrEqual(6);
      // Only the jets': a flare's fill crosses the patch as well, which looks like one more flash.
      if (kind === 'blackHole') {
        const gaps = peaks.slice(1).map((t, i) => t - peaks[i]);
        expect(gaps.at(-1), `it quickens: ${peaks}`).toBeLessThan(gaps[0] - 1.5 / RATE);
      }
    }

    // And it fills outward, reaching the far edge as it lets go.
    // Beside the middle line (where the jets have a bright axis), and clear of the glow on the star,
    // the fill's leading edge is the brightest thing.
    const edges = pictures.map((line) => {
      const from = Math.round(line.length * 0.3);
      let best = from;
      for (let i = from; i < line.length; i++) if (line[i] > line[best]) best = i;
      return best / line.length;
    });
    for (let i = 1; i < edges.length; i++) expect(edges[i], `${edges}`).toBeGreaterThan(edges[i - 1] + 0.1);
    expect(edges[3], `${edges}`).toBeGreaterThan(0.9);
    // Inside the edge it is brighter than beyond it.
    const half = pictures[1], edge = Math.round(edges[1] * half.length);
    expect(half[edge - 20]).toBeGreaterThan(half[edge + 20] * 1.5);
  });
}
