// Shared parts every board is built from. The lower third (flippers, slingshots, inlanes,
// outlanes, centre post, plunger) is identical on every board, so the flipper feel is
// tuned once and holds everywhere. These numbers match the physics lab exactly.

import type { Collider, LightDef, MatKey, SensorDef, TableDef } from '../physics/types.ts';

export const MID = 110;
export const mx = (x: number) => MID * 2 - x;

export function makeKit() {
  const cols: Collider[] = [];
  const seg = (ax: number, ay: number, bx: number, by: number, mat: MatKey = 'wall', r = 2, extra: Partial<Collider> = {}) =>
    cols.push({ kind: 'seg', ax, ay, bx, by, r, mat, ...extra } as Collider);
  const circle = (x: number, y: number, r: number, mat: MatKey, extra: Partial<Collider> = {}) =>
    cols.push({ kind: 'circle', x, y, r, mat, ...extra } as Collider);
  // A one-way gate: blocks balls on the left of a->b, lets them pass from the right.
  const gate = (ax: number, ay: number, bx: number, by: number, tag: string) => {
    const l = Math.hypot(bx - ax, by - ay);
    seg(ax, ay, bx, by, 'wall', 1.5, { tag, blockSide: [(by - ay) / l, -(bx - ax) / l] as [number, number] });
  };
  return { cols, seg, circle, gate };
}
export type Kit = ReturnType<typeof makeKit>;

// Outer walls, the top arch and the shooter lane with its one-way gate.
export function shell(k: Kit): void {
  k.seg(6, 121, 6, 486);
  k.cols.push({ kind: 'arc', x: 121, y: 121, R: 115, r: 2, a0: Math.PI, a1: Math.PI * 2, mat: 'wall' });
  k.seg(236, 121, 236, 486);
  k.seg(214, 156, 214, 486);
  k.gate(214, 156, 236, 141, 'shooterGate');
}

// Left orbit lane, entered from below, with a one-way gate at its top.
export function orbitLane(k: Kit): void {
  k.seg(27, 137, 27, 204);
  k.circle(27, 206, 3, 'rubber');
  k.gate(6, 124, 27, 137, 'orbitGate');
}

export function topLanes(k: Kit): void {
  for (const x of [72.5, 97.5, 122.5, 147.5]) k.seg(x, 56, x, 76, 'wall', 2);
}

export const SLING = { A: [44, 336], B: [44, 373.6], C: [61.1, 393.5] };

export function lowerThird(k: Kit): void {
  for (const [m, side] of [[(x: number) => x, 'L'], [mx, 'R']] as const) {
    k.circle(m(24), 330, 3, 'rubber', { tag: `post${side}` });
    k.seg(m(24), 330, m(24), 378);
    k.seg(m(24), 378, m(60), 420);
    const { A, B, C } = SLING;
    k.seg(m(A[0]), A[1], m(B[0]), B[1], 'rubber');
    k.seg(m(B[0]), B[1], m(C[0]), C[1], 'rubber');
    k.seg(m(A[0]), A[1], m(C[0]), C[1], 'sling', 2, { tag: `sling${side}`, kick: 'sling' });
  }
  k.circle(MID, 455, 3.5, 'rubber', { tag: 'centerPost', toggle: true, off: true });
}

export const lowerSensors: SensorDef[] = [
  { tag: 'orbitL', x: 16, y: 170, r: 8 },
  { tag: 'orbitR', x: 225, y: 126, r: 8 },
  { tag: 'inlaneL', x: 34, y: 350, r: 6 },
  { tag: 'inlaneR', x: mx(34), y: 350, r: 6 },
  { tag: 'outlaneL', x: 15, y: 350, r: 6 },
  { tag: 'outlaneR', x: mx(15), y: 350, r: 6 },
  { tag: 'shooter', x: 225, y: 300, r: 8 },
];

export function lowerLights(inlane = 'green', outlane = 'red', again = 'red'): LightDef[] {
  return [
    { id: 'inlaneL', x: 34, y: 364, shape: 'dot', color: inlane },
    { id: 'inlaneR', x: mx(34), y: 364, shape: 'dot', color: inlane },
    { id: 'outlaneL', x: 15, y: 364, shape: 'dot', color: outlane },
    { id: 'outlaneR', x: mx(15), y: 364, shape: 'dot', color: outlane },
    { id: 'shootAgain', x: MID, y: 404, shape: 'diamond', color: again },
  ];
}

export function slingPlastics(color = 'sling') {
  const { A, B, C } = SLING;
  return [
    { kind: 'poly' as const, points: [A, B, C], color, outline: 'slingDark', lamp: 'slingL' },
    { kind: 'poly' as const, points: [[mx(A[0]), A[1]], [mx(B[0]), B[1]], [mx(C[0]), C[1]]], color, outline: 'slingDark', lamp: 'slingR' },
  ];
}

export function aprons(color = 'hud') {
  return [
    { kind: 'poly' as const, points: [[22, 458], [58, 446], [84, 458], [92, 480], [22, 480]], color, outline: 'railDark', height: 3 },
    { kind: 'poly' as const, points: [[mx(22), 458], [mx(58), 446], [mx(84), 458], [mx(92), 480], [mx(22), 480]], color, outline: 'railDark', height: 3 },
  ];
}

export const base: Pick<TableDef, 'width' | 'height' | 'drainY' | 'flippers' | 'plunger' | 'ballStart'> = {
  width: 240,
  height: 480,
  drainY: 492,
  flippers: [
    { side: 'left', px: 64, py: 428, length: 40, r1: 6.5, r2: 3.5 },
    { side: 'right', px: mx(64), py: 428, length: 40, r1: 6.5, r2: 3.5 },
  ],
  plunger: { x0: 217, x1: 233, restY: 458, maxPull: 20 },
  ballStart: { x: 225, y: 450 },
};

export const standardFeeds: TableDef['feeds'] = {
  inlaneL: { x: 34, y: 300, vx: 0, vy: 120, label: 'Left inlane' },
  inlaneR: { x: mx(34), y: 300, vx: 0, vy: 120, label: 'Right inlane' },
  dropL: { x: 80, y: 330, vx: 0, vy: 0, label: 'Drop on left flipper' },
  dropR: { x: mx(80), y: 330, vx: 0, vy: 0, label: 'Drop on right flipper' },
  hardL: { x: 180, y: 200, vx: -330, vy: 700, label: 'Fast ball at left flipper' },
  hardR: { x: mx(180), y: 200, vx: 330, vy: 700, label: 'Fast ball at right flipper' },
  center: { x: MID, y: 250, vx: 0, vy: 500, label: 'Down the middle' },
  top: { x: MID, y: 110, vx: 30, vy: 0, label: 'Through the bumpers' },
};
