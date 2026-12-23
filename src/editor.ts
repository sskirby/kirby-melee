// In-browser config editor: players change any config file as JSON, and the
// changes are saved in this browser as tweaks (see tweaks.ts) that apply on
// top of the files the server sends. Saving reloads the page so the whole game
// restarts from the tweaked config, unless that would interrupt something (see
// `use`), such as an online host's connection: then the game applies the tweaks
// in place, and an online host sends them on.

import { fromTweaks, loadConfig } from './config.ts';
import { describeProblems, problemText, type Problem } from './schema.ts';
import { TweakStore, applyTweak, tweakedReadJson, tweakFor, findNull, exportTweaks, parseTweaks } from './tweaks.ts';
import { diffLines, diffHunks, revertHunk, type Hunk } from './linediff.ts';
import { jsonPathAt } from './jsonpath.ts';
import { fieldHelp } from './config-docs.ts';
import type { Json, ReadJson, ShipConfig, TweakFiles } from './types.ts';

/** An element the editor built itself, so it is always there. */
const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

type MarkKind = 'tweak' | 'unsaved' | 'gone';

const FIXED_FILES: [path: string, label: string][] = [
  ['config/game.json', 'Game rules'],
  ['config/controls.json', 'Controls'],
  ['config/sound.json', 'Sound'],
  ['config/net.json', 'Online play'],
  ['config/teams.json', 'Team battles'],
  ['config/gauntlet.json', 'Gauntlet'],
  ['config/ships/index.json', 'Ship list'],
];
const INDEX = 'config/ships/index.json';
const shipPath = (id: string) => `config/ships/${id}.json`;
const pretty = (value: Json) => (value === null || value === undefined ? '' : `${JSON.stringify(value, null, 2)}\n`);
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c]);

/** The ships of a ship list's text. None if it is broken. */
function shipsIn(text: string | undefined): string[] {
  try {
    const ships = JSON.parse(text || 'null')?.ships;
    return Array.isArray(ships) ? ships : [];
  } catch { return []; }
}

/** How many values a merge patch changes (each leaf counts once). */
function countChanges(patch: Json): number {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return 1;
  return Object.values(patch).reduce((n: number, v) => n + countChanges(v), 0);
}

/** The most mistakes to list under the text box. */
const MOST_PROBLEMS_LISTED = 8;

/** Keys that do nothing on their own, such as those a screen reader's shortcuts start with. */
const MODIFIERS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'];

/** The game can be played with these drafts, but something in them is not right: the player decides. */
class Doubts extends Error {
  readonly problems: Problem[];
  /** What the player has let through already (problemText). */
  readonly accepted: string[];
  constructor(problems: Problem[], accepted: string[]) { super(describeProblems(problems)); this.problems = problems; this.accepted = accepted; }
}

export interface ConfigEditorOptions {
  /** The #tweaks overlay. */
  root: HTMLElement;
  /** Reads the server's untweaked files. */
  readJson: ReadJson;
  /** The loaded ships (for names in the file list). */
  ships: Pick<ShipConfig, 'id' | 'name'>[];
  /** Play with these tweaks without reloading the page. Returns what happened, for the editor to say. */
  apply: (files: TweakFiles) => Promise<string>;
  /** Whether reloading the page now would interrupt nothing (a match, or playing online). */
  mayReload: () => boolean;
  onClose?: () => void;
  /** A save was refused or could not be loaded, for this reason. */
  onFailed?: (reason: string) => void;
  /** No save is under way any more: its tweaks apply now, or could not be used. */
  onSettled?: () => void;
  store?: TweakStore;
  reload?: (url: string) => void;
}

export class ConfigEditor {
  root: HTMLElement;
  readJson: ReadJson;
  ships: Pick<ShipConfig, 'id' | 'name'>[];
  onClose?: () => void;
  onFailed?: (reason: string) => void;
  onSettled?: () => void;
  store: TweakStore;
  reload: (url: string) => void;
  apply: (files: TweakFiles) => Promise<string>;
  mayReload: () => boolean;
  /** Opened while hosting online: saved tweaks are applied without reloading, which would drop the connection. */
  live = false;
  /** Saves (or imports, or resets) still being checked or applied. They go on when the editor closes. */
  savesUnderWay = 0;
  /** Settles once the latest of them is done: they run one after another, so the last one made is the one that stays. */
  lastSave: Promise<void> = Promise.resolve();
  /** Path -> server file (or null if the server has none). */
  base = new Map<string, Json>();
  /** Path -> unsaved text. */
  drafts = new Map<string, string>();
  /** The ships the drafted ship list has had to choose from: any other that turns up saved is another tab's. */
  listSeen: string[] = [];
  /** The file being edited. */
  current: string | null = null;
  /** The saved tweaks, as of the last open(). */
  saved: TweakFiles = {};
  text!: HTMLTextAreaElement;
  defaultText?: string;
  savedText?: string;
  hunks: Hunk[] = [];
  /** The mistakes that Save anyway accepts (problemText): those it was offered for, and those it accepted before. */
  doubts: string[] = [];
  /** Tab was pressed outside the text box last, so if the box has the focus, it came by Tab: another Tab moves on. */
  tabbing = false;
  marksQueued = false;
  lineCount = 0;

  constructor({ root, readJson, ships, apply, mayReload, onClose, onFailed, onSettled, store = new TweakStore(), reload = (url) => location.assign(url) }: ConfigEditorOptions) {
    this.root = root;
    this.readJson = readJson;
    this.ships = ships;
    this.apply = apply;
    this.mayReload = mayReload;
    this.onClose = onClose;
    this.onFailed = onFailed;
    this.onSettled = onSettled;
    this.store = store;
    this.reload = reload;
    this.build();
  }

  get isOpen(): boolean { return !this.root.hidden; }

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
    this.text.addEventListener('input', () => { if (this.current === INDEX) this.startList(this.savedText); this.drafts.set(this.current!, this.text.value); this.status(''); this.renderFiles(); this.scheduleMarks(); });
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
    $(r, '.btn-save').addEventListener('click', () => this.save());
    $(r, '.btn-anyway').addEventListener('click', () => this.save(this.doubts));
    $(r, '.btn-close').addEventListener('click', () => this.close());
    const say = ({ message }: Error) => this.status(message, true); // (a file they need didn't load)
    $(r, '.btn-default').addEventListener('click', () => this.restoreDefault().catch(say));
    $(r, '.btn-copy').addEventListener('click', () => this.copyShip().catch(say));
    $(r, '.btn-export').addEventListener('click', () => this.exportFile());
    $(r, '.btn-import').addEventListener('click', () => $(r, '.import-file').click());
    $(r, '.import-file').addEventListener('change', (e) => this.importFile(e.target as HTMLInputElement));
    $(r, '.btn-reset').addEventListener('click', (e) => this.resetAll(e.currentTarget as HTMLButtonElement));
  }

  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.save(); }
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

  /** What the save button is called: online, saving applies the tweaks without reloading. */
  get saveName(): string { return this.live ? 'Save & apply' : 'Save & reload'; }

  async open(path: string = this.current ?? FIXED_FILES[0][0]): Promise<void> {
    this.root.hidden = false;
    for (const el of this.root.querySelectorAll('.save-name')) el.textContent = this.saveName;
    this.saved = this.store.load();
    await this.select(path);
  }

  close(): void {
    this.root.hidden = true;
    this.onClose?.();
  }

  /** Files to list: the fixed ones, then every ship in the (draft, saved or shipped) ship list. */
  async fileList(): Promise<[path: string, label: string, unlisted?: boolean][]> {
    const ids: string[] = [];
    try { ids.push(...JSON.parse(this.drafts.get(INDEX) ?? 'null').ships); } catch { /* bad draft: fall back */ }
    if (!ids.length) ids.push(...((await this.effective(INDEX).catch(() => null))?.ships ?? []));
    const names = new Map(this.ships.map((s) => [s.id, s.name]));
    // Ship files that are tweaked or drafted but not listed still show, so they can be fixed or removed.
    const extra = [...new Set([...Object.keys(this.saved), ...this.drafts.keys()])]
      .filter((p) => p.startsWith('config/ships/') && p !== INDEX).map((p) => p.slice(13, -5));
    return [
      ...FIXED_FILES,
      ...[...new Set([...ids, ...extra])].map((id): [string, string, boolean] => [shipPath(id), names.get(id) ?? id, !ids.includes(id)]),
    ];
  }

  async renderFiles(): Promise<void> {
    const nav = $(this.root, '.files');
    const list = await this.fileList();
    const focused = nav.contains(document.activeElement);
    nav.innerHTML = '';
    list.forEach(([path, label, unlisted], i) => {
      if (i === FIXED_FILES.length) nav.insertAdjacentHTML('beforeend', '<h3>Ships</h3>');
      const b = document.createElement('button');
      b.textContent = label;
      const n = path in this.saved ? countChanges(this.saved[path]) : 0;
      if (n) b.insertAdjacentHTML('beforeend', ` <span class="count" title="${n} tweaked value${n === 1 ? '' : 's'}">${n}</span>`);
      b.title = path + (unlisted ? ' (not in the ship list)' : '') + (n ? ` (${n} tweaked value${n === 1 ? '' : 's'})` : '');
      b.classList.toggle('sel', path === this.current);
      b.classList.toggle('tweaked', path in this.saved);
      b.classList.toggle('draft', this.drafts.has(path));
      b.classList.toggle('unlisted', !!unlisted);
      b.addEventListener('click', () => this.select(path));
      nav.appendChild(b);
    });
    // The button that was clicked is gone, and with nothing in the editor focused its keys (Ctrl+S, Esc) wouldn't work.
    if (focused) nav.querySelector<HTMLElement>('.sel')?.focus({ preventScroll: true });
  }

  async serverFile(path: string): Promise<Json> {
    if (!this.base.has(path)) {
      let v = null;
      // Only a 404 says the game has no such file. Anything else may work next time, so don't remember it.
      try { v = await this.readJson(path); } catch (e) { if (!/\(404\)/.test((e as Error).message)) throw e; }
      this.base.set(path, v);
    }
    return structuredClone(this.base.get(path));
  }

  /** The file as the game loads it with the saved tweaks. */
  async effective(path: string, files: TweakFiles = this.saved): Promise<Json> {
    const base = await this.serverFile(path);
    if (!(path in files)) return base;
    return tweakedReadJson(async () => { if (base === null) throw new Error('missing'); return base; }, files)(path);
  }

  /** Show what the field under the cursor is for. */
  showHelp(): void {
    if (!this.current) return;
    const text = this.text.value;
    let value: Json;
    try { value = JSON.parse(text); } catch { value = this.base.get(this.current); } // half-typed: go by the server's file
    const help = fieldHelp(this.current, jsonPathAt(text, this.text.selectionStart), value);
    $(this.root, '.help .field').textContent = help ? help.field : '';
    $(this.root, '.help .doc').textContent = help ? help.doc : 'Put the cursor on a field to see what it does.';
  }

  async select(path: string): Promise<void> {
    this.current = path;
    // Nothing can be typed while the file loads: the box still shows the previous file,
    // and an edit now would be saved as this file's draft.
    this.text.readOnly = true;
    let base: Json, saved: string;
    try {
      base = await this.serverFile(path);
      saved = pretty(await this.effective(path));
    } catch (e) {
      if (this.current !== path) return;
      // Stay on the file in the box, if there is one.
      const shown = $(this.root, '.path').textContent;
      if (shown) { this.current = shown; this.text.readOnly = false; }
      this.status(`${(e as Error).message}. Pick the file again to retry.`, true);
      await this.renderFiles(); // (on the first load there is no list yet to pick from)
      return;
    }
    if (this.current !== path) return; // another file was picked while this one loaded
    // Switch everything over at once, so the markers never compare one file with another.
    const ship = path.startsWith('config/ships/') && path !== INDEX;
    const shown = $(this.root, '.path'), text = this.drafts.get(path) ?? saved;
    // The same text again (saved while it is being edited): stay where it was scrolled to.
    if (shown.textContent !== path || this.text.value !== text) {
      this.text.value = text;
      this.text.scrollTop = 0;
    }
    if (shown.textContent !== path) $(this.root, '.file').scrollTop = 0;
    shown.textContent = path;
    this.text.setAttribute('aria-label', `Text of ${path}`);
    $(this.root, '.newship').hidden = !ship;
    this.defaultText = pretty(base);
    this.savedText = saved;
    this.text.readOnly = false;
    this.renderMarks();
    this.showHelp();
    $(this.root, '.btn-default').textContent = base === null ? 'Delete ship' : 'Restore default';
    const mine = this.saved[path];
    $(this.root, '.mine').hidden = mine === undefined;
    $(this.root, '.mine pre').textContent = mine === undefined ? '' : JSON.stringify(mine, null, 2);
    this.status('');
    await this.renderFiles();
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
    const vsDefault = diffLines(this.defaultText ?? '', text);
    const vsSaved = diffLines(this.savedText ?? '', text);
    const gutter: string[] = [];
    const hl: string[] = [];
    const marks: { kind: MarkKind; line: number }[] = [];
    // Each separate change can be put back on its own (not for files the game doesn't ship).
    this.hunks = this.defaultText ? diffHunks(vsDefault) : [];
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
        tip = !this.defaultText ? 'Not in the game\'s files (new)' : old.length ? `Default:\n${old.join('\n')}` : 'Added (not in the default)';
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
    this.status(`Line ${h.start + 1} is back to the default. ${this.saveName} to keep it.`);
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

  status(text: string, isError = false): void {
    const el = $(this.root, '.status');
    el.textContent = text;
    el.classList.toggle('error', isError);
    if (isError) el.scrollIntoView({ block: 'nearest' }); // (In a short window the column scrolls: styles.css. Good news is no reason to move the text away.)
    // Save anyway goes with the message that offers it. If it has the focus, that must stay in the editor, or its keys (Ctrl+S) wouldn't work.
    const anyway = $(this.root, '.btn-anyway');
    if (document.activeElement === anyway) $(this.root, '.btn-save').focus({ preventScroll: true });
    anyway.hidden = true;
  }

  /** About to draft the ship list, which reads `from` as it was saved: note its ships, unless it is drafted already. */
  startList(from: string | undefined): void {
    if (!this.drafts.has(INDEX)) this.listSeen = shipsIn(from);
  }

  setDraft(path: string, value: Json): void {
    if (path === INDEX) this.startList(pretty(this.savedList(this.saved)));
    this.drafts.set(path, value === null ? '' : `${JSON.stringify(value, null, 2)}\n`);
  }

  async restoreDefault(): Promise<void> {
    const path = this.current!;
    const base = await this.serverFile(path);
    if (base === null) {
      // A ship that only exists as a tweak: remove it and take it off the ship list.
      const index = await this.shipList(); // before anything changes
      if (!index) return;
      this.setDraft(path, null);
      index.ships = index.ships.filter((id: string) => shipPath(id) !== path);
      this.setDraft(INDEX, index);
      await this.select(INDEX);
      this.status(`Ship removed. ${this.saveName} to keep it that way.`);
      return;
    }
    this.setDraft(path, base);
    await this.select(path);
    this.status(`Back to the default. ${this.saveName} to keep it.`);
  }

  /** The current draft of a file, parsed, or its effective value. */
  async draftValue(path: string): Promise<Json> {
    const draft = this.drafts.get(path);
    if (draft !== undefined) return draft.trim() ? JSON.parse(draft) : null;
    return this.effective(path);
  }

  /** The ship list as drafted or saved, to add a ship to or take one off. Null if it is broken, which the status then says. */
  async shipList(): Promise<Json> {
    let wrong = 'it has no "ships" list';
    try {
      const index = await this.draftValue(INDEX);
      if (Array.isArray(index?.ships)) return index;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      wrong = e.message;
    }
    this.status(`Fix the ship list first: ${wrong}.`, true);
    return null;
  }

  /** The ship list as these tweaks save it. */
  savedList(files: TweakFiles): { ships?: string[] } {
    const base = this.base.get(INDEX);
    return INDEX in files ? applyTweak(INDEX, base, files[INDEX]) : { ships: base?.ships };
  }

  /**
   * A drafted ship list is saved whole. So that it doesn't drop ships another tab has saved meanwhile, these
   * drafts with those added, given the tweaks `now` in the browser. Only what is saved gets them, not the draft:
   * the other tab may yet remove them again.
   */
  withNewShips(now: TweakFiles, drafts: Map<string, string>): Map<string, string> {
    const text = drafts.get(INDEX);
    const ships = shipsIn(text);
    const added = (this.savedList(now).ships ?? []).filter((id) => !this.listSeen.includes(id) && !ships.includes(id)
      && drafts.get(shipPath(id)) !== ''); // (not one deleted here)
    if (!text || !ships.length || !added.length) return drafts;
    return new Map(drafts).set(INDEX, pretty({ ...JSON.parse(text), ships: [...ships, ...added] }));
  }

  async copyShip(): Promise<void> {
    const id = $<HTMLInputElement>(this.root, '.new-id').value.trim();
    if (!/^[a-z0-9_-]+$/i.test(id)) { this.status('Give the new ship an id made of letters, digits, _ or -.', true); return; }
    let ship: Json;
    try {
      ship = JSON.parse(this.text.value);
    } catch (e) { this.status(`Fix this file first: ${(e as Error).message}`, true); return; }
    const index = await this.shipList();
    if (!index) return;
    // A ship of the player's own may be missing from the list, or saved by another tab. (One just deleted has an empty draft.)
    const draft = this.drafts.get(shipPath(id)), own = draft === undefined ? shipPath(id) in this.store.load() : !!draft.trim();
    if (own || index.ships.includes(id) || (await this.serverFile(shipPath(id))) !== null) { this.status(`There is already a ship called "${id}".`, true); return; }
    ship.id = id;
    ship.name = `${ship.name ?? id} II`;
    this.setDraft(shipPath(id), ship);
    index.ships = [...index.ships, id];
    this.setDraft(INDEX, index);
    $<HTMLInputElement>(this.root, '.new-id').value = '';
    await this.select(shipPath(id));
    this.status(`New ship "${id}" added to the ship list. Change it, then ${this.saveName}.`);
  }

  /** These saved tweaks plus these drafts, checked the way the game will load them. Throws a readable error, but not for the mistakes `accepted`. */
  async candidate(saved: TweakFiles, drafts: Map<string, string>, accepted: string[]): Promise<TweakFiles> {
    const files = structuredClone(saved);
    for (const [path, text] of drafts) {
      let value: Json = null;
      if (text.trim()) {
        try { value = JSON.parse(text); } catch (e) { await this.select(path); throw new Error(`${path} is not valid JSON: ${(e as Error).message}`); }
        const nul = findNull(value);
        if (nul) { await this.select(path); throw new Error(`${path}: null values can't be saved (at ${nul}). Remove the field instead.`); }
      }
      const base = await this.serverFile(path);
      if (value === null && base !== null) { await this.select(path); throw new Error(`${path} can't be empty. Use Restore default instead.`); }
      const patch = value === null ? undefined : base === null ? value : tweakFor(path, base, value);
      if (patch === undefined) delete files[path];
      else files[path] = patch;
    }
    // What the game can live with is asked about, but only in the files being saved: not for a tweak saved long ago.
    const doubts = (await this.check(files)).filter((p) => !accepted.includes(problemText(p)) && [...drafts.keys()].some((path) => p.where.startsWith(`${path}:`)));
    if (doubts.length) throw new Doubts(doubts, accepted);
    return files;
  }

  /** Throws a readable error if the game can't be played with these tweaks. Returns whatever else is wrong with them (but not with the game's own files). */
  async check(files: TweakFiles): Promise<Problem[]> {
    let harmless: Problem[] = [];
    try {
      await loadConfig(tweakedReadJson(this.readJson, files), (problems) => { harmless = problems; });
    } catch (e) {
      throw new Error(`The game couldn't load this config: ${(e as Error).message}`);
    }
    return fromTweaks(harmless, this.readJson);
  }

  /** Tweaks are being saved: what the game plays with may be about to change, even if the editor has closed. */
  get saving(): boolean { return this.savesUnderWay > 0; }

  failed(e: Error): void {
    this.status(e.message, true);
    if (e instanceof Doubts) {
      this.status(`Not saved yet. This would have no effect, or not the one you want:\n${describeProblems(e.problems, MOST_PROBLEMS_LISTED)}`, true);
      this.doubts = [...e.accepted, ...e.problems.map(problemText)];
      $(this.root, '.btn-anyway').hidden = false;
      $(this.root, '.btn-anyway').scrollIntoView({ block: 'nearest' });
    }
    this.onFailed?.(e.message);
  }

  /** Do this save once the ones before it are done. */
  async whileSaving(work: () => Promise<void>): Promise<void> {
    this.savesUnderWay++;
    const mine = this.lastSave.then(work);
    this.lastSave = mine.catch(() => {});
    try {
      await mine;
    } finally {
      this.savesUnderWay--;
      if (!this.saving) this.onSettled?.();
    }
  }

  /** Save the drafts as they are now: what is typed while this one is under way stays a draft. `accepted`: mistakes to save all the same. */
  save(accepted: string[] = []): void {
    const drafts = new Map(this.drafts), live = this.live;
    void this.whileSaving(() => this.saveDrafts(drafts, live, accepted));
  }

  /** These drafts are saved: they are drafts no more, except any edited since. */
  forget(drafts: Map<string, string>): void {
    for (const [path, text] of drafts) if (this.drafts.get(path) === text) this.drafts.delete(path);
  }

  /** The tweaks saved in this browser at this moment, to save others on top of. Throws if that would lose some. */
  stored(): TweakFiles {
    const files = this.store.load();
    if (this.store.newer) throw new Error('Your saved tweaks come from a newer version of the game, and this would overwrite them. To do without them, copy any edits you want to keep, then use Reset all tweaks.');
    return files;
  }

  async saveDrafts(drafts: Map<string, string>, live: boolean, accepted: string[]): Promise<void> {
    let files: TweakFiles;
    try {
      // On top of what is saved now, not when the editor opened: another tab may have saved some since.
      // Checking takes a while, so if another tab saves meanwhile, start again from that.
      for (let saved = this.stored(), now; ; saved = now) {
        files = await this.candidate(saved, this.withNewShips(saved, drafts), accepted);
        now = this.stored();
        if (JSON.stringify(now) === JSON.stringify(saved)) break;
      }
      this.store.save(files);
    } catch (e) {
      this.failed(e as Error);
      return;
    }
    // A list drafted on from this one has had its ships too: one taken off since stays off.
    this.listSeen = [...this.listSeen, ...shipsIn(drafts.get(INDEX))];
    this.forget(drafts);
    await this.use(files, 'Saved', live);
  }

  /**
   * Saved tweaks take effect: reload the page, or hand them to the game if a reload would lose something. That is
   * when they were saved while hosting (`live`) or the player has started playing since, when another save waits
   * for this one, and when something was edited meanwhile. `done` says what was done.
   */
  async use(files: TweakFiles, done: string, live: boolean): Promise<void> {
    this.saved = files;
    if (!live && this.mayReload() && this.savesUnderWay === 1 && !this.drafts.size) {
      this.status(`${done}. Reloading...`);
      this.restart();
      return;
    }
    try {
      const said = await this.apply(files);
      await this.select(this.current!); // the marks now show the saved file
      this.status(`${done}. ${said}`);
    } catch (e) {
      this.failed(e as Error);
    }
  }

  restart(): void {
    const url = new URL(location.href);
    url.searchParams.delete('notweaks');
    url.searchParams.delete('join');
    this.reload(url.href);
  }

  exportFile(): void {
    const files = this.store.load();
    if (this.store.newer) { this.status('Your saved tweaks come from a newer version of the game, so only that version can export them.', true); return; }
    if (!Object.keys(files).length) { this.status('You have no saved tweaks to export yet.', true); return; }
    const blob = new Blob([`${JSON.stringify(exportTweaks(files), null, 2)}\n`], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kirby-melee-tweaks.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    this.status(this.drafts.size ? 'Exported your saved tweaks (unsaved edits are not included).' : 'Exported your saved tweaks.');
  }

  importFile(input: HTMLInputElement): void {
    const file = input.files?.[0], drafts = new Map(this.drafts), live = this.live;
    input.value = '';
    if (file) void this.whileSaving(() => this.importTweaks(file, drafts, live));
  }

  /** Play with the tweaks in this file, in place of the saved ones and these drafts. */
  async importTweaks(file: File, drafts: Map<string, string>, live: boolean): Promise<void> {
    let files: TweakFiles;
    const notes: string[] = [];
    try {
      const parsed = parseTweaks(await file.text());
      files = parsed.files;
      if (parsed.warnings.length) notes.push(`These were made for an older config format: ${parsed.warnings.join(' ')}`);
      const harmless = await this.check(files);
      if (harmless.length) notes.push(`Something in them is not right: ${describeProblems(harmless)}`);
      this.stored(); // the saved ones are replaced, but not if they come from a newer version
      this.store.save(files);
    } catch (e) {
      this.failed(e as Error);
      return;
    }
    this.forget(drafts);
    if (notes.length) {
      // Show what an older export lost, or what has no effect, before reloading away from it.
      this.saved = files;
      await this.select(this.current!);
      this.status(`Imported. ${notes.join('\n')}\nPress ${this.saveName} to play with them.`, true);
      return;
    }
    await this.use(files, 'Imported', live);
  }

  resetAll(btn: HTMLButtonElement): void {
    // Two clicks instead of a confirm() dialog.
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed');
      btn.textContent = 'Click again to reset everything';
      setTimeout(() => { btn.classList.remove('armed'); btn.textContent = 'Reset all tweaks'; }, 4000);
      return;
    }
    const { live } = this;
    this.drafts.clear();
    this.store.clear(); // at once, whatever is still loading...
    void this.whileSaving(async () => {
      this.store.clear(); // ...and again, as an earlier save may have stored its tweaks meanwhile
      await this.use({}, 'All tweaks removed', live);
    });
  }
}
