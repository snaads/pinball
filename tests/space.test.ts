// Moonshot's black hole: it can't catch anything until you charge it by shooting through its
// centre; fully charged it swallows almost everything; it lets go by force, never towards
// the flippers. And the board never leaks or tunnels.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBall, createWorld, releaseBall, setFlipper, step, STEP_DT } from '../src/physics/world.ts';
import type { World, PhysEvent } from '../src/physics/world.ts';
import { defaultParams } from '../src/physics/params.ts';
import { spaceTable, BLACK_HOLE } from '../src/table/space.ts';
import { CHARGE_LEVELS, CHARGE_STEP } from '../src/boards/moonshot.ts';
import { moonshot, play, shoot } from './helpers.ts';

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function run(w: World, seconds: number, each?: (i: number, events: PhysEvent[]) => void): void {
  for (let i = 0; i < Math.round(seconds / STEP_DT); i++) {
    step(w);
    each?.(i, w.events);
    w.events.length = 0;
  }
}

test('uncharged, the black hole catches nothing: a slow ball passes through and charges it', () => {
  const { g, state } = moonshot();
  shoot(g, BLACK_HOLE.x, BLACK_HOLE.y - 47, 0, 60);
  let caught = false;
  play(g, 1.5, () => caught, (e) => {
    if (e.type === 'capture') caught = true;
  });
  assert.ok(!caught, 'caught a ball with no charge');
  assert.equal(state.charge, CHARGE_STEP);
});

test('each shot through the centre silently charges it a step, up to full', () => {
  const { g, state } = moonshot();
  for (let i = 1; i <= CHARGE_LEVELS / CHARGE_STEP + 1; i++) {
    // From just above the asteroid-storm area (25 planet hits along the way set one off).
    shoot(g, BLACK_HOLE.x, 335, 0, -1400);
    play(g, 0.4);
    assert.equal(state.charge, Math.min(i * CHARGE_STEP, CHARGE_LEVELS));
    assert.ok(!/GRAVITY|CHARGE/.test(g.message?.text ?? ''), 'charging should show no text, only the black hole growing');
  }
});

test('fully charged it swallows almost every shot up to 900 px/s, but a hard shot escapes', () => {
  const rate = (speed: number) => {
    let caught = 0;
    for (let off = -12; off <= 12; off += 3) {
      const w = createWorld(spaceTable, { ...defaultParams(), timeScale: 1 });
      w.wellCharge.set('blackhole', 1);
      const b = addBall(w, BLACK_HOLE.x + off, 380, 0, -speed);
      // Only the first pass counts: once past the hole, it can come back for another go.
      let c = false, past = false;
      run(w, 0.8, (_i, ev) => {
        if (b.y < BLACK_HOLE.y - 60) past = true;
        if (!past && ev.some((e) => e.type === 'capture')) c = true;
      });
      if (c) caught++;
    }
    return caught / 9;
  };
  for (const speed of [600, 800, 900]) assert.ok(rate(speed) >= 0.75, `only ${(rate(speed) * 100).toFixed(0)}% caught at ${speed}`);
  assert.ok(rate(1400) <= 0.25, 'a hard shot did not escape');
});

test('it lets go by force: fast, and never into the wedge towards the flippers', () => {
  const wedge = spaceTable.wells![0].exit!.wedge;
  for (let i = 0; i < 60; i++) {
    const { g, state } = moonshot();
    g.world.wellCharge.set('blackhole', 1);
    state.charge = CHARGE_LEVELS;
    const b = shoot(g, BLACK_HOLE.x, BLACK_HOLE.y - 47, 0, 60);
    play(g, 2, () => !!b.held);
    assert.ok(b.held, 'not caught');
    play(g, 3, () => !b.held);
    const deg = (Math.atan2(b.vy, b.vx) * 180) / Math.PI;
    assert.ok(Math.abs(deg - 90) > wedge / 2, `fired out at ${deg.toFixed(0)} degrees, towards the flippers`);
    assert.ok(Math.hypot(b.vx, b.vy) > 600, 'not fired out hard');
    assert.equal(state.charge, 0, 'charge not reset after a catch');
  }
});

test('released balls are not caught again straight away', () => {
  const w = createWorld(spaceTable, { ...defaultParams(), timeScale: 1 });
  w.wellCharge.set('blackhole', 1);
  const b = addBall(w, BLACK_HOLE.x, BLACK_HOLE.y - 47, 0, 60);
  run(w, 2);
  assert.ok(b.held);
  releaseBall(w, b, 400, -500);
  let again = false;
  run(w, 0.5, (_i, ev) => {
    if (ev.some((e) => e.type === 'capture')) again = true;
  });
  assert.ok(!again);
});

test('on Moonshot a fast ball never passes through walls or flippers', () => {
  const rand = rng(11);
  for (let k = 0; k < 100; k++) {
    const w = createWorld(spaceTable, { ...defaultParams(), timeScale: 1 });
    const ang = rand() * Math.PI * 2;
    const b = addBall(w, 40 + rand() * 140, 200 + rand() * 120, Math.cos(ang) * 3000, Math.sin(ang) * 3000);
    let flipT = 0;
    run(w, 1.5, (i) => {
      if (i >= flipT) {
        setFlipper(w, 0, rand() < 0.5);
        setFlipper(w, 1, rand() < 0.5);
        flipT = i + Math.floor(rand() * 200);
      }
      if (b.held && rand() < 0.002) releaseBall(w, b, 0, -760);
      if (!b.active || b.layer !== 0) return;
      if (b.y < 0) {
        const d = Math.hypot(b.x - 110, b.y + 112);
        assert.ok(d + b.r < 92 + 1.5 || b.y > -30, `ball left the moon stage (run ${k})`);
        return;
      }
      assert.ok(b.x - b.r > 8 - 1.5 && b.x + b.r < 234 + 1.5, `ball left the table sideways at x=${b.x.toFixed(1)} (run ${k})`);
      if (b.y < 121) {
        const d = Math.hypot(b.x - 121, b.y - 121);
        assert.ok(d + b.r < 113 + 1.5, `ball went through the top arch (run ${k})`);
      }
    });
  }
});
