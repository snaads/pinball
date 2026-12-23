// Ramps, wire rails and glass tubes: paths the ball rides above the playfield.
//
// A ramp is a smooth path (Catmull-Rom through its control points, sampled every few
// pixels) with walls on both sides. The walls live on the ramp's own layer, so a ball
// on the playfield rolls underneath, and two ramps can cross. Only the mouth, where the
// ramp still sits on the playfield, has walls on every layer.

import type { Collider, RampDef } from './types.ts';

export interface PathPoint {
  x: number;
  y: number;
  z: number;
  s: number; // distance along the path
}

export interface Ramp {
  def: RampDef;
  index: number;
  layer: number;
  pts: PathPoint[];
  len: number;
  open: boolean; // retractable ramps are closed (sunk into the board) until needed
}

const SPACING = 4;
export const MOUTH_FLARE = 8;
export const MOUTH_LEN = 26;

export function wallRadius(def: RampDef): number {
  return def.kind === 'wire' ? 1.2 : 1.5;
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
}

export function samplePath(points: [number, number, number][]): PathPoint[] {
  const n = points.length;
  const get = (i: number) => points[Math.max(0, Math.min(n - 1, i))];
  const out: PathPoint[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const steps = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / SPACING));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push({
        x: catmull(p0[0], p1[0], p2[0], p3[0], t),
        y: catmull(p0[1], p1[1], p2[1], p3[1], t),
        z: catmull(p0[2], p1[2], p2[2], p3[2], t),
        s: 0,
      });
    }
  }
  const last = points[n - 1];
  out.push({ x: last[0], y: last[1], z: last[2], s: 0 });
  for (let i = 1; i < out.length; i++) out[i].s = out[i - 1].s + Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y);
  return out;
}

// Unit normal (pointing left of the direction of travel) at sample i.
export function normalAt(pts: PathPoint[], i: number): [number, number] {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  const tx = b.x - a.x, ty = b.y - a.y;
  const l = Math.hypot(tx, ty) || 1;
  return [ty / l, -tx / l];
}

export function buildRamp(def: RampDef, index: number): { ramp: Ramp; walls: Collider[] } {
  const pts = samplePath(def.points);
  const layer = index + 1;
  const wr = wallRadius(def);
  const mouth = def.mouth ?? MOUTH_LEN;
  // The mouth flares out like a funnel so it catches the ball, then narrows to the channel.
  const off = (sAt: number) => def.width / 2 + wr + (mouth > 0 ? MOUTH_FLARE * Math.max(0, 1 - sAt / mouth) ** 2 : 0);
  const walls: Collider[] = [];
  for (const side of [1, -1]) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [nx0, ny0] = normalAt(pts, i);
      const [nx1, ny1] = normalAt(pts, i + 1);
      const a = pts[i], b = pts[i + 1];
      walls.push({
        kind: 'seg',
        ax: a.x + nx0 * off(a.s) * side,
        ay: a.y + ny0 * off(a.s) * side,
        bx: b.x + nx1 * off(b.s) * side,
        by: b.y + ny1 * off(b.s) * side,
        r: wr,
        mat: 'rail',
        tag: `${def.id}Wall`,
        layer: (a.s + b.s) / 2 < mouth ? 0 : layer,
        layer2: layer,
      });
    }
  }
  return { ramp: { def, index, layer, pts, len: pts[pts.length - 1].s, open: !def.retract }, walls };
}

// The point at distance s along the path, with its direction of travel.
export function pointAt(r: Ramp, s: number): { x: number; y: number; z: number; tx: number; ty: number; seg: number } {
  const pts = r.pts;
  let k = 0;
  while (k < pts.length - 2 && pts[k + 1].s < s) k++;
  const a = pts[k], b = pts[k + 1];
  const l = b.s - a.s || 1;
  const t = Math.max(0, Math.min(1, (s - a.s) / l));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / l, ty: (b.y - a.y) / l, seg: k };
}

export interface PathHit {
  s: number; // < 0 before the mouth, > len past the end
  lat: number; // sideways offset from the centre line
  z: number;
  tx: number;
  ty: number;
  slope: number; // height gained per pixel travelled
  seg: number;
}

// Where (x, y) is along the ramp. Searches around segment `hint`.
export function project(r: Ramp, x: number, y: number, hint: number, out: PathHit, wide = false): void {
  const pts = r.pts;
  const last = pts.length - 2;
  const lo = wide ? 0 : Math.max(0, hint - 5);
  const hi = wide ? last : Math.min(last, hint + 5);
  let best = Infinity;
  for (let k = lo; k <= hi; k++) {
    const a = pts[k], b = pts[k + 1];
    const ex = b.x - a.x, ey = b.y - a.y;
    const l2 = ex * ex + ey * ey || 1e-9;
    let t = ((x - a.x) * ex + (y - a.y) * ey) / l2;
    if (k > 0) t = Math.max(0, t);
    if (k < last) t = Math.min(1, t);
    const qx = a.x + ex * t, qy = a.y + ey * t;
    const d = Math.hypot(x - qx, y - qy);
    if (d < best) {
      best = d;
      const l = Math.sqrt(l2);
      out.seg = k;
      out.s = a.s + t * l;
      out.tx = ex / l;
      out.ty = ey / l;
      out.lat = (x - qx) * (ey / l) - (y - qy) * (ex / l);
      out.z = a.z + (b.z - a.z) * Math.max(0, Math.min(1, t));
      out.slope = (b.z - a.z) / l;
    }
  }
}
