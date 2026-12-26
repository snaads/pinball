// The tuning panel: five main feel knobs up front, practice feeds, view toggles, and
// every other number tucked away under Advanced. Changes apply instantly and are
// remembered in this browser.

import { defaultParams, LIGHT_GROUP, LIGHT_PRESETS, MAIN_GROUP, PARAM_DEFS } from '../physics/params.ts';
import type { ParamDef, Params } from '../physics/params.ts';
import type { TableDef } from '../physics/types.ts';
import { FEED_KEYS } from '../input/input.ts';

// v2: the physics changed, so tunings saved for v1 no longer mean the same thing.
const STORE = 'pinball.params.v2';

export function loadParams(): Params {
  const p = defaultParams();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Params>;
    // The flippers got flatter (27/52 instead of 30/55): move tunings still on the old
    // defaults to the new ones, keep anything deliberately changed.
    if (saved.flipRestAngle === 30 && saved.flipSweep === 55) {
      delete saved.flipRestAngle;
      delete saved.flipSweep;
    }
    // Board lights became the default look: light settings still on the old (Classic)
    // defaults move to the new ones.
    if (saved.lightOverhead === 1 && saved.lightFill === 1 && saved.lightLamps === 1 && saved.lightReach === 1) {
      delete saved.lightOverhead;
      delete saved.lightFill;
      delete saved.lightLamps;
      delete saved.lightReach;
    }
    // Board lights got brighter (more fill, a brightness setting): tunings still on the
    // old Board-lights values move to the new ones.
    if (saved.lightOverhead === 0 && saved.lightFill === 0.06 && saved.lightLamps === 2.6 && saved.lightReach === 1.7 && saved.brightness === undefined) {
      delete saved.lightOverhead;
      delete saved.lightFill;
      delete saved.lightLamps;
      delete saved.lightReach;
    }
    for (const d of PARAM_DEFS) {
      const v = saved[d.key];
      if (typeof v === 'number' && Number.isFinite(v)) p[d.key] = Math.min(d.max, Math.max(d.min, v));
    }
  } catch {
    /* fall back to defaults */
  }
  return p;
}

export function saveParams(p: Params): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(p));
  } catch {
    /* storage may be unavailable */
  }
}

export interface ViewFlags {
  slow: boolean;
  trail: boolean;
  debug: boolean;
  muted: boolean;
}

export interface PanelHooks {
  feed(name: string): void;
  newBall(): void;
  // Regenerate the board's art (generative boards only).
  reseed?(): void;
  flagsChanged(): void;
  openChanged(open: boolean): void;
}

export class Panel {
  private readonly inputs = new Map<keyof Params, { range: HTMLInputElement; out: HTMLElement }>();
  private readonly flagBoxes = new Map<keyof ViewFlags, HTMLInputElement>();

  private readonly el: HTMLElement;
  private readonly params: Params;
  private readonly flags: ViewFlags;
  private readonly hooks: PanelHooks;

  constructor(el: HTMLElement, params: Params, flags: ViewFlags, table: TableDef, hooks: PanelHooks) {
    this.el = el;
    this.params = params;
    this.flags = flags;
    this.hooks = hooks;
    el.innerHTML = '';
    el.append(this.header());

    const feel = this.section('Feel', true);
    for (const d of PARAM_DEFS.filter((x) => x.group === MAIN_GROUP)) feel.append(this.paramRow(d));
    feel.append(
      this.button('Reset to defaults', () => {
        Object.assign(params, defaultParams());
        saveParams(params);
        this.refresh();
      }, 'wide'),
    );

    const light = this.section('Light', true);
    const presets = document.createElement('div');
    presets.className = 'feeds';
    for (const pr of LIGHT_PRESETS) {
      presets.append(this.button(pr.name, () => {
        Object.assign(params, pr.v);
        saveParams(params);
        this.refresh();
      }));
    }
    light.append(presets);
    for (const d of PARAM_DEFS.filter((x) => x.group === LIGHT_GROUP)) light.append(this.paramRow(d));
    const lhint = document.createElement('p');
    lhint.textContent = 'L cycles the looks while you play.';
    light.append(lhint);

    const practice = this.section('Practice', true);
    const grid = document.createElement('div');
    grid.className = 'feeds';
    FEED_KEYS.forEach((k, i) => {
      const f = table.feeds[k];
      if (!f) return;
      grid.append(this.button(`${i + 1} · ${f.label}`, () => hooks.feed(k)));
    });
    // The board's own shots, with their letter keys.
    const shots = Object.entries(table.feeds).filter(([, f]) => f.key);
    if (shots.length) {
      const sg = document.createElement('div');
      sg.className = 'feeds';
      for (const [k, f] of shots) sg.append(this.button(`${f.key} · ${f.label}`, () => hooks.feed(k)));
      const h = document.createElement('h4');
      h.textContent = 'This board\'s shots';
      practice.append(grid, h, sg);
    } else practice.append(grid);
    practice.append(this.button('R · New ball in the plunger', () => hooks.newBall(), 'wide'));
    if (hooks.reseed) practice.append(this.button('U · New universe (regenerate the art)', () => hooks.reseed!(), 'wide'));

    const view = this.section('View', false);
    view.append(
      this.flag('slow', 'Slow motion (S)'),
      this.flag('trail', 'Ball trail (T)'),
      this.flag('debug', 'Collision shapes (G)'),
      this.flag('muted', 'Mute sound (M)'),
    );

    const adv = this.section('Advanced', false);
    const note = document.createElement('p');
    note.textContent = 'Every other number behind the feel. You should not need these often.';
    adv.append(note);
    const groups = [...new Set(PARAM_DEFS.filter((d) => d.group !== MAIN_GROUP && d.group !== LIGHT_GROUP).map((d) => d.group))];
    for (const g of groups) {
      const h = document.createElement('h4');
      h.textContent = g;
      adv.append(h);
      for (const d of PARAM_DEFS.filter((x) => x.group === g)) adv.append(this.paramRow(d));
    }
    adv.append(
      this.button('Copy settings', () => {
        void navigator.clipboard?.writeText(JSON.stringify(params, null, 2));
      }, 'wide'),
    );

    const help = this.section('Controls', false);
    help.innerHTML += `
      <p><b>Keyboard</b><br>
      Left flipper: Left Shift, Z or ←<br>
      Right flipper: Right Shift, / or →<br>
      Plunger: hold Space or ↓, release to shoot<br>
      Nudge: X (left), . (right), ↑ (up)<br>
      Pause: P · Panel: Tab · Practice: 1–9, and letters for this board's shots · Light looks: L</p>
      <p><b>Touch / mouse</b><br>
      Hold the left or right half for each flipper.<br>
      Drag down on the plunger lane, let go to shoot.<br>
      Flick at the top of the table to nudge.</p>
      <p><b>Gamepad</b><br>
      Bumpers or triggers: flippers · A or right stick down: plunger · D-pad: nudge</p>`;
  }

  private paramRow(d: ParamDef): HTMLElement {
    const params = this.params;
    const row = document.createElement('label');
    row.className = 'param';
    if (d.hint) row.title = d.hint;
    const name = document.createElement('span');
    name.textContent = d.label;
    const out = document.createElement('output');
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(d.min);
    range.max = String(d.max);
    range.step = String(d.step);
    range.value = String(params[d.key]);
    range.addEventListener('input', () => {
      params[d.key] = Number(range.value);
      out.textContent = fmt(params[d.key], d.step);
      row.classList.toggle('changed', params[d.key] !== d.def);
      saveParams(params);
    });
    out.textContent = fmt(params[d.key], d.step);
    row.classList.toggle('changed', params[d.key] !== d.def);
    const top = document.createElement('div');
    top.className = 'param-top';
    top.append(name, out);
    row.append(top, range);
    this.inputs.set(d.key, { range, out });
    return row;
  }

  refresh(): void {
    for (const d of PARAM_DEFS) {
      const i = this.inputs.get(d.key);
      if (!i) continue;
      i.range.value = String(this.params[d.key]);
      i.out.textContent = fmt(this.params[d.key], d.step);
      i.range.closest('.param')?.classList.toggle('changed', this.params[d.key] !== d.def);
    }
    for (const [k, box] of this.flagBoxes) box.checked = this.flags[k];
  }

  get isOpen(): boolean {
    return this.el.classList.contains('open');
  }

  setOpen(open: boolean): void {
    this.el.classList.toggle('open', open);
    window.dispatchEvent(new Event('resize'));
    this.hooks.openChanged(open);
  }

  private header(): HTMLElement {
    const h = document.createElement('header');
    h.innerHTML = '<div><b>Physics lab</b><small>Tune the feel while you play</small></div>';
    const close = this.button('×', () => this.setOpen(false), 'close');
    close.setAttribute('aria-label', 'Close panel');
    h.append(close);
    return h;
  }

  private section(title: string, open: boolean): HTMLElement {
    const d = document.createElement('details');
    d.open = open;
    const s = document.createElement('summary');
    s.textContent = title;
    d.append(s);
    this.el.append(d);
    return d;
  }

  private button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', (e) => {
      e.preventDefault();
      onClick();
      b.blur();
    });
    return b;
  }

  private flag(key: keyof ViewFlags, label: string): HTMLElement {
    const row = document.createElement('label');
    row.className = 'flag';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.flags[key];
    box.addEventListener('change', () => {
      this.flags[key] = box.checked;
      this.hooks.flagsChanged();
      box.blur();
    });
    this.flagBoxes.set(key, box);
    row.append(box, document.createTextNode(label));
    return row;
  }
}

function fmt(v: number, step: number): string {
  const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return v.toFixed(dec);
}
