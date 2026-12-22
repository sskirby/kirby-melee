// Enough of a browser's canvas for src/models.ts to build ships, and
// src/explosions.ts to blow them up, under plain Node: textures are made but never hold a picture.

class FakeCanvas {
  width = 0;
  height = 0;
  getContext() {
    return {
      fillStyle: '', fillRect() {}, putImageData() {},
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      createRadialGradient: () => ({ addColorStop() {} }),
    };
  }
}

/** Stand in for `document` and `ImageData`. Call before building a ship. */
export function fakeCanvas(): void {
  Object.assign(globalThis, {
    document: { createElement: () => new FakeCanvas() },
    ImageData: class {},
  });
}
