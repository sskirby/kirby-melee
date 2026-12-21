// Enough of a browser's canvas for src/models.ts to build ships under plain
// Node: textures are made but never hold a picture.

class FakeCanvas {
  width = 0;
  height = 0;
  getContext() { return { fillStyle: '', fillRect() {}, putImageData() {} }; }
}

/** Stand in for `document` and `ImageData`. Call before building a ship. */
export function fakeCanvas(): void {
  Object.assign(globalThis, {
    document: { createElement: () => new FakeCanvas() },
    ImageData: class {},
  });
}
