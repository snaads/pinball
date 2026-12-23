// Builds the static "G-buffer" for a board: for every low-res pixel its colour, height,
// surface direction (normal), material, which lamp lights it, and how hidden it is from
// ambient light (occlusion). Built once per board from the table's shapes and its art,
// so nothing is hand-painted per lighting state.

import type { Collider, LightDef, RampDef, TableDef } from '../physics/types.ts';
import type { BoardArt, RGB } from './art.ts';
import { packRGB } from './art.ts';
import { FB, pointInPoly, segDist } from './framebuffer.ts';
import { glyph, GLYPH_H, GLYPH_W } from './font.ts';
import { MOUTH_FLARE, MOUTH_LEN, normalAt, samplePath, wallRadius } from '../physics/ramps.ts';

export const HUD_ROWS = 20;

// Material ids, shared with the shader.
export const MAT = {
  PAINT: 0,
  METAL: 1,
  PLASTIC: 2,
  RUBBER: 3,
  INSERT: 4,
  CAP: 5,
  CABINET: 6,
  GLOW: 7,
  GLASS: 8,
} as const;

export const LAMP_TWINKLE = 255;
export const LAMP_GLOW = 254;
export const LAMP_WALL = 253; // a wall's soft coloured glow
export const LAMP_RAIL = 250; // (ramp layer) a plastic ramp's glowing side rail
export const MAX_HEIGHT = 64;

// The G-buffer covers the whole world: the main board (y 0..height) plus an upper stage
// above it (negative y) if the table has one. Row = y + oy.
export interface Scene {
  w: number;
  h: number;
  oy: number;
  yMin: number;
  alb: Uint8Array; // rgb colour, a = material
  geo: Uint8Array; // r,g = normal x,y; b = height; a = lamp index
  aux: Uint8Array; // r = ambient occlusion
  // Second layer, above the playfield: ramps, wire rails, glass tubes.
  alb1: Uint8Array; // rgb colour, a = material
  geo1: Uint8Array; // r,g = normal x,y; b = height; a = opacity
  aux1: Uint8Array; // r = ramp index + 1, g = distance along it (0..1), b = 255 if it retracts
  height: Float32Array;
  lampIndex: Map<string, number>;
  inserts: { id: string; x: number; y: number; color: RGB }[];
  // `live`: a bumper that comes and goes, drawn whole by the shader instead of baked in.
  bumpers: { tag: string; x: number; y: number; index: number; glow: RGB; live?: boolean }[];
  // The board art's biggest stars, which cast a soft light.
  bigStars: { x: number; y: number }[];
  slings: { tag: string; x: number; y: number }[];
}

export function buildScene(table: TableDef, art: BoardArt, seed: number): Scene {
  const W = table.width;
  const yMin = table.upper?.top ?? 0;
  const OY = -yMin;
  const H = table.height + OY;
  const N = W * H;
  const stageFloor = table.upper?.floor ?? 0;
  const baseAt = (y: number) => (y < 0 ? stageFloor : 0);
  const height = new Float32Array(N);
  const mat = new Uint8Array(N);
  const lamp = new Uint8Array(N);
  const prim = new Int32Array(N);
  const alb = new FB(W, H);
  alb.oy = OY;
  const col = art.colors;

  // ---- lamp slots
  const lampIndex = new Map<string, number>();
  const slot = (id: string) => {
    if (!lampIndex.has(id) && lampIndex.size < 63) lampIndex.set(id, lampIndex.size + 1);
    return lampIndex.get(id) ?? 0;
  };
  for (const l of table.lights) slot(l.id);

  // ---- outside the cabinet: flood fill from the top edge; playfield walls are the
  // border. Ramp walls up in the air don't count, but each ramp's mouth is closed off
  // so the fill can't run up a ramp into a stage.
  const solid = new Uint8Array(N);
  const solidShape = (c: Collider) => {
    const [x0, y0, x1, y1] = bounds(c, c.r + 2);
    for (let y = Math.max(yMin, Math.floor(y0)); y <= Math.min(table.height - 1, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W - 1, Math.ceil(x1)); x++) {
        if (colliderDist(c, x + 0.5, y + 0.5) <= c.r + 1) solid[(y + OY) * W + x] = 1;
      }
    }
  };
  for (const c of table.colliders) if (!c.toggle && !isMoving(c) && (c.layer ?? 0) === 0) solidShape(c);
  for (const r of table.ramps ?? []) {
    const pts = samplePath(r.points);
    const [nx, ny] = normalAt(pts, 0);
    const o = r.width / 2 + wallRadius(r) + MOUTH_FLARE;
    solidShape({ kind: 'seg', ax: pts[0].x + nx * o, ay: pts[0].y + ny * o, bx: pts[0].x - nx * o, by: pts[0].y - ny * o, r: 1, mat: 'wall' });
  }
  const outside = new Uint8Array(N);
  const stack: number[] = [];
  for (let x = 0; x < W; x++) stack.push(x);
  while (stack.length) {
    const i = stack.pop()!;
    if (outside[i] || solid[i]) continue;
    outside[i] = 1;
    const x = i % W, y = (i / W) | 0;
    if (x > 0) stack.push(i - 1);
    if (x < W - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - W);
    if (y < H - 1) stack.push(i + W);
  }

  // ---- floor art
  let upperSky: FB | null = null;
  let upperTwinkle: number[] = [];
  const floor = new FB(W, table.height);
  const paint = art.paintFloor(floor, seed);
  for (let y = 0; y < table.height; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y + OY) * W + x;
      if (outside[i]) continue;
      alb.data[i] = floor.data[y * W + x];
    }
  }
  for (const t of paint.twinkle) lamp[t + OY * W] = LAMP_TWINKLE;
  for (const t of paint.glow) lamp[t + OY * W] = LAMP_GLOW;
  // The upper stage has its own painting and a raised floor.
  if (OY > 0) {
    const up = new FB(W, OY);
    const upPaint = art.paintStage ? art.paintStage(up, seed, table.upper?.variant ?? 0) : { twinkle: [], glow: [] };
    for (let i = 0; i < OY * W; i++) {
      if (outside[i]) continue;
      alb.data[i] = up.data[i];
      height[i] = stageFloor;
    }
    upperSky = up;
    upperTwinkle = upPaint.twinkle;
  }

  // Cabinet: a tall dark border with a faint brushed texture. Round the upper stage it's
  // open space instead, lower than the stage, so the stage floats above the stars.
  const cab = col.cabinet;
  for (let i = 0; i < N; i++) {
    if (!outside[i]) continue;
    mat[i] = MAT.CABINET;
    prim[i] = -1;
    lamp[i] = 0;
    if (upperSky && i < OY * W && i < (OY - 8) * W) {
      height[i] = 4;
      alb.data[i] = shadeColor(upperSky.data[i], 0.8);
      continue;
    }
    height[i] = 16;
    const x = i % W;
    alb.data[i] = x % 3 === 0 ? shadeColor(cab, 1.25) : cab;
  }
  for (const t of upperTwinkle) if (outside[t] && t < (OY - 8) * W) lamp[t] = LAMP_TWINKLE;

  for (const d of table.decor) {
    if (d.kind === 'rect') {
      alb.shade(d.x, d.y, d.x + d.w - 1, d.y + d.h - 1, (x, y) => {
        const i = idx(x, y);
        if (outside[i]) return -1;
        lamp[i] = 0;
        return col.lane;
      });
    }
  }
  for (const d of table.decor) {
    if (d.kind === 'chevrons') {
      const a = (d.angle * Math.PI) / 180;
      const ux = Math.cos(a), uy = Math.sin(a);
      const c = packRGB(scaleRGB(art.lampColor[d.color] ?? [1, 1, 1], 0.55));
      for (let k = 0; k < d.count; k++) chevron(alb, d.x + ux * k * 9, d.y + uy * k * 9, ux, uy, c);
    } else if (d.kind === 'text') {
      alb.text(d.text, d.x, d.y, packRGB(art.lampColor[d.color] ?? [0.5, 0.6, 0.8]), 1, 'center');
    }
  }

  // ---- inserts: flush glass lamps in the playfield
  const inserts: Scene['inserts'] = [];
  for (const l of table.lights) {
    const color = art.lampColor[l.color] ?? [1, 1, 1];
    const glass = packRGB(color);
    const li = slot(l.id);
    inserts.push({ id: l.id, x: l.x, y: l.y, color });
    const shape = insertShape(l);
    const r = 9 * (l.size ?? 1);
    alb.shade(l.x - r, l.y - r, l.x + r, l.y + r, (x, y) => {
      const s = shape(x, y);
      if (!s) return -1;
      const i = idx(x, y);
      if (s === 1) {
        lamp[i] = 0;
        return col.insertRing;
      }
      mat[i] = MAT.INSERT;
      lamp[i] = li;
      height[i] = baseAt(y) + 0.05;
      return glass;
    });
  }

  // ---- raised parts
  let nextPrim = 1;
  const out = { c: 0, m: 0, l: 0 };
  const raise = (x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number) => number) => {
    const p = nextPrim++;
    alb.shade(x0, y0, x1, y1, (x, y) => {
      const h0 = fn(x, y);
      if (h0 < 0) return -1;
      const h = h0 + baseAt(y);
      const i = idx(x, y);
      if (i < 0 || h <= height[i]) return -1;
      height[i] = Math.min(MAX_HEIGHT, h);
      mat[i] = out.m;
      lamp[i] = out.l;
      prim[i] = p;
      return out.c;
    });
  };

  // Floating parts (the rocket): drawn into the raised layer instead, above the ball, so
  // the ball rolls underneath. Same calling style as raise(); heights are above the floor.
  const fh = new Float32Array(N).fill(-1);
  const fc = new Uint32Array(N), fm = new Uint8Array(N), fl = new Uint8Array(N), fp = new Uint16Array(N);
  const raise1 = (x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number) => number) => {
    const p = nextPrim++;
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
      for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
        const h0 = fn(x + 0.5, y + 0.5);
        if (h0 < 0) continue;
        const i = idx(x + 0.5, y + 0.5);
        if (i < 0 || h0 <= fh[i]) continue;
        fh[i] = Math.min(MAX_HEIGHT, h0 + baseAt(y));
        fc[i] = out.c; fm[i] = out.m; fl[i] = out.l; fp[i] = p;
      }
    }
  };

  const slings: Scene['slings'] = [];
  for (const d of table.decor) {
    if (d.kind !== 'poly') continue;
    const pts = d.points;
    const Hh = d.height ?? 7;
    const plastic = col.plastic[d.color] ?? col.apron;
    const li = d.lamp ? slot(d.lamp) : 0;
    const isApron = (d.height ?? 7) < 5;
    if (d.lamp) {
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      slings.push({ tag: d.lamp, x: cx, y: cy });
    }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    raise(Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1, (x, y) => {
      if (!pointInPoly(x, y, pts)) return -1;
      let e = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
        e = Math.min(e, segDist(x, y, ax, ay, bx, by));
      }
      out.m = isApron ? MAT.METAL : MAT.PLASTIC;
      out.l = li;
      out.c = e < 0.8 ? shadeColor(plastic, 0.55) : plastic;
      return Hh * Math.min(1, 0.4 + (e / 1.8) * 0.6);
    });
  }

  const bumpers: Scene['bumpers'] = [];
  for (const c of table.colliders) {
    if (c.kind === 'circle' && c.mat === 'bumper' && c.toggle && !isMoving(c) && c.tag) {
      const index = bumpers.length;
      bumpers.push({ tag: c.tag, x: c.x, y: c.y, index, glow: art.bumperGlow(index, seed), live: true });
      slot(c.tag);
      continue;
    }
    if (c.toggle || isMoving(c) || c.hidden) continue;
    if (c.kind === 'circle' && c.mat === 'bumper') {
      const index = bumpers.length;
      const glow = art.bumperGlow(index, seed);
      const tag = c.tag ?? `bumper${index + 1}`;
      bumpers.push({ tag, x: c.x, y: c.y, index, glow });
      const li = slot(tag);
      const capR = domeRadius(c.r);
      const ring = packRGB(scaleRGB(glow, 0.85));
      raise(c.x - c.r - 2, c.y - c.r - 2, c.x + c.r + 2, c.y + c.r + 2, (x, y) => {
        const dx = x - c.x, dy = y - c.y;
        const d = Math.hypot(dx, dy);
        if (d < capR) {
          out.m = MAT.CAP;
          out.l = li;
          out.c = art.cap ? art.cap(index, dx / capR, dy / capR, seed) : col.bumperBody;
          return 7 + 8 * Math.sqrt(1 - (d / capR) ** 2);
        }
        if (d < c.r + 1) {
          out.m = MAT.PLASTIC;
          out.l = li;
          out.c = ring;
          const t = (d - (capR + c.r + 1) / 2) / ((c.r + 1 - capR) / 2);
          return 1.5 + 3.5 * Math.sqrt(Math.max(0, 1 - t * t));
        }
        return -1;
      });
      continue;
    }
    if (c.kind === 'circle') {
      // A metal post with a rubber ring round it.
      const ringIn = 1.6, ringOut = c.r + 1;
      const rc = (ringIn + ringOut) / 2, rt = (ringOut - ringIn) / 2;
      raise(c.x - ringOut - 1, c.y - ringOut - 1, c.x + ringOut + 1, c.y + ringOut + 1, (x, y) => {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d < ringIn) {
          out.m = MAT.METAL;
          out.l = 0;
          out.c = col.post;
          return 11 - d * d;
        }
        if (d < ringOut) {
          out.m = MAT.RUBBER;
          out.l = 0;
          out.c = col.rubber;
          const t = (d - rc) / rt;
          return 2.5 + 3.5 * Math.sqrt(Math.max(0, 1 - t * t));
        }
        return -1;
      });
      continue;
    }
    // Segments and arcs.
    let R: number, top: number, base = 0, m: number, color: number, li = 0, block = false;
    if (c.mat === 'wall' && c.tag?.endsWith('Gate')) {
      R = 1.6; top = 7; m = MAT.METAL; color = col.gate;
    } else if (c.mat === 'wall') {
      // Walls glow softly (the shader picks the colour by where they are).
      R = c.r + 1.3; top = 11; m = MAT.METAL; color = col.wall; li = LAMP_WALL;
    } else if (c.mat === 'rail') {
      // Soft guides (the orbit's entrance): magenta plastic.
      R = c.r + 1; top = 4; m = MAT.PLASTIC; color = packRGB(scaleRGB(art.lampColor.magenta ?? [1, 0.4, 0.8], 0.75)); li = LAMP_WALL;
    } else if (c.mat === 'target') {
      R = c.r + 0.8; top = 9; m = MAT.PLASTIC; block = true;
      color = c.color ? packRGB(art.lampColor[c.color] ?? [1, 1, 1]) : col.target;
      li = c.lamp ? slot(c.lamp) : c.tag ? slot(c.tag) : 0;
    } else {
      R = c.r + 1; top = 4.5; base = 2; m = MAT.RUBBER; color = col.rubber;
    }
    const [x0, y0, x1, y1] = bounds(c, R + 1);
    raise(x0, y0, x1, y1, (x, y) => {
      const d = colliderDist(c, x, y);
      if (d >= R) return -1;
      out.m = m;
      out.l = li;
      out.c = color;
      if (block) return top * Math.min(1, (R - d) / 1.4 + 0.3);
      return base + top * Math.sqrt(1 - (d / R) ** 2);
    });
  }

  // The rocket: a chunky cartoon rocket hovering nose-up over its launch platform. It
  // floats in the raised layer (LIFT above the floor), so the ball rolls behind it.
  // Red cap and skirt, cream body, a big porthole, and a fuel gauge on its belly that fills
  // from the bottom up (cell 1 at the bottom).
  for (const d of table.decor) {
    if (d.kind !== 'rocket') continue;
    const cx = d.x, nose = d.nose, base = d.base, R = 7.5, L = base - nose;
    const cream = packRGB([1.0, 0.95, 0.88]), creamLo = packRGB([0.86, 0.8, 0.86]);
    const red = packRGB([1.0, 0.34, 0.4]), redDeep = packRGB([0.72, 0.16, 0.3]);
    const steel = packRGB([0.5, 0.52, 0.64]), dark = packRGB([0.17, 0.15, 0.24]);
    const glass = packRGB([0.36, 0.82, 1.0]), fuel = packRGB([0.95, 0.52, 0.1]);
    // Body half-width down its length: a round bullet nose, a slight belly, a tucked-in base.
    const half = (y: number) => {
      const t = (y - nose) / L;
      if (t < 0 || t > 1) return 0;
      if (t < 0.3) return R * Math.pow(t / 0.3, 0.55);
      if (t < 0.86) return R * (0.94 + 0.06 * Math.sin((Math.PI * (t - 0.3)) / 0.56));
      return R * (0.94 - 0.2 * ((t - 0.86) / 0.14));
    };
    const LIFT = 8;
    const bodyH = (dx: number, hw: number) => LIFT + 9 + 9 * Math.sqrt(Math.max(0, 1 - (dx / Math.max(hw, 0.5)) ** 2));
    // The launch platform: a low steel deck with a hazard-striped front edge.
    const px0 = cx - 15, px1 = cx + 15, py0 = base - 3, py1 = base + 14;
    raise(px0, py0, px1, py1, (x, y) => {
      const ex = Math.min(x - px0, px1 - x), ey = Math.min(y - py0, py1 - y);
      if (ex < 0 || ey < 0 || (ex < 2 && ey < 2 && ex + ey < 2)) return -1;
      out.m = MAT.METAL; out.l = 0;
      out.c = y > py1 - 3 ? ((Math.floor(x + y) & 3) < 2 ? packRGB([1.0, 0.78, 0.2]) : dark) : (ex < 1 || ey < 1 ? creamLo : steel);
      return 1.2;
    });
    // Nozzle: a dark bell under the base.
    raise1(cx - 6, base - 2, cx + 6, base + 6, (x, y) => {
      const t = y - base;
      if (t < -1 || t > 4 || Math.abs(x - cx) > 3.2 + t * 0.4) return -1;
      out.m = MAT.METAL; out.l = 0; out.c = t > 3 ? dark : packRGB([0.38, 0.38, 0.5]);
      return LIFT + 7;
    });
    // Side fins: chunky and swept, red with a deep-red trailing edge.
    for (const sgn of [-1, 1]) {
      const pts = [[cx + sgn * 5, base - 22], [cx + sgn * 11, base - 11], [cx + sgn * 13.5, base + 2], [cx + sgn * 9, base + 1], [cx + sgn * 5, base - 3]];
      raise1(cx - 15, base - 24, cx + 15, base + 4, (x, y) => {
        if (!pointInPoly(x, y, pts)) return -1;
        out.m = MAT.PLASTIC; out.l = 0;
        out.c = y > base - 1 || Math.abs(x - cx) > 12 ? redDeep : red;
        return LIFT + 8;
      });
    }
    // Body.
    const win = { y: nose + 25, r: 4.4 };
    const gauge = { y0: nose + 34, y1: nose + 57, hw: 2.6 };
    raise1(cx - R - 1, nose - 1, cx + R + 1, base + 1, (x, y) => {
      const hw = half(y), dx = x - cx, t = (y - nose) / L;
      if (hw <= 0 || Math.abs(dx) > hw) return -1;
      out.m = MAT.PLASTIC; out.l = 0;
      const h = bodyH(dx, hw) * (t < 0.3 ? 0.7 + 0.3 * (t / 0.3) : 1);
      out.c = t < 0.27 ? red : t < 0.3 ? redDeep : t > 0.9 ? red : t > 0.875 ? redDeep : cream;
      // The porthole: a steel rim round blue glass with a glint.
      const dw = Math.hypot(dx, y - win.y);
      if (dw < win.r) {
        if (dw > win.r - 1.2) { out.m = MAT.METAL; out.c = steel; }
        else { out.m = MAT.INSERT; out.c = dx < -0.5 && y < win.y - 0.5 && dw < 2.2 ? packRGB([0.9, 0.98, 1.0]) : glass; }
        return h + 0.5;
      }
      // The fuel gauge: a dark window with three cells, bottom one first.
      if (y >= gauge.y0 - 1 && y <= gauge.y1 + 1 && Math.abs(dx) <= gauge.hw + 1) {
        out.m = MAT.PAINT; out.c = dark;
        const cellH = (gauge.y1 - gauge.y0 + 1 - 2) / 3;
        d.cells.forEach((id, i) => {
          const c1 = gauge.y1 - i * (cellH + 1), c0 = c1 - cellH;
          if (y > c0 && y <= c1 && Math.abs(dx) < gauge.hw) {
            out.m = MAT.INSERT; out.l = slot(id); out.c = fuel;
          }
        });
        return h + 0.3;
      }
      return h;
    });
    // The centre fin, edge-on: a red blade standing up off the lower body.
    raise1(cx - 2, base - 15, cx + 2, base + 3, (x, y) => {
      if (Math.abs(x - cx) > 0.9 || y < base - 14 || y > base + 2) return -1;
      out.m = MAT.PLASTIC; out.l = 0; out.c = red;
      return LIFT + 20 + Math.min(3, (y - (base - 14)) * 0.5);
    });
    // The fuel cells glow onto their surroundings like any lamp.
    const cellH = (gauge.y1 - gauge.y0 + 1 - 2) / 3;
    d.cells.forEach((id, i) => inserts.push({ id, x: cx, y: gauge.y1 - i * (cellH + 1) - cellH / 2, color: [1.0, 0.8, 0.3] }));
  }

  // Asteroids: grey rocks filling a shape, cut into flat tilted facets (a low-poly look),
  // domed up from their edge, with darker creases where facets meet.
  for (const d of table.decor) {
    if (d.kind !== 'asteroid') continue;
    const pts = d.points;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [px, py] of pts) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
    const hash = (a: number, b: number) => {
      const h = Math.sin(a * 127.1 + b * 311.7 + d.seed * 74.7) * 43758.5453;
      return h - Math.floor(h);
    };
    const edgeDist = (x: number, y: number) => {
      let e = 1e9;
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
        e = Math.min(e, segDist(x, y, ax, ay, bx, by));
      }
      return e;
    };
    // Facet seeds inside the shape, each with its own tilt and shade of grey.
    const greys = [[0.44, 0.45, 0.5], [0.52, 0.53, 0.58], [0.6, 0.61, 0.66], [0.69, 0.7, 0.75]].map((c) => packRGB(c as RGB));
    const crease = packRGB([0.3, 0.31, 0.36]);
    const seeds: { x: number; y: number; h: number; gx: number; gy: number; c: number }[] = [];
    for (let i = 0; seeds.length < 10 && i < 200; i++) {
      const x = x0 + (x1 - x0) * hash(i, 7), y = y0 + (y1 - y0) * hash(i, 9);
      if (!pointInPoly(x, y, pts) || seeds.some((q) => Math.hypot(q.x - x, q.y - y) < 7)) continue;
      const e = Math.min(1, edgeDist(x, y) / 8);
      seeds.push({ x, y, h: 2 + 7 * Math.sqrt(e), gx: (hash(i, 3) - 0.5) * 0.7, gy: (hash(i, 4) - 0.5) * 0.7, c: greys[Math.floor(hash(i, 5) * 4)] });
    }
    raise(x0, y0, x1, y1, (x, y) => {
      if (!pointInPoly(x, y, pts) || !seeds.length) return -1;
      let a = seeds[0], da = 1e9, db = 1e9;
      for (const q of seeds) {
        const dq = Math.hypot(x - q.x, y - q.y);
        if (dq < da) { db = da; da = dq; a = q; } else if (dq < db) db = dq;
      }
      const h = Math.min(a.h + a.gx * (x - a.x) + a.gy * (y - a.y), 1.5 + edgeDist(x, y) * 1.3);
      out.m = MAT.PAINT; out.l = 0;
      out.c = db - da < 0.9 ? crease : a.c;
      return Math.max(1, h);
    });
  }

  // Stacked letters on the floor: lamp inserts, so they're faint until lit.
  for (const d of table.decor) {
    if (d.kind !== 'letters') continue;
    const li = slot(d.lamp);
    const c = packRGB(scaleRGB(art.lampColor[d.color] ?? [1, 1, 1], 0.42));
    [...d.text].forEach((ch, n) => {
      const g = glyph(ch), y0 = d.y + n * (GLYPH_H + 2);
      raise(d.x, y0, d.x + GLYPH_W, y0 + GLYPH_H, (x, y) => {
        const gx = Math.floor(x - d.x), gy = Math.floor(y - y0);
        if (gx < 0 || gy < 0 || gx >= GLYPH_W || gy >= GLYPH_H || g[gy * GLYPH_W + gx] !== '1') return -1;
        out.m = MAT.INSERT; out.l = li; out.c = c;
        return 0.3;
      });
    });
  }

  // Slabs: low soft-grey plates with rounded corners and a lighter rim.
  for (const d of table.decor) {
    if (d.kind !== 'slab') continue;
    raise(d.x, d.y, d.x + d.w, d.y + d.h, (x, y) => {
      const ex = Math.min(x - d.x, d.x + d.w - x), ey = Math.min(y - d.y, d.y + d.h - y);
      if (ex < 0 || ey < 0 || (ex < 1.2 && ey < 1.2 && ex + ey < 1.4)) return -1;
      out.m = MAT.PLASTIC; out.l = 0;
      out.c = ex < 1 || ey < 1 ? packRGB([0.8, 0.82, 0.88]) : packRGB([0.6, 0.62, 0.7]);
      return 2.5;
    });
  }

  // Satellite dishes: a dark back plate, a rim and a bowl. Off, they sink back into the
  // wall's shadow (dark and low); their lamp lights rim and bowl up when they're on.
  for (const d of table.decor) {
    if (d.kind !== 'dish') continue;
    const f = d.facing, cx = d.x, cy = d.y;
    const color = art.lampColor[d.color] ?? [0.4, 1, 0.6];
    const li = slot(d.lamp);
    const bowlC = packRGB([0.3 + color[0] * 0.15, 0.32 + color[1] * 0.15, 0.32 + color[2] * 0.15]);
    raise(cx - 8, cy - 10, cx + 8, cy + 10, (x, y) => {
      const ex = (x - cx) * f; // towards the board is positive
      const back = ((ex + 1.6) / 3.6) ** 2 + ((y - cy) / 7.6) ** 2;
      const bowl = ((ex - 0.6) / 3.4) ** 2 + ((y - cy) / 6.6) ** 2;
      const rim = ((ex - 0.6) / 4.4) ** 2 + ((y - cy) / 8.2) ** 2;
      if (bowl < 1 && ex > -1.2) {
        out.m = MAT.INSERT; out.l = li; out.c = bowlC;
        return 1.6 + 1.2 * bowl;
      }
      if (rim < 1 && ex > -1.8) {
        out.m = MAT.PLASTIC; out.l = li; out.c = packRGB([0.34, 0.36, 0.46]);
        return 3;
      }
      if (back < 1) {
        out.m = MAT.METAL; out.l = 0; out.c = packRGB([0.18, 0.19, 0.26]);
        return 2;
      }
      return -1;
    });
    inserts.push({ id: d.lamp, x: cx - f * 2, y: cy, color });
  }

  // Guide lines: thin dashed light lines on the floor. Each dash belongs to one of the
  // guide's lamps in turn, so lighting them one after another makes the line flow.
  for (const d of table.decor) {
    if (d.kind !== 'guide') continue;
    const pts = samplePath(d.points.map(([x, y]) => [x, y, 0]));
    // Dim when off (it fades into the floor); its lamps drive it bright when lit.
    const color = packRGB(scaleRGB(art.lampColor[d.color] ?? [1, 1, 1], 0.45));
    const slots = d.lamps.map(slot);
    const DASH = 4, GAP = 3;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    raise(x0 - 2, y0 - 2, x1 + 2, y1 + 2, (x, y) => {
      let best = 9, bs = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const bx = b.x - a.x, by = b.y - a.y, l2 = bx * bx + by * by || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * bx + (y - a.y) * by) / l2));
        const dd = Math.hypot(x - a.x - bx * t, y - a.y - by * t);
        if (dd < best) { best = dd; bs = a.s + (b.s - a.s) * t; }
      }
      if (best > 0.7 || bs % (DASH + GAP) >= DASH) return -1;
      out.m = MAT.INSERT;
      out.l = slots[Math.floor(bs / (DASH + GAP)) % slots.length];
      out.c = color;
      return 0.3;
    });
  }

  // Rollover wires in the lanes.
  for (const s of table.sensors) {
    if (!/^(lane|inlane|outlane)/.test(s.tag)) continue;
    raise(s.x - 2, s.y - 5, s.x + 2, s.y + 5, (x, y) => {
      const d = segDist(x, y, s.x, s.y - 3.5, s.x, s.y + 3.5);
      if (d > 0.9) return -1;
      out.m = MAT.METAL;
      out.l = 0;
      out.c = col.post;
      return 1.2 + Math.sqrt(1 - (d / 0.9) ** 2);
    });
  }

  // ---- cartoon outlines: a one-pixel dark line on the playfield round every raised part
  const raised = (i: number) => prim[i] > 0 && height[i] - baseAt(Math.floor(i / W) - OY) >= 2.5;
  const edge: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (outside[i] || prim[i] !== 0) continue;
      if ((x > 0 && raised(i - 1)) || (x < W - 1 && raised(i + 1)) || (y > 0 && raised(i - W)) || (y < H - 1 && raised(i + W))) edge.push(i);
    }
  }
  for (const i of edge) {
    alb.data[i] = col.outline;
    mat[i] = MAT.PAINT;
    lamp[i] = 0;
  }

  // ---- normals: height differences between neighbours of the same part only, so a
  // wall's edge doesn't bend the floor next to it.
  const nrm = new Float32Array(N * 2);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = prim[i];
      const h0 = height[i];
      const L = x > 0 && prim[i - 1] === p, Rr = x < W - 1 && prim[i + 1] === p;
      const U = y > 0 && prim[i - W] === p, D = y < H - 1 && prim[i + W] === p;
      const gx = ((Rr ? height[i + 1] : h0) - (L ? height[i - 1] : h0)) / Math.max(1, +L + +Rr);
      const gy = ((D ? height[i + W] : h0) - (U ? height[i - W] : h0)) / Math.max(1, +U + +D);
      const l = Math.hypot(gx, gy, 1);
      nrm[i * 2] = -gx / l;
      nrm[i * 2 + 1] = -gy / l;
    }
  }

  // ---- ambient occlusion: how much taller stuff surrounds each pixel
  const ao = new Float32Array(N);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const h0 = height[i];
      let occ = 0;
      for (const [dx, dy] of dirs) {
        for (const dist of [1.5, 3, 5, 8]) {
          const sx = Math.min(W - 1, Math.max(0, Math.round(x + dx * dist)));
          const sy = Math.min(H - 1, Math.max(0, Math.round(y + dy * dist)));
          occ += Math.min(1, Math.max(0, (height[sy * W + sx] - h0) / (dist * 2.2)));
        }
      }
      ao[i] = Math.max(0.25, 1 - (occ / 32) * 1.8);
    }
  }

  // ---- pack
  const albBytes = new Uint8Array(alb.img.data.buffer.slice(0));
  const geo = new Uint8Array(N * 4);
  const aux = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    albBytes[i * 4 + 3] = mat[i];
    geo[i * 4] = Math.round(nrm[i * 2] * 127.5 + 127.5);
    geo[i * 4 + 1] = Math.round(nrm[i * 2 + 1] * 127.5 + 127.5);
    geo[i * 4 + 2] = Math.round((height[i] / MAX_HEIGHT) * 255);
    geo[i * 4 + 3] = lamp[i];
    aux[i * 4] = Math.round(ao[i] * 255);
    aux[i * 4 + 3] = 255;
  }
  const layer1 = buildRampLayer(table, art, W, H, OY);
  mergeFloating(layer1, fh, fc, fm, fl, fp, W, H, unpackRGB(col.outline));
  return { w: W, h: H, oy: OY, yMin, alb: albBytes, geo, aux, ...layer1, height, lampIndex, inserts, bumpers, slings, bigStars: paint.bigStars ?? [] };

  function idx(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y) + OY;
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return -1;
    return iy * W + ix;
  }
}

// Floating parts go into the raised layer where they're higher than what's there: with
// normals from their own height map and a dark outline round them. Their lamp goes in the
// layer's spare channel (aux1.a); ramp index 0 = not a ramp.
function mergeFloating(L: { alb1: Uint8Array; geo1: Uint8Array; aux1: Uint8Array }, fh: Float32Array, fc: Uint32Array, fm: Uint8Array, fl: Uint8Array, fp: Uint16Array, W: number, H: number, outline: RGB): void {
  const N = W * H;
  const write = (i: number, h: number, c: RGB, m: number, nx: number, ny: number, lamp: number) => {
    const cur = L.geo1[i * 4 + 3] > 0 ? (L.geo1[i * 4 + 2] / 255) * MAX_HEIGHT : -1;
    if (h <= cur) return;
    L.alb1[i * 4] = Math.round(c[0] * 255);
    L.alb1[i * 4 + 1] = Math.round(c[1] * 255);
    L.alb1[i * 4 + 2] = Math.round(c[2] * 255);
    L.alb1[i * 4 + 3] = m;
    L.geo1[i * 4] = Math.round(nx * 127.5 + 127.5);
    L.geo1[i * 4 + 1] = Math.round(ny * 127.5 + 127.5);
    L.geo1[i * 4 + 2] = Math.round((Math.min(MAX_HEIGHT, h) / MAX_HEIGHT) * 255);
    L.geo1[i * 4 + 3] = 255;
    L.aux1[i * 4] = 0;
    L.aux1[i * 4 + 1] = 0;
    L.aux1[i * 4 + 2] = 0;
    L.aux1[i * 4 + 3] = lamp;
  };
  for (let i = 0; i < N; i++) {
    if (fh[i] < 0) continue;
    const x = i % W, y = (i - x) / W, p = fp[i], h0 = fh[i];
    const same = (j: number) => j >= 0 && j < N && fp[j] === p && fh[j] >= 0;
    const hl = x > 0 && same(i - 1) ? fh[i - 1] : h0, hr = x < W - 1 && same(i + 1) ? fh[i + 1] : h0;
    const hu = same(i - W) ? fh[i - W] : h0, hd = same(i + W) ? fh[i + W] : h0;
    const gx = (hr - hl) / 2, gy = (hd - hu) / 2;
    const l = Math.hypot(gx, gy, 1);
    write(i, h0, unpackRGB(fc[i]), fm[i], -gx / l, -gy / l, fl[i]);
  }
  // Outline: floor-side pixels next to a floating part, just below its edge.
  for (let i = 0; i < N; i++) {
    if (fh[i] >= 0) continue;
    const x = i % W;
    let hmax = -1;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && fh[j] >= 0) hmax = Math.max(hmax, fh[j]);
    if (hmax > 0) write(i, hmax - 0.5, outline, 0, 0, 0, 0);
  }
  void H;
}

// ---------------------------------------------------------------- ramp layer

// Draws every ramp, wire rail and glass tube into the second layer. Where two cross, the
// higher one wins. Heights are absolute (above the main playfield).
function buildRampLayer(table: TableDef, art: BoardArt, W: number, H: number, OY: number) {
  const N = W * H;
  const h1 = new Float32Array(N).fill(-1);
  const alb1 = new Uint8Array(N * 4);
  const geo1 = new Uint8Array(N * 4);
  const aux1 = new Uint8Array(N * 4);
  let cur = { index: 0, len: 1, retract: false, s: 0 };
  const rc = art.ramps;
  let railGlow = false; // the pixels being put are a plastic ramp's side rail
  const put = (i: number, h: number, c: RGB, m: number, nx: number, ny: number, a: number) => {
    if (h <= h1[i]) return;
    h1[i] = h;
    alb1[i * 4] = Math.round(c[0] * 255);
    alb1[i * 4 + 1] = Math.round(c[1] * 255);
    alb1[i * 4 + 2] = Math.round(c[2] * 255);
    alb1[i * 4 + 3] = m;
    geo1[i * 4] = Math.round(nx * 127.5 + 127.5);
    geo1[i * 4 + 1] = Math.round(ny * 127.5 + 127.5);
    geo1[i * 4 + 2] = Math.round((Math.min(MAX_HEIGHT, h) / MAX_HEIGHT) * 255);
    geo1[i * 4 + 3] = Math.round(a * 255);
    aux1[i * 4] = cur.index + 1;
    aux1[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, cur.s / cur.len)) * 255);
    aux1[i * 4 + 2] = cur.retract ? 255 : 0;
    aux1[i * 4 + 3] = railGlow ? LAMP_RAIL : 255;
  };
  (table.ramps ?? []).forEach((def, index) => drawRamp(def, index));
  return { alb1, geo1, aux1 };

  function drawRamp(def: RampDef, index: number) {
    const pts = samplePath(def.points);
    cur = { index, len: pts[pts.length - 1].s || 1, retract: !!def.retract, s: 0 };
    const wr = wallRadius(def);
    const mouth = def.mouth ?? MOUTH_LEN;
    const reach = def.width / 2 + wr + MOUTH_FLARE + 3;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    // The light strips' bars: from s 22 to near the end, growing and closing up.
    const len = pts[pts.length - 1].s;
    const strips: { s0: number; s1: number; hw: number }[] | null = def.lights ? [] : null;
    if (strips) {
      for (let sAt = 22; sAt < len - 8; ) {
        const f = sAt / len;
        const blen = 1.5 + 3.5 * f;
        strips.push({ s0: sAt, s1: sAt + blen, hw: 2.5 + 2.5 * f });
        sAt += blen + 11 - 7 * f;
      }
    }
    // Unlit, the bars are a soft lighter tint of the ramp itself; lit, they glow in the
    // ramp's light colour (the shader does that).
    // Barely there: the ramp's own colour, a touch lighter (as if under a 90% veil).
    const stripCol: RGB | null = def.lights ? [rc.ramp[0] * 0.9 + 0.09, rc.ramp[1] * 0.9 + 0.09, rc.ramp[2] * 0.9 + 0.08] : null;
    const kindAt = (sAt: number) => {
      let k = def.kind;
      for (const l of def.looks ?? []) if (sAt >= l.from) k = l.kind;
      return k;
    };
    for (let y = Math.floor(y0 - reach); y <= y1 + reach; y++) {
      const row = y + OY;
      if (row < 0 || row >= H) continue;
      for (let x = Math.floor(x0 - reach); x <= x1 + reach; x++) {
        if (x < 0 || x >= W) continue;
        const px = x + 0.5, py = y + 0.5;
        // Nearest point on the centre line.
        let best = Infinity, s = 0, lat = 0, z = 0, tx = 0, ty = 0, slope = 0;
        const last = pts.length - 2;
        for (let k = 0; k <= last; k++) {
          const a = pts[k], b = pts[k + 1];
          const ex = b.x - a.x, ey = b.y - a.y;
          const l2 = ex * ex + ey * ey || 1e-9;
          // Not clamped at the two ends, so nothing is drawn behind the mouth or past the end.
          let t = ((px - a.x) * ex + (py - a.y) * ey) / l2;
          if (k > 0) t = Math.max(0, t);
          if (k < last) t = Math.min(1, t);
          const qx = a.x + ex * t, qy = a.y + ey * t;
          const d = Math.hypot(px - qx, py - qy);
          if (d < best) {
            best = d;
            const l = Math.sqrt(l2);
            s = a.s + t * l;
            tx = ex / l;
            ty = ey / l;
            lat = (px - qx) * ty - (py - qy) * tx;
            z = a.z + (b.z - a.z) * Math.max(0, Math.min(1, t));
            slope = (b.z - a.z) / l;
          }
        }
        if (best > reach || s < 0 || s > pts[pts.length - 1].s) continue;
        const off = def.width / 2 + wr + (mouth > 0 ? MOUTH_FLARE * Math.max(0, 1 - s / mouth) ** 2 : 0);
        const al = Math.abs(lat);
        const sg = lat < 0 ? -1 : 1;
        const lx = ty * sg, ly = -tx * sg; // sideways, away from the centre line
        const i = row * W + x;
        const kind = kindAt(s);
        cur.s = s;
        // A thin metal lip across the mouth of a plastic ramp.
        if (kind === 'ramp' && s < 1.2 && al < off) {
          put(i, z + 0.8, rc.wireDark, MAT.METAL, 0, -0.3, 1);
          continue;
        }
        if (kind === 'ramp') {
          // Progress lights: bars across the floor, longer and closer towards the end.
          const bar = strips ? strips.find((b) => s >= b.s0 && s <= b.s1) : undefined;
          if (bar && al < bar.hw) {
            const up = Math.min(1, z / 24);
            put(i, z + 0.7, stripCol!, MAT.INSERT, 0, 0, 0.56 - 0.22 * up * up * (3 - 2 * up));
            continue;
          }
          if (al < off - wr - 0.5) {
            const stripe = Math.abs(al - (off - wr) * 0.55) < 0.8;
            const n = norm3(-slope * tx, -slope * ty, 1);
            // Clear plastic: a little denser near the ground, glassier as it climbs.
            const up = Math.min(1, z / 24), clear = 0.5 - 0.22 * up * up * (3 - 2 * up);
            put(i, z + 0.6, stripe ? rc.rampStripe : rc.ramp, MAT.PLASTIC, n[0], n[1], stripe ? clear + 0.2 : clear);
          } else if (al < off + wr + 0.6) {
            const r = wr + 1.1, d = Math.max(-r, Math.min(r, al - off)) / r;
            const nz = Math.sqrt(Math.max(0.05, 1 - d * d));
            railGlow = true;
            put(i, z + 4 + 2.5 * nz, rc.rail, MAT.PLASTIC, lx * d, ly * d, 0.92 - 0.12 * Math.min(1, z / 24));
            railGlow = false;
          } else if (al < off + wr + 1.6) {
            put(i, z + 1, unpackRGB(art.colors.outline), MAT.PAINT, 0, 0, 1);
          }
        } else if (kind === 'wire') {
          const dOut = al - off;
          const inner = def.width / 2 - 3;
          if (Math.abs(dOut) < 1.3) {
            const d = dOut / 1.3;
            put(i, z + 7 + Math.sqrt(1 - d * d), rc.wire, MAT.METAL, lx * d, ly * d, 1);
          } else if (Math.abs(al - inner) < 0.9) {
            const d = (al - inner) / 0.9;
            put(i, z + 0.6, rc.wireDark, MAT.METAL, lx * d, ly * d, 1);
          } else if (al < off && s % 22 < 1.1) {
            put(i, z + 0.3, rc.wireDark, MAT.METAL, 0, 0, 1);
          }
        } else {
          const R = off + wr;
          if (al < R) {
            const t = al / R;
            const nz = Math.sqrt(Math.max(0.05, 1 - t * t));
            const edge = t > 0.8;
            // Clear glass: faint in the middle, bright along the edges, a highlight stripe.
            const stripe = Math.abs(lat / R + 0.45) < 0.12;
            put(i, z + 7 + 8 * nz, edge || stripe ? rc.glassEdge : rc.glass, MAT.GLASS, lx * t, ly * t, edge ? 0.9 : stripe ? 0.75 : 0.32);
          } else if (al < R + 1) {
            put(i, z + 2, unpackRGB(art.colors.outline), MAT.PAINT, 0, 0, 0.7);
          }
        }
      }
    }
  }
}

// A bumper's dome inside its plastic ring (small bumpers keep more of their size as dome).
export function domeRadius(r: number): number {
  return r < 7 ? r - 1.3 : r - 2;
}

// Floating parts are drawn live by the shader, not baked into the board.
function isMoving(c: Collider): boolean {
  return c.kind === 'circle' && !!c.orbit;
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function unpackRGB(c: number): RGB {
  return [(c & 255) / 255, ((c >> 8) & 255) / 255, ((c >> 16) & 255) / 255];
}

// ---------------------------------------------------------------- helpers

function scaleRGB(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function shadeColor(c: number, k: number): number {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return ((0xff << 24) | (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255)) >>> 0;
}

export function colliderDist(c: Collider, x: number, y: number): number {
  if (c.kind === 'seg') return segDist(x, y, c.ax, c.ay, c.bx, c.by);
  if (c.kind === 'circle') return Math.hypot(x - c.x, y - c.y);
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

function chevron(fb: FB, cx: number, cy: number, ux: number, uy: number, col: number): void {
  const px = -uy, py = ux;
  const tip = [cx + ux * 3, cy + uy * 3];
  const l = [cx - ux * 2 + px * 5, cy - uy * 2 + py * 5];
  const r = [cx - ux * 2 - px * 5, cy - uy * 2 - py * 5];
  fb.capsule(l[0], l[1], tip[0], tip[1], 1, col);
  fb.capsule(r[0], r[1], tip[0], tip[1], 1, col);
}

// 0 = not part of the insert, 1 = its dark ring, 2 = the lit glass.
function insertShape(l: LightDef): (x: number, y: number) => 0 | 1 | 2 {
  const { x: cx, y: cy } = l;
  if (l.shape === 'dot') {
    return (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      return d < 3.1 ? 2 : d < 4.2 ? 1 : 0;
    };
  }
  if (l.shape === 'chevron') {
    // A V pointing along `angle`: lit glass with a dark edge.
    const a = ((l.angle ?? 0) * Math.PI) / 180;
    const ux = Math.cos(a), uy = Math.sin(a), px = -uy, py = ux;
    const tip = [cx + ux * 3, cy + uy * 3];
    const arms = [[cx - ux * 2 + px * 5, cy - uy * 2 + py * 5], [cx - ux * 2 - px * 5, cy - uy * 2 - py * 5]];
    return (x, y) => {
      const d = Math.min(...arms.map(([ax, ay]) => segDist(x, y, ax, ay, tip[0], tip[1])));
      return d < 1.1 ? 2 : d < 1.9 ? 1 : 0;
    };
  }
  if (l.shape === 'diamond') {
    return (x, y) => {
      const d = Math.abs(x - cx) / 4.6 + Math.abs(y - cy) / 5.8;
      return d < 0.8 ? 2 : d < 1.02 ? 1 : 0;
    };
  }
  const a = ((l.angle ?? 0) * Math.PI) / 180;
  const size = (l.size ?? 1) * 1.15;
  const ux = Math.cos(a) * size, uy = Math.sin(a) * size;
  const px = -uy, py = ux;
  const pts = [
    [cx + ux * 6, cy + uy * 6],
    [cx + px * 5, cy + py * 5],
    [cx + px * 2, cy + py * 2],
    [cx + px * 2 - ux * 5, cy + py * 2 - uy * 5],
    [cx - px * 2 - ux * 5, cy - py * 2 - uy * 5],
    [cx - px * 2, cy - py * 2],
    [cx - px * 5, cy - py * 5],
  ];
  return (x, y) => {
    let e = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      e = Math.min(e, segDist(x, y, ax, ay, bx, by));
    }
    if (pointInPoly(x, y, pts)) return e < 0.7 ? 1 : 2;
    return e < 0.6 ? 1 : 0;
  };
}
