// Keyboard, touch/mouse and gamepad, turned into timestamped actions.
//
// Every event keeps the time it actually happened. The main loop replays the physics
// up to "now" in 1200 Hz steps and applies each event on the step it belongs to, so a
// flip lands within a millisecond of the key press instead of on the next frame.

import type { TableDef } from '../physics/types.ts';

// Whatever draws the table: maps screen positions to table pixels.
export interface Viewport {
  toTable(cssX: number, cssY: number): { x: number; y: number };
  // Row on screen, counted from the top of the play area (negative = the score bar).
  // Touch zones use this, so they stay put when the camera flies up to a stage.
  playRow(cssY: number): number;
  cssPerTablePx(): number;
}

export type Action =
  | 'left'
  | 'right'
  | 'plunger'
  | 'nudgeL'
  | 'nudgeR'
  | 'nudgeU'
  | 'pause'
  | 'reset'
  | 'debug'
  | 'trail'
  | 'panel'
  | 'slow'
  | 'mute'
  | 'reseed'
  | 'light'
  | 'feed';

export interface InputEvent {
  t: number;
  action: Action;
  down: boolean;
  value?: number | string | null;
}

const KEYS: Record<string, Action> = {
  ShiftLeft: 'left',
  KeyZ: 'left',
  ArrowLeft: 'left',
  ShiftRight: 'right',
  Slash: 'right',
  ArrowRight: 'right',
  Space: 'plunger',
  ArrowDown: 'plunger',
  Enter: 'plunger',
  KeyX: 'nudgeL',
  Period: 'nudgeR',
  ArrowUp: 'nudgeU',
  KeyP: 'pause',
  Escape: 'pause',
  KeyR: 'reset',
  KeyG: 'debug',
  KeyT: 'trail',
  Tab: 'panel',
  Backquote: 'panel',
  KeyS: 'slow',
  KeyM: 'mute',
  KeyU: 'reseed',
  KeyL: 'light',
};

const HOLD: Action[] = ['left', 'right', 'plunger'];

export const FEED_KEYS = ['inlaneL', 'inlaneR', 'dropL', 'dropR', 'hardL', 'hardR', 'center', 'top', 'hole'];

interface PointerTrack {
  kind: 'flipper' | 'plunger' | 'nudge';
  action?: Action;
  startX: number;
  startY: number;
  startT: number;
}

export class Input {
  readonly queue: InputEvent[] = [];
  onFirstInput: (() => void) | null = null;
  // Whether a ball waits in the plunger lane. Only then does a touch on the lane pull the
  // plunger; the rest of the time the whole right half is the right flipper.
  plungerReady: () => boolean = () => true;
  private held = new Map<Action, Set<string>>();
  private pointers = new Map<number, PointerTrack>();
  private padState = new Map<string, boolean>();
  private padPlunger = false;

  private readonly stage: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: Viewport;
  private readonly table: TableDef;

  constructor(stage: HTMLElement, canvas: HTMLCanvasElement, renderer: Viewport, table: TableDef) {
    this.stage = stage;
    this.canvas = canvas;
    this.renderer = renderer;
    this.table = table;
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => this.releaseAll(performance.now()));
    stage.addEventListener('pointerdown', (e) => this.pointerDown(e));
    stage.addEventListener('pointermove', (e) => this.pointerMove(e));
    stage.addEventListener('pointerup', (e) => this.pointerUp(e));
    stage.addEventListener('pointercancel', (e) => this.pointerUp(e));
    stage.addEventListener('contextmenu', (e) => e.preventDefault());
    // Phones: switch off the browser's own touch gestures on the table (text selection
    // and its magnifier, double-tap zoom, the long-press menu). Left on, a held flipper
    // turns into a "selection" after a moment and the browser cancels the touch.
    const block = (e: TouchEvent) => {
      if (!(e.target as Element | null)?.closest('button')) e.preventDefault();
    };
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) stage.addEventListener(type, block, { passive: false });
  }

  private first(): void {
    if (this.onFirstInput) {
      this.onFirstInput();
      this.onFirstInput = null;
    }
  }

  // Several sources (two keys, a touch) can hold the same action; only the first
  // press and last release count.
  private hold(t: number, action: Action, source: string, down: boolean): void {
    let set = this.held.get(action);
    if (!set) this.held.set(action, (set = new Set()));
    const was = set.size > 0;
    if (down) set.add(source);
    else set.delete(source);
    const is = set.size > 0;
    if (was !== is) this.queue.push({ t, action, down: is });
  }

  private releaseAll(t: number): void {
    for (const [action, set] of this.held) {
      if (set.size > 0) {
        set.clear();
        this.queue.push({ t, action, down: false });
      }
    }
  }

  private key(e: KeyboardEvent, down: boolean): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT') && e.code !== 'Tab') return;
    if (/^Digit[1-9]$/.test(e.code)) {
      if (down && !e.repeat) this.queue.push({ t: e.timeStamp, action: 'feed', down: true, value: FEED_KEYS[Number(e.code[5]) - 1] });
      e.preventDefault();
      return;
    }
    // The board's own practice shots, on letters.
    for (const [name, f] of Object.entries(this.table.feeds)) {
      if (f.key && e.code === `Key${f.key}`) {
        if (down && !e.repeat) this.queue.push({ t: e.timeStamp, action: 'feed', down: true, value: name });
        e.preventDefault();
        return;
      }
    }
    const action = KEYS[e.code];
    if (!action) return;
    e.preventDefault();
    if (down) this.first();
    if (e.repeat) return;
    if (HOLD.includes(action)) this.hold(e.timeStamp, action, `key:${e.code}`, down);
    else if (down) this.queue.push({ t: e.timeStamp, action, down: true });
  }

  // ------------------------------------------------------------ touch & mouse

  private pointerDown(e: PointerEvent): void {
    if (e.button > 0) return;
    this.first();
    e.preventDefault();
    try {
      this.stage.setPointerCapture(e.pointerId);
    } catch {
      /* not a live pointer (synthetic event); moves still reach the stage */
    }
    const rect = this.canvas.getBoundingClientRect();
    const p = this.renderer.toTable(e.clientX - rect.left, e.clientY - rect.top);
    const row = this.renderer.playRow(e.clientY - rect.top);
    const pl = this.table.plunger;
    if (row < 0) {
      // The score bar: opens the tuning panel (the way in on phones).
      this.queue.push({ t: e.timeStamp, action: 'panel', down: true });
    } else if (p.x > pl.x0 - 6 && p.y > 140 && this.plungerReady()) {
      this.pointers.set(e.pointerId, { kind: 'plunger', startX: e.clientX, startY: e.clientY, startT: e.timeStamp });
      this.queue.push({ t: e.timeStamp, action: 'plunger', down: true, value: 0 });
    } else if (row < 105) {
      this.pointers.set(e.pointerId, { kind: 'nudge', startX: e.clientX, startY: e.clientY, startT: e.timeStamp });
    } else {
      const action: Action = e.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
      this.pointers.set(e.pointerId, { kind: 'flipper', action, startX: e.clientX, startY: e.clientY, startT: e.timeStamp });
      this.hold(e.timeStamp, action, `ptr:${e.pointerId}`, true);
      if (e.pointerType === 'touch') navigator.vibrate?.(8);
    }
  }

  private pointerMove(e: PointerEvent): void {
    const tr = this.pointers.get(e.pointerId);
    if (!tr || tr.kind !== 'plunger') return;
    const pull = Math.max(0, Math.min(this.table.plunger.maxPull, (e.clientY - tr.startY) / this.renderer.cssPerTablePx()));
    this.queue.push({ t: e.timeStamp, action: 'plunger', down: true, value: pull });
  }

  private pointerUp(e: PointerEvent): void {
    const tr = this.pointers.get(e.pointerId);
    if (!tr) return;
    this.pointers.delete(e.pointerId);
    if (tr.kind === 'flipper' && tr.action) this.hold(e.timeStamp, tr.action, `ptr:${e.pointerId}`, false);
    else if (tr.kind === 'plunger') this.queue.push({ t: e.timeStamp, action: 'plunger', down: false });
    else if (tr.kind === 'nudge') {
      const dx = e.clientX - tr.startX;
      const dy = e.clientY - tr.startY;
      let action: Action = 'nudgeU';
      if (Math.hypot(dx, dy) > 15) action = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'nudgeL' : 'nudgeR') : 'nudgeU';
      this.queue.push({ t: e.timeStamp, action, down: true });
    }
  }

  // ------------------------------------------------------------ gamepad

  pollGamepads(now: number): void {
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad) continue;
      const t = pad.timestamp && Math.abs(pad.timestamp - now) < 200 ? pad.timestamp : now;
      const b = (i: number) => (pad.buttons[i]?.value ?? 0) > 0.35 || pad.buttons[i]?.pressed === true;
      const edge = (name: string, on: boolean) => {
        const was = this.padState.get(name) ?? false;
        this.padState.set(name, on);
        return on !== was ? on : null;
      };
      const src = `pad:${pad.index}`;
      const l = edge(`${src}:l`, b(4) || b(6));
      if (l !== null) { this.first(); this.hold(t, 'left', src, l); }
      const r = edge(`${src}:r`, b(5) || b(7));
      if (r !== null) { this.first(); this.hold(t, 'right', src, r); }
      const a = edge(`${src}:a`, b(0));
      if (a !== null) this.hold(t, 'plunger', src, a);
      if (edge(`${src}:start`, b(9))) this.queue.push({ t, action: 'pause', down: true });
      if (edge(`${src}:du`, b(12))) this.queue.push({ t, action: 'nudgeU', down: true });
      if (edge(`${src}:dl`, b(14) || (pad.axes[0] ?? 0) < -0.8)) this.queue.push({ t, action: 'nudgeL', down: true });
      if (edge(`${src}:dr`, b(15) || (pad.axes[0] ?? 0) > 0.8)) this.queue.push({ t, action: 'nudgeR', down: true });
      // Right stick down = an analog plunger that springs back when you let go.
      const sy = pad.axes[3] ?? 0;
      if (sy > 0.12) {
        this.padPlunger = true;
        this.queue.push({ t, action: 'plunger', down: true, value: Math.min(1, sy) * this.table.plunger.maxPull });
      } else if (this.padPlunger) {
        this.padPlunger = false;
        this.queue.push({ t, action: 'plunger', down: false });
      }
    }
  }

  // Events that happened at or before time `until`, in order.
  take(until: number): InputEvent[] {
    if (this.queue.length === 0) return [];
    this.queue.sort((a, b) => a.t - b.t);
    let n = 0;
    while (n < this.queue.length && this.queue[n].t <= until) n++;
    return this.queue.splice(0, n);
  }
}
