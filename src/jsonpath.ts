// Where in a JSON document a text position is, as a path of keys and array
// indices (the config editor uses it to explain the field under the cursor).
// Tolerant of half-typed JSON: it only looks at brackets, strings and commas.

/** The path to the value (or key) at `offset`, e.g. ['primary', 'homing', 'turnRate'] or ['effects', 0, 'kind']. */
export function jsonPathAt(text: string, offset: number): (string | number)[] {
  type Frame = { arr: boolean; key: string | null; index: number };
  const stack: Frame[] = [];
  let i = 0;
  /** Read the string starting at the quote at i; returns its value and the index after it. */
  const readString = (from: number): [string, number] => {
    let j = from + 1, out = '';
    while (j < text.length && text[j] !== '"') {
      if (text[j] === '\\') { out += text[j + 1] ?? ''; j += 2; } else out += text[j++];
    }
    return [out, j + 1];
  };
  /** Is the next non-space character a colon (so the string just read was a key)? */
  const colonAfter = (j: number) => { while (/\s/.test(text[j] ?? '')) j++; return text[j] === ':'; };

  while (i < text.length && i < offset) {
    const c = text[i];
    const top = stack[stack.length - 1];
    if (c === '"') {
      const [str, end] = readString(i);
      if (top && !top.arr && colonAfter(end)) top.key = str;
      if (end > offset) break; // the cursor is inside this string
      i = end;
      continue;
    }
    if (c === '{' || c === '[') stack.push({ arr: c === '[', key: null, index: 0 });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && top) { if (top.arr) top.index++; else top.key = null; }
    i++;
  }
  const path: (string | number)[] = [];
  for (const f of stack) {
    if (f.arr) path.push(f.index);
    else if (f.key !== null) path.push(f.key);
    else break;
  }
  return path;
}
