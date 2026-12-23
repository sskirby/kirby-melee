// The box in which a player types their name (src/player-name.ts), wherever it is asked for. What is typed counts
// and is saved at once; the other players of an online game hear of it when the box is left, or goes.

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Game } from './main.ts';
import { roomFor, typedName } from './player-name.ts';
import { TextInput } from './ui-kit.tsx';

/** A box has the focus. Still so as the screen it is on makes way for another with one: the player goes on typing there. */
let typing = false;

/** Typing a name presses none of the game's keys. Enter and Esc leave the box. */
export function nameKey(e: KeyboardEvent<HTMLInputElement>): void {
  e.stopPropagation();
  // (229: Safari's Enter that accepts what an input method composed.)
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  e.preventDefault();
  e.currentTarget.blur();
}

export function PlayerNameBox({ g, id, className, placeholder = 'Your name' }: { g: Game; id: string; className?: string; placeholder?: string }) {
  const [typed, setTyped] = useState(g.myName);
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    if (typing) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    // A box that goes says no blur. (A moment later: nothing can be drawn while this goes.)
    return () => queueMicrotask(() => {
      typing = !!document.activeElement?.matches('.name-box');
      g.online?.sayName();
    });
  }, [g]);
  const change = (text: string, composing: boolean) => {
    setTyped(composing ? text : typedName(text)); // (cutting short what an input method composes would double its letters)
    g.setMyName(text);
  };
  return (
    <TextInput ref={box} id={id} className={`name-box ${className ?? ''}`} aria-label="Your name" placeholder={placeholder} autoComplete="off" autoCapitalize="words" spellCheck="false" enterKeyHint="done" value={typed}
               maxLength={roomFor(typed)} // (the browser then takes no letter too many, wherever it is typed)
               onChange={(e) => change(e.target.value, (e.nativeEvent as InputEvent).isComposing)} onKeyDown={nameKey}
               onCompositionEnd={(e) => change(e.currentTarget.value, false)}
               onFocus={() => { typing = true; }}
               onBlur={() => { typing = false; setTyped(g.myName); g.online?.sayName(); }} />);
}
