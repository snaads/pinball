// The physics lab: one plain table to get the feel right before anything else.
// 240 x 480 table pixels. Playfield runs from x=8 to x=212, the shooter lane from
// x=216 to x=234. Everything on the lower half is mirrored around x=110.

import type { Collider, LightDef, MatKey, SensorDef, TableDef } from '../physics/types.ts';

const MID = 110;
const mx = (x: number) => MID * 2 - x;

const cols: Collider[] = [];
const seg = (ax: number, ay: number, bx: number, by: number, mat: MatKey = 'wall', r = 2, extra: Partial<Collider> = {}) =>
  cols.push({ kind: 'seg', ax, ay, bx, by, r, mat, ...extra } as Collider);
const circle = (x: number, y: number, r: number, mat: MatKey, extra: Partial<Collider> = {}) =>
  cols.push({ kind: 'circle', x, y, r, mat, ...extra } as Collider);

// Outer shell: left wall, the top arch, right wall.
seg(6, 121, 6, 486);
cols.push({ kind: 'arc', x: 121, y: 121, R: 115, r: 2, a0: Math.PI, a1: Math.PI * 2, mat: 'wall' });
seg(236, 121, 236, 486);

// Shooter lane: inner wall and a one-way gate at its top that lets the ball out but not back in.
seg(214, 156, 214, 486);
gate(214, 156, 236, 141, 'shooterGate');

// Left orbit lane (x 8..25), entered from below, loops over the top arch and comes out
// through the shooter lane gate on the right. A one-way gate at the TOP of the lane lets
// those shots through, but stops balls coming round the arch the other way (full
// plunges) and drops them into the upper-left playfield instead of down the lane, which
// sits right above the left outlane. Nothing at the lane's foot sends balls anywhere.
seg(27, 137, 27, 204);
circle(27, 206, 3, 'rubber');
gate(6, 124, 27, 137, 'orbitGate');

function gate(ax: number, ay: number, bx: number, by: number, tag: string) {
  const l = Math.hypot(bx - ax, by - ay);
  seg(ax, ay, bx, by, 'wall', 1.5, { tag, blockSide: [(by - ay) / l, -(bx - ax) / l] as [number, number] });
}

// Top rollover lanes A B C.
for (const x of [72.5, 97.5, 122.5, 147.5]) seg(x, 56, x, 76, 'wall', 2);

// Pop bumpers.
circle(85, 148, 11, 'bumper', { tag: 'bumper1', kick: 'bumper' });
circle(135, 148, 11, 'bumper', { tag: 'bumper2', kick: 'bumper' });
circle(110, 188, 11, 'bumper', { tag: 'bumper3', kick: 'bumper' });

// Stand-up targets on the right wall.
for (const [i, y] of [236, 254, 272].entries()) seg(208.5, y, 208.5, y + 10, 'target', 2.5, { tag: `target${i + 1}` });

// Lower playfield, built for the left side and mirrored.
function lowerSide(m: (x: number) => number, side: 'L' | 'R') {
  // Outlane / inlane divider with a rubber post on top.
  circle(m(24), 330, 3, 'rubber', { tag: `post${side}` });
  seg(m(24), 330, m(24), 378);
  // Inlane guide into the flipper. It ends just past the flipper's pivot, so a cradled
  // ball rests on the flipper itself and rolls down it when you let go.
  seg(m(24), 378, m(60), 420);
  // Slingshot: passive rubber on two sides, the kicker facing the centre.
  const A = [44, 336], B = [44, 373.6], C = [61.1, 393.5];
  seg(m(A[0]), A[1], m(B[0]), B[1], 'rubber');
  seg(m(B[0]), B[1], m(C[0]), C[1], 'rubber');
  seg(m(A[0]), A[1], m(C[0]), C[1], 'sling', 2, { tag: `sling${side}`, kick: 'sling' });
}
lowerSide((x) => x, 'L');
lowerSide(mx, 'R');

// Centre post: rises between the flipper tips for a while after both inlanes are lit.
circle(MID, 455, 3.5, 'rubber', { tag: 'centerPost', toggle: true, off: true });

const sensors: SensorDef[] = [
  { tag: 'laneA', x: 85, y: 66, r: 7 },
  { tag: 'laneB', x: 110, y: 66, r: 7 },
  { tag: 'laneC', x: 135, y: 66, r: 7 },
  { tag: 'orbitL', x: 16, y: 170, r: 8 },
  { tag: 'orbitR', x: 225, y: 126, r: 8 },
  { tag: 'inlaneL', x: 34, y: 350, r: 6 },
  { tag: 'inlaneR', x: mx(34), y: 350, r: 6 },
  { tag: 'outlaneL', x: 15, y: 350, r: 6 },
  { tag: 'outlaneR', x: mx(15), y: 350, r: 6 },
  { tag: 'shooter', x: 225, y: 300, r: 8 },
];

const lights: LightDef[] = [
  { id: 'laneA', x: 85, y: 88, shape: 'dot', color: 'yellow' },
  { id: 'laneB', x: 110, y: 88, shape: 'dot', color: 'yellow' },
  { id: 'laneC', x: 135, y: 88, shape: 'dot', color: 'yellow' },
  { id: 'orbit', x: 20, y: 226, shape: 'arrow', color: 'cyan', angle: -90 },
  { id: 'target1', x: 198, y: 241, shape: 'dot', color: 'red' },
  { id: 'target2', x: 198, y: 259, shape: 'dot', color: 'red' },
  { id: 'target3', x: 198, y: 277, shape: 'dot', color: 'red' },
  { id: 'inlaneL', x: 34, y: 364, shape: 'dot', color: 'green' },
  { id: 'inlaneR', x: mx(34), y: 364, shape: 'dot', color: 'green' },
  { id: 'outlaneL', x: 15, y: 364, shape: 'dot', color: 'red' },
  { id: 'outlaneR', x: mx(15), y: 364, shape: 'dot', color: 'red' },
  { id: 'center', x: MID, y: 300, shape: 'arrow', color: 'yellow', angle: -90, size: 1.5 },
  { id: 'shootAgain', x: MID, y: 404, shape: 'diamond', color: 'red' },
];

export const labTable: TableDef = {
  name: 'Physics Lab',
  width: 240,
  height: 480,
  drainY: 492,
  colliders: cols,
  flippers: [
    { side: 'left', px: 64, py: 428, length: 40, r1: 6.5, r2: 3.5 },
    { side: 'right', px: mx(64), py: 428, length: 40, r1: 6.5, r2: 3.5 },
  ],
  plunger: { x0: 217, x1: 233, restY: 458, maxPull: 20 },
  sensors,
  lights,
  decor: [
    { kind: 'rect', x: 216, y: 150, w: 18, h: 330, color: 'lane' },
    { kind: 'poly', points: [[44, 336], [44, 373.6], [61.1, 393.5]], color: 'sling', outline: 'slingDark', lamp: 'slingL' },
    { kind: 'poly', points: [[mx(44), 336], [mx(44), 373.6], [mx(61.1), 393.5]], color: 'sling', outline: 'slingDark', lamp: 'slingR' },
    { kind: 'poly', points: [[22, 458], [58, 446], [84, 458], [92, 480], [22, 480]], color: 'hud', outline: 'railDark', height: 3 },
    { kind: 'poly', points: [[mx(22), 458], [mx(58), 446], [mx(84), 458], [mx(92), 480], [mx(22), 480]], color: 'hud', outline: 'railDark', height: 3 },
    { kind: 'text', x: MID, y: 250, text: 'PHYSICS LAB', color: 'dim' },
    { kind: 'chevrons', x: 20, y: 250, angle: -90, count: 3, color: 'cyan' },
    { kind: 'chevrons', x: MID, y: 330, angle: -90, count: 2, color: 'yellow' },
  ],
  ballStart: { x: 225, y: 450 },
  feeds: {
    inlaneL: { x: 34, y: 300, vx: 0, vy: 120, label: 'Left inlane' },
    inlaneR: { x: mx(34), y: 300, vx: 0, vy: 120, label: 'Right inlane' },
    dropL: { x: 80, y: 330, vx: 0, vy: 0, label: 'Drop on left flipper' },
    dropR: { x: mx(80), y: 330, vx: 0, vy: 0, label: 'Drop on right flipper' },
    hardL: { x: 180, y: 200, vx: -330, vy: 700, label: 'Fast ball at left flipper' },
    hardR: { x: mx(180), y: 200, vx: 330, vy: 700, label: 'Fast ball at right flipper' },
    center: { x: MID, y: 250, vx: 0, vy: 500, label: 'Down the middle' },
    top: { x: MID, y: 110, vx: 30, vy: 0, label: 'Through the bumpers' },
  },
};
