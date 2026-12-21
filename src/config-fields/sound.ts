// What each field of config/sound.json is for (see game.ts for how these are used).
// The recipes under "sounds" are free-form and described in the README's Sound section.

import type { FileDocs } from './index.ts';

export const SOUND_DOCS: FileDocs = {
  about: 'Sound effects, synthesized live with Web Audio (no audio files). Preview every sound at /tools/sound-board.html (dev server). Browsers only allow audio after a key press or click, so the game is silent until then.',
  fields: {
    enabled: 'false turns all sound off.',
    masterVolume: 'Overall volume, 0 to 1.',
    menuVolume: 'The computer demo behind the menu plays at this share of masterVolume.',
    stereoWidth: 'How far a sound pans toward the side of the screen it comes from, 0 (centred) to 1.',
    master: 'Shapes everything that plays.',
    'master.lowpass': 'Cuts frequencies above this (Hz) to tame harsh highs (0 = off).',
    'master.bassBoost': 'Boost, in dB, below 200 Hz for body (0 = off).',
    'master.compressor': 'Keeps stacked explosions from clipping.',
    'master.reverb': 'Gives every sound a tail in a big, dark space (false turns it off).',
    'master.reverb.seconds': 'How long the tail lasts.',
    'master.reverb.damping': 'How dark the tail is: frequencies above this (Hz) fade faster.',
    'master.reverb.send': 'How much of each sound goes into the reverb, 0 to 1, unless its recipe says otherwise.',
    'master.reverb.volume': 'How loud the reverb is.',
    bumpMaxVolumeSpeed: 'A collision at this closing speed or faster plays the bump at full volume; slower ones are quieter.',
    hitMaxVolumeDamage: 'A shot doing this much damage plays its hit at full volume.',
    hitMinVolume: 'The volume of a hit that does no damage (0 to 1); hits in between scale up to full.',
    vary: 'Each play picks a factor within ± these fractions, so rapid fire doesn\'t sound robotic. The default for every one-shot; a recipe\'s own vary replaces it, and false turns it off.',
    'vary.pitch': 'How far the pitch may vary, as a fraction.',
    'vary.filter': 'How far the filter cutoffs may vary, as a fraction.',
    'vary.volume': 'How far the volume may vary, as a fraction.',
    events: 'Which sound (a name from sounds, or false for silence) plays when something happens. ability.<type> plays when a ship uses an ability (beams use the beam event instead), ability.projectile.<look> for a kind of shot; a ship\'s ability can override it with "sound". hit, deflect and impact can be split by weapon: the most specific one listed plays (hit.<look>, hit.beam or hit.blast, then hit.kinetic or hit.energy, then hit). thrust, tractor, channelBeam and lightWall are loops played while they last.',
    'events.*': 'The sound (a name from sounds, or false for silence) for this event. See events for how the names work.',
    sounds: 'The recipes, by name: layers of oscillators or noise with filters, envelopes and effects. Every field is in the README\'s Sound section.',
  },
};
