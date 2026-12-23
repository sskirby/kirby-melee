// The name a player may give themselves: what is left of one, wherever it comes from (typed here, or sent by
// another browser, which could send anything). It has no page and no imports, so that a server can check names with it too.

/** The most characters (code points) in a name. */
export const MAX_NAME = 16;
/** No more of a text than this is looked at. */
const MOST_READ = 200;

/** Spaces of every kind, line breaks and tabs. */
const SPACES = /\s+/gu;
/** What shows as nothing, or turns the text around it: control, zero-width and direction characters, halves of a character, blanks that don't count as spaces, and those with no meaning outside one font. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** Accents piled on one letter, past the two that a language may need: they would reach over the lines above. */
const PILED = /(\p{M}{2})\p{M}+/gu;
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** The first `n` characters, never half of one. */
const first = (text: string, n: number): string => [...text].slice(0, n).join('');

/** `value` as a name that is safe to show: at most MAX_NAME characters on one line. Empty if there is none in it. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const seen = value.slice(0, MOST_READ).replace(SPACES, ' ').replace(UNSEEN, '').normalize('NFC').replace(PILED, '$1');
  const name = first(seen.replace(SPACES, ' ').trim(), MAX_NAME).trim();
  return SEEN.test(name) ? name : '';
}

/** A name still being typed: only kept from growing too long, as a space at its end may be followed by more. */
export const typedName = (text: string): string => first(text.trimStart(), MAX_NAME);
