// Ramps on Moonshot: the fuel ramp comes home into the left inlane, weak shots roll back,
// balls roll underneath, and the launch gantry stays shut until the launch is armed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBall, createWorld, setColliderOn, step, STEP_DT } from '../src/physics/world.ts';
import type { World, PhysEvent } from '../src/physics/world.ts';
import { defaultParams } from '../src/physics/params.ts';
import { project } from '../src/physics/ramps.ts';
import type { PathHit } from '../src/physics/ramps.ts';
import { spaceTable } from '../src/table/space.ts';

function space(): World {
  return createWorld(spaceTable, { ...defaultParams(), timeScale: 1 });
}

function run(w: World, seconds: number, each?: (events: PhysEvent[]) => boolean | void): void {
  for (let i = 0; i < Math.round(seconds / STEP_DT); i++) {
    step(w);
    const stop = each?.(w.events);
    w.events.length = 0;
    if (stop) return;
  }
}

const events = (w: World, seconds: number) => {
  const out: string[] = [];
  run(w, seconds, (ev) => {
    for (const e of ev) {
      if (e.type === 'ramp') out.push(`${e.id}:${e.what}`);
      if (e.type === 'sensor') out.push(e.tag);
      if (e.type === 'hit' && e.tag) out.push(`hit:${e.tag}`);
    }
  });
  return out;
};

test('a good shot makes the fuel ramp and drops home into the left inlane', () => {
  const w = space();
  const f = spaceTable.feeds.ramp;
  const b = addBall(w, f.x, f.y, f.vx, f.vy);
  const hit: PathHit = { s: 0, lat: 0, z: 0, tx: 0, ty: 0, slope: 0, seg: 0 };
  let widest = 0;
  const ev: string[] = [];
  run(w, 3, (es) => {
    for (const e of es) if (e.type === 'ramp' || (e.type === 'sensor' && e.tag === 'inlaneL')) ev.push(e.type === 'ramp' ? `${e.id}:${e.what}` : e.tag);
    if (b.layer > 0) {
      project(w.ramps[b.ramp], b.x, b.y, b.seg, hit);
      widest = Math.max(widest, Math.abs(hit.lat));
    }
  });
  assert.deepEqual(ev.slice(0, 3), ['rampA:enter', 'rampA:made', 'inlaneL']);
  assert.ok(widest < 15 / 2, `ball left its channel (${widest.toFixed(1)} px off centre)`);
});

test('a weak shot rolls back out of the fuel ramp', () => {
  const w = space();
  // Along the feed's line, but at 600 px/s.
  const k = 600 / Math.hypot(spaceTable.feeds.ramp.vx, spaceTable.feeds.ramp.vy);
  addBall(w, 100, 400, spaceTable.feeds.ramp.vx * k, spaceTable.feeds.ramp.vy * k);
  const ev = events(w, 2).filter((e) => e.startsWith('rampA'));
  assert.deepEqual(ev.slice(0, 2), ['rampA:enter', 'rampA:back']);
});

test('balls on the playfield roll underneath the ramp crossing', () => {
  const w = space();
  const b = addBall(w, 110, 92, 0, -420);
  const ev = events(w, 0.6);
  assert.ok(!ev.some((e) => e.startsWith('hit:rampA')), 'hit the ramp from underneath');
  assert.equal(b.layer, 0);
});

test('the launch gantry is shut until the launch is armed', () => {
  const w = space();
  // (The planet in front of the tube only steps aside once the rocket is full.)
  setColliderOn(w, 'bumper5', false);
  const f = spaceTable.feeds.tube;
  addBall(w, f.x, f.y, f.vx, f.vy);
  const ev = events(w, 1.5);
  assert.ok(ev.includes('hit:gantryDoor'), 'did not hit the gate');
  assert.ok(ev.includes('tubeB:back'));
  assert.ok(!ev.includes('tubeB:made'));
});

test('nothing gets stuck on the fuel ramp: every ride ends within a few seconds', () => {
  for (const v of [450, 600, 750, 900, 1100, 1300]) {
    const w = space();
    const f = spaceTable.feeds.ramp;
    const k = v / Math.hypot(f.vx, f.vy);
    const b = addBall(w, f.x, f.y, f.vx * k, f.vy * k);
    let onRamp = 0;
    run(w, 8, () => {
      onRamp = b.layer > 0 ? onRamp + STEP_DT : 0;
      assert.ok(onRamp < 5, `stuck on the ramp at (${b.x.toFixed(0)}, ${b.y.toFixed(0)}) after a ${v} px/s shot`);
    });
  }
});

test('a ball rolling down from behind the fuel ramp bounces off its foot instead of passing through it', () => {
  for (const [x, y, vx, vy] of [[176, 212, -60, 300], [172, 205, -20, 250], [182, 215, -120, 350]]) {
    const w = space();
    const b = addBall(w, x, y, vx, vy);
    let through = false;
    for (let i = 0; i < 1 / STEP_DT; i++) {
      step(w);
      w.events.length = 0;
      // The middle of the ramp's mouth, on the playfield: it got through underneath.
      if (b.layer === 0 && Math.hypot(b.x - 166, b.y - 243) < 5) through = true;
    }
    assert.ok(!through, `a ball from (${x}, ${y}) passed through the ramp`);
  }
});
