// A tiny software rasteriser. Drawing ourselves (instead of canvas paths) keeps every
// edge on the pixel grid: no anti-aliasing, so the art stays crisp pixel art at any angle.
// All drawing takes world coordinates; `oy` shifts the world down to make room for the HUD.

import { glyph, GLYPH_H, GLYPH_W, textWidth } from './font.ts';

export class FB {
  readonly w: number;
  readonly h: number;
  readonly img: ImageData;
  readonly data: Uint32Array;
  ox = 0;
  oy = 0;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.img = new ImageData(w, h);
    this.data = new Uint32Array(this.img.data.buffer);
  }

  clear(c: number): void {
    this.data.fill(c);
  }

  copyFrom(src: FB): void {
    this.data.set(src.data);
  }

  pset(x: number, y: number, c: number): void {
    x = Math.floor(x + this.ox);
    y = Math.floor(y + this.oy);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.data[y * this.w + x] = c;
  }

  get(x: number, y: number): number {
    x = Math.floor(x + this.ox);
    y = Math.floor(y + this.oy);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.data[y * this.w + x];
  }

  rect(x: number, y: number, w: number, h: number, c: number): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.pset(x + i, y + j, c);
  }

  // Paint every pixel whose centre satisfies `color(px, py)` (returns -1 to skip).
  // x0..x1, y0..y1 is the bounding box in world coordinates.
  shade(x0: number, y0: number, x1: number, y1: number, color: (px: number, py: number) => number): void {
    const ix0 = Math.max(Math.floor(x0 + this.ox), 0);
    const iy0 = Math.max(Math.floor(y0 + this.oy), 0);
    const ix1 = Math.min(Math.ceil(x1 + this.ox), this.w - 1);
    const iy1 = Math.min(Math.ceil(y1 + this.oy), this.h - 1);
    for (let y = iy0; y <= iy1; y++) {
      const py = y - this.oy + 0.5;
      for (let x = ix0; x <= ix1; x++) {
        const c = color(x - this.ox + 0.5, py);
        if (c !== -1) this.data[y * this.w + x] = c;
      }
    }
  }

  // Darken pixels where `inside` holds, for drop shadows.
  darken(x0: number, y0: number, x1: number, y1: number, amount: number, inside: (px: number, py: number) => boolean): void {
    const k = 1 - amount;
    const ix0 = Math.max(Math.floor(x0 + this.ox), 0);
    const iy0 = Math.max(Math.floor(y0 + this.oy), 0);
    const ix1 = Math.min(Math.ceil(x1 + this.ox), this.w - 1);
    const iy1 = Math.min(Math.ceil(y1 + this.oy), this.h - 1);
    for (let y = iy0; y <= iy1; y++) {
      const py = y - this.oy + 0.5;
      for (let x = ix0; x <= ix1; x++) {
        if (!inside(x - this.ox + 0.5, py)) continue;
        const i = y * this.w + x;
        const c = this.data[i];
        const r = (c & 255) * k;
        const g = ((c >> 8) & 255) * k;
        const b = ((c >> 16) & 255) * k;
        this.data[i] = ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0;
      }
    }
  }

  circle(cx: number, cy: number, r: number, c: number): void {
    const r2 = r * r;
    this.shade(cx - r, cy - r, cx + r, cy + r, (x, y) => ((x - cx) ** 2 + (y - cy) ** 2 <= r2 ? c : -1));
  }

  capsule(ax: number, ay: number, bx: number, by: number, r: number, c: number): void {
    this.shade(Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r, (x, y) =>
      segDist(x, y, ax, ay, bx, by) <= r ? c : -1,
    );
  }

  arcBand(cx: number, cy: number, R: number, half: number, a0: number, a1: number, c: number): void {
    const o = R + half;
    this.shade(cx - o, cy - o, cx + o, cy + o, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (Math.abs(d - R) > half) return -1;
      let a = Math.atan2(y - cy, x - cx);
      while (a < a0) a += Math.PI * 2;
      return a <= a1 ? c : -1;
    });
  }

  polygon(pts: number[][], c: number): void {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    this.shade(x0, y0, x1, y1, (x, y) => (pointInPoly(x, y, pts) ? c : -1));
  }

  line(ax: number, ay: number, bx: number, by: number, c: number): void {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
    for (let i = 0; i <= n; i++) this.pset(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n, c);
  }

  text(str: string, x: number, y: number, c: number, scale = 1, align: 'left' | 'center' | 'right' = 'left'): void {
    let cx = Math.round(align === 'left' ? x : align === 'center' ? x - textWidth(str, scale) / 2 : x - textWidth(str, scale));
    const cy = Math.round(y);
    for (const ch of str) {
      const g = glyph(ch);
      for (let j = 0; j < GLYPH_H; j++) {
        for (let i = 0; i < GLYPH_W; i++) {
          if (g[j * GLYPH_W + i] === '1') this.rect(cx + i * scale, cy + j * scale, scale, scale, c);
        }
      }
      cx += (GLYPH_W + 1) * scale;
    }
  }
}

export function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 0 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + ex * t), py - (ay + ey * t));
}

export function pointInPoly(x: number, y: number, pts: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
