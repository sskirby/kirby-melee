// The names on the shared leaderboard: made fit to show, and the rude ones refused. It catches what people type
// without much thought. Whoever gets round it can be taken off the list (README.md).

/** The longest name, in characters as people count them. */
const MAX_NAME = 16;

/** Refused wherever they are in a name: no ordinary word or name has them in it. */
const ANYWHERE = ['fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'bitch', 'whore', 'hitler', 'asshole', 'arsehole', 'motherf', 'pussy', 'penis', 'vagina', 'wanker', 'blowjob', 'porn', 'pedophile', 'paedophile', 'kike', 'dildo', 'tranny', 'bullshit'];
/** Refused as words of their own: others have them in them (Scunthorpe, Essex, Dickens, grape, shiitake). */
const WHOLE = ['shit', 'shitty', 'shithead', 'cock', 'dick', 'dickhead', 'rape', 'rapist', 'raper', 'fag', 'fags', 'nazi', 'nazis', 'slut', 'sluts', 'twat', 'spic', 'chink', 'coon', 'retard', 'cum', 'tits', 'anal', 'anus', 'paki', 'gook', 'wank', 'sex', 'kkk', 'cunts', 'pedo', 'paedo', 'jizz'];

/** Digits and signs that people write for letters. */
const LETTERS: Record<string, string> = { 0: 'o', 1: 'i', '!': 'i', '|': 'i', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', '+': 't', 8: 'b', 9: 'g' };

/** Any of these words, with each letter as often as it is there, or oftener ("fuuuck", but not "Con" for "coon"). */
const anyOf = (words: string[]): string => words.map((w) => w.replace(/(.)\1*/g, (run) => `${run[0]}{${run.length},}`)).join('|');
const anywhere = new RegExp(anyOf(ANYWHERE)), whole = new RegExp(`^(${anyOf(WHOLE)})$`);

function isRude(name: string): boolean {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  // As it is, and with its digits and signs read as letters. ("Ace 5" is no "Ace s", but nothing is lost by looking.)
  return [plain, plain.replace(/[01345789!|@$+]/g, (c) => LETTERS[c])].some((text) => {
    const words = text.split(/[^\p{L}]+/u).filter(Boolean);
    // Letters spaced out, "f u c k", make one word.
    const joined = words.join('');
    return anywhere.test(joined) || [...words, joined].some((w) => whole.test(w));
  });
}

/** The name as the list shows it, or null if there is nothing to show, or it can't be shown. */
export function nameToShow(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 200) return null;
  // Without what can't be seen or turns the text around it (control, format and unassigned characters).
  const clean = [...name.normalize('NFC').replace(/\s+/gu, ' ').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim()].slice(0, MAX_NAME).join('').trim();
  return /[\p{L}\p{N}]/u.test(clean) && !isRude(clean) ? clean : null;
}
