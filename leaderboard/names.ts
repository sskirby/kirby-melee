// Which names the shared leaderboard refuses. It catches what people type without much thought. Whoever gets round it
// can be taken off the list (README.md).

import { cleanName } from '../src/player-name.ts';

/** Refused wherever they are in a word. ("Scunthorpe" pays for that.) */
const ANYWHERE = ['fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'bitch', 'asshole', 'arsehole', 'wanker', 'blowjob', 'bullshit', 'cocksuck', 'shithead', 'shitface', 'dickhead', 'hitler', 'paedophil', 'pedophil'];
/** Refused as a whole word, with or without an s: other words and names have them in them (Hancock, Penistone, Pornchai, grape). */
const WHOLE = ['shit', 'shitty', 'cock', 'dick', 'rape', 'rapist', 'fag', 'nazi', 'slut', 'whore', 'twat', 'spic', 'chink', 'coon', 'retard', 'cum', 'tit', 'anal', 'anus', 'porn', 'penis', 'penise', 'vagina', 'pussy', 'pussie', 'wank', 'kkk', 'pedo', 'paedo', 'jizz', 'dildo', 'bastard'];

/** Digits and signs that people write for letters. */
const LETTERS: Record<string, string> = { 0: 'o', 1: 'i', '!': 'i', '|': 'i', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', '+': 't', 8: 'b', 9: 'g' };

/** Any of these words, also with a letter drawn out ("fuuuck"). A single one counts as that from three on: Poorna and Rapper are names. */
const anyOf = (words: string[]): string => words.map((w) => w.replace(/(.)\1*/g, (run) => (run.length > 1 ? `${run}+` : `${run}(?:${run}{2,})?`))).join('|');
const anywhere = new RegExp(anyOf(ANYWHERE)), whole = new RegExp(`^(?:${anyOf(WHOLE)})s?$`);

function isRude(name: string): boolean {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  // As it is, and with its digits and signs read as letters.
  return [plain, plain.replace(/[01345789!|@$+]/g, (c) => LETTERS[c])].some((text) => {
    // Single letters in a row, "f.u.c.k", make one word. (Not other words: Ewan Kerr is nobody's insult.)
    const words = text.replace(/(?<!\p{L})(?:\p{L}[^\p{L}]+){2,}\p{L}(?!\p{L})/gu, (spaced) => spaced.replace(/[^\p{L}]/gu, '')).split(/[^\p{L}]+/u);
    return words.some((w) => anywhere.test(w) || whole.test(w));
  });
}

/** The name as the list shows it, or null if there is nothing in it to show, or it is rude. */
export function nameToShow(sent: unknown): string | null {
  const name = cleanName(sent);
  return name && !isRude(name) ? name : null;
}
