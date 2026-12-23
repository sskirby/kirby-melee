// Finding the elements that index.html always has.

/** The one element matching `sel`; the page always has it (index.html). */
export function $<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`index.html has no ${sel}`);
  return el;
}
