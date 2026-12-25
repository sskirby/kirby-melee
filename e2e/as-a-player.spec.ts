// The game on its own clock, as players have it (live/as-a-player.ts). The other browser tests step it by hand.
import { test } from './fixtures.ts';
import { playAsAPlayer } from '../live/as-a-player.ts';

test.use({ viewport: { width: 640, height: 400 } }); // (software GL pays per pixel)

test('the game starts by itself, with sound, and a fight can be flown', async ({ page }) => {
  await playAsAPlayer(page, '/?quality=low');
});
