// In-browser config editor: players change any config file as JSON, and the
// changes are saved in this browser as tweaks (see tweaks.ts) that apply on
// top of the files the server sends. This is the page's side of it: the text box
// with its marks, the buttons and the keys. What is edited, checked and saved is in config-edits.ts.

import { ConfigEdits, SHIP_LIST, type ConfigEditsOptions, type EditsView, type ListedFile, type Said } from './config-edits.ts';
import { diffLines, diffHunks, revertHunk, type Hunk } from './linediff.ts';
import type { Json } from './types.ts';

/** An element the editor built itself, so it is always there. */
const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

type MarkKind = 'tweak' | 'unsaved' | 'gone';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c]);

/** How many values a merge patch changes (each leaf counts once). */
function countChanges(patch: Json): number {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return 1;
  return Object.values(patch).reduce((n: number, v) => n + countChanges(v), 0);
}

/** Keys that do nothing on their own, such as those a screen reader's shortcuts start with. */
const MODIFIERS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'];

export interface ConfigEditorOptions extends Omit<ConfigEditsOptions, 'view' | 'reload'> {
  /** The #tweaks overlay. */
  root: HTMLElement;
  onClose?: () => void;
}

/** Load the page afresh, with the saved tweaks on and no invite to join. */
function reload(): void {
  const url = new URL(location.href);
  url.searchParams.delete('notweaks');
  url.searchParams.delete('join');
  location.assign(url.href);
}

export class ConfigEditor implements EditsView {
  root: HTMLElement;
  edits: ConfigEdits;
  onClose?: () => void;
  text!: HTMLTextAreaElement;
  hunks: Hunk[] = [];
  /** Tab was pressed outside the text box last, so if the box has the focus, it came by Tab: another Tab moves on. */
  tabbing = false;
  marksQueued = false;
  lineCount = 0;

  constructor({ root, onClose, ...options }: ConfigEditorOptions) {
    this.root = root;
    this.onClose = onClose;
    this.edits = new ConfigEdits({ ...options, view: this, reload });
    this.build();
  }

  get isOpen(): boolean { return !this.root.hidden; }

  /** Tweaks are being saved: what the game plays with may be about to change, even if the editor has closed. */
  get saving(): boolean { return this.edits.saving; }

  build(): void {
    const r = this.root;
    r.innerHTML = `
      <div class="panel">
        <header>
          <h1>Config tweaks</h1>
          <p class="sub">Change anything, then <b class="save-name">Save &amp; reload</b>. Tweaks are saved in this browser only and apply on top of the game's own <code>config/</code> files.</p>
        </header>
        <div class="body">
          <nav class="files"></nav>
          <section class="file">
            <div class="bar">
              <span class="path"></span>
              <span class="grow"></span>
              <button class="btn-default" title="Put this file back the way the game ships it">Restore default</button>
            </div>
            <div class="code">
              <div class="gutter"><div class="lines"></div></div>
              <div class="area"><div class="hl" aria-hidden="true"></div><textarea spellcheck="false" autocomplete="off" wrap="off"></textarea></div>
              <div class="ruler" title="Changes in this file: click to jump"><div class="view"></div><div class="marks"></div></div>
            </div>
            <p class="help" aria-live="polite"><b class="field"></b> <span class="doc">Put the cursor on a field to see what it does.</span></p>
            <p class="legend"><span class="key tweak"></span> changed from the default <span class="key unsaved"></span> not saved yet <span class="key gone"></span> removed here (hover the gutter for the default)</p>
            <div class="newship">
              <label>Copy this ship as a new one, id <input class="new-id" placeholder="my_ship" spellcheck="false" autocomplete="off"></label>
              <button class="btn-copy">Copy ship</button>
            </div>
            <details class="mine"><summary>Your saved changes to this file</summary><pre></pre></details>
            <p class="status" role="status"></p>
            <button class="btn-anyway" hidden>Save anyway</button>
          </section>
        </div>
        <div class="tip" hidden></div>
        <footer>
          <button class="btn-save big"><span class="save-name">Save &amp; reload</span> <small>(Ctrl+S)</small></button>
          <button class="btn-close">Close <small>(Esc)</small></button>
          <span class="grow"></span>
          <button class="btn-export" title="Download your saved tweaks to share or keep">Export tweaks</button>
          <button class="btn-import" title="Replace your tweaks with an exported file">Import tweaks</button>
          <input class="import-file" type="file" accept=".json,application/json" hidden>
          <button class="btn-reset danger">Reset all tweaks</button>
        </footer>
      </div>`;
    this.text = $<HTMLTextAreaElement>(r, 'textarea');
    // The game listens for keys on window: typing here must not fly ships or drive the picker.
    for (const type of ['keydown', 'keyup']) r.addEventListener(type, (e) => e.stopPropagation());
    r.addEventListener('keydown', (e) => this.onKey(e));
    this.text.addEventListener('input', () => { this.edits.edit(this.text.value); this.scheduleMarks(); });
    this.text.addEventListener('scroll', () => this.syncScroll());
    r.addEventListener('pointerdown', () => { this.tabbing = false; });
    // Explain the field under the cursor (src/config-docs.ts).
    for (const type of ['click', 'keyup', 'input', 'focus']) this.text.addEventListener(type, () => this.showHelp());
    this.setupTips();
    $(r, '.ruler').addEventListener('click', (e) => this.rulerClick(e));
    $(r, '.gutter').addEventListener('click', (e) => {
      const undo = (e.target as Element).closest<HTMLElement>('[data-hunk]');
      if (undo) this.restoreHunk(Number(undo.dataset.hunk));
    });
    $(r, '.btn-save').addEventListener('click', () => this.edits.save());
    $(r, '.btn-anyway').addEventListener('click', () => this.edits.save(this.edits.doubts));
    $(r, '.btn-close').addEventListener('click', () => this.close());
    const say = ({ message }: Error) => this.edits.status(message, true); // (a file they need didn't load)
    $(r, '.btn-default').addEventListener('click', () => this.edits.restoreDefault().catch(say));
    $(r, '.btn-copy').addEventListener('click', () => this.copyShip().catch(say));
    $(r, '.btn-export').addEventListener('click', () => this.exportFile());
    $(r, '.btn-import').addEventListener('click', () => $(r, '.import-file').click());
    $(r, '.import-file').addEventListener('change', (e) => this.importFile(e.target as HTMLInputElement));
    $(r, '.btn-reset').addEventListener('click', (e) => this.resetAll(e.currentTarget as HTMLButtonElement));
  }

  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.edits.save(); }
    else if (e.key === 'Tab' && (e.shiftKey || e.target !== this.text)) this.tabbing = true; // (the browser moves the focus)
    else if (e.key === 'Tab') {
      // Tab types an indent, but not for someone on their way through with the keyboard, who has done nothing here yet.
      if (this.tabbing) return;
      e.preventDefault();
      // (Read-only while a file loads, but that doesn't stop an edit made from code.)
      if (this.text.readOnly) return;
      this.text.setRangeText('  ', this.text.selectionStart, this.text.selectionEnd, 'end');
      this.text.dispatchEvent(new Event('input'));
    } else if (!MODIFIERS.includes(e.key)) this.tabbing = false;
  }

  async open(): Promise<void> {
    this.root.hidden = false;
    for (const el of this.root.querySelectorAll('.save-name')) el.textContent = this.edits.saveName;
    await this.edits.open();
  }

  close(): void {
    this.root.hidden = true;
    this.onClose?.();
  }

  showFiles(files: ListedFile[]): void {
    const nav = $(this.root, '.files'), { saved, current, drafts } = this.edits;
    const focused = nav.contains(document.activeElement);
    nav.innerHTML = '';
    files.forEach(({ path, label, ship, unlisted }, i) => {
      if (ship && !files[i - 1].ship) nav.insertAdjacentHTML('beforeend', '<h3>Ships</h3>');
      const b = document.createElement('button');
      b.textContent = label;
      const n = path in saved ? countChanges(saved[path]) : 0;
      if (n) b.insertAdjacentHTML('beforeend', ` <span class="count" title="${n} tweaked value${n === 1 ? '' : 's'}">${n}</span>`);
      b.title = path + (unlisted ? ' (not in the ship list)' : '') + (n ? ` (${n} tweaked value${n === 1 ? '' : 's'})` : '');
      b.classList.toggle('sel', path === current);
      b.classList.toggle('tweaked', path in saved);
      b.classList.toggle('draft', drafts.has(path));
      b.classList.toggle('unlisted', !!unlisted);
      b.addEventListener('click', () => this.edits.select(path));
      nav.appendChild(b);
    });
    // The button that was clicked is gone, and with nothing in the editor focused its keys (Ctrl+S, Esc) wouldn't work.
    if (focused) nav.querySelector<HTMLElement>('.sel')?.focus({ preventScroll: true });
  }

  showLoading(): void { this.text.readOnly = this.edits.loading; }

  showFile(): void {
    const { edits } = this, path = edits.shown!, { text } = edits;
    const was = $(this.root, '.path');
    // The same text again (saved while it is being edited): stay where it was scrolled to.
    if (was.textContent !== path || this.text.value !== text) {
      this.text.value = text;
      this.text.scrollTop = 0;
    }
    if (was.textContent !== path) $(this.root, '.file').scrollTop = 0;
    was.textContent = path;
    this.text.setAttribute('aria-label', `Text of ${path}`);
    $(this.root, '.newship').hidden = !path.startsWith('config/ships/') || path === SHIP_LIST;
    this.renderMarks();
    this.showHelp();
    $(this.root, '.btn-default').textContent = edits.defaultText ? 'Restore default' : 'Delete ship';
    const mine = edits.saved[path];
    $(this.root, '.mine').hidden = mine === undefined;
    $(this.root, '.mine pre').textContent = mine === undefined ? '' : JSON.stringify(mine, null, 2);
  }

  /** Show what the field under the cursor is for. */
  showHelp(): void {
    if (!this.edits.current) return;
    const help = this.edits.helpAt(this.text.selectionStart);
    $(this.root, '.help .field').textContent = help ? help.field : '';
    $(this.root, '.help .doc').textContent = help ? help.doc : 'Put the cursor on a field to see what it does.';
  }

  showStatus({ text, isError, offer }: Said): void {
    const el = $(this.root, '.status');
    el.textContent = text;
    el.classList.toggle('error', isError);
    if (isError) el.scrollIntoView({ block: 'nearest' }); // (In a short window the column scrolls: styles.css. Good news is no reason to move the text away.)
    // Save anyway goes with the message that offers it. If it has the focus, that must stay in the editor, or its keys (Ctrl+S) wouldn't work.
    const anyway = $(this.root, '.btn-anyway');
    if (document.activeElement === anyway) $(this.root, '.btn-save').focus({ preventScroll: true });
    anyway.hidden = !offer;
    if (offer) anyway.scrollIntoView({ block: 'nearest' });
  }

  async copyShip(): Promise<void> {
    const id = $<HTMLInputElement>(this.root, '.new-id');
    if (await this.edits.copyShip(id.value.trim())) id.value = '';
  }

  scheduleMarks(): void {
    if (this.marksQueued) return;
    this.marksQueued = true;
    requestAnimationFrame(() => { this.marksQueued = false; this.renderMarks(); });
  }

  /**
   * Gutter markers and line tints: yellow where the text differs from the game's default file,
   * blue where it differs from what's saved, a red notch where default lines were removed.
   */
  renderMarks(): void {
    const text = this.text.value;
    const lines = text.split('\n');
    const vsDefault = diffLines(this.edits.defaultText, text);
    const vsSaved = diffLines(this.edits.savedText, text);
    const gutter: string[] = [];
    const hl: string[] = [];
    const marks: { kind: MarkKind; line: number }[] = [];
    // Each separate change can be put back on its own (not for files the game doesn't ship).
    this.hunks = this.edits.defaultText ? diffHunks(vsDefault) : [];
    const hunkAt = new Map<number, number>();
    this.hunks.forEach((h, k) => {
      for (let i = h.start; i < Math.max(h.end, h.start + 1); i++) hunkAt.set(Math.min(i, lines.length - 1), k);
    });
    lines.forEach((line, i) => {
      const cls: string[] = [];
      let tip = '';
      if (vsSaved.changed.has(i) || vsSaved.removed.has(i)) cls.push('unsaved');
      const k = hunkAt.get(i);
      const old = k === undefined ? [] : this.hunks[k].old.filter((l) => l.trim());
      if (vsDefault.changed.has(i)) {
        cls.push('tweak');
        tip = !this.edits.defaultText ? 'Not in the game\'s files (new)' : old.length ? `Default:\n${old.join('\n')}` : 'Added (not in the default)';
      }
      if (vsDefault.removed.has(i)) {
        cls.push('gone');
        if (!tip) tip = `Removed from the default above this line:\n${old.join('\n')}`;
      }
      if (k !== undefined) tip += '\n\nClick ↺ to restore the default.';
      const undo = k === undefined ? '' : `<span class="undo" data-hunk="${k}">↺</span>`;
      gutter.push(`<div class="${cls.join(' ')}"${tip ? ` data-tip="${escHtml(tip)}"` : ''}>${undo}${i + 1}</div>`);
      hl.push(`<div class="${cls.join(' ')}"></div>`);
      for (const kind of ['tweak', 'unsaved', 'gone'] as const) if (cls.includes(kind)) marks.push({ kind, line: i });
    });
    $(this.root, '.gutter .lines').innerHTML = gutter.join('');
    $(this.root, '.hl').innerHTML = hl.join('');
    this.renderRuler(marks, lines.length);
    this.syncScroll();
  }

  /** Put one change back to the game's default, as an edit the player can undo (Ctrl/Cmd+Z) or save. */
  restoreHunk(k: number): void {
    const h = this.hunks?.[k];
    const t = this.text;
    if (!h || t.readOnly) return;
    const before = t.value;
    const after = revertHunk(before, h);
    // Replace only the part that differs, through the editing commands so undo works.
    let a = 0;
    while (a < before.length && a < after.length && before[a] === after[a]) a++;
    let b = 0;
    while (b < before.length - a && b < after.length - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
    const scroll = t.scrollTop;
    t.focus({ preventScroll: true });
    t.setSelectionRange(a, before.length - b);
    const insert = after.slice(a, after.length - b);
    const ok = insert ? document.execCommand('insertText', false, insert) : document.execCommand('delete');
    if (!ok || t.value !== after) { t.value = after; t.dispatchEvent(new Event('input')); }
    t.scrollTop = scroll;
    $(this.root, '.tip').hidden = true;
    this.edits.status(`Line ${h.start + 1} is back to the default. ${this.edits.saveName} to keep it.`);
  }

  /** Overview ruler down the right edge: one lane each for tweaked, unsaved and removed lines. */
  renderRuler(marks: { kind: MarkKind; line: number }[], total: number): void {
    this.lineCount = total;
    // Merge neighbouring lines of the same kind into one block.
    const runs: { kind: MarkKind; start: number; end: number }[] = [];
    for (const m of marks) {
      const last = runs.findLast((r) => r.kind === m.kind);
      if (last && last.end === m.line - 1) last.end = m.line;
      else runs.push({ kind: m.kind, start: m.line, end: m.line });
    }
    const label = { tweak: 'Changed from the default', unsaved: 'Not saved yet', gone: 'Removed from the default' };
    $(this.root, '.ruler .marks').innerHTML = runs.map((r) => {
      const top = (r.start / total) * 100, h = ((r.end - r.start + 1) / total) * 100;
      return `<div class="${r.kind}" data-line="${r.start}" style="top:${top}%;height:${h}%" title="${label[r.kind]}: line ${r.start + 1}${r.end > r.start ? `-${r.end + 1}` : ''}"></div>`;
    }).join('');
  }

  rulerClick(e: MouseEvent): void {
    const mark = (e.target as Element).closest<HTMLElement>('[data-line]');
    const box = $(this.root, '.ruler').getBoundingClientRect();
    const line = mark ? Number(mark.dataset.line) : Math.floor(((e.clientY - box.top) / box.height) * this.lineCount);
    this.goToLine(line);
  }

  goToLine(line: number): void {
    const t = this.text;
    const lh = parseFloat(getComputedStyle(t).lineHeight);
    t.scrollTop = Math.max(0, line * lh - t.clientHeight / 3);
    const at = t.value.split('\n').slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    t.focus({ preventScroll: true });
    t.setSelectionRange(at, at);
    this.syncScroll();
  }

  syncScroll(): void {
    const t = this.text;
    const y = `translateY(${-t.scrollTop}px)`;
    $(this.root, '.gutter .lines').style.transform = y;
    $(this.root, '.hl').style.transform = y;
    // Shade the part of the ruler that's on screen.
    const view = $(this.root, '.ruler .view');
    const h = t.scrollHeight || 1;
    view.style.top = `${(t.scrollTop / h) * 100}%`;
    view.style.height = `${(t.clientHeight / h) * 100}%`;
  }

  /** Gutter tooltips with the default value, quicker than the browser's own (200 ms). */
  setupTips(): void {
    const tip = $(this.root, '.tip');
    const gutter = $(this.root, '.gutter');
    let timer = 0, over: HTMLElement | null = null;
    gutter.addEventListener('mouseover', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-tip]');
      if (el === over) return;
      over = el;
      clearTimeout(timer);
      tip.hidden = true;
      if (!el) return;
      timer = window.setTimeout(() => {
        tip.textContent = el.dataset.tip ?? '';
        const r = el.getBoundingClientRect(), box = $(this.root, '.panel').getBoundingClientRect();
        tip.style.left = `${r.left - box.left + 4}px`;
        tip.style.top = `${r.bottom - box.top + 2}px`;
        tip.hidden = false;
      }, 200);
    });
    gutter.addEventListener('mouseleave', () => { over = null; clearTimeout(timer); tip.hidden = true; });
    this.text.addEventListener('scroll', () => { tip.hidden = true; });
  }

  exportFile(): void {
    const text = this.edits.export();
    if (text === null) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'kirby-melee-tweaks.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  importFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.edits.import(file);
  }

  resetAll(btn: HTMLButtonElement): void {
    // Two clicks instead of a confirm() dialog.
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed');
      btn.textContent = 'Click again to reset everything';
      setTimeout(() => { btn.classList.remove('armed'); btn.textContent = 'Reset all tweaks'; }, 4000);
      return;
    }
    this.edits.reset();
  }
}
