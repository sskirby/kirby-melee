// The box in which a player types their name (src/player-name.ts), wherever it is asked for. What is typed counts
// and is saved at once; the other players of an online game hear of it when the box is left.

import { useState, type KeyboardEvent } from 'react';
import type { Game } from './main.ts';
import { typedName } from './player-name.ts';
import { TextInput } from './ui-kit.tsx';

/** Typing a name presses none of the game's keys. Enter and Esc leave the box. */
function nameKey(e: KeyboardEvent<HTMLInputElement>): void {
  e.stopPropagation();
  // (229: Safari's Enter that accepts what an input method composed.)
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  e.preventDefault();
  e.currentTarget.blur();
}

export function PlayerNameBox({ g, id, className, placeholder = 'Your name (optional)' }: { g: Game; id: string; className?: string; placeholder?: string }) {
  const [typed, setTyped] = useState(g.myName);
  const change = (text: string, composing: boolean) => {
    setTyped(composing ? text : typedName(text)); // (cutting short what an input method composes would double its letters)
    g.setMyName(text);
  };
  return (
    <TextInput id={id} className={className} aria-label="Your name" placeholder={placeholder} autoComplete="off" autoCapitalize="words" spellCheck="false" enterKeyHint="done" value={typed}
               onChange={(e) => change(e.target.value, (e.nativeEvent as InputEvent).isComposing)} onKeyDown={nameKey}
               onBlur={() => { setTyped(g.myName); g.online?.sayName(); }} />);
}
