// Draws the table into a 240 x 500 pixel buffer (20 px HUD on top of the 480 px table),
// then scales that up to the screen with hard pixel edges.

import { C, cometColor, LAMP, named, rgb } from './palette.ts';
import { FB, pointInPoly, segDist } from './framebuffer.ts';
import { glyph, GLYPH_H, GLYPH_W, textWidth } from './font.ts';
import { BALL_R, flipperAngle, flipperDistance } from '../physics/world.ts';
import type { Flipper, World } from '../physics/world.ts';
import type { Collider, TableDef } from '../physics/types.ts';
import type { Game } from '../game.ts';

export const HUD_H = 20;

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const bayer = (x: number, y: number) => BAYER[(Math.floor(y) & 3) * 4 + (Math.floor(x) & 3)];

export interface DrawOptions {
  debug: boolean;
  trail: boolean;
}

export class Renderer {
  readonly fb: FB;
  private readonly stat: FB;
  private readonly low: HTMLCanvasElement;
  private readonly lowCtx: CanvasRenderingContext2D;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ballSprite: number[];
  private table: TableDef;
  scale = 1;
  offsetX = 0;
  offsetY = 0;

  readonly display: HTMLCanvasElement;

  constructor(display: HTMLCanvasElement, table: TableDef) {
    this.display = display;
    this.table = table;
    this.fb = new FB(table.width, table.height + HUD_H);
    this.stat = new FB(table.width, table.height + HUD_H);
    this.fb.oy = this.stat.oy = HUD_H;
    this.low = document.createElement('canvas');
    this.low.width = this.fb.w;
    this.low.height = this.fb.h;
    this.lowCtx = this.low.getContext('2d')!;
    this.ctx = display.getContext('2d')!;
    this.ballSprite = makeBallSprite();
  }

  // ------------------------------------------------------------ static layer

  buildStatic(world: World): void {
    const s = this.stat;
    const t = this.table;
    s.clear(C.void);

    // Which pixels are inside the cabinet: flood fill the outside, walls are the border.
    const W = s.w, H = s.h;
    const solid = new Uint8Array(W * H);
    for (const c of world.colliders) {
      const r = c.r + 1;
      for (let y = 0; y < H; y++) {
        const py = y - HUD_H + 0.5;
        for (let x = 0; x < W; x++) {
          if (!solid[y * W + x] && colliderDist(c, x + 0.5, py) <= r) solid[y * W + x] = 1;
        }
      }
    }
    const outside = new Uint8Array(W * H);
    const stack = [HUD_H * W];
    while (stack.length) {
      const i = stack.pop()!;
      if (outside[i] || solid[i]) continue;
      outside[i] = 1;
      const x = i % W, y = (i / W) | 0;
      if (x > 0) stack.push(i - 1);
      if (x < W - 1) stack.push(i + 1);
      if (y > HUD_H) stack.push(i - W);
      if (y < H - 1) stack.push(i + W);
    }

    // Playfield: three blues, blended with an ordered dither into soft pools of light.
    s.shade(0, 0, t.width, t.height, (x, y) => {
      const i = Math.floor(y + HUD_H) * W + Math.floor(x);
      if (outside[i]) return (Math.floor(x) + Math.floor(y)) % 4 === 0 && y > 0 ? C.hud : C.void;
      const pool1 = Math.exp(-(((x - 110) / 70) ** 2 + ((y - 165) / 60) ** 2));
      const pool2 = Math.exp(-(((x - 110) / 60) ** 2 + ((y - 330) / 70) ** 2)) * 0.7;
      const light = Math.min(1, pool1 + pool2) * 2;
      const d = bayer(x, y);
      if (light > 1 + d) return C.field3;
      if (light > d) return C.field2;
      return C.field;
    });

    for (const d of t.decor) {
      if (d.kind === 'rect') {
        s.shade(d.x, d.y, d.x + d.w - 1, d.y + d.h - 1, (x, y) => (outside[Math.floor(y + HUD_H) * W + Math.floor(x)] ? -1 : named(d.color)));
      }
    }

    // Lane art.
    for (const d of t.decor) {
      if (d.kind === 'chevrons') {
        const a = (d.angle * Math.PI) / 180;
        const ux = Math.cos(a), uy = Math.sin(a);
        for (let k = 0; k < d.count; k++) {
          const cx = d.x + ux * k * 9, cy = d.y + uy * k * 9;
          drawChevron(s, cx, cy, ux, uy, LAMP[d.color]?.[0] ?? C.fieldLine);
        }
      } else if (d.kind === 'text') {
        s.text(d.text, d.x, d.y, named(d.color), 1, 'center');
      }
    }

    // Drop shadows under everything that stands up from the playfield.
    for (const c of world.colliders) {
      if (c.toggle) continue;
      const r = c.r + 1;
      const [x0, y0, x1, y1] = bounds(c, r + 3);
      s.darken(x0, y0, x1, y1, 0.45, (x, y) => colliderDist(c, x - 2, y - 3) <= r && !(outside[Math.floor(y + HUD_H) * W + Math.floor(x)]));
    }
    for (const d of t.decor) {
      if (d.kind === 'poly') {
        const sh = d.points.map(([x, y]) => [x + 2, y + 3]);
        const xs = sh.map((p) => p[0]), ys = sh.map((p) => p[1]);
        s.darken(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 0.45, (x, y) => pointInPoly(x, y, sh));
      }
    }

    // Plastics and aprons.
    for (const d of t.decor) {
      if (d.kind !== 'poly') continue;
      s.polygon(d.points, named(d.color));
      if (d.outline) {
        const pts = d.points;
        for (let i = 0; i < pts.length; i++) {
          const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
          s.capsule(ax, ay, bx, by, 0.6, named(d.outline));
        }
      }
    }

    // Rails and rubbers. Kickers and targets are drawn every frame (they light up).
    for (const c of world.colliders) {
      if (c.mat === 'bumper' || c.mat === 'sling' || c.mat === 'target' || c.toggle) continue;
      drawCollider(s, c, false);
    }
  }

  // ------------------------------------------------------------ per frame

  draw(game: Game, opt: DrawOptions): void {
    const fb = this.fb;
    const w = game.world;
    fb.copyFrom(this.stat);
    const blinkOn = Math.floor(w.time * 6) % 2 === 0;

    for (const l of this.table.lights) {
      const st = game.lamps.get(l.id) ?? 'off';
      const on = st === 'on' || (st === 'blink' && blinkOn);
      const [off, lit] = LAMP[l.color] ?? LAMP.yellow;
      drawLamp(fb, l.x, l.y, l.shape, on ? lit : off, l.angle ?? 0, l.size ?? 1, on);
    }

    for (const c of w.colliders) {
      if (c.mat !== 'bumper' && c.mat !== 'sling' && c.mat !== 'target') continue;
      const lit = c.tag ? (w.litUntil.get(c.tag) ?? -1) > w.time || game.lamps.get(c.tag) === 'on' : false;
      drawCollider(fb, c, lit);
    }

    // Pop-up posts: a hole in the playfield when down, a rubber post when up. The centre
    // post blinks in its last three seconds.
    for (const c of w.colliders) {
      if (!c.toggle || c.kind !== 'circle') continue;
      const ending = game.postUntil >= 0 && game.postUntil - w.time < 3;
      if (c.off || (ending && !blinkOn)) {
        fb.circle(c.x, c.y, c.r, C.void);
        fb.circle(c.x - 0.5, c.y - 0.5, c.r - 1.5, C.railDark);
      } else {
        fb.darken(c.x - c.r, c.y - c.r, c.x + c.r + 4, c.y + c.r + 5, 0.45, (x, y) => (x - c.x - 2) ** 2 + (y - c.y - 3) ** 2 <= (c.r + 1) ** 2);
        drawCollider(fb, c, false);
        fb.pset(c.x - 1, c.y - 1, LAMP.green[1]);
      }
    }

    drawPlunger(fb, w);

    if (opt.trail) {
      for (const b of w.balls) {
        for (let i = 0; i < b.trail.length; i += 2) {
          const age = 1 - i / b.trail.length;
          fb.pset(b.trail[i], b.trail[i + 1], age > 0.5 ? C.accent : C.bumperCapDark);
        }
      }
    }

    for (const f of w.flippers) drawFlipper(fb, w, f);

    for (const b of w.balls) {
      const sx = Math.round(b.x - BALL_R), sy = Math.round(b.y - BALL_R);
      fb.darken(sx + 1, sy + 2, sx + 15, sy + 16, 0.5, (x, y) => (x - (b.x + 2)) ** 2 + (y - (b.y + 3)) ** 2 <= BALL_R * BALL_R);
      const spr = this.ballSprite;
      for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) {
        const c = spr[j * 12 + i];
        if (c) fb.pset(sx + i, sy + j, c);
      }
    }

    if (opt.debug) drawDebug(fb, w);
    drawHud(fb, game, opt);
  }

  // ------------------------------------------------------------ to screen

  resize(cssW: number, cssH: number): void {
    const dpr = window.devicePixelRatio || 1;
    const dw = Math.floor(cssW * dpr);
    const dh = Math.floor(cssH * dpr);
    this.display.width = dw;
    this.display.height = dh;
    this.display.style.width = `${cssW}px`;
    this.display.style.height = `${cssH}px`;
    const fit = Math.min(dw / this.fb.w, dh / this.fb.h);
    // Use a whole-number scale when it costs little space: perfectly even pixels.
    const whole = Math.floor(fit);
    this.scale = whole >= 1 && whole / fit > 0.9 ? whole : fit;
    this.offsetX = Math.floor((dw - this.fb.w * this.scale) / 2);
    this.offsetY = Math.floor((dh - this.fb.h * this.scale) / 2);
  }

  present(shakeX = 0, shakeY = 0): void {
    this.lowCtx.putImageData(this.fb.img, 0, 0);
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#06070d';
    ctx.fillRect(0, 0, this.display.width, this.display.height);
    const sx = Math.round(shakeX) * this.scale;
    const sy = Math.round(shakeY) * this.scale;
    ctx.drawImage(this.low, this.offsetX + sx, this.offsetY + sy, this.fb.w * this.scale, this.fb.h * this.scale);
  }

  // Screen (CSS px relative to the canvas) to table coordinates.
  toTable(cssX: number, cssY: number): { x: number; y: number } {
    const dpr = window.devicePixelRatio || 1;
    return {
      x: (cssX * dpr - this.offsetX) / this.scale,
      y: (cssY * dpr - this.offsetY) / this.scale - HUD_H,
    };
  }

  playRow(cssY: number): number {
    return (cssY * (window.devicePixelRatio || 1) - this.offsetY) / this.scale - HUD_H;
  }

  cssPerTablePx(): number {
    return this.scale / (window.devicePixelRatio || 1);
  }
}

// ---------------------------------------------------------------- helpers

// Score bar, apron read-outs and messages. Shared with the light engine, which draws
// them as a crisp layer on top of the lit board.
export function drawHud(fb: FB, game: Game, opt: DrawOptions, camY = 0, msgAge = 9, bigAge = 9): void {
  fb.oy = 0;
  const msg = game.paused ? { text: 'PAUSED', color: C.text } : game.message;
  if (msg) {
    // A message takes over the score bar: a flash of its colour, then big letters typing in.
    const flash = msgAge < 0.12 && !game.paused;
    fb.rect(0, 0, fb.w, HUD_H, flash ? scaleColor(msg.color, 0.35) : C.hud);
    fb.rect(0, HUD_H - 1, fb.w, 1, msg.color);
    const reveal = game.paused ? 1 : Math.min(1, msgAge / Math.max(0.12, msg.text.length * 0.025));
    bigText(fb, msg.text, fb.w / 2, 5, msg.color, reveal, msgAge);
  } else {
    fb.rect(0, 0, fb.w, HUD_H, C.hud);
    fb.rect(0, HUD_H - 1, fb.w, 1, C.railDark);
    const dots = game.hudDots;
    const sy = dots ? 2 : 5;
    fb.text(String(game.score).padStart(8, '0'), 6, sy, C.text, 2);
    // The comet multiplier, burning next to the score.
    if (game.mult > 1) fb.text(`${game.mult}X`, 74, sy, cometColor(game.mult), 2);
    if (dots) {
      // Under the score: five planet dots towards the comet ball (brighter ones during it,
      // towards the mega comet), then the comet and its time running out.
      const off = rgb('#2a2846'), lit = rgb('#c9b8ff'), mega = cometColor(3);
      for (let i = 0; i < 5; i++) {
        const c = i < dots.mega ? mega : i < dots.lit ? lit : off;
        fb.rect(7 + i * 7, 14, 4, 4, c);
        fb.rect(6 + i * 7, 15, 6, 2, c);
      }
      const left = game.cometLeft();
      if (left > 0) {
        const cc = cometColor(game.mult);
        fb.rect(51, 15, 2, 2, 0xffffffff);
        fb.rect(47, 15, 4, 2, cc);
        fb.rect(44, 16, 3, 1, cc);
        fb.rect(56, 15, 50, 3, rgb('#1c1a30'));
        fb.rect(56, 15, Math.max(1, Math.round(50 * left)), 3, cc);
      }
    }
    fb.text(`BALL ${game.ballNum}`, fb.w - 6, 4, C.textDim, 1, 'right');
    fb.text(`HI ${game.best}`, fb.w - 6, 11, C.textDim, 1, 'right');
    // Menu icon: tapping the bar opens the tuning panel.
    for (let i = 0; i < 3; i++) fb.rect(150, 5 + i * 4, 9, 2, C.textDim);
  }
  fb.oy = HUD_H;
  // A big word or number in the middle of the screen: the launch countdown.
  if (game.bigText) centreText(fb, game.bigText, fb.w / 2, 230, bigAge);
  if (opt.debug) {
    const b = game.world.balls[0];
    if (b) fb.text(`${Math.round(Math.hypot(b.vx, b.vy))}`, 4, 2, C.debug2);
  }
}

function scaleColor(c: number, k: number): number {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return ((0xff << 24) | (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255)) >>> 0;
}

function mixColor(a: number, b: number, t: number): number {
  const ch = (sh: number) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
  return ((0xff << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
}

// Huge letters in the middle of the play area: they slam in big and settle, gold to
// orange, with a dark drop shadow.
function centreText(fb: FB, text: string, cx: number, cy: number, age: number): void {
  const scale = 12 + (age < 0.12 ? Math.round((0.12 - age) * 50) : 0);
  const w = textWidth(text, scale), h = GLYPH_H * scale;
  const x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
  const hi = 0xff9ef4ff, mid = 0xff47c8ff, lo = 0xff2a7cf0, shadow = 0xff100810;
  for (const pass of [0, 1]) {
    let x = x0;
    for (const ch of text) {
      const g = glyph(ch);
      for (let j = 0; j < GLYPH_H; j++) {
        for (let k = 0; k < GLYPH_W; k++) {
          if (g[j * GLYPH_W + k] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            const r = j * scale + sy;
            const c = pass === 0 ? shadow : r < h * 0.3 ? hi : r < h * 0.68 ? mid : lo;
            const o = pass === 0 ? 3 : 0;
            fb.rect(x + k * scale + o, y0 + r + o, scale, 1, c);
          }
        }
      }
      x += (GLYPH_W + 1) * scale;
    }
  }
}

// Big score-bar letters, centred on cx: two pixels per font pixel, bright on top, deeper
// below, with a dark drop shadow. `reveal` (0..1) types them in letter by letter; a white
// shine sweeps across while the message is new.
function bigText(fb: FB, text: string, cx: number, y: number, color: number, reveal: number, age: number): void {
  // As big as fits: three pixels per font pixel for most messages.
  const scale = textWidth(text, 3) <= fb.w - 6 ? 3 : textWidth(text, 2) <= fb.w - 6 ? 2 : 1;
  y = Math.floor((HUD_H - 1 - GLYPH_H * scale) / 2);
  const w = textWidth(text, scale);
  const x0 = Math.round(cx - w / 2);
  const shown = Math.ceil(text.length * reveal);
  const hi = mixColor(color, 0xffffffff, 0.55), lo = scaleColor(color, 0.62), shadow = 0xff0a0608;
  const rows = GLYPH_H * scale;
  const shineX = (age - 0.15) * 420 - 20;
  for (const pass of [0, 1]) {
    let x = x0;
    for (let i = 0; i < shown; i++) {
      const g = glyph(text[i]);
      for (let j = 0; j < GLYPH_H; j++) {
        for (let k = 0; k < GLYPH_W; k++) {
          if (g[j * GLYPH_W + k] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = x + k * scale + sx, py = y + j * scale + sy;
              if (pass === 0) {
                fb.pset(px + 1, py + 1, shadow);
                continue;
              }
              const r = j * scale + sy;
              let c = r < rows * 0.3 ? hi : r < rows * 0.7 ? color : lo;
              if (Math.abs(px - (shineX - py * 0.6)) < 3) c = 0xffffffff;
              fb.pset(px, py, c);
            }
          }
        }
      }
      x += (GLYPH_W + 1) * scale;
    }
  }
}


function colliderDist(c: Collider, x: number, y: number): number {
  if (c.kind === 'seg') return segDist(x, y, c.ax, c.ay, c.bx, c.by);
  if (c.kind === 'circle') return Math.hypot(x - c.x, y - c.y); // distance to the centre
  let a = Math.atan2(y - c.y, x - c.x);
  while (a < c.a0) a += Math.PI * 2;
  if (a <= c.a1) return Math.abs(Math.hypot(x - c.x, y - c.y) - c.R);
  return Math.min(
    Math.hypot(x - (c.x + Math.cos(c.a0) * c.R), y - (c.y + Math.sin(c.a0) * c.R)),
    Math.hypot(x - (c.x + Math.cos(c.a1) * c.R), y - (c.y + Math.sin(c.a1) * c.R)),
  );
}

function bounds(c: Collider, pad: number): [number, number, number, number] {
  if (c.kind === 'seg') return [Math.min(c.ax, c.bx) - pad, Math.min(c.ay, c.by) - pad, Math.max(c.ax, c.bx) + pad, Math.max(c.ay, c.by) + pad];
  if (c.kind === 'circle') return [c.x - c.r - pad, c.y - c.r - pad, c.x + c.r + pad, c.y + c.r + pad];
  const o = c.R + pad;
  return [c.x - o, c.y - o, c.x + o, c.y + o];
}

// A three-tone band: dark outline, body, light core. Works for rails and rubbers alike.
function band(fb: FB, c: Collider, r: number, outline: number, body: number, light: number): void {
  const [x0, y0, x1, y1] = bounds(c, r + 2);
  fb.shade(x0, y0, x1, y1, (x, y) => {
    const d = colliderDist(c, x, y);
    if (d > r + 0.9) return -1;
    if (d > r - 0.4) return outline;
    // Light comes from the top-left: brighten pixels on that side of the centre line.
    const lx = colliderDist(c, x + 0.8, y + 0.8);
    return lx > d + 0.3 && d > r - 1.8 ? light : body;
  });
}

function drawCollider(fb: FB, c: Collider, lit: boolean): void {
  if (c.kind === 'circle') {
    if (c.mat === 'bumper') return drawBumper(fb, c.x, c.y, c.r, lit);
    return band(fb, { ...c, r: 0 } as Collider, c.r, C.rubberDark, C.rubber, C.railLight);
  }
  const r = c.r;
  switch (c.mat) {
    case 'rubber':
      return band(fb, c, r + 0.5, C.rubberDark, C.rubber, C.railLight);
    case 'sling':
      return band(fb, c, r + 0.5, C.rubberDark, lit ? C.slingLit : C.rubber, lit ? C.slingLit : C.railLight);
    case 'target':
      return band(fb, c, r, C.flipOutline, lit ? LAMP.red[1] : C.flipRubber, lit ? C.bumperLit : LAMP.red[1]);
    default:
      if (c.tag?.endsWith('Gate')) return band(fb, c, r, C.railDark, C.accent, C.bumperLit);
      return band(fb, c, r, C.railDark, C.rail, C.railLight);
  }
}

function drawBumper(fb: FB, cx: number, cy: number, r: number, lit: boolean): void {
  fb.shade(cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d > r + 0.5) return -1;
    if (d > r - 0.6) return C.rubberDark;
    if (d > r - 2.2) return lit ? C.bumperLit : C.rubber;
    if (d > r - 3) return C.bumperCapDark;
    const top = Math.hypot(dx + 1.5, dy + 1.5);
    if (lit) return top < r - 6 ? C.ball0 : C.bumperLit;
    if (top < r - 7.5) return C.bumperTop;
    return dy > 2 && d > r - 5 ? C.bumperCapDark : C.bumperCap;
  });
}

function drawChevron(fb: FB, cx: number, cy: number, ux: number, uy: number, col: number): void {
  const px = -uy, py = ux;
  const tip = [cx + ux * 3, cy + uy * 3];
  const l = [cx - ux * 2 + px * 5, cy - uy * 2 + py * 5];
  const r = [cx - ux * 2 - px * 5, cy - uy * 2 - py * 5];
  fb.capsule(l[0], l[1], tip[0], tip[1], 1, col);
  fb.capsule(r[0], r[1], tip[0], tip[1], 1, col);
}

function drawLamp(fb: FB, x: number, y: number, shape: string, col: number, angle: number, size: number, on: boolean): void {
  if (shape === 'dot') {
    fb.circle(x, y, 3.2, C.flipOutline);
    fb.circle(x, y, 2.4, col);
    if (on) fb.pset(x - 1, y - 1, C.ball0);
    return;
  }
  if (shape === 'diamond') {
    fb.polygon([[x, y - 5], [x + 4, y], [x, y + 5], [x - 4, y]], C.flipOutline);
    fb.polygon([[x, y - 4], [x + 3, y], [x, y + 4], [x - 3, y]], col);
    return;
  }
  const a = (angle * Math.PI) / 180;
  const ux = Math.cos(a) * size, uy = Math.sin(a) * size;
  const px = -uy, py = ux;
  const pts = [
    [x + ux * 6, y + uy * 6],
    [x + px * 5, y + py * 5],
    [x + px * 2, y + py * 2],
    [x + px * 2 - ux * 5, y + py * 2 - uy * 5],
    [x - px * 2 - ux * 5, y - py * 2 - uy * 5],
    [x - px * 2, y - py * 2],
    [x - px * 5, y - py * 5],
  ];
  fb.polygon(pts, col);
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    fb.capsule(ax, ay, bx, by, 0.5, C.flipOutline);
  }
}

const fd = { d: 0, nx: 0, ny: 0 };

function drawFlipper(fb: FB, w: World, f: Flipper): void {
  const { px, py, length, r1 } = f.def;
  const a = flipperAngle(w, f);
  const tx = px + Math.cos(a) * length, ty = py + Math.sin(a) * length;
  const x0 = Math.min(px, tx) - r1 - 4, x1 = Math.max(px, tx) + r1 + 4;
  const y0 = Math.min(py, ty) - r1 - 4, y1 = Math.max(py, ty) + r1 + 5;
  fb.darken(x0, y0, x1, y1, 0.45, (x, y) => {
    flipperDistance(w, f, x - 2, y - 3, fd);
    return fd.d <= 0.5;
  });
  fb.shade(x0, y0, x1, y1, (x, y) => {
    flipperDistance(w, f, x, y, fd);
    const d = fd.d;
    if (d > 0.5) return -1;
    if (d > -0.6) return C.flipOutline;
    if (d > -2.3) return C.flipRubber;
    if (d > -3.2) return fd.ny > 0.2 ? C.flipShade : C.flipBody;
    return C.flipBody;
  });
  // Pivot screw.
  fb.circle(px, py, 1.6, C.flipShade);
  fb.pset(px, py, C.flipOutline);
}

function drawPlunger(fb: FB, w: World): void {
  const def = w.table.plunger;
  const y = def.restY + w.plunger.pull;
  const cx = (def.x0 + def.x1) / 2;
  // Spring coils between the tip and the bottom.
  const coils = 6;
  const bottom = def.restY + def.maxPull + 4;
  for (let i = 0; i <= coils; i++) {
    const yy = y + 3 + ((bottom - y - 3) * i) / coils;
    fb.capsule(cx - 5, yy, cx + 5, yy + 1, 0.6, C.spring);
  }
  fb.rect(cx - 1, y, 3, bottom - y + 4, C.plungerDark);
  fb.rect(def.x0, y - 1, def.x1 - def.x0 + 1, 4, C.plungerDark);
  fb.rect(def.x0 + 1, y - 1, def.x1 - def.x0 - 1, 2, C.plunger);
}

export function drawDebug(fb: FB, w: World): void {
  for (const c of w.colliders) {
    if (c.kind === 'seg') {
      fb.line(c.ax, c.ay, c.bx, c.by, c.blockSide ? C.debug2 : C.debug);
    } else if (c.kind === 'circle') {
      for (let a = 0; a < Math.PI * 2; a += 0.3) fb.pset(c.x + Math.cos(a) * c.r, c.y + Math.sin(a) * c.r, C.debug);
    } else {
      for (let a = c.a0; a <= c.a1; a += 0.03) fb.pset(c.x + Math.cos(a) * (c.R - c.r), c.y + Math.sin(a) * (c.R - c.r), C.debug);
    }
  }
  for (const s of w.table.sensors) {
    for (let a = 0; a < Math.PI * 2; a += 0.5) fb.pset(s.x + Math.cos(a) * s.r, s.y + Math.sin(a) * s.r, C.debug2);
  }
  for (const b of w.balls) {
    fb.line(b.x, b.y, b.x + b.vx * 0.03, b.y + b.vy * 0.03, C.debug2);
  }
}

function makeBallSprite(): number[] {
  const out: number[] = [];
  const L = [-0.45, -0.6, 0.66];
  const ll = Math.hypot(L[0], L[1], L[2]);
  for (let j = 0; j < 12; j++) {
    for (let i = 0; i < 12; i++) {
      const x = (i + 0.5 - 6) / 6, y = (j + 0.5 - 6) / 6;
      const d2 = x * x + y * y;
      if (d2 > 1) { out.push(0); continue; }
      const z = Math.sqrt(1 - d2);
      const lam = (x * L[0] + y * L[1] + z * L[2]) / ll;
      let c: number;
      if (d2 > 0.8) c = C.ball4;
      else if (lam > 0.93) c = C.ball0;
      else if (lam > 0.7) c = C.ball1;
      else if (lam > 0.35) c = C.ball2;
      else if (y > 0.35 && lam < 0.2) c = C.ballEnv;
      else c = C.ball3;
      out.push(c);
    }
  }
  return out;
}
