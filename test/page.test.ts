// The page that the game's own unit tests run in (page.ts) tells the truth: about what broke, and about keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './page.ts';

test('an error in one of the page\'s listeners is not swallowed', async () => {
  const p = await openGame(), broken = () => { throw new Error('broken listener'); };
  window.addEventListener('keydown', broken);
  assert.throws(() => p.down('KeyT'), /broken listener/);
  window.addEventListener('blur', broken);
  assert.throws(() => p.blur(), /broken listener/);
});

test('a key has the name that a browser gives it', async () => {
  const p = await openGame(), named = (code: string) => { const { key } = p.down(code); p.up(code); return key; };
  assert.deepEqual(['KeyS', 'Digit1', 'Period', 'Slash', 'Space', 'ControlLeft', 'MetaRight', 'ArrowUp', 'Escape'].map(named),
    ['s', '1', '.', '/', ' ', 'Control', 'Meta', 'ArrowUp', 'Escape']);
  p.down('ShiftLeft');
  assert.equal(named('KeyS'), 'S');
});
