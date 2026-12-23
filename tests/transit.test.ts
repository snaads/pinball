// The launch and the moon stage. Armed, a shot into the gantry is held on the pad through
// the countdown and fired up the launch tube; play freezes while the camera scrolls and
// zooms, then the ball carries on as it was. The stage is a timed round; its return rail
// rises when the round ends, drops the ball into the right inlane and sinks back in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RAIL_IN_TIME, SCROLL_TIME, STAGE_JACKPOT } from '../src/game.ts';
import { PLANET_KINDS } from '../src/render/planets.ts';
import type { CircleCollider } from '../src/physics/types.ts';
import { addBall, createWorld, setFlipper, setRampOpen, step, STEP_DT } from '../src/physics/world.ts';
import { defaultParams } from '../src/physics/params.ts';
import { MINI_FLIPPER, spaceTable } from '../src/table/space.ts';
import { armed, feed, FRAME, moonshot, play, rampIndex, shoot } from './helpers.ts';

const STAGE_CAM = spaceTable.upper!.focus! - spaceTable.height / 2;
const ZOOM = spaceTable.upper!.zoom!;

// A shot from the right flipper's area at the launch gantry.
const gantryShot = (g: Parameters<typeof shoot>[0], speed = 1100, errDeg = 0) => {
  const a = Math.atan2(208 - 410, 72 - 128) + (errDeg * Math.PI) / 180;
  return shoot(g, 128, 410, Math.cos(a) * speed, Math.sin(a) * speed);
};

test('armed: the gantry holds the ball through a frozen countdown (3, 2, 1 in big), then launches it', () => {
  const { g, state } = armed();
  const b = gantryShot(g);
  play(g, 2, () => state.launching);
  assert.ok(state.launching && b.held, 'the pad did not lock the ball');
  const at = { x: b.x, y: b.y, t: g.world.time };
  const shown: string[] = [];
  play(g, 2.5, () => {
    if (g.bigText && !shown.includes(g.bigText)) shown.push(g.bigText);
    assert.ok(g.frozen, 'play went on during the countdown');
  });
  assert.deepEqual(shown, ['3', '2', '1']);
  assert.deepEqual({ x: b.x, y: b.y, t: g.world.time }, at, 'the ball (or time) moved during the countdown');
  play(g, 1, () => !state.launching);
  assert.ok(!state.launching && !b.held, 'never launched');
  assert.equal(g.bigText, null);
  play(g, 1, () => g.frozen);
  assert.ok(g.frozen, 'the launch never committed to the moon');
  assert.equal(state.fuel, 0, 'fuel not used up');
});

test('the launch: frozen while the camera scrolls up and zooms, then the ball carries on as it was', () => {
  const { g, state } = armed();
  const b = gantryShot(g);
  play(g, 2, () => state.launching);
  play(g, 4, () => !state.launching);
  play(g, 2, () => g.frozen);
  assert.ok(g.frozen);
  const before = { x: b.x, y: b.y, vx: b.vx, vy: b.vy, t: g.world.time };
  play(g, SCROLL_TIME * 0.5);
  assert.ok(g.camY < 0 && g.camY > STAGE_CAM, `camera mid-scroll at ${g.camY}`);
  assert.deepEqual({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, t: g.world.time }, before, 'the ball moved while frozen');
  play(g, SCROLL_TIME, () => !g.frozen);
  assert.equal(g.camY, STAGE_CAM);
  assert.equal(g.camZoom, ZOOM);
  assert.deepEqual({ x: b.x, y: b.y, vx: b.vx, vy: b.vy }, { x: before.x, y: before.y, vx: before.vx, vy: before.vy });
  play(g, 2, () => b.layer === 0 && b.y < 0);
  assert.ok(b.layer === 0 && b.y < 0, 'never shot into the moon stage');
});

test('the turbo: the ball bursts out of the tube into the moon stage', () => {
  const { g } = armed();
  const b = gantryShot(g);
  let exitSpeed = 0;
  play(g, 9, () => exitSpeed > 0, (e) => {
    if (e.type === 'ramp' && e.id === 'tubeB' && e.what === 'made') exitSpeed = Math.hypot(b.vx, b.vy);
  });
  assert.ok(exitSpeed >= 500, `left the tube at only ${exitSpeed.toFixed(0)} px/s`);
});

test('a weak shot into the gantry never moves the camera, even if it goes out of view', () => {
  const { g, state } = armed();
  shoot(g, 96, 300, -110, -380);
  let moved = false;
  play(g, 3, () => {
    if (g.camY !== 0 || g.frozen) moved = true;
  });
  assert.ok(!moved && !state.launching);
});

test('armed, most good gantry shots from the right flipper get locked on the pad', () => {
  let locked = 0, n = 0;
  for (const sp of [900, 1100, 1300, 1500]) {
    for (const err of [-2, -1, 0, 1, 2]) {
      const { g, state } = armed();
      gantryShot(g, sp, err);
      play(g, 2, () => state.launching);
      n++;
      if (state.launching) locked++;
    }
  }
  assert.ok(locked >= n * 0.75, `only ${locked} of ${n} shots locked`);
});

test('the moon stage is a timed round: the rail stays sunk and the pad kicks the ball back up', () => {
  const { g } = armed();
  const b = gantryShot(g);
  play(g, 9, () => b.layer === 0 && b.y < 0 && !g.frozen);
  const arrived = g.world.time;
  let kicks = 0;
  play(g, 6.5, undefined, (e) => {
    if (e.type === 'kick' && /^(moon|aster)|Door$/.test(e.tag)) kicks++;
  });
  assert.equal(g.rampExt.get('wireC'), 0, 'the rail came out before the round was over');
  assert.equal(g.camY, STAGE_CAM, 'the camera left the stage early');
  assert.ok(b.y < 0, 'the ball left the stage during the round');
  assert.ok(kicks >= 5, `only ${kicks} hits in 6.5 s`);
  assert.ok(g.world.time - arrived > 6);
});

test('after the round the rail rises, takes the ball home into the right inlane, and sinks back in', () => {
  const { g } = armed();
  const b = gantryShot(g);
  play(g, 9, () => b.layer === 0 && b.y < 0 && !g.frozen);
  play(g, 30, () => b.ramp === rampIndex(g, 'wireC'));
  assert.equal(b.ramp, rampIndex(g, 'wireC'), 'the ball never found the way home');
  let inlane = false;
  play(g, 4, () => inlane, (e) => {
    if (e.type === 'sensor' && e.tag === 'inlaneR') inlane = true;
  });
  assert.ok(inlane, `didn't land in the right inlane (ball at ${b.x.toFixed(0)}, ${b.y.toFixed(0)})`);
  assert.equal(g.camY, 0);
  assert.equal(g.camZoom, 1);
  play(g, RAIL_IN_TIME + 0.6);
  assert.equal(g.rampExt.get('wireC'), 0, 'the rail did not sink back in');
});

test('the rail drops the ball into the right inlane however it arrives, at any gravity', () => {
  for (const gravity of [400, 520, 700]) {
    for (const speed of [80, 200, 400]) {
      const { g } = moonshot({ gravity });
      const w = g.world;
      setRampOpen(w, 'wireC', true);
      const r = w.ramps.find((x) => x.def.id === 'wireC')!;
      const p = r.pts[r.pts.length - 6], q = r.pts[r.pts.length - 5];
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      w.balls = [];
      const b = addBall(w, p.x, p.y, ((q.x - p.x) / l) * speed, ((q.y - p.y) / l) * speed);
      b.layer = r.layer;
      b.ramp = r.index;
      b.seg = r.pts.length - 6;
      b.transited = r.index;
      let inlane = false;
      for (let i = 0; i < 3 / STEP_DT && !inlane; i++) {
        step(w);
        if (w.events.some((e) => e.type === 'sensor' && e.tag === 'inlaneR')) inlane = true;
        w.events.length = 0;
      }
      assert.ok(inlane, `missed the inlane at gravity ${gravity}, arriving at ${speed} px/s`);
    }
  }
});

test('the dark stage wakes with every hit and fades when left alone; lit all the way, it pays and goes dark', () => {
  const { g } = moonshot();
  const hit = () => g.handle({ type: 'kick', tag: 'moon1', kind: 'bumper', x: 110, y: -176 });
  hit();
  assert.equal(g.stageAlive, g.stageFill);
  hit();
  const lit = g.stageAlive;
  play(g, 2);
  assert.ok(g.stageAlive < lit, 'the stage did not fade');
  const before = g.score;
  for (let i = 0; i < Math.ceil(1 / g.stageFill) + 1 && g.stageBurst === 0; i++) hit();
  assert.ok(g.stageBurst > 0, 'no blaze when the stage was full');
  assert.ok(g.score - before >= STAGE_JACKPOT, 'no jackpot');
  assert.ok(g.stageAlive < 0.2, 'the stage did not go dark again');
  assert.match(g.message?.text ?? '', /FULL MOON/);
});

test('each launch flies somewhere new: the second one goes to Mars, with its own moons, layout and gravity', () => {
  const { g, state } = armed();
  const moon1 = () => g.world.colliders.find((c) => c.tag === 'moon1') as CircleCollider;
  const first = { x: moon1().x, y: moon1().y };
  gantryShot(g);
  play(g, 3, () => state.launching);
  assert.equal(g.stageName, 'MOON');
  play(g, 4);
  // Fuel up and launch again.
  state.fuel = 3;
  g.handle({ type: 'hit', mat: 'target', tag: 'launchKey', speed: 300, x: 10, y: 272 });
  assert.ok(state.armed);
  const v = g.stageVersion;
  g.world.balls = [];
  play(g, 1); // the planet in front of the tube sinks away
  gantryShot(g);
  play(g, 3, () => state.launching);
  assert.ok(state.launching, 'the second launch did not lock');
  assert.equal(g.stageName, 'MARS');
  assert.ok(g.stageVersion > v, 'the renderer was not told to rebuild the stage');
  assert.notDeepEqual({ x: moon1().x, y: moon1().y }, first, 'the moons did not move');
  assert.equal(g.world.table.upper!.gravity, 0.34);
  assert.equal(g.caps.get('moon1')!.kind, PLANET_KINDS.findIndex((k) => k.name === 'MARS'));
  // A new game puts the moon back.
  const fresh = moonshot();
  assert.equal(fresh.g.stageName, 'MOON');
  assert.equal(fresh.g.world.table.upper!.gravity, 0.3);
});

test('the stage asteroids float round', () => {
  const { g } = moonshot();
  const a = g.world.colliders.find((c) => c.tag === 'aster1');
  assert.ok(a && a.kind === 'circle');
  const start = { x: a.x, y: a.y };
  play(g, 1);
  assert.ok(Math.hypot(a.x - start.x, a.y - start.y) > 5, 'the asteroid did not move');
  assert.ok(FRAME > 0 && typeof feed === 'function');
});

test("the moon's mini flipper catches a ball rolling down the left wall and hits it back up", () => {
  const w = createWorld(spaceTable, { ...defaultParams(), timeScale: 1 });
  const mini = w.flippers.findIndex((f) => f.def === MINI_FLIPPER);
  assert.ok(mini >= 2 && w.flippers[mini].def.side === 'left');
  const b = addBall(w, 28, -112, 0, 30);
  let flipped = false, up = 0;
  for (let i = 0; i < 2 / STEP_DT; i++) {
    if (!flipped && b.y > -72 && b.x > 44 && b.x < 75) {
      setFlipper(w, mini, true);
      flipped = true;
    }
    step(w);
    w.events.length = 0;
    if (flipped) up = Math.max(up, -b.vy);
  }
  assert.ok(flipped, 'the ball never reached the flipper');
  assert.ok(up > 300, `only hit up at ${Math.round(up)} px/s`);
});
