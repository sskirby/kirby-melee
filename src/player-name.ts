// The name a player may give themselves: what is left of one, wherever it comes from (typed here, or sent by
// another browser, which could send anything). It has no page and no imports, so that a server can check names with it too.

/** The most characters (code points) in a name. */
export const MAX_NAME = 16;
/** No more of a text than this is looked at. */
const MOST_READ = 200;

/** Spaces of every kind, line breaks and tabs. */
const SPACES = /\s+/gu;
/** Scripts in which a joiner between two letters changes how they are written. */
const JOINING = ['Arabic', 'Syriac', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer'].map((s) => `\\p{Script=${s}}`).join('');
/** An emoji, with its skin tone and what makes it a coloured picture. */
const EMOJI = '\\p{Extended_Pictographic}[\\uFE0F\\p{Emoji_Modifier}]*';
/**
 * What shows as nothing, or turns the text around it: control, zero-width and direction characters, halves of a
 * character, blanks that don't count as spaces, and those with no meaning outside one font. The first group is what to
 * keep of them: joiners and the like where they belong. (No lookbehind, which older iPhones can't read.)
 */
const UNSEEN = new RegExp(`(${EMOJI}\\u200D(?=\\p{Extended_Pictographic})|${EMOJI}|[0-9#*]\\uFE0F(?=\\u20E3)|[${JOINING}][\\u200C\\u200D](?=\\p{L}))|[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Default_Ignorable_Code_Point}\\u2800\\u{1D159}]`, 'gu');
/** Accents piled on one letter, past the four that Burmese and Tibetan need: they would reach over the lines above. */
const PILED = /(\p{M}{4})\p{M}+/gu;
/** What must not be cut in two: a flag, an emoji of several, a letter with its marks. */
const WHOLE = new RegExp(`\\p{Regional_Indicator}{2}|${EMOJI}(?:\\u200D${EMOJI})*|\\P{M}?[\\p{M}\\u200C\\u200D]*`, 'gu');
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** What the game itself calls players ("You wins!" would read oddly). */
const TAKEN = /^(you|(player|p) ?\d)$/i;

const lengthOf = (text: string): number => [...text].length;

/** As much of the text as fits in a name, without cutting anything in two. */
function fitting(text: string): string {
  let fits = '';
  for (const [whole] of text.matchAll(WHOLE)) {
    if (lengthOf(fits + whole) > MAX_NAME) break;
    fits += whole;
  }
  return fits.replace(/[\s\u200C\u200D]+$/u, '');
}

/** `value` as a name that is safe to show: at most MAX_NAME characters on one line. Empty if there is none in it. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const seen = value.slice(0, MOST_READ).replace(SPACES, ' ').replace(UNSEEN, (_, kept?: string) => kept ?? '').normalize('NFC').replace(PILED, '$1');
  const name = fitting(seen.replace(SPACES, ' ').trim());
  return SEEN.test(name) && !TAKEN.test(name) ? name : '';
}

/** A name still being typed: only cut to length, as a space at its end may be followed by more. */
export const typedName = (text: string): string => [...text].slice(0, MAX_NAME).join('');

/** The `maxlength` of a box with this text in it: a browser counts what is stored as two for an emoji, we count one. */
export const roomFor = (text: string): number => text.length + MAX_NAME - lengthOf(text);
