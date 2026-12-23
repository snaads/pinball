// Moonshot's story: fuel from the ramp, the comet and the dishes; the launch key only arms a
// full rocket; the track switch; rescue thrusters; asteroid storms; moon rocks, MOON BASE
// and the orbital ring.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEAM_TIME, COMET_DOTS, MAX_COMETS, PLANET_HITS, PLANETS, STORM_EVERY, STORM_TIME } from '../src/boards/moonshot.ts';
import { setPlunger } from '../src/physics/world.ts';
import { PLANET_KINDS } from '../src/render/planets.ts';
import { armed, feed, moonshot, play, rampIndex, shoot } from './helpers.ts';

test('three fuel ramps fill the rocket, and the launch key only arms it when full', () => {
  const { g, state } = moonshot();
  feed(g, 'key');
  play(g, 1.5);
  assert.ok(!state.armed, 'armed an empty rocket');
  for (let i = 1; i <= 3; i++) {
    feed(g, 'ramp');
    play(g, 2.5, () => state.fuel === i);
    assert.equal(state.fuel, i, `ramp ${i} gave no fuel`);
    assert.ok(['on', 'blink'].includes(g.lamps.get(`fuel${i}`) ?? ''), `fuel cell ${i} not lit`);
  }
  feed(g, 'key');
  play(g, 1.5, () => state.armed);
  assert.ok(state.armed, 'the key did not arm a full rocket');
  assert.ok(g.world.colliders.find((c) => c.tag === 'gantryDoor')!.off, 'the gantry gate did not open');
});

test('every orbit adds fuel, whenever it is made, and lights the sunrise along the top', () => {
  for (const at of [0, 3.1, 7.7]) {
    const { g, state } = moonshot();
    g.world.time = at;
    shoot(g, 30, 300, -216, -1485);
    let orbit = false, sun = 0;
    play(g, 2, () => {
      sun = Math.max(sun, g.sunrise.k, g.sunrise.flare);
      return orbit && state.fuel > 0;
    }, (e) => {
      if (e.type === 'sensor' && e.tag === 'orbitR') orbit = true;
    });
    assert.ok(orbit, 'the orbit shot did not go round');
    assert.equal(state.fuel, 1, `no fuel for an orbit at t=${at}`);
    assert.ok(sun > 0.5, 'no sunrise');
  }
});

test('armed, a fuel ramp shot switches straight into the launch pad', () => {
  const { g, state } = armed();
  feed(g, 'ramp');
  const seen: string[] = [];
  play(g, 3, () => state.launching, (e) => {
    if (e.type === 'ramp') seen.push(`${e.id}:${e.what}`);
  });
  assert.ok(seen.includes('rampA3:enter'), `the switch did not send it to the pad: ${seen.join(' ')}`);
  assert.ok(state.launching, 'not locked on the pad');
});

test('three lit dishes beam up a shield across an outlane, which throws the ball back up once', () => {
  const { g, state } = moonshot();
  const dish = (tag: string) => g.handle({ type: 'hit', mat: 'target', tag, speed: 200, x: 208, y: 290 });
  dish('beacon1');
  dish('beacon2');
  assert.equal(g.lamps.get('beacon1'), 'on', 'a hit dish did not light up');
  dish('beacon3');
  assert.ok(!state.kick.L, 'the shield came up before the beam reached it');
  g.world.balls = [];
  play(g, BEAM_TIME / 2);
  assert.ok(g.glowSegs.some((s) => s.style === 3), 'no beams during the show');
  play(g, BEAM_TIME / 2 + 0.1);
  assert.ok(state.kick.L, 'no shield');
  assert.equal(g.lamps.get('beacon1'), 'off', 'the dishes did not go dark again');
  assert.equal(state.fuel, 1, 'the dishes gave no fuel');
  play(g, 0.05);
  assert.ok(g.glowSegs.some((s) => s.style === 2), 'the shield is not drawn');
  const b = shoot(g, 15, 318, 0, 200); // straight down the left outlane, below its guide
  let up = 0;
  play(g, 0.4, () => {
    up = Math.max(up, -b.vy);
  });
  assert.ok(up > 800, 'the shield did not throw the ball back up');
  assert.ok(!state.kick.L, 'the shield did not break');
});

const hitPlanet = (g: ReturnType<typeof moonshot>['g'], tag = 'bumper1') => g.handle({ type: 'kick', tag, kind: 'bumper', x: 122, y: 122 });

test(`planets fade with each hit and burst on hit ${PLANET_HITS} for points, and a new one takes their place`, () => {
  const { g, state } = moonshot();
  const first = state.planets.bumper1.kind;
  for (let i = 1; i < PLANET_HITS; i++) {
    hitPlanet(g);
    assert.ok(g.caps.get('bumper1')!.wear > (i - 1) / PLANET_HITS, `the ring did not fade after hit ${i}`);
  }
  const before = g.score;
  hitPlanet(g);
  assert.notEqual(state.planets.bumper1.kind, first, 'the same planet came back');
  assert.equal(g.caps.get('bumper1')!.wear, 0);
  assert.ok(g.caps.get('bumper1')!.pop > 0, 'the new planet did not pop in');
  assert.ok(g.score - before >= 1000, 'bursting a planet gave no points');
  assert.ok(g.debris.length > 0, 'no bits flew off');
  assert.equal(state.bursts, 1);
});

test('rarer planets are worth more, and turn up less often', () => {
  const sorted = [...PLANETS].sort((a, b) => b.weight - a.weight);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].points >= sorted[i - 1].points);
  const { g, state } = moonshot();
  const seen = new Map<string, number>();
  for (let i = 0; i < 400 * PLANET_HITS; i++) {
    hitPlanet(g);
    if (state.planets.bumper1.hits === 0) {
      const name = PLANET_KINDS[state.planets.bumper1.kind].name;
      seen.set(name, (seen.get(name) ?? 0) + 1);
    }
  }
  assert.ok((seen.get('ROCKY') ?? 0) > (seen.get('RINGED') ?? 0) * 2, `rocky ${seen.get('ROCKY')} vs ringed ${seen.get('RINGED')}`);
  assert.ok((seen.get('RINGED') ?? 0) > 0, 'never saw a ringed planet');
});

test(`the rubble of every ${STORM_EVERY}th planet comes down as an asteroid storm; hits destroy asteroids`, () => {
  const { g, state } = moonshot();
  state.bursts = STORM_EVERY - 1;
  for (let i = 0; i < PLANET_HITS; i++) hitPlanet(g);
  assert.ok(state.storm, 'no storm');
  const live = () => g.world.colliders.filter((c) => c.tag?.startsWith('storm') && !c.off).length;
  assert.equal(live(), 5);
  shoot(g, 106, 300, 0, 300);
  play(g, 1.5);
  assert.ok(live() < 5, 'hitting an asteroid did not destroy it');
  // Clearing them all ends the storm with a bonus.
  const before = g.score;
  for (let i = 1; i <= 5; i++) {
    const c = g.world.colliders.find((x) => x.tag === `storm${i}`)!;
    if (!c.off) g.handle({ type: 'kick', tag: `storm${i}`, kind: 'bumper', x: 100, y: 370 });
  }
  assert.ok(!state.storm && g.score - before >= 10000, 'clearing the storm gave no bonus');
});

test('an asteroid storm passes by itself if you wait', () => {
  const { g, state } = moonshot();
  state.bursts = STORM_EVERY - 1;
  for (let i = 0; i < PLANET_HITS; i++) hitPlanet(g, 'bumper2');
  g.world.balls = [];
  play(g, STORM_TIME + 0.5);
  assert.ok(!state.storm);
});

test('three moon rocks build MOON BASE and raise the orbital ring, which takes the ball round', () => {
  const { g, state } = moonshot();
  for (let i = 1; i <= 3; i++) g.handle({ type: 'hit', mat: 'target', tag: `rock${i}`, speed: 200, x: 110, y: -190 });
  assert.ok(state.moonBase);
  play(g, 1.2);
  assert.equal(g.rampExt.get('ring'), 1, 'the ring did not rise');
  const b = shoot(g, 92, 400, -10, -900);
  const seen: string[] = [];
  play(g, 2, undefined, (e) => {
    if (e.type === 'ramp') seen.push(`${e.id}:${e.what}`);
  });
  assert.deepEqual(seen.slice(0, 2), ['ring:enter', 'ring:made']);
  assert.ok(b.layer === 0 && rampIndex(g, 'ring') >= 0);
});

test('a ball coming down the middle too fast is thrown back up; a slow one drains', () => {
  for (const [speed, back] of [[750, true], [220, false]] as const) {
    const { g } = moonshot();
    const b = shoot(g, 110, 430, 0, speed);
    let up = false;
    play(g, 0.4, () => up, () => undefined);
    up = b.vy < 0 && b.y < 456;
    assert.equal(up, back, `${speed} px/s: ${back ? 'not thrown back' : 'thrown back'}`);
  }
});

test('a shot into the shut launch gate makes it blink red and dims the table', () => {
  const { g, state } = moonshot();
  // A full rocket (not armed yet): the planet in front of the tube steps aside.
  state.fuel = 3;
  play(g, 1);
  feed(g, 'tube');
  let red = false, dim = 1, hit = false;
  play(g, 2, () => {
    if ((g.gateAlarm.get('gantryDoor') ?? 0) > 0) red = true;
    dim = Math.min(dim, g.gi);
    return false;
  }, (e) => {
    if (e.type === 'hit' && e.tag === 'gantryDoor') hit = true;
  });
  assert.ok(hit, 'the shot never reached the gate');
  assert.ok(red, 'the gate did not blink red');
  assert.ok(dim < 0.9, 'the table did not dim');
});

test('the planet in front of the launch tube sinks away while the rocket is full, and comes back after', () => {
  const { g, state } = moonshot();
  const p5 = () => g.world.colliders.find((c) => c.tag === 'bumper5')!;
  play(g, 0.5);
  assert.ok(!p5().off, 'not there to start with');
  state.fuel = 3;
  play(g, 1);
  assert.ok(p5().off, 'still in the way with the rocket full');
  assert.ok((g.caps.get('bumper5')!.vis ?? 1) < 0.1, 'not drawn away');
  state.fuel = 0;
  play(g, 1.5);
  assert.ok(!p5().off, 'did not come back');
});

test("the board's practice shots hit what they say: the orbit and a dish", () => {
  {
    const { g, state } = moonshot();
    let round = false;
    feed(g, 'orbit');
    play(g, 2, () => round, (e) => {
      if (e.type === 'sensor' && e.tag === 'orbitR') round = true;
    });
    assert.ok(round, 'the orbit shot did not go round');
    play(g, 0.2);
    assert.equal(state.fuel, 1, 'the orbit gave no fuel');
  }
  {
    const { g } = moonshot();
    let dish = '';
    feed(g, 'dish');
    play(g, 1, () => !!dish, (e) => {
      if (e.type === 'hit' && e.tag?.startsWith('beacon')) dish = e.tag;
    });
    assert.ok(dish, 'the dish shot hit no dish');
  }
});

test('every orbit adds a comet to the sky, up to five; losing the ball blows them all up', () => {
  const { g, state } = moonshot();
  for (let i = 1; i <= MAX_COMETS + 1; i++) {
    // (Keep the rocket from filling: its button pops out right beside this wall-hugging shot.)
    state.fuel = 0;
    play(g, 0.6);
    shoot(g, 30, 300, -216, -1485);
    play(g, 2.2);
    assert.equal(g.comets.length, Math.min(i, MAX_COMETS), `after orbit ${i}`);
  }
  g.world.balls = [];
  g.handle({ type: 'drain', ball: 1 });
  assert.equal(g.comets.length, 0, 'the comets did not go when the ball was lost');
  assert.ok(g.debris.some((d) => d.fire), 'they did not explode');
});

test('a full plunge round the top brings the big comet; a soft plunge does not', () => {
  for (const [pull, comet] of [[null, true], [6, false]] as const) {
    const { g } = moonshot();
    g.newBall();
    setPlunger(g.world, true, pull);
    play(g, 1.2);
    setPlunger(g.world, false);
    play(g, 3);
    assert.equal(g.comets.some((c) => c.top), comet, `pull ${pull ?? 'full'}`);
  }
});

test('five planets burst start the comet ball; five more during it, each adding time, make it the mega comet', () => {
  const { g, state } = moonshot();
  const burstOne = () => {
    for (let i = 0; i < PLANET_HITS; i++) hitPlanet(g);
  };
  for (let i = 1; i < COMET_DOTS; i++) {
    burstOne();
    assert.equal(state.dots, i);
  }
  assert.equal(g.mult, 1);
  burstOne();
  assert.equal(g.mult, 2, 'no comet ball after five planets');
  play(g, 6);
  const before = g.cometLeft();
  burstOne();
  assert.ok(g.cometLeft() > before, 'a planet during the comet added no time');
  for (let i = 1; i < COMET_DOTS; i++) burstOne();
  assert.equal(g.mult, 3, 'no mega comet');
  play(g, 0.05);
  assert.deepEqual(g.hudDots, { lit: COMET_DOTS, mega: COMET_DOTS });
});
