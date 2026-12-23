// Mechanical checks for the things that make or break the feel. They can't tell us
// whether it *feels* right, but they catch the bugs that make it feel wrong:
// jittery cradles, balls passing through walls, flippers that can't aim.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBall, createWorld, setFlipper, setPlunger, step, STEP_DT, BALL_R } from '../src/physics/world.ts';
import type { World, PhysEvent } from '../src/physics/world.ts';
import { defaultParams } from '../src/physics/params.ts';
import type { Params } from '../src/physics/params.ts';
import type { TableDef } from '../src/physics/types.ts';
import { labTable } from '../src/table/lab.ts';

function run(w: World, seconds: number, each?: (i: number, events: PhysEvent[]) => void): void {
  const n = Math.round(seconds / STEP_DT);
  for (let i = 0; i < n; i++) {
    step(w);
    each?.(i, w.events);
    w.events.length = 0;
  }
}

function lab(over: Partial<Params> = {}): World {
  return createWorld(labTable, { ...defaultParams(), ...over });
}

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Place a ball just above the left flipper's top surface, s pixels from the pivot.
function ballOnLeftFlipper(w: World, s: number): void {
  const f = w.table.flippers[0];
  const a = (w.params.flipRestAngle * Math.PI) / 180;
  const ux = Math.cos(a), uy = Math.sin(a);
  const nx = uy, ny = -ux; // upward normal for the left flipper at rest
  const rad = f.r1 + (f.r2 - f.r1) * (s / f.length);
  const off = rad + BALL_R + 0.3;
  addBall(w, f.px + ux * s + nx * off, f.py + uy * s + ny * off);
}

test('a ball comes to rest in the cradle and stays perfectly still', () => {
  const w = lab();
  setFlipper(w, 0, true);
  const b = addBall(w, 82, 380);
  run(w, 3);
  assert.ok(w.balls.length === 1, 'ball should not drain');
  const x0 = b.x, y0 = b.y;
  let maxDev = 0;
  run(w, 1, () => {
    maxDev = Math.max(maxDev, Math.hypot(b.x - x0, b.y - y0));
  });
  assert.ok(Math.hypot(b.vx, b.vy) < 1, `ball still moving: ${Math.hypot(b.vx, b.vy).toFixed(2)} px/s`);
  assert.ok(maxDev < 0.2, `cradled ball drifted ${maxDev.toFixed(3)} px`);
  assert.ok(b.x < 64 + 14, `ball should rest near the flipper base, is at x=${b.x.toFixed(1)}`);
});

test('a flipper swinging up under a resting ball carries it, it does not bounce it off', () => {
  for (const s of [6, 14, 22, 30]) {
    const w = lab();
    ballOnLeftFlipper(w, s);
    run(w, 0.1); // let it land and settle onto the rubber
    setFlipper(w, 0, true);
    const b = w.balls[0];
    let starts = 0;
    let was = false;
    run(w, 0.15, () => {
      const t = b.touching === 0;
      if (t && !was) starts++;
      was = t;
    });
    // One contact that lasts the whole swing; any further start is a bounce off and back.
    assert.equal(starts, 1, `ball at s=${s} touched the flipper ${starts} separate times during the swing`);
  }
});

// Cradle the ball, let go so it rolls down the flipper, flip again after `ms`.
function dropAndFlip(ms: number) {
  const w = lab();
  const f = w.table.flippers[0];
  setFlipper(w, 0, true);
  const b = addBall(w, f.px + 18, 380);
  run(w, 2);
  setFlipper(w, 0, false);
  run(w, ms / 1000);
  setFlipper(w, 0, true);
  run(w, 0.15);
  const speed = Math.hypot(b.vx, b.vy);
  return { speed, rise: (speed * speed) / (2 * w.params.gravity) };
}

test('dropped from the cradle, the ball rolls down the flipper', () => {
  const w = lab();
  const f = w.table.flippers[0];
  setFlipper(w, 0, true);
  const b = addBall(w, f.px + 18, 380);
  run(w, 2);
  setFlipper(w, 0, false);
  run(w, 0.6);
  const a = (w.params.flipRestAngle * Math.PI) / 180;
  const s = (b.x - f.px) * Math.cos(a) + (b.y - f.py) * Math.sin(a);
  assert.ok(s > 10, `after 0.6 s the ball should be well down the flipper, is at s=${s.toFixed(1)}`);
});

test('an early flip from a dropped cradle is soft, a later one is strong', () => {
  const early = dropAndFlip(300);
  const late = dropAndFlip(500);
  // The table is ~400 px from flippers to the top.
  assert.ok(early.rise < 350, `early flip climbs ${early.rise.toFixed(0)} px, should stay below the top`);
  assert.ok(late.rise > 600, `late flip climbs only ${late.rise.toFixed(0)} px`);
});

test('a fast ball never passes through walls or flippers', () => {
  const rand = rng(7);
  for (let k = 0; k < 150; k++) {
    const w = lab({ timeScale: 1 });
    const ang = rand() * Math.PI * 2;
    const b = addBall(w, 40 + rand() * 140, 200 + rand() * 120, Math.cos(ang) * 3000, Math.sin(ang) * 3000);
    let flipT = 0;
    run(w, 1.5, (i) => {
      if (i >= flipT) {
        setFlipper(w, 0, rand() < 0.5);
        setFlipper(w, 1, rand() < 0.5);
        flipT = i + Math.floor(rand() * 200);
      }
      if (!b.active) return;
      assert.ok(b.x - b.r > 8 - 1.5 && b.x + b.r < 234 + 1.5, `ball left the table sideways at x=${b.x.toFixed(1)} (run ${k})`);
      if (b.y < 121) {
        const d = Math.hypot(b.x - 121, b.y - 121);
        assert.ok(d + b.r < 113 + 1.5, `ball went through the top arch (run ${k})`);
      }
    });
  }
});

function flipFrom(s: number) {
  const w = lab({ gravity: 0, rollingFriction: 0 });
  ballOnLeftFlipper(w, s);
  setFlipper(w, 0, true);
  run(w, 0.12);
  const b = w.balls[0];
  return { speed: Math.hypot(b.vx, b.vy), angle: (Math.atan2(-b.vy, b.vx) * 180) / Math.PI };
}

test('the flipper has a sweet spot: upper-middle beats the base and the very tip', () => {
  const base = flipFrom(6);
  const sweet = flipFrom(22);
  const tip = flipFrom(37);
  assert.ok(sweet.speed > base.speed * 1.4, `sweet ${sweet.speed.toFixed(0)} vs base ${base.speed.toFixed(0)} px/s`);
  assert.ok(sweet.speed > tip.speed, `sweet ${sweet.speed.toFixed(0)} vs tip ${tip.speed.toFixed(0)} px/s`);
  assert.ok(sweet.speed > 900, `a sweet-spot shot should be strong, got ${sweet.speed.toFixed(0)} px/s`);
  assert.ok(tip.angle < sweet.angle - 10, `tip shots should go more cross-table: tip ${tip.angle.toFixed(0)}° vs ${sweet.angle.toFixed(0)}°`);
});

test('the shot read-out reports one shot with the real exit speed', () => {
  const w = lab({ gravity: 0, rollingFriction: 0 });
  ballOnLeftFlipper(w, 22);
  setFlipper(w, 0, true);
  const shots: number[] = [];
  run(w, 0.2, (_i, ev) => {
    for (const e of ev) if (e.type === 'shot') shots.push(e.speed);
  });
  assert.equal(shots.length, 1, `expected one shot, got ${shots.length}`);
  assert.ok(shots[0] > 900, `shot read-out ${shots[0]?.toFixed(0)} px/s`);
});

test('where the ball sits on the flipper changes where it goes (aimable)', () => {
  const angles: number[] = [];
  for (const s of [6, 10, 16, 22, 28, 37]) angles.push(flipFrom(s).angle);
  const spread = Math.max(...angles) - Math.min(...angles);
  assert.ok(spread > 20, `exit angles only span ${spread.toFixed(1)}°: ${angles.map((a) => a.toFixed(0)).join(', ')}`);
});

test('a ball dropped on a lowered flipper bounces, but loses energy', () => {
  const w = lab();
  const f = w.table.flippers[0];
  const startY = f.py - 250;
  const b = addBall(w, f.px + 22, startY);
  let contactY = NaN;
  let peak = Infinity;
  run(w, 1.6, (_i, ev) => {
    if (Number.isNaN(contactY) && ev.some((e) => e.type === 'hit' && e.mat === 'flipper')) contactY = b.y;
    if (!Number.isNaN(contactY) && b.vy < 0) peak = Math.min(peak, b.y);
  });
  assert.ok(!Number.isNaN(contactY), 'ball should hit the flipper');
  assert.ok(peak < Infinity, 'ball should bounce back up');
  const rebound = contactY - peak;
  assert.ok(rebound > 2 && rebound < contactY - startY, `rebound height ${rebound.toFixed(1)} px`);
});

test('the plunger is analog: a full pull reaches the top, a soft one does not', () => {
  const launch = (pullSeconds: number) => {
    const w = lab();
    const b = addBall(w, labTable.ballStart.x, labTable.ballStart.y);
    run(w, 0.3);
    setPlunger(w, true);
    run(w, pullSeconds);
    setPlunger(w, false);
    let minY = Infinity;
    let downLane = false;
    let gate = false;
    let xAfterGate = 0;
    run(w, 3, (_i, ev) => {
      minY = Math.min(minY, b.y);
      if (ev.some((e) => e.type === 'sensor' && e.tag === 'orbitL')) downLane = true;
      if (ev.some((e) => e.type === 'hit' && e.tag === 'orbitGate')) gate = true;
      if (gate && b.y < 200) xAfterGate = Math.max(xAfterGate, b.x);
    });
    return { minY, downLane, gate, xAfterGate };
  };
  const full = launch(1.2);
  const soft = launch(0.25);
  assert.ok(full.minY < 40, `a full plunge should reach the top, got to y=${full.minY.toFixed(0)}`);
  assert.ok(full.gate && !full.downLane, 'a full plunge should be stopped by the gate at the top of the left lane, not run down it');
  assert.ok(full.xAfterGate > 30, 'the gate should drop the ball into the playfield');
  assert.ok(soft.minY > full.minY + 30, `soft plunge reached y=${soft.minY.toFixed(0)}, full y=${full.minY.toFixed(0)}`);
});

test('the shooter lane gate lets the ball out but not back in', () => {
  const w = lab();
  const b = addBall(w, 226, 120, 0, 50);
  run(w, 1.2);
  assert.ok(b.x < 212, `ball should roll into the playfield, is at x=${b.x.toFixed(1)}, y=${b.y.toFixed(1)}`);
});

test('a shot up the left orbit passes its gate and comes round on the right', () => {
  const w = lab();
  // Aimed up into the mouth of the left orbit lane, clear of the rubber post.
  const b = addBall(w, 30, 300, -216, -1485);
  const seen: string[] = [];
  run(w, 2, (_i, ev) => {
    for (const e of ev) if (e.type === 'sensor' && !seen.includes(e.tag)) seen.push(e.tag);
  });
  assert.ok(seen.includes('orbitL') && seen.includes('orbitR'), `sensors passed: ${seen.join(', ')}`);
  assert.ok(b.x < 212 || !b.active, 'ball should end up back in the playfield, not the shooter lane');
});

// Where a ball falling down the left side is heading when it comes past the slingshots.
export function leftSideLandings(table: TableDef): string[] {
  const out: string[] = [];
  for (const x of [12, 18, 24, 30, 36]) {
    for (const vx of [-40, 0, 40]) {
      const w = createWorld(table, defaultParams());
      const b = addBall(w, x, 150, vx, 0);
      for (let k = 0; k < 3 / STEP_DT && b.active; k++) {
        const prevY = b.y;
        step(w);
        w.events.length = 0;
        if (prevY < 370 && b.y >= 370 && b.vy > 0) {
          const landX = b.x + b.vx * ((420 - b.y) / b.vy);
          out.push(landX > 88 && landX < 132 ? 'middle' : 'side');
          break;
        }
      }
    }
  }
  return out;
}

test('nothing on the left side throws falling balls at the centre drain', () => {
  const landings = leftSideLandings(labTable);
  const middle = landings.filter((l) => l === 'middle').length;
  // A ball landing right on a rubber post can bounce anywhere; a ramp aimed at the
  // middle (the old foot-of-lane gate sent 13 of these 15) cannot.
  assert.ok(middle <= 3, `${middle} of ${landings.length} balls falling down the left side were sent towards the centre gap`);
});

test('bouncing around never creates energy', () => {
  const box: TableDef = {
    ...labTable,
    colliders: [
      { kind: 'seg', ax: 10, ay: 10, bx: 230, by: 10, r: 2, mat: 'wall' },
      { kind: 'seg', ax: 230, ay: 10, bx: 230, by: 470, r: 2, mat: 'wall' },
      { kind: 'seg', ax: 230, ay: 470, bx: 10, by: 470, r: 2, mat: 'wall' },
      { kind: 'seg', ax: 10, ay: 470, bx: 10, by: 10, r: 2, mat: 'rubber' },
      { kind: 'circle', x: 120, y: 240, r: 20, mat: 'rubber' },
    ],
    flippers: [],
    sensors: [],
  };
  const w = createWorld(box, { ...defaultParams(), gravity: 0, rollingFriction: 0, spinDamping: 0, wallBounce: 1, rubberBounce: 1 });
  const b = addBall(w, 60, 60, 1700, 1100);
  const energy = () => 0.5 * (b.vx ** 2 + b.vy ** 2) + 0.5 * 0.4 * b.r * b.r * b.spin ** 2;
  const e0 = energy();
  run(w, 5, () => {
    assert.ok(energy() <= e0 * 1.0001, `energy grew from ${e0.toFixed(0)} to ${energy().toFixed(0)}`);
  });
});

test('the simulation is deterministic', () => {
  const once = () => {
    const w = lab();
    const b = addBall(w, 100, 150, 400, -200);
    run(w, 3, (i) => {
      setFlipper(w, 0, i % 700 < 200);
      setFlipper(w, 1, i % 900 > 500);
    });
    return [b.x, b.y, b.vx, b.vy, b.active];
  };
  assert.deepEqual(once(), once());
});
