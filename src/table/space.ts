// Board 1: Moonshot. Fuel the rocket, launch to the moon, stay out of the black hole.
//
// Upper left: the rocket on its launch pad, with the launch tube climbing past it, over the
// top of the board and into the moon stage. Upper right: the planet field. The fuel ramp
// climbs the right side and crosses the top over the launch tube; a track switch at its
// end can drop the ball into the launch pad. The black hole in the middle charges up as you
// shoot through it. The lower third is the shared, tested one.

import type { Collider, LightDef, RampDef, SensorDef, TableDef } from '../physics/types.ts';
import { normalAt, samplePath } from '../physics/ramps.ts';
import { aprons, base, lowerSensors, lowerThird, makeKit, MID, mx, orbitLane, shell, slingPlastics, standardFeeds } from './kit.ts';

const DEG = Math.PI / 180;
const k = makeKit();
shell(k);
orbitLane(k);

// Warp lanes, moved right to make room for the rocket.
// Short, slim walls: balls dropping in off the top arch slip in rather than bounce off.
for (const x of [112.5, 137.5, 162.5, 187.5]) k.seg(x, 56, x, 68, 'wall', 1.5);

// The planet field, and a planet under the fuel ramp on the right. (The top left corner has
// no room for one: the orbit shot, the full plunger shot and the drop off the fuel ramp
// all pass through it.)
k.circle(122, 122, 11, 'bumper', { tag: 'bumper1', kick: 'bumper' });
k.circle(162, 116, 11, 'bumper', { tag: 'bumper2', kick: 'bumper' });
k.circle(142, 160, 11, 'bumper', { tag: 'bumper3', kick: 'bumper' });
k.circle(185, 161, 7, 'bumper', { tag: 'bumper4', kick: 'bumper' });
// A planet left of the black hole, in front of the launch tube: it sinks away into the
// board while the rocket is full (so it never gets in the way of the launch).
k.circle(68, 234, 9, 'bumper', { tag: 'bumper5', kick: 'bumper', toggle: true });

// The orbit's entrance: a soft curved guide on the left wall just below it. A shot that
// comes in a little low slides up along it into the lane instead of bouncing away.
export const ORBIT_GUIDE: [number, number][] = [[13, 258], [10, 242], [9, 226], [9, 212]];
for (let i = 0; i < ORBIT_GUIDE.length - 1; i++) {
  const [a, b] = [ORBIT_GUIDE[i], ORBIT_GUIDE[i + 1]];
  k.seg(a[0], a[1], b[0], b[1], 'rail', 1.5, { tag: 'orbitGuide' });
}

// The rocket hovers over its launch pad (the ball rolls underneath it), with the gantry
// tower beside it.
export const STAGE_RIM = 16;
export const ROCKET = { x: 88, nose: 82, base: 146, pad: { x: 88, y: 154 } };
k.seg(73, 98, 73, 152, 'wall', 1.5, { tag: 'gantry' });

// Beacons on the right wall: satellite dishes (the art draws them round their targets).
// Light all three and they beam up a SHIELD across an outlane.
// Dug well into the wall: only their faces stick out.
export const DISHES = [268, 286, 304].map((y, i) => ({ tag: `beacon${i + 1}`, x: 212, y: y + 5, tip: [205, y + 5] as [number, number] }));
for (const d of DISHES) k.seg(210.5, d.y - 5, 210.5, d.y + 5, 'target', 2.5, { tag: d.tag, hidden: true });
export const BEAM_MEET: [number, number] = [184, 292];
export const SHIELDS = { L: [8.5, 343, 21.5, 343], R: [mx(21.5), 343, mx(8.5), 343] } as const;
// The launch button, seen from the side: a big red movie-style button on a thin base plate
// on the wall. Only the plate shows until the rocket is full; then the button slides out
// of it towards the arrow (and the target moves out with it). A dashed light line in the
// gate's cyan runs from it to the gate.
export const KEY = { base: 10, out: 9, y0: 265, y1: 279 };
export const keyX = (out: number) => KEY.base - 1.5 + KEY.out * out; // the target's x
k.seg(keyX(0), KEY.y0, keyX(0), KEY.y1, 'target', 2.5, { tag: 'launchKey', hidden: true });

lowerThird(k);
// A small kink low on the left wall: a ball falling down along it is nudged over towards
// the inlane, so fewer drop straight into the left outlane (in tests, about half).
k.seg(8, 300, 13, 310, 'wall', 1.5, { tag: 'outlaneGuideL' });

// The asteroid storm: five rocks above the flippers, hidden until a storm starts.
export const STORM = [[84, 370], [106, 358], [128, 366], [96, 392], [120, 390]];
STORM.forEach(([x, y], i) => {
  k.circle(x, y, 6, 'bumper', {
    tag: `storm${i + 1}`,
    kick: 'bumper',
    kickRandom: 0.55,
    toggle: true,
    off: true,
    orbit: { cx: x, cy: y, rx: 3, ry: 2, period: 2.2 + i * 0.3, phase: i * 1.3, z: 5 },
  } as Partial<Collider>);
});

// ---- The moon stage, above the board (y < 0): a round bowl with five moons and a belt of
// floating asteroids, and three moon rocks on its upper wall.
export const STAGE = { x: MID, y: -112, R: 92 };
k.cols.push({ kind: 'arc', x: STAGE.x, y: STAGE.y, R: STAGE.R, r: 2, a0: 110 * DEG, a1: 430 * DEG, mat: 'wall' });
const fl = [STAGE.x + Math.cos(110 * DEG) * STAGE.R, STAGE.y + Math.sin(110 * DEG) * STAGE.R];
const fr = [STAGE.x + Math.cos(70 * DEG) * STAGE.R, STAGE.y + Math.sin(70 * DEG) * STAGE.R];
k.seg(fl[0], fl[1], MID - 8.5, -10);
k.seg(fr[0], fr[1], MID + 8.5, -10);
// While the return rail is sunk into the board, a launch pad closes the funnel and kicks
// the ball back up into the moons.
k.seg(MID - 8.5, -10, MID + 8.5, -10, 'sling', 1.5, { tag: 'wireCDoor', toggle: true, kick: 'sling', kickMin: 0 });
[-90, -30, 15, 165, 210].forEach((deg, i) => {
  k.circle(STAGE.x + Math.cos(deg * DEG) * 64, STAGE.y + Math.sin(deg * DEG) * 64, 9, 'bumper', { tag: `moon${i + 1}`, kick: 'bumper' });
});
for (let i = 0; i < 3; i++) {
  k.circle(STAGE.x + 30, STAGE.y, 6.5, 'bumper', {
    tag: `aster${i + 1}`,
    kick: 'bumper',
    orbit: { cx: STAGE.x, cy: STAGE.y, rx: 30, ry: 30, period: 8, phase: (i * Math.PI * 2) / 3, z: 7 },
  } as Partial<Collider>);
}
[-125, -90, -55].forEach((deg, i) => {
  const cx = STAGE.x + Math.cos(deg * DEG) * 84, cy = STAGE.y + Math.sin(deg * DEG) * 84;
  const tx = -Math.sin(deg * DEG) * 5, ty = Math.cos(deg * DEG) * 5;
  k.seg(cx - tx, cy - ty, cx + tx, cy + ty, 'target', 2.5, { tag: `rock${i + 1}`, toggle: true });
});

export const BLACK_HOLE = { x: MID, y: 262 };

const ramps: RampDef[] = [
  // The fuel ramp, off the left flipper: up the right side and across the top, over the
  // launch tube. It ends at the top left and drops the ball on an arc into the left inlane,
  // unless the track switch has raised the branch down into the launch pad.
  {
    id: 'rampA',
    kind: 'ramp',
    width: 15,
    lights: 'green',
    then: 'rampA3',
    exit: { aim: [34, 330], vy: 40 },
    points: [
      [160, 258, 0], [171, 232, 3], [183, 200, 8], [192, 164, 13], [196, 128, 17], [193, 96, 20], [184, 66, 23],
      [166, 48, 25], [140, 40, 26], [110, 38, 26], [82, 42, 26], [62, 52, 25], [48, 64, 23],
    ],
  },
  // The launch tube, off the right flipper, gated until the launch is armed. The ball is
  // held on the launch pad next to the rocket, then fired up past it, over the top and into
  // the moon stage, with a turbo at the end.
  {
    id: 'tubeB',
    kind: 'tube',
    width: 16,
    lock: 100,
    reward: { points: 5000, text: 'TO THE MOON' },
    transit: { commit: 125, view: 'upper', carry: 300 },
    turbo: { from: 225, speed: 560 },
    points: [
      [72, 208, 0], [64, 184, 0.5], [60, 158, 1], [59, 128, 1], [60, 96, 1.5], [62, 64, 2], [66, 34, 12],
      [72, 4, 24], [78, -26, 31], [80, -46, 33],
    ],
  },
  // The track switch's branch: from the fuel ramp's end down into the launch pad. Only
  // raised while the launch is armed.
  {
    id: 'rampA3',
    kind: 'wire',
    width: 14,
    retract: { stay: true },
    mouth: 0,
    points: [[48, 64, 23], [50, 80, 18], [54, 96, 12], [57, 108, 6], [59, 116, 2]],
  },
  // Home from the moon stage: a short rail that rises at the end of the round and drops the
  // ball on a fixed arc into the right inlane.
  {
    id: 'wireC',
    kind: 'wire',
    width: 14,
    retract: { openOn: 'tubeB', delay: 7 },
    transit: { commit: 24, view: 'main', carry: 120 },
    exit: { aim: [186, 330], vy: 300 },
    points: [[MID, -10, 24], [112, 8, 24], [150, 22, 25], [186, 40, 22], [212, 70, 17]],
  },
  // The orbital ring: rises round the black hole after MOON BASE. In at the bottom left,
  // once round above the black hole, out on an arc onto the right flipper.
  {
    id: 'ring',
    kind: 'wire',
    width: 13,
    retract: { stay: true },
    exit: { aim: [142, 424], vy: 30 },
    reward: { points: 5000, text: 'RING 5000' },
    points: [
      [92, 308, 0], [94, 288, 3], [84, 272, 7], [82, 252, 10], [94, 236, 11], [116, 232, 11], [134, 242, 11],
      [140, 262, 10], [131, 282, 8], [125, 298, 5],
    ],
  },
];

// Feet under the low parts of the fuel ramp and the launch tube: solid on the playfield,
// so a ball rolling up from behind bounces off instead of passing through them. They
// start past the mouth (a ball getting on is on the ramp's level by then) and stop where
// the ramp is high enough to roll underneath (or it would be in the way).
function foot(def: RampDef, from: number, maxZ: number, tag: string, hidden: boolean): void {
  const pts = samplePath(def.points);
  const r = def.width / 2;
  let prev: { x: number; y: number } | null = null;
  for (const p of pts) {
    if (p.s < from) continue;
    if (p.z > maxZ) break;
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) >= 6) {
      k.seg(prev.x, prev.y, p.x, p.y, 'wall', r, { tag, hidden });
      prev = p;
    } else if (!prev) prev = p;
  }
}
// (Only the lowest parts: higher up, the moon rail's drop and the orbit pass close by.)
foot(ramps[0], 14, 5, 'rampFoot', true);
foot(ramps[1], 34, 3, 'tubeFoot', true);

// The launch tube's gate: across its channel up beside the rocket's base, on the tube's
// level (layer 2: it's the second ramp) and the playfield's. Shut until the launch is armed.
export const GATE_Y = 136;
{
  const tube = ramps[1];
  const pts = samplePath(tube.points);
  let i = 0;
  while (i < pts.length - 1 && pts[i].y > GATE_Y) i++;
  const [nx, ny] = normalAt(pts, i);
  const o = tube.width / 2 + 1.5;
  k.cols.push({ kind: 'seg', ax: pts[i].x + nx * o, ay: pts[i].y + ny * o, bx: pts[i].x - nx * o, by: pts[i].y - ny * o, r: 1.5, mat: 'wall', tag: 'gantryDoor', toggle: true, layer: 2, layer2: 0 } as Collider);
}

const sensors: SensorDef[] = [
  { tag: 'laneA', x: 125, y: 60, r: 9 },
  { tag: 'laneB', x: 150, y: 60, r: 9 },
  { tag: 'laneC', x: 175, y: 60, r: 9 },
  // Between the flippers: a pad that throws back only balls coming down too fast to play.
  { tag: 'repulsor', x: MID, y: 456, r: 6 },
  ...lowerSensors,
];

const lights: LightDef[] = [
  { id: 'laneA', x: 125, y: 82, shape: 'dot', color: 'cyan' },
  { id: 'laneB', x: 150, y: 82, shape: 'dot', color: 'cyan' },
  { id: 'laneC', x: 175, y: 82, shape: 'dot', color: 'cyan' },
  { id: 'gantry', x: 82, y: 226, shape: 'arrow', color: 'yellow', angle: -108 },
  { id: 'rampArrow', x: 155, y: 281, shape: 'arrow', color: 'cyan', angle: -68 },
  // A ring of lamps round the moon stage's rim: they come on one by one as the stage wakes up.
  ...Array.from({ length: STAGE_RIM }, (_, i): LightDef => {
    const deg = 115 + i * 20;
    return { id: `rim${i + 1}`, x: STAGE.x + Math.cos(deg * DEG) * 79, y: STAGE.y + Math.sin(deg * DEG) * 79, shape: 'dot', color: 'white', size: 0.8 };
  }),
  { id: 'key', x: 24, y: (KEY.y0 + KEY.y1) / 2, shape: 'arrow', color: 'cyan', angle: 180 },
  // Chevrons up into the orbit, lighting the way 1, 2, 3.
  ...[0, 1, 2].map((i): LightDef => ({ id: `chev${i + 1}`, x: 20, y: 248 - i * 9, shape: 'chevron', color: 'magenta', angle: -90 })),
  { id: 'center', x: MID, y: 318, shape: 'arrow', color: 'yellow', angle: -90, size: 1.2 },
  // Lights round the launch pad, chasing while the rocket fuels up.
  ...[0, 1, 2, 3, 4, 5].map((i): LightDef => ({ id: `pad${i + 1}`, x: ROCKET.x - 12.5 + i * 5, y: ROCKET.base + 8, shape: 'dot', color: 'orange', size: 0.55 })),
  { id: 'inlaneL', x: 34, y: 364, shape: 'dot', color: 'cyan' },
  { id: 'inlaneR', x: mx(34), y: 364, shape: 'dot', color: 'cyan' },
  { id: 'shootAgain', x: MID, y: 404, shape: 'diamond', color: 'magenta' },
  { id: 'repulsor', x: MID, y: 463, shape: 'dot', color: 'cyan', size: 0.7 },
];

// A mini flipper on the moon's lower-left wall (worked by the left flipper button), to hit
// a ball rolling down that edge back up into the moons.
export const MINI_FLIPPER = { side: 'left' as const, px: 45, py: -57.5, length: 20, r1: 4.5, r2: 2.5 };
// A short guide off the bowl wall onto the flipper's top, so no ball gets stuck behind it.
k.seg(31, -70, 41.4, -62.3, 'wall', 1.5);

export const spaceTable: TableDef = {
  name: 'Moonshot',
  ...base,
  flippers: [...base.flippers, MINI_FLIPPER],
  colliders: k.cols,
  sensors,
  lights,
  decor: [
    { kind: 'rect', x: 216, y: 150, w: 18, h: 330, color: 'lane' },
    ...slingPlastics('sling'),
    // The corners below the flippers: two big asteroids.
    ...aprons('hud').map((a, i) => ({ kind: 'asteroid' as const, points: a.points, seed: i + 1 })),
    { kind: 'slab', x: 7, y: KEY.y0 - 4, w: KEY.base - 7, h: KEY.y1 - KEY.y0 + 8 },
    { kind: 'guide', points: [[17, 261], [32, 252], [40, 236], [36, 216], [34, 198], [40, 176], [47, 157], [50, 141]], color: 'cyan', lamps: ['guide1', 'guide2', 'guide3', 'guide4'] },
    ...DISHES.map((d) => ({ kind: 'dish' as const, x: d.x, y: d.y, lamp: d.tag, color: 'green', facing: -1 as const })),
    // S H I E L D down the wall beside the dishes, two letters per dish, lit with it.
    ...DISHES.map((d, i) => ({ kind: 'letters' as const, x: 196, y: d.y - 6, text: 'SHIELD'.slice(i * 2, i * 2 + 2), lamp: d.tag, color: 'green' })),
    { kind: 'rocket', x: ROCKET.x, nose: ROCKET.nose, base: ROCKET.base, cells: ['fuel1', 'fuel2', 'fuel3'] },
  ],
  ramps,
  upper: { top: -330, floor: 24, gravity: 0.3, zoom: 1.22, focus: STAGE.y },
  wells: [
    {
      tag: 'blackhole',
      x: BLACK_HOLE.x,
      y: BLACK_HOLE.y,
      radius: 46,
      strength: 3600,
      core: 6,
      captureSpeed: 1000,
      charge: { base: 0.1, captureBase: 0 },
      exit: { speed: 720, wedge: 70 },
    },
  ],
  feeds: {
    ...standardFeeds,
    hole: { x: MID, y: 215, vx: 0, vy: 60, label: 'Slow into the black hole', key: 'H' },
    // The board's own shots, on letter keys.
    orbit: { x: 30, y: 300, vx: -216, vy: -1485, label: 'Orbit', key: 'O' },
    ramp: { x: 100, y: 400, vx: 385, vy: -912, label: 'Fuel ramp', key: 'F' },
    tube: { x: 128, y: 410, vx: -267, vy: -962, label: 'Launch tube entrance', key: 'E' },
    key: { x: 110, y: 300, vx: -673, vy: -190, label: 'Launch button', key: 'B' },
    dish: { x: 120, y: 296, vx: 690, vy: -20, label: 'A shield dish', key: 'D' },
  },
};
