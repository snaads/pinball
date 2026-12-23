// Where the rocket flies: every launch goes somewhere new. Each destination re-dresses the
// upper stage: its own moons (bumper look), floor colours, light tint, gravity, and a
// slightly different layout of moons and floating asteroids. Hand-made, not generated.

import type { Collider, TableDef } from '../physics/types.ts';
import type { World } from '../physics/world.ts';
import { STAGE } from './space.ts';

export interface Destination {
  name: string;
  to: string; // the launch tube's reward text
  moon: string; // planet kind (render/planets.ts) for its five bumpers
  gravity: number;
  fill: number; // how much of the stage each hit lights (busier layouts need less)
  tint: [number, number, number]; // colour of its ambient light
  floor: { dust: string; lo: string; hi: string; craterLo: string; craterHi: string };
  moons: [number, number][]; // five bumpers, relative to the stage centre
  // Three floating asteroids: an elliptical orbit round (cx, cy), relative to the centre.
  asteroids: { cx: number; cy: number; rx: number; ry: number; period: number };
}

const ring = (r: number, degs: number[]): [number, number][] => degs.map((d) => [Math.cos((d * Math.PI) / 180) * r, Math.sin((d * Math.PI) / 180) * r]);

export const DESTINATIONS: Destination[] = [
  {
    name: 'MOON',
    to: 'TO THE MOON',
    moon: 'MOON',
    gravity: 0.3,
    fill: 0.042,
    tint: [0.7, 0.85, 1.25],
    floor: { dust: '#5c6080', lo: '#4a4d6a', hi: '#767a9c', craterLo: '#3c3f5a', craterHi: '#8c90b2' },
    moons: ring(64, [-90, -30, 15, 165, 210]),
    asteroids: { cx: 0, cy: 0, rx: 30, ry: 30, period: 8 },
  },
  {
    name: 'MARS',
    to: 'TO MARS',
    moon: 'MARS',
    gravity: 0.34,
    fill: 0.075,
    tint: [1.25, 0.8, 0.62],
    floor: { dust: '#8a4a3a', lo: '#6e3a30', hi: '#a85e48', craterLo: '#5a2c26', craterHi: '#c47a5c' },
    moons: [[-50, -20], [0, -52], [50, -20], [-22, 40], [22, 40]],
    asteroids: { cx: 0, cy: 0, rx: 24, ry: 24, period: 6 },
  },
  {
    name: 'ICE',
    to: 'TO THE ICE MOON',
    moon: 'ICE',
    gravity: 0.24,
    fill: 0.08,
    tint: [0.72, 0.95, 1.3],
    floor: { dust: '#6a8aa8', lo: '#56728e', hi: '#8aaac6', craterLo: '#4a6280', craterHi: '#b4d4ec' },
    moons: [...ring(68, [-90, -10, 190]), ...ring(24, [30, 150])],
    asteroids: { cx: 0, cy: 0, rx: 46, ry: 46, period: 10 },
  },
  {
    name: 'JUNGLE',
    to: 'TO THE JUNGLE',
    moon: 'JUNGLE',
    gravity: 0.34,
    fill: 0.055,
    tint: [0.75, 1.2, 0.8],
    floor: { dust: '#3e6a4a', lo: '#30563c', hi: '#548a5e', craterLo: '#284634', craterHi: '#78b080' },
    moons: [[0, -46], [-26, -10], [26, -10], [-62, 10], [62, 10]],
    asteroids: { cx: 0, cy: 24, rx: 34, ry: 12, period: 7 },
  },
  {
    name: 'CRYSTAL',
    to: 'TO CRYSTAL',
    moon: 'CRYSTAL',
    gravity: 0.26,
    fill: 0.09,
    tint: [1.05, 0.75, 1.3],
    floor: { dust: '#5e4a88', lo: '#4a3a70', hi: '#7a62a8', craterLo: '#3a2c5a', craterHi: '#a68ad0' },
    moons: [...ring(54, [-150, -110, -70, -30]), [0, 4]],
    asteroids: { cx: 0, cy: 0, rx: 30, ry: 30, period: 9 },
  },
];

// Re-dress the stage for destination i, in the table (what's drawn) and the world (what's
// solid). The renderer has to rebuild its board image afterwards.
export function applyDestination(table: TableDef, world: World | null, i: number): Destination {
  const d = DESTINATIONS[i % DESTINATIONS.length];
  const up = table.upper!;
  up.gravity = d.gravity;
  up.variant = i % DESTINATIONS.length;
  up.tint = d.tint;
  const lists: Collider[][] = [table.colliders];
  if (world) lists.push(world.colliders);
  for (const list of lists) {
    for (const c of list) {
      if (c.kind !== 'circle' || !c.tag) continue;
      const m = /^moon(\d)$/.exec(c.tag);
      if (m) {
        const [dx, dy] = d.moons[Number(m[1]) - 1];
        c.x = STAGE.x + dx;
        c.y = STAGE.y + dy;
        c.minX = c.x - c.r; c.maxX = c.x + c.r; c.minY = c.y - c.r; c.maxY = c.y + c.r;
      } else if (/^aster\d$/.test(c.tag) && c.orbit) {
        const a = d.asteroids;
        Object.assign(c.orbit, { cx: STAGE.x + a.cx, cy: STAGE.y + a.cy, rx: a.rx, ry: a.ry, period: a.period });
      }
    }
  }
  const tube = (world?.ramps.find((r) => r.def.id === 'tubeB')?.def) ?? table.ramps?.find((r) => r.id === 'tubeB');
  if (tube?.reward) tube.reward.text = d.to;
  return d;
}
