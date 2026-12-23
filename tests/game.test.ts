// Rules on top of the physics: the ball save and the centre post.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.ts';
import { addBall, setFlipper, setPlunger, step, STEP_DT } from '../src/physics/world.ts';
import { defaultParams } from '../src/physics/params.ts';
import { labTable } from '../src/table/lab.ts';

function play(g: Game, seconds: number, each?: () => void): void {
  const n = Math.round(seconds / STEP_DT);
  for (let i = 0; i < n; i++) {
    step(g.world);
    for (const e of g.world.events) g.handle(e);
    g.world.events.length = 0;
    g.update(STEP_DT);
    each?.();
  }
}

function launch(g: Game): void {
  play(g, 0.3);
  setPlunger(g.world, true);
  play(g, 1.2);
  setPlunger(g.world, false);
  play(g, 1.5);
}

// Put the ball straight into the centre drain.
function drainNow(g: Game): void {
  const b = g.world.balls[0];
  b.x = 110;
  b.y = 470;
  b.vx = 0;
  b.vy = 300;
  play(g, 0.2);
}

test('a ball lost right after launch is saved and relaunched, once', () => {
  const g = new Game(labTable, defaultParams());
  launch(g);
  assert.ok(g.ballSaveUntil > g.world.time, 'ball save should be running after the launch');
  drainNow(g);
  assert.equal(g.message?.text, 'BALL SAVED');
  play(g, 1.5);
  assert.equal(g.ballNum, 1, 'a saved ball does not cost a ball');
  assert.equal(g.world.balls.length, 1, 'the ball should be back');
  play(g, 1.5);
  assert.ok(g.world.balls[0].y < labTable.plunger.restY - 60, 'the saved ball should be fired out of the plunger lane');

  // The save is spent: the next drain costs the ball.
  drainNow(g);
  assert.equal(g.message?.text, 'BALL LOST');
  play(g, 2);
  assert.equal(g.ballNum, 2);
});

test('no save once the timer has run out', () => {
  const g = new Game(labTable, { ...defaultParams(), ballSave: 2 });
  launch(g);
  play(g, 1);
  drainNow(g);
  assert.equal(g.message?.text, 'BALL LOST');
});

function rollTowardGap(g: Game): boolean {
  // A ball rolling down the lowered left flipper, flippers left alone: on its way out.
  g.world.balls = [];
  const f = labTable.flippers[0];
  addBall(g.world, f.px + 26, f.py - 4, 60, 0);
  setFlipper(g.world, 0, false);
  setFlipper(g.world, 1, false);
  let drained = false;
  play(g, 2.5, () => {
    if (g.world.balls.length === 0) drained = true;
  });
  return drained;
}

test('lighting both inlanes raises the centre post, which stops a ball rolling into the gap', () => {
  const g = new Game(labTable, defaultParams());
  assert.ok(rollTowardGap(g), 'without the post this ball drains down the middle');

  const g2 = new Game(labTable, defaultParams());
  g2.handle({ type: 'sensor', tag: 'inlaneL', ball: 1 });
  assert.equal(g2.postUntil, -1, 'one inlane is not enough');
  g2.handle({ type: 'sensor', tag: 'inlaneR', ball: 1 });
  assert.ok(g2.postUntil > 0, 'both inlanes should raise the post');
  assert.ok(!rollTowardGap(g2), 'with the post up the ball should be stopped from draining');
});

test('the centre post drops again after its time', () => {
  const g = new Game(labTable, { ...defaultParams(), postTime: 5 });
  g.handle({ type: 'sensor', tag: 'inlaneL', ball: 1 });
  g.handle({ type: 'sensor', tag: 'inlaneR', ball: 1 });
  const post = g.world.colliders.find((c) => c.tag === 'centerPost')!;
  assert.equal(post.off, false);
  play(g, 5.2);
  assert.equal(post.off, true);
});
