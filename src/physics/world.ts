// Hand-written pinball physics.
//
// The world steps at a fixed 1200 Hz of game time. At that rate a ball at top speed
// moves at most 2.5 px per step, less than half its radius, so it can never pass
// through a wall or a flipper. Each step:
//   1. flippers and plunger move (driven by their coil / spring),
//   2. balls feel gravity and friction and move,
//   3. contacts are found and resolved with impulses, a few passes deep.
//
// Flippers are real rotating bodies with mass. A ball's shot speed comes from the
// flipper surface speed where it touches (slow near the pivot, fast at the tip),
// and its direction from the flipper angle at the moment it leaves. That is what
// makes timing and contact point matter.

import type { Params } from './params.ts';
import type {
  ArcCollider,
  CircleCollider,
  Collider,
  FlipperDef,
  MatKey,
  SegCollider,
  TableDef,
  WellDef,
} from './types.ts';
import { buildRamp, MOUTH_FLARE, MOUTH_LEN, pointAt, project } from './ramps.ts';
import type { PathHit, Ramp } from './ramps.ts';

export const STEP_HZ = 1200;
export const STEP_DT = 1 / STEP_HZ;
export const MAX_SPEED = 3000;
export const BALL_R = 6;
const REST_SPEED = 35; // below this impact speed, contacts don't bounce (no jitter)
// A ball that touched a flipper this recently is resting on it: the flipper pushes it
// along without bouncing it off. Only a fresh impact bounces.
const CARRY_TIME = 0.004;
const ITERATIONS = 3;
const DEG = Math.PI / 180;

export interface Ball {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  r: number;
  active: boolean;
  // Flipper contact tracking, for shot read-outs.
  touching: number; // flipper index touched this step, -1 if none
  lastTouching: number;
  // A ball that left a swinging flipper; becomes a 'shot' event once it stays clear.
  pendingShot: { flipper: number; at: number } | null;
  // Last time (world.time) the ball touched each flipper.
  flipTouchAt: number[];
  sensorsInside: Set<string>;
  trail: number[];
  // Caught by a gravity well: frozen at its centre until released.
  held: string | null;
  // 0 on the playfield, otherwise the layer of the ramp it is riding.
  layer: number;
  ramp: number; // index into world.ramps, -1 on the playfield
  seg: number; // path segment hint
  z: number; // height of what it rolls on (for drawing)
  stall: number; // how long it has been nearly still on a ramp
  pathS: number; // distance along the ramp it rides
  transited: number; // ramp index whose transit already fired for this ride, -1 if none
  locked: number; // ramp index whose lock already fired for this ride, -1 if none
  wellNear: string | null; // the well whose centre it is passing through right now
}

export interface Flipper {
  def: FlipperDef;
  index: number;
  dir: number; // +1 if "up" increases the world angle, -1 if it decreases it
  phi: number; // 0 = resting down, sweep = fully up
  omega: number; // d(phi)/dt
  pressed: boolean;
  enabled: boolean;
}

export interface Plunger {
  pull: number; // 0..maxPull, how far it is pulled back (down)
  vel: number; // +down, -up
  pulling: boolean;
  target: number | null; // analog pull target (touch / stick), null = keyboard ramp
}

export type PhysEvent =
  | { type: 'hit'; mat: MatKey; tag?: string; speed: number; x: number; y: number }
  | { type: 'kick'; tag: string; kind: 'bumper' | 'sling'; x: number; y: number }
  | { type: 'sensor'; tag: string; ball: number }
  | { type: 'flipper'; index: number; up: boolean }
  | { type: 'shot'; flipper: number; speed: number; angle: number }
  | { type: 'plunger'; speed: number }
  | { type: 'drain'; ball: number }
  | { type: 'capture'; tag: string; ball: number }
  | { type: 'ramp'; id: string; what: 'enter' | 'back' | 'made'; ball: number }
  | { type: 'transit'; id: string; ball: number }
  | { type: 'lock'; id: string; ball: number }
  | { type: 'wellPass'; tag: string; ball: number };

export interface World {
  table: TableDef;
  params: Params;
  colliders: Collider[];
  balls: Ball[];
  flippers: Flipper[];
  plunger: Plunger;
  events: PhysEvent[];
  time: number;
  kickersEnabled: boolean;
  cooldowns: Map<string, number>;
  nextBallId: number;
  litUntil: Map<string, number>; // for rendering flashes of kickers
  ramps: Ramp[];
  wellCharge: Map<string, number>; // 0..1 per chargeable well
  rngState: number; // for random kicks: seeded, so runs stay repeatable
}

export function createWorld(table: TableDef, params: Params): World {
  const colliders = table.colliders.map((c) => withBounds({ ...c } as Collider));
  const ramps: Ramp[] = [];
  (table.ramps ?? []).forEach((def, i) => {
    const { ramp, walls } = buildRamp(def, i);
    ramps.push(ramp);
    for (const wc of walls) colliders.push(withBounds({ ...wc, off: !ramp.open } as Collider));
  });
  for (const r of ramps) for (const c of colliders) if (c.tag === `${r.def.id}Door`) c.off = r.open;
  const flippers: Flipper[] = table.flippers.map((def, index) => ({
    def,
    index,
    dir: def.side === 'left' ? -1 : 1,
    phi: 0,
    omega: 0,
    pressed: false,
    enabled: true,
  }));
  return {
    table,
    params,
    colliders,
    balls: [],
    flippers,
    plunger: { pull: 0, vel: 0, pulling: false, target: null },
    events: [],
    time: 0,
    kickersEnabled: true,
    cooldowns: new Map(),
    nextBallId: 1,
    litUntil: new Map(),
    ramps,
    wellCharge: new Map(),
    rngState: 0x9e3779b9,
  };
}

// Repeatable randomness for the physics (random kicks).
export function worldRandom(w: World): number {
  w.rngState = (w.rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(w.rngState ^ (w.rngState >>> 15), 1 | w.rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function withBounds(c: Collider): Collider {
  if (c.kind === 'seg') {
    c.minX = Math.min(c.ax, c.bx) - c.r;
    c.maxX = Math.max(c.ax, c.bx) + c.r;
    c.minY = Math.min(c.ay, c.by) - c.r;
    c.maxY = Math.max(c.ay, c.by) + c.r;
  } else if (c.kind === 'circle') {
    c.minX = c.x - c.r;
    c.maxX = c.x + c.r;
    c.minY = c.y - c.r;
    c.maxY = c.y + c.r;
  } else {
    const o = c.R + c.r;
    c.minX = c.x - o;
    c.maxX = c.x + o;
    c.minY = c.y - o;
    c.maxY = c.y + o;
  }
  return c;
}

export function addBall(w: World, x: number, y: number, vx = 0, vy = 0): Ball {
  const b: Ball = {
    id: w.nextBallId++,
    x,
    y,
    vx,
    vy,
    spin: 0,
    r: BALL_R,
    active: true,
    touching: -1,
    lastTouching: -1,
    pendingShot: null,
    flipTouchAt: w.flippers.map(() => -1),
    sensorsInside: new Set(),
    trail: [],
    held: null,
    layer: 0,
    ramp: -1,
    seg: 0,
    z: 0,
    stall: 0,
    pathS: 0,
    transited: -1,
    locked: -1,
    wellNear: null,
  };
  w.balls.push(b);
  return b;
}

export function nudge(w: World, dx: number, dy: number): void {
  const s = w.params.nudgeStrength;
  for (const b of w.balls) {
    if (!b.active) continue;
    b.vx += dx * s;
    b.vy += dy * s;
  }
}

// ---------------------------------------------------------------- flippers

export function flipperAngle(w: World, f: Flipper): number {
  const rest = w.params.flipRestAngle * DEG;
  const base = f.def.side === 'left' ? rest : Math.PI - rest;
  return base + f.dir * f.phi;
}

export function flipperInertia(w: World, f: Flipper): number {
  return (w.params.flipMass * f.def.length * f.def.length) / 3;
}

function updateFlipper(w: World, f: Flipper, dt: number): void {
  const p = w.params;
  const sweep = p.flipSweep * DEG;
  const powered = f.pressed && f.enabled;
  f.omega += (powered ? p.flipAccel : -p.flipReturn) * dt;
  f.phi += f.omega * dt;
  if (f.phi >= sweep) {
    f.phi = sweep;
    if (f.omega > 0) f.omega = f.omega > 4 ? -f.omega * p.flipEosBounce : 0;
  } else if (f.phi <= 0) {
    f.phi = 0;
    if (f.omega < 0) f.omega = f.omega < -4 ? -f.omega * p.flipRestBounce : 0;
  }
}

export function setFlipper(w: World, index: number, pressed: boolean): void {
  const f = w.flippers[index];
  if (!f || f.pressed === pressed) return;
  f.pressed = pressed;
  if (f.enabled) w.events.push({ type: 'flipper', index, up: pressed });
}

// Signed distance from (x, y) to the flipper's tapered capsule, with the outward
// normal at the closest point. Based on the "uneven capsule" distance function.
export function flipperDistance(
  w: World,
  f: Flipper,
  x: number,
  y: number,
  out: { d: number; nx: number; ny: number },
): void {
  const a = flipperAngle(w, f);
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const { px, py, length: L, r1, r2 } = f.def;
  const dx = x - px;
  const dy = y - py;
  const u = dx * ux + dy * uy; // along the flipper
  const wv = -dx * uy + dy * ux; // across it
  const qx = Math.abs(wv);
  const qy = u;
  const b = (r1 - r2) / L;
  const ca = Math.sqrt(1 - b * b);
  const k = -b * qx + ca * qy;
  let d: number;
  let nlx: number;
  let nly: number;
  if (k < 0) {
    const len = Math.hypot(qx, qy) || 1e-9;
    d = len - r1;
    nlx = qx / len;
    nly = qy / len;
  } else if (k > ca * L) {
    const ey = qy - L;
    const len = Math.hypot(qx, ey) || 1e-9;
    d = len - r2;
    nlx = qx / len;
    nly = ey / len;
  } else {
    d = qx * ca + qy * b - r1;
    nlx = ca;
    nly = b;
  }
  if (wv < 0) nlx = -nlx;
  out.d = d;
  out.nx = -nlx * uy + nly * ux;
  out.ny = nlx * ux + nly * uy;
}

// ---------------------------------------------------------------- plunger

function updatePlunger(w: World, dt: number): void {
  const pl = w.plunger;
  const def = w.table.plunger;
  const p = w.params;
  if (pl.pulling) {
    const target = pl.target ?? def.maxPull;
    const rate = def.maxPull / Math.max(0.05, p.plungerPullTime);
    const prev = pl.pull;
    if (pl.target === null) pl.pull = Math.min(target, pl.pull + rate * dt);
    else {
      // Analog (finger / stick): follow the hand closely, a full pull in ~50 ms.
      const follow = (def.maxPull / 0.05) * dt;
      pl.pull += Math.max(-follow, Math.min(follow, target - pl.pull));
    }
    pl.pull = Math.max(0, Math.min(def.maxPull, pl.pull));
    pl.vel = (pl.pull - prev) / dt;
  } else if (pl.pull > 0 || pl.vel !== 0) {
    const k = (p.plungerPower / def.maxPull) ** 2;
    pl.vel -= k * pl.pull * dt;
    pl.pull += pl.vel * dt;
    if (pl.pull <= 0) {
      if (pl.vel < -50) w.events.push({ type: 'plunger', speed: -pl.vel });
      pl.pull = 0;
      pl.vel = 0;
    }
  }
}

export function setPlunger(w: World, pulling: boolean, target: number | null = null): void {
  w.plunger.pulling = pulling;
  w.plunger.target = target;
}

// ---------------------------------------------------------------- contacts

interface MatProps {
  soft: number;
  hard: number;
  falloff: number;
  friction: number;
}

function material(p: Params, mat: MatKey): MatProps {
  switch (mat) {
    case 'flipper':
      return { soft: p.flipBounce, hard: p.flipBounceHard, falloff: p.flipFalloff, friction: p.flipFriction };
    case 'rubber':
    case 'sling':
      return { soft: p.rubberBounce, hard: p.rubberBounce * 0.7, falloff: 1200, friction: p.rubberFriction };
    case 'bumper':
      return { soft: p.rubberBounce * 0.9, hard: p.rubberBounce * 0.6, falloff: 1200, friction: 0.2 };
    case 'plunger':
      return { soft: 0.15, hard: 0.15, falloff: 1000, friction: 0.05 };
    // Ramp and tube walls: slick and dead, so a glancing hit guides the ball along
    // instead of bouncing it about and killing its speed.
    case 'rail':
      return { soft: 0.12, hard: 0.06, falloff: 1500, friction: 0.02 };
    case 'target':
      return { soft: p.wallBounce * 0.9, hard: p.wallBounce * 0.6, falloff: 1000, friction: p.wallFriction };
    default:
      return { soft: p.wallBounce, hard: p.wallBounce * 0.75, falloff: 1500, friction: p.wallFriction };
  }
}

// Resolve one contact between ball b and a surface. n points from the surface to the
// ball centre, pen is the overlap, (sx, sy) the surface velocity at the contact point.
// If the surface is a flipper, the flipper receives the opposite impulse.
// Returns the approach speed (0 if the ball was already moving away).
function resolve(
  w: World,
  b: Ball,
  nx: number,
  ny: number,
  pen: number,
  mat: MatKey,
  sx: number,
  sy: number,
  flip: Flipper | null,
  cx: number,
  cy: number,
  carry = false,
): number {
  b.x += nx * pen;
  b.y += ny * pen;
  const r = b.r;
  const vcx = b.vx + b.spin * r * ny - sx;
  const vcy = b.vy - b.spin * r * nx - sy;
  const vn = vcx * nx + vcy * ny;
  if (vn >= 0) return 0;

  const tx = -ny;
  const ty = nx;
  let invIf = 0;
  let rfn = 0;
  let rft = 0;
  if (flip) {
    const rx = cx - flip.def.px;
    const ry = cy - flip.def.py;
    rfn = rx * ny - ry * nx;
    rft = rx * ty - ry * tx;
    invIf = 1 / flipperInertia(w, flip);
    // Pushing a flipper into its stop: the stop takes it, the flipper is rigid.
    const sweep = w.params.flipSweep * DEG;
    const dPhi = -rfn * flip.dir;
    if ((flip.phi <= 1e-4 && dPhi < 0) || (flip.phi >= sweep - 1e-4 && dPhi > 0)) invIf = 0;
  }

  const m = material(w.params, mat);
  const speedIn = -vn;
  const bounce = w.params.bounce;
  const e =
    carry || speedIn < REST_SPEED
      ? 0
      : Math.min(0.98, (m.hard + (m.soft - m.hard) * Math.exp(-speedIn / m.falloff)) * bounce);
  const kn = 1 + rfn * rfn * invIf;
  const jn = ((1 + e) * speedIn) / kn;
  b.vx += jn * nx;
  b.vy += jn * ny;
  if (flip) flip.omega += flip.dir * (-rfn * jn * invIf);

  // Friction: grips the ball's surface, turning sliding into spin.
  const vcx2 = b.vx + b.spin * r * ny - sx;
  const vcy2 = b.vy - b.spin * r * nx - sy;
  const vt = vcx2 * tx + vcy2 * ty;
  const invIb = 1 / (0.4 * r * r);
  const kt = 1 + r * r * invIb + rft * rft * invIf;
  let jt = -vt / kt;
  const maxF = m.friction * jn;
  if (jt > maxF) jt = maxF;
  else if (jt < -maxF) jt = -maxF;
  b.vx += jt * tx;
  b.vy += jt * ty;
  b.spin -= r * jt * invIb;
  if (flip) flip.omega += flip.dir * (-rft * jt * invIf);
  return speedIn;
}

const tmp = { d: 0, nx: 0, ny: 0 };

function collideStatic(w: World, b: Ball, c: Collider, first: boolean): void {
  if (c.off) return;
  if ((c.layer ?? 0) !== b.layer && c.layer2 !== b.layer) return;
  if (b.x + b.r < c.minX! || b.x - b.r > c.maxX! || b.y + b.r < c.minY! || b.y - b.r > c.maxY!) return;
  let nx = 0;
  let ny = 0;
  let dist = 0;
  let reach = 0;
  if (c.kind === 'seg') {
    if (!segContact(c, b)) return;
    nx = segN.nx;
    ny = segN.ny;
    dist = segN.d;
    reach = c.r + b.r;
  } else if (c.kind === 'circle') {
    const dx = b.x - c.x;
    const dy = b.y - c.y;
    dist = Math.hypot(dx, dy);
    reach = c.r + b.r;
    if (dist >= reach) return;
    if (dist < 1e-9) {
      nx = 0;
      ny = -1;
    } else {
      nx = dx / dist;
      ny = dy / dist;
    }
  } else {
    if (!arcContact(c, b)) return;
    nx = segN.nx;
    ny = segN.ny;
    dist = segN.d;
    reach = c.r + b.r;
  }
  const pen = reach - dist;
  const cx = b.x - nx * reach;
  const cy = b.y - ny * reach;
  const speed = resolve(w, b, nx, ny, pen, c.mat, c.vx ?? 0, c.vy ?? 0, null, cx, cy);
  if (!first) return;

  const tag = c.tag;
  if (w.kickersEnabled && tag && 'kick' in c && c.kick) {
    const ready = (w.cooldowns.get(tag) ?? -1) <= w.time;
    if (c.kick === 'bumper' && ready && speed > 5) {
      let kx = nx, ky = ny;
      if (c.kind === 'circle' && c.kickRandom) {
        const a = (worldRandom(w) * 2 - 1) * c.kickRandom;
        kx = nx * Math.cos(a) - ny * Math.sin(a);
        ky = nx * Math.sin(a) + ny * Math.cos(a);
      }
      b.vx += kx * w.params.bumperKick * w.params.kickers;
      b.vy += ky * w.params.bumperKick * w.params.kickers;
      w.cooldowns.set(tag, w.time + 0.06);
      w.litUntil.set(tag, w.time + 0.12);
      w.events.push({ type: 'kick', tag, kind: 'bumper', x: cx, y: cy });
      return;
    }
    const min = c.kind === 'seg' && c.kickMin !== undefined ? c.kickMin : w.params.slingThreshold;
    if (c.kick === 'sling' && ready && speed > min) {
      b.vx += nx * w.params.slingKick * w.params.kickers;
      b.vy += ny * w.params.slingKick * w.params.kickers;
      w.cooldowns.set(tag, w.time + 0.1);
      w.litUntil.set(tag, w.time + 0.12);
      w.events.push({ type: 'kick', tag, kind: 'sling', x: cx, y: cy });
      return;
    }
  }
  if (speed > 40) w.events.push({ type: 'hit', mat: c.mat, tag, speed, x: cx, y: cy });
}

const segN = { d: 0, nx: 0, ny: 0 };

function segContact(c: SegCollider, b: Ball): boolean {
  const ex = c.bx - c.ax;
  const ey = c.by - c.ay;
  const len2 = ex * ex + ey * ey;
  let t = len2 > 0 ? ((b.x - c.ax) * ex + (b.y - c.ay) * ey) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = c.ax + ex * t;
  const qy = c.ay + ey * t;
  const dx = b.x - qx;
  const dy = b.y - qy;
  const d = Math.hypot(dx, dy);
  if (d >= c.r + b.r) return false;
  if (c.blockSide) {
    const side = (b.x - c.ax) * c.blockSide[0] + (b.y - c.ay) * c.blockSide[1];
    if (side <= 0) return false;
  }
  if (d < 1e-9) {
    // Exactly on the line: push out along the segment's normal.
    const l = Math.sqrt(len2) || 1;
    segN.nx = -ey / l;
    segN.ny = ex / l;
    segN.d = 0;
    return true;
  }
  segN.nx = dx / d;
  segN.ny = dy / d;
  segN.d = d;
  return true;
}

function arcContact(c: ArcCollider, b: Ball): boolean {
  const dx = b.x - c.x;
  const dy = b.y - c.y;
  const dc = Math.hypot(dx, dy);
  let ang = Math.atan2(dy, dx);
  while (ang < c.a0) ang += Math.PI * 2;
  while (ang > c.a0 + Math.PI * 2) ang -= Math.PI * 2;
  if (ang <= c.a1) {
    const d = Math.abs(dc - c.R);
    if (d >= c.r + b.r || dc < 1e-9) return false;
    const s = dc > c.R ? 1 : -1;
    segN.nx = (dx / dc) * s;
    segN.ny = (dy / dc) * s;
    segN.d = d;
    return true;
  }
  // Beyond the ends: round caps.
  let best = Infinity;
  for (const a of [c.a0, c.a1]) {
    const ex = c.x + Math.cos(a) * c.R;
    const ey = c.y + Math.sin(a) * c.R;
    const d = Math.hypot(b.x - ex, b.y - ey);
    if (d < best && d < c.r + b.r && d > 1e-9) {
      best = d;
      segN.nx = (b.x - ex) / d;
      segN.ny = (b.y - ey) / d;
      segN.d = d;
    }
  }
  return best < Infinity;
}

function collideFlipper(w: World, b: Ball, f: Flipper): boolean {
  const reachMax = f.def.length + f.def.r1 + b.r + 2;
  const qx = b.x - f.def.px;
  const qy = b.y - f.def.py;
  if (qx * qx + qy * qy > reachMax * reachMax) return false;
  flipperDistance(w, f, b.x, b.y, tmp);
  if (tmp.d >= b.r) return false;
  const nx = tmp.nx;
  const ny = tmp.ny;
  const pen = b.r - tmp.d;
  const cx = b.x - nx * tmp.d;
  const cy = b.y - ny * tmp.d;
  // Surface velocity: omega_world x r.
  const ow = f.dir * f.omega;
  const rx = cx - f.def.px;
  const ry = cy - f.def.py;
  const sx = -ow * ry;
  const sy = ow * rx;
  const carry = w.time - (b.flipTouchAt[f.index] ?? -1) < CARRY_TIME;
  b.flipTouchAt[f.index] = w.time;
  const speed = resolve(w, b, nx, ny, pen, 'flipper', sx, sy, f, cx, cy, carry);
  if (speed > 60) w.events.push({ type: 'hit', mat: 'flipper', speed, x: cx, y: cy });
  return true;
}

function collidePlunger(w: World, b: Ball): void {
  const def = w.table.plunger;
  const y = def.restY + w.plunger.pull;
  if (b.x < def.x0 - b.r || b.x > def.x1 + b.r) return;
  const seg: SegCollider = { kind: 'seg', ax: def.x0, ay: y, bx: def.x1, by: y, r: 1.5, mat: 'plunger' };
  if (!segContact(seg, b)) return;
  const pen = seg.r + b.r - segN.d;
  resolve(w, b, segN.nx, segN.ny, pen, 'plunger', 0, w.plunger.vel, null, b.x, y);
}

function collideBalls(a: Ball, b: Ball): void {
  if (a.layer !== b.layer) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const reach = a.r + b.r;
  if (d >= reach || d < 1e-9) return;
  const nx = dx / d;
  const ny = dy / d;
  const pen = (reach - d) / 2;
  a.x -= nx * pen;
  a.y -= ny * pen;
  b.x += nx * pen;
  b.y += ny * pen;
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vn >= 0) return;
  const j = (-(1 + 0.92) * vn) / 2;
  a.vx -= j * nx;
  a.vy -= j * ny;
  b.vx += j * nx;
  b.vy += j * ny;
}

// ---------------------------------------------------------------- step

export function step(w: World, dt = STEP_DT): void {
  const p = w.params;
  w.time += dt;
  for (const f of w.flippers) updateFlipper(w, f, dt);
  updatePlunger(w, dt);

  moveColliders(w);
  const wells = w.table.wells;
  const upperG = w.table.upper?.gravity ?? 1;
  for (const b of w.balls) {
    if (!b.active || b.held) continue;
    if (b.layer > 0) rampSlope(w, b, dt);
    else if (wells) pullWells(w, b, wells, dt);
    if (b.held) continue;
    // Up in the stage (above the board) gravity can be different: moon gravity.
    b.vy += p.gravity * (b.layer === 0 && b.y < 0 ? upperG : 1) * dt;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 0) {
      const s = Math.max(0, sp - p.rollingFriction * dt) / sp;
      b.vx *= s;
      b.vy *= s;
    }
    b.spin *= Math.max(0, 1 - p.spinDamping * dt);
    clampSpeed(b);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.lastTouching = b.touching;
    b.touching = -1;
    if (w.ramps.length) updateRampState(w, b);
  }

  for (let it = 0; it < ITERATIONS; it++) {
    const first = it === 0;
    for (const b of w.balls) {
      if (!b.active || b.held) continue;
      for (const c of w.colliders) collideStatic(w, b, c, first);
      if (b.layer !== 0) continue;
      for (const f of w.flippers) if (collideFlipper(w, b, f)) b.touching = f.index;
      collidePlunger(w, b);
    }
    for (let i = 0; i < w.balls.length; i++) {
      for (let j = i + 1; j < w.balls.length; j++) {
        if (w.balls[i].active && w.balls[j].active) collideBalls(w.balls[i], w.balls[j]);
      }
    }
  }

  for (const b of w.balls) {
    if (!b.active || b.held) continue;
    clampSpeed(b);
    // Shot read-out: a ball that leaves a powered flipper and stays clear for 25 ms.
    // (While a flipper carries the ball the contact flickers, so wait it out.)
    if (b.touching >= 0) {
      b.pendingShot = w.flippers[b.touching].pressed ? { flipper: b.touching, at: w.time } : null;
    } else if (b.pendingShot && w.time - b.pendingShot.at > 0.025) {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 300 && b.vy < 0) {
        const angle = Math.atan2(-b.vy, b.vx) / DEG;
        w.events.push({ type: 'shot', flipper: b.pendingShot.flipper, speed: sp, angle });
      }
      b.pendingShot = null;
    }
    for (const s of w.table.sensors) {
      if ((s.layer ?? 0) !== b.layer) continue;
      const inside = (b.x - s.x) ** 2 + (b.y - s.y) ** 2 < s.r * s.r;
      const was = b.sensorsInside.has(s.tag);
      if (inside && !was) {
        b.sensorsInside.add(s.tag);
        w.events.push({ type: 'sensor', tag: s.tag, ball: b.id });
      } else if (!inside && was) b.sensorsInside.delete(s.tag);
    }
    if ((b.y > w.table.drainY && b.layer === 0) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
      b.active = false;
      w.events.push({ type: 'drain', ball: b.id });
    }
  }
  if (w.balls.some((b) => !b.active)) w.balls = w.balls.filter((b) => b.active);
}

// ---------------------------------------------------------------- ramps

const hit: PathHit = { s: 0, lat: 0, z: 0, tx: 0, ty: 0, slope: 0, seg: 0 };

// Uphill slows the ball, downhill speeds it up.
function rampSlope(w: World, b: Ball, dt: number): void {
  const r = w.ramps[b.ramp];
  if (!r) return;
  project(r, b.x, b.y, b.seg, hit);
  // Real gravity, for slopes: a ramp climbing 1 pixel per 5 travelled slows the ball by
  // about rampGravity / 5.
  let a = -w.params.rampGravity * hit.slope;
  // In the funnel, ease the ball towards the middle so it doesn't ping-pong between the
  // walls (as much as the ramp help allows).
  const help = w.params.rampHelp;
  if (hit.s < (r.def.mouth ?? MOUTH_LEN) && help > 0) {
    const nx = hit.ty, ny = -hit.tx;
    const vl = b.vx * nx + b.vy * ny;
    const k = Math.min(1, dt * 30 * help);
    const want = -hit.lat * 8;
    b.vx += nx * (want - vl) * k;
    b.vy += ny * (want - vl) * k;
  }
  // Safety net: a ball that has stalled on a ramp is eased back towards the mouth.
  b.stall = Math.hypot(b.vx, b.vy) < 8 ? b.stall + dt : 0;
  if (b.stall > 0.4) a -= 300;
  b.vx += hit.tx * a * dt;
  b.vy += hit.ty * a * dt;
  // Turbo: near the end the ball is pushed up to speed.
  const tb = r.def.turbo;
  if (tb && hit.s >= tb.from) {
    const fwd = b.vx * hit.tx + b.vy * hit.ty;
    if (fwd < tb.speed) {
      const add = Math.min(tb.speed - fwd, 4000 * dt);
      b.vx += hit.tx * add;
      b.vy += hit.ty * add;
    }
  }
  // Committed to a transit: the ramp carries the ball the rest of the way.
  const carry = r.def.transit?.carry;
  if (carry && b.transited === r.index) {
    const fwd = b.vx * hit.tx + b.vy * hit.ty;
    if (fwd < carry) {
      b.vx += hit.tx * (carry - fwd);
      b.vy += hit.ty * (carry - fwd);
    }
  }
}

// Getting on at a mouth, rolling back out, and dropping off the far end.
function updateRampState(w: World, b: Ball): void {
  if (b.layer === 0) {
    for (const r of w.ramps) {
      if (!r.open) continue;
      const p0 = r.pts[0], p1 = r.pts[Math.min(3, r.pts.length - 1)];
      const tl = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
      const tx = (p1.x - p0.x) / tl, ty = (p1.y - p0.y) / tl;
      const u = (b.x - p0.x) * tx + (b.y - p0.y) * ty;
      const v = (b.x - p0.x) * ty - (b.y - p0.y) * tx;
      if (u >= 0 && u <= 10 && Math.abs(v) <= r.def.width / 2 + MOUTH_FLARE * 0.7 && b.vx * tx + b.vy * ty > 0) {
        b.layer = r.layer;
        b.ramp = r.index;
        b.seg = 0;
        b.z = p0.z;
        b.pathS = 0;
        b.transited = -1;
        b.locked = -1;
        // A little cheating: the mouth turns the ball to go straight in and relays its
        // sideways speed forward, so a shot at an angle keeps its momentum.
        const help = w.params.rampHelp;
        const sp = Math.hypot(b.vx, b.vy);
        const fwd = b.vx * tx + b.vy * ty;
        const lat = b.vx * ty - b.vy * tx;
        const speed = fwd + (sp - fwd) * help;
        b.vx = tx * speed + ty * lat * (1 - help);
        b.vy = ty * speed - tx * lat * (1 - help);
        w.events.push({ type: 'ramp', id: r.def.id, what: 'enter', ball: b.id });
        return;
      }
    }
    return;
  }
  const r = w.ramps[b.ramp];
  if (!r) {
    b.layer = 0;
    b.ramp = -1;
    return;
  }
  project(r, b.x, b.y, b.seg, hit);
  b.seg = hit.seg;
  b.z = hit.z;
  // Passing a transit's commit point, moving forward: the game takes over from here.
  const tr = r.def.transit;
  if (tr && b.transited !== r.index && b.pathS < tr.commit && hit.s >= tr.commit && b.vx * hit.tx + b.vy * hit.ty > 10) {
    b.transited = r.index;
    w.events.push({ type: 'transit', id: r.def.id, ball: b.id });
  }
  if (r.def.lock !== undefined && b.locked !== r.index && b.pathS < r.def.lock && hit.s >= r.def.lock && b.vx * hit.tx + b.vy * hit.ty > 10) {
    b.locked = r.index;
    w.events.push({ type: 'lock', id: r.def.id, ball: b.id });
  }
  b.pathS = hit.s;
  const off = (what: 'back' | 'made') => {
    b.layer = 0;
    b.ramp = -1;
    b.z = 0;
    b.transited = -1;
    if (what === 'made' && r.def.exit) {
      // Start exactly at the end and arc onto the aim point (same path every time).
      const end = r.pts[r.pts.length - 1];
      const [ax, ay] = r.def.exit.aim;
      const vy = r.def.exit.vy ?? 60;
      const g = w.params.gravity;
      const t = (-vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, ay - end.y))) / g;
      b.x = end.x;
      b.y = end.y;
      b.vx = (ax - end.x) / Math.max(0.05, t);
      b.vy = vy;
      b.spin = 0;
    }
    w.events.push({ type: 'ramp', id: r.def.id, what, ball: b.id });
  };
  if (hit.s < -3) off('back');
  else if (hit.s > r.len && r.def.then && w.ramps.find((x) => x.def.id === r.def.then)?.open) {
    // A track switch: straight on to the next ramp, keeping the ball's speed.
    const next = w.ramps.find((x) => x.def.id === r.def.then)!;
    w.events.push({ type: 'ramp', id: r.def.id, what: 'made', ball: b.id });
    b.layer = next.layer;
    b.ramp = next.index;
    b.seg = 0;
    b.pathS = 0;
    b.transited = -1;
    b.locked = -1;
    w.events.push({ type: 'ramp', id: next.def.id, what: 'enter', ball: b.id });
  } else if (hit.s > r.len) off('made');
  else if (Math.abs(hit.lat) > r.def.width * 1.5) {
    // Lost the track (shouldn't happen): search the whole path once before giving up.
    project(r, b.x, b.y, 0, hit, true);
    if (Math.abs(hit.lat) > r.def.width * 1.5) off('made');
    else b.seg = hit.seg;
  }
}

// Gravity wells: pull towards the centre, drag the ball near the core so it can't orbit
// for ever, and catch a slow ball that reaches the core.
function pullWells(w: World, b: Ball, wells: WellDef[], dt: number): void {
  for (const wd of wells) {
    const dx = wd.x - b.x;
    const dy = wd.y - b.y;
    const r = Math.hypot(dx, dy);
    // A charged well reaches further and catches in a wider core.
    const c = w.wellCharge.get(wd.tag) ?? 0;
    const radius = wd.charge ? wd.radius * (0.85 + 0.35 * c) : wd.radius;
    const core = wd.charge ? wd.core * (1 + 0.9 * c) : wd.core;
    // Shooting right through the centre (without being caught) is reported, once per pass.
    if (b.wellNear === wd.tag && r > core * 2.5) b.wellNear = null;
    if (r >= radius || r < 1e-6) continue;
    const k = wd.charge ? wd.charge.base + (1 - wd.charge.base) * c : 1;
    const kc = wd.charge ? (wd.charge.captureBase ?? wd.charge.base) + (1 - (wd.charge.captureBase ?? wd.charge.base)) * c : 1;
    const a = wd.strength * k * (1 - r / radius);
    b.vx += (dx / r) * a * dt;
    b.vy += (dy / r) * a * dt;
    if (r < radius * 0.35) {
      const k = Math.max(0, 1 - 1.2 * dt);
      b.vx *= k;
      b.vy *= k;
    }
    const ready = (w.cooldowns.get(wd.tag) ?? -1) <= w.time;
    const capSpeed = wd.captureSpeed * kc;
    const sp = Math.hypot(b.vx, b.vy);
    if (ready && r < core && sp < capSpeed) {
      b.held = wd.tag;
      b.x = wd.x;
      b.y = wd.y;
      b.vx = b.vy = b.spin = 0;
      w.events.push({ type: 'capture', tag: wd.tag, ball: b.id });
      return;
    }
    // Too fast to catch, right through the centre: a pass (it may charge the well up, so
    // don't catch the ball on this same pass).
    if (ready && r < Math.max(core * 1.2, 14) && b.wellNear !== wd.tag && sp >= capSpeed) {
      b.wellNear = wd.tag;
      w.cooldowns.set(wd.tag, w.time + 0.25);
      w.events.push({ type: 'wellPass', tag: wd.tag, ball: b.id });
    }
  }
}

// Let a caught ball go with the given velocity. The well ignores it for `cooldown` s.
// Hold a ball where it is (a lock), or put it on a ramp at distance s and hold it there.
export function holdBall(w: World, b: Ball, tag: string, rampId?: string, s?: number): void {
  if (rampId !== undefined && s !== undefined) {
    const r = w.ramps.find((x) => x.def.id === rampId);
    if (r) {
      const p = pointAt(r, s);
      b.x = p.x;
      b.y = p.y;
      b.z = p.z;
      b.layer = r.layer;
      b.ramp = r.index;
      b.seg = p.seg;
      b.pathS = s;
      b.locked = r.index;
      b.transited = -1;
    }
  }
  b.held = tag;
  b.vx = b.vy = b.spin = 0;
}

// Send a held ball on a ramp off along its path at `speed`.
export function launchOnRamp(w: World, b: Ball, speed: number): void {
  const r = w.ramps[b.ramp];
  b.held = null;
  if (!r) return;
  const p = pointAt(r, b.pathS);
  b.vx = p.tx * speed;
  b.vy = p.ty * speed;
}

// Open (raise) or close (sink) a retractable ramp: its walls come and go, and its door
// closes its mouth off while it's in.
export function setRampOpen(w: World, id: string, open: boolean): void {
  const r = w.ramps.find((x) => x.def.id === id);
  if (!r || r.open === open) return;
  r.open = open;
  for (const c of w.colliders) {
    if (c.tag === `${id}Wall`) c.off = !open;
    else if (c.tag === `${id}Door`) c.off = open;
  }
}

// Floating parts move along their orbits; their velocity feeds into collisions.
function moveColliders(w: World): void {
  for (const c of w.colliders) {
    if (c.kind !== 'circle' || !c.orbit) continue;
    const o = c.orbit;
    const om = (Math.PI * 2) / o.period;
    const a = w.time * om + o.phase;
    c.x = o.cx + Math.cos(a) * o.rx;
    c.y = o.cy + Math.sin(a) * o.ry;
    c.vx = -Math.sin(a) * o.rx * om;
    c.vy = Math.cos(a) * o.ry * om;
    c.minX = c.x - c.r;
    c.maxX = c.x + c.r;
    c.minY = c.y - c.r;
    c.maxY = c.y + c.r;
  }
}

export function releaseBall(w: World, b: Ball, vx: number, vy: number, cooldown = 1.5): void {
  if (b.held) w.cooldowns.set(b.held, w.time + cooldown);
  b.held = null;
  b.vx = vx;
  b.vy = vy;
}

function clampSpeed(b: Ball): void {
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > MAX_SPEED) {
    const s = MAX_SPEED / sp;
    b.vx *= s;
    b.vy *= s;
  }
}

export function setColliderOn(w: World, tag: string, on: boolean): void {
  for (const c of w.colliders) if (c.tag === tag) c.off = !on;
}

// Kept for renderers and tests that want the raw circle list.
export function bumpers(w: World): CircleCollider[] {
  return w.colliders.filter((c): c is CircleCollider => c.kind === 'circle' && c.kick === 'bumper');
}
