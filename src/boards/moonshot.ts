// Moonshot's story, on top of the general rules in game.ts:
//
//   FUEL x3 (fuel ramp, comet catch, beacons) -> the LAUNCH KEY arms it -> LAUNCH (the pad
//   locks the ball, lights out, countdown, lift-off) -> MOON ROUND -> 3 moon rocks build
//   MOON BASE -> the ORBITAL RING rises round the black hole.
//
// Plus: the black hole charges up each time you shoot through its centre; the planets fade
// and burst after a few hits and a new one (sometimes a rare one) takes their place, and
// the rubble of every few planets comes down as an ASTEROID STORM above the flippers;
// light all three satellite dishes and they beam up a SHIELD across an outlane, which
// throws the ball back up once.

import type { BoardRules, Game } from '../game.ts';
import { holdBall, launchOnRamp, setColliderOn, worldRandom } from '../physics/world.ts';
import { kindIndex, PLANET_KINDS } from '../render/planets.ts';
import { packRGB } from '../render/art.ts';
import type { PhysEvent } from '../physics/world.ts';
import type { ArcCollider } from '../physics/types.ts';
import { LAMP, rgb } from '../render/palette.ts';
import { BEAM_MEET, DISHES, KEY, keyX, ROCKET, SHIELDS, STORM } from '../table/space.ts';
import { COMET_ORBIT } from '../art/space.ts';
import { applyDestination, DESTINATIONS } from '../table/destinations.ts';

export const PLANET_HITS = 4; // hits to burst a planet (its ring fades with each one)
export const STORM_EVERY = 5; // planets burst per asteroid storm (their rubble)
// Planets that can appear on the bumpers: how often, and what bursting one is worth.
export const PLANETS: { name: string; weight: number; points: number }[] = [
  { name: 'ROCKY', weight: 24, points: 1000 },
  { name: 'OCEAN', weight: 20, points: 1500 },
  { name: 'PEACH', weight: 20, points: 1500 },
  { name: 'MINT', weight: 14, points: 2000 },
  { name: 'FROST', weight: 11, points: 2500 },
  { name: 'LAVA', weight: 7, points: 5000 },
  { name: 'RINGED', weight: 4, points: 10000 },
];
const START_PLANETS = ['PEACH', 'FROST', 'MINT', 'OCEAN', 'ROCKY'];
export const STORM_TIME = 15; // seconds a storm lasts if you don't clear it
export const CHARGE_LEVELS = 20; // steps of gravity the black hole shows as it grows
export const CHARGE_STEP = 2; // steps per shot through it (so 10 shots for full)
export const LOCK_AT = 100; // where the launch tube holds the ball (its `lock`)
const COUNTDOWN = ['3', '2', '1'];

const YELLOW = LAMP.yellow[1], CYAN = LAMP.cyan[1], RED = LAMP.red[1], GREEN = LAMP.green[1];
const MAGENTA = rgb('#ff6ad8');

export interface MoonshotState {
  fuel: number;
  armed: boolean;
  launching: boolean;
  charge: number;
  captures: number;
  bursts: number;
  dots: number; // planets burst towards the comet ball (0..5)
  mega: number; // planets burst during the comet ball, towards the mega comet (0..5)
  planets: Record<string, { kind: number; hits: number }>;
  storm: boolean;
  rocks: number;
  moonBase: boolean; // any base built (the orbital ring is up)
  bases: string[]; // destinations with a base
  visits: number; // launches so far: each one goes to the next destination
  dest: number;
  kick: { L: boolean; R: boolean }; // shields up across the outlanes
}

export const CHEVRON_EVERY = 4.5; // seconds between the orbit chevrons' 1-2-3
export const MAX_COMETS = 5; // comets in the sky from orbits (plus the big one)
export const COMET_DOTS = 5; // planets to burst for the comet ball (and again, during it, for the mega comet)
export const COMET_BONUS_TIME = 4; // seconds each planet burst during the comet adds
// Where orbit comets fly: open sky over the middle of the board, clear of the flippers.
const COMET_LANES: [number, number, number, number][] = [
  [110, 250, 70, 34], [75, 205, 36, 62], [150, 240, 42, 70], [110, 318, 70, 22], [125, 172, 60, 34], [100, 282, 48, 46],
];
export const BEAM_TIME = 0.95; // the dishes' beam show, from the third dish to the shield
export const REPULSE_MIN = 480; // px/s: faster than this down the middle is thrown back up

export function moonshotRules(): BoardRules & { state: MoonshotState } {
  const state: MoonshotState = {
    fuel: 0,
    armed: false,
    launching: false,
    charge: 0,
    captures: 0,
    bursts: 0,
    dots: 0,
    mega: 0,
    planets: {},
    storm: false,
    rocks: 0,
    moonBase: false,
    bases: [],
    visits: 0,
    dest: 0,
    kick: { L: false, R: false },
  };
  let launch: { ball: number; t: number; said: number } | null = null;
  let fuelShow = 0; // seconds left of the fuel-up light show
  let stormUntil = -1;
  let stormWarn = 0;
  let orbitLAt = -100;
  let engine = 0; // rocket engine glow, 0..2
  let afterburn = 0;
  let keyHintAt = -1;
  let rareAt = -1;
  // The dishes' beam show: time since the third dish lit (-1 = none), and where it goes.
  let beamT = -1;
  let beamTo: { side: 'L' | 'R' | null; x: number; y: number } = { side: null, x: 0, y: 0 };
  const shieldFlash = { L: 0, R: 0 };
  let repulse = 0; // the pad between the flippers flashing
  let gateAlarmT = -1; // the launch gate blinking red after a hit while shut
  let button = 0; // how far the launch button has risen out of its slab (0..1)
  let planet5 = 1; // the left planet: sinks away while the rocket is full
  let plungeAt = -100; // a plunger shot: if it makes it round the top, the big comet comes
  // The lid just past the fuel ramp's end: it swings down out of the way as the ball
  // gets there, and the ball drops through.
  let trap: { ax: number; ay: number; bx: number; by: number; z: number; w: number; len: number } | null = null;
  let trapOpen = 0;
  let rareName = '';
  const beacons = new Set<string>();
  const booms: { x: number; y: number; t: number }[] = [];

  const lamps = (g: Game, ids: string[], st: 'on' | 'off' | 'blink') => ids.forEach((id) => g.lamps.set(id, st));

  function addFuel(g: Game, why: string): void {
    if (state.fuel >= 3) return;
    state.fuel++;
    g.lamps.set(`fuel${state.fuel}`, 'blink');
    const n = state.fuel;
    setTimeout(() => g.lamps.get(`fuel${n}`) === 'blink' && state.fuel >= n && g.lamps.set(`fuel${n}`, 'on'), 1100);
    fuelShow = 1.5;
    g.lightsOut(0.5, 0.3);
    g.flash('all', 0.5);
    g.shake.y = 2;
    g.say(`${why} FUEL ${state.fuel}/3`, YELLOW, 1.6);
    if (state.fuel === 3) {
      keyHintAt = g.world.time + 1.6;
      g.lamps.set('key', 'blink');
    }
  }

  function arm(g: Game): void {
    state.armed = true;
    setColliderOn(g.world, 'gantryDoor', false);
    g.raiseRail('rampA3');
    g.lamps.set('key', 'on');
    g.lamps.set('gantry', 'blink');
    g.lamps.set('rampArrow', 'on');
    g.say('LAUNCH ARMED', YELLOW, 1.8);
    g.flash('all', 1);
    g.shake.x = 3;
  }

  function disarm(g: Game): void {
    state.armed = false;
    setColliderOn(g.world, 'gantryDoor', true);
    g.sinkRail('rampA3');
    lamps(g, ['key', 'gantry'], 'off');
  }

  // Dress the stage for destination i (its moons, floor, light, gravity and layout).
  function goTo(g: Game, i: number): void {
    const table = g.world.table;
    const changed = table.upper?.variant !== i % DESTINATIONS.length;
    const d = applyDestination(table, g.world, i);
    state.dest = i % DESTINATIONS.length;
    g.stageName = d.name;
    g.stageFill = d.fill;
    for (let k = 1; k <= 5; k++) g.caps.set(`moon${k}`, { kind: kindIndex(d.moon), wear: 0, pop: 0 });
    // A world without a base yet has its three rocks to collect.
    state.rocks = 0;
    const built = state.bases.includes(d.name);
    for (let k = 1; k <= 3; k++) setColliderOn(g.world, `rock${k}`, !built);
    if (changed) g.stageVersion++;
  }

  function startLaunch(g: Game, ball: number): void {
    goTo(g, state.visits);
    state.visits++;
    state.launching = true;
    launch = { ball, t: 0, said: -1 };
    // Everything stops for the countdown (the lights come back just after lift-off).
    g.frozen = true;
    g.lightsOut(0.6, 0.03);
    g.say('LAUNCH', YELLOW, 3.5);
    g.add(10000);
  }

  function startStorm(g: Game): void {
    state.storm = true;
    stormUntil = g.world.time + STORM_TIME;
    stormWarn = 1.2;
    STORM.forEach((_, i) => setColliderOn(g.world, `storm${i + 1}`, true));
    g.say('ASTEROID STORM', RED, 2);
    g.flash('all', 1);
    g.shake.x = 4;
  }

  // A comet for every orbit: a lane of sky that's not in use yet, a little random in size,
  // speed and direction.
  function addComet(g: Game): void {
    const w = g.world;
    const small = g.comets.filter((c) => !c.top);
    if (small.length >= MAX_COMETS) return;
    const free = COMET_LANES.filter((l) => !small.some((c) => Math.abs(c.cx - l[0]) < 12 && Math.abs(c.cy - l[1]) < 12));
    const [cx, cy, rx, ry] = (free.length ? free : COMET_LANES)[Math.floor(worldRandom(w) * (free.length || COMET_LANES.length))];
    const j = () => 0.85 + worldRandom(w) * 0.3;
    g.comets.push({
      cx: cx + (worldRandom(w) - 0.5) * 12, cy: cy + (worldRandom(w) - 0.5) * 12, rx: rx * j(), ry: ry * j(),
      period: 9 + worldRandom(w) * 6, phase: worldRandom(w) * Math.PI * 2, dir: worldRandom(w) < 0.5 ? 1 : -1,
    });
  }

  function setPlanet(g: Game, tag: string, kind: number, pop: number): void {
    state.planets[tag] = { kind, hits: 0 };
    g.caps.set(tag, { kind, wear: 0, pop });
  }

  // A planet hit enough times bursts: points by kind, a shower of bits, and a new planet.
  function burst(g: Game, tag: string, x: number, y: number): void {
    const w = g.world;
    const old = PLANET_KINDS[state.planets[tag].kind];
    const def = PLANETS.find((p) => p.name === old.name);
    const pts = def?.points ?? 1000;
    g.add(pts);
    g.popups.push({ x, y, text: `+${pts}`, age: 0 });
    g.say(`${old.name} PLANET ${pts}`, YELLOW, 1.4);
    booms.push({ x, y, t: 0 });
    g.shake.x = 3;
    g.flash(x < 110 ? 'flashL' : 'flashR', 0.8);
    const cols = [old.base, old.accent, old.glow, [1, 1, 1] as [number, number, number]].map(packRGB);
    for (let i = 0; i < 18; i++) {
      const a = worldRandom(w) * Math.PI * 2, sp = 50 + worldRandom(w) * 130;
      g.debris.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.45 + worldRandom(w) * 0.5, color: cols[i % cols.length] });
    }
    // The next one: rarer kinds are worth more. Never the same twice in a row.
    const pool = PLANETS.filter((p) => p.name !== old.name);
    let r = worldRandom(w) * pool.reduce((t, p) => t + p.weight, 0);
    let next = pool[0];
    for (const p of pool) if ((r -= p.weight) < 0) { next = p; break; }
    setPlanet(g, tag, kindIndex(next.name), 1);
    if (next.weight <= 7) {
      rareAt = w.time + 1.5;
      rareName = next.name;
    }
    state.bursts++;
    if (state.bursts % STORM_EVERY === 0 && !state.storm) startStorm(g);
    // The comet ball: five planets light its five dots; during it, five more (each
    // giving it more time) upgrade them all for the mega comet.
    if (g.mult <= 1) {
      state.dots = Math.min(COMET_DOTS, state.dots + 1);
      if (state.dots >= COMET_DOTS) {
        state.mega = 0;
        g.startComet(2);
      }
    } else {
      g.extendComet(COMET_BONUS_TIME);
      if (g.mult === 2) {
        state.mega = Math.min(COMET_DOTS, state.mega + 1);
        if (state.mega >= COMET_DOTS) g.startComet(3);
      }
    }
  }

  function endStorm(g: Game, cleared: boolean): void {
    state.storm = false;
    stormUntil = -1;
    STORM.forEach((_, i) => setColliderOn(g.world, `storm${i + 1}`, false));
    if (cleared) {
      g.add(10000);
      g.say('STORM CLEARED 10000', GREEN, 1.6);
      g.flash('all', 0.8);
    } else g.say('STORM PASSED', CYAN, 1.2);
  }

  // The charge shows only in the black hole itself: its disk grows and burns brighter.
  function setCharge(g: Game, c: number): void {
    state.charge = c;
    g.world.wellCharge.set('blackhole', c / CHARGE_LEVELS);
    g.lamps.set('center', c === CHARGE_LEVELS ? 'blink' : 'off');
  }

  return {
    state,

    reset(g) {
      Object.assign(state, { fuel: 0, armed: false, launching: false, captures: 0, bursts: 0, dots: 0, mega: 0, rocks: 0, moonBase: false, bases: [], visits: 0, kick: { L: false, R: false } });
      START_PLANETS.forEach((name, i) => setPlanet(g, `bumper${i + 1}`, kindIndex(name), 0));
      goTo(g, 0);
      launch = null;
      disarm(g);
      setCharge(g, 0);
      lamps(g, ['fuel1', 'fuel2', 'fuel3', 'beacon1', 'beacon2', 'beacon3'], 'off');
      beacons.clear();
      beamT = -1;
      g.lamps.set('rampArrow', 'pulse');
      g.sinkRail('ring');
      endStorm(g, false);
      g.message = null;
    },

    onFeed(g, name) {
      // The black hole practice shot: charged up, so you see it catch.
      if (name === 'hole') setCharge(g, CHARGE_LEVELS);
    },

    serve(g) {
      if (state.storm) endStorm(g, false);
      if (launch) g.frozen = false;
      g.bigText = null;
      launch = null;
      state.launching = false;
      setCharge(g, 0);
      g.message = null;
    },

    handle(g, e: PhysEvent) {
      const w = g.world;
      switch (e.type) {
        case 'plunger':
          plungeAt = w.time;
          break;
        case 'ramp':
          if (e.what === 'made' && e.id === 'rampA' && !state.armed) addFuel(g, 'RAMP');
          if (e.what === 'made' && e.id === 'rampA3') {
            const b = w.balls.find((x) => x.id === e.ball);
            if (b) {
              holdBall(w, b, 'launch', 'tubeB', LOCK_AT);
              startLaunch(g, b.id);
            }
          }
          if (e.what === 'made' && e.id === 'tubeB') {
            // The rocks come back for each new visit until that world has its base.
            const name = DESTINATIONS[state.dest].name;
            if (!state.bases.includes(name)) {
              state.rocks = 0;
              for (let i = 1; i <= 3; i++) setColliderOn(w, `rock${i}`, true);
            }
          }
          break;
        case 'lock':
          if (e.id === 'tubeB' && state.armed && !state.launching) {
            const b = w.balls.find((x) => x.id === e.ball);
            if (b) {
              holdBall(w, b, 'launch');
              startLaunch(g, b.id);
            }
          }
          break;
        case 'sensor':
          if (e.tag === 'repulsor') {
            // Too fast to play: thrown back up, softer. Slow and missed balls go through.
            const b = w.balls.find((x) => x.id === e.ball);
            if (b && b.vy > 0 && Math.hypot(b.vx, b.vy) > REPULSE_MIN) {
              b.vy = -Math.abs(b.vy) * 0.6;
              b.vx *= 0.4;
              repulse = 1;
              g.shake.y = -2;
            }
          } else if (e.tag === 'orbitL') orbitLAt = w.time;
          else if (e.tag === 'orbitR' && w.time - orbitLAt < 2.5) {
            // A full orbit: fuel, and the sunrise flares all along the top.
            orbitLAt = -100;
            g.sunrise.flare = 1;
            addComet(g);
            if (state.fuel < 3) addFuel(g, 'ORBIT');
            else g.add(5000);
          } else if ((e.tag === 'outlaneL' && state.kick.L) || (e.tag === 'outlaneR' && state.kick.R)) {
            // Rescue thruster: the ball is fired straight back up the outlane.
            const side = e.tag === 'outlaneL' ? 'L' : 'R';
            const b = w.balls.find((x) => x.id === e.ball);
            if (b) {
              b.vx = 0;
              b.vy = -1050;
              state.kick[side] = false;
              g.say('SHIELD SAVE', GREEN, 1.2);
              g.shake.y = -3;
              // The shield breaks into green sparks.
              const s4 = SHIELDS[side];
              for (let i = 0; i < 16; i++) {
                const x = s4[0] + ((s4[2] - s4[0]) * i) / 15;
                g.debris.push({ x, y: s4[1], vx: (Math.random() - 0.5) * 120, vy: -40 - Math.random() * 120, life: 0.4 + Math.random() * 0.4, color: packRGB([0.5, 1, 0.7]) });
              }
              booms.push({ x: b.x, y: b.y, t: 0 });
            }
          }
          break;
        case 'hit':
          if (e.tag?.startsWith('beacon')) {
            if (beamT >= 0) break;
            beacons.add(e.tag);
            g.lamps.set(e.tag, 'on');
            g.add(500);
            if (beacons.size === 3) {
              // All three: they beam together, and the beam flies to a shield (or, with
              // both shields up, to the rocket as fuel).
              beamT = 0;
              const side = !state.kick.L ? 'L' : !state.kick.R ? 'R' : null;
              if (side) {
                const s4 = SHIELDS[side];
                beamTo = { side, x: (s4[0] + s4[2]) / 2, y: s4[1] };
              } else beamTo = { side: null, x: ROCKET.x, y: 125 };
              g.add(2500);
              g.shake.x = 2;
            }
          } else if (e.tag === 'gantryDoor' && !state.armed) {
            // Shut: it blinks red twice and the table dims for a moment.
            if (gateAlarmT < 0 || gateAlarmT > 0.4) {
              gateAlarmT = 0;
              g.lightsOut(0.45, 0.5);
            }
          } else if (e.tag === 'launchKey') {
            if (state.fuel >= 3 && !state.armed) arm(g);
            else if (!state.armed) {
              g.add(250);
              g.say(`FUEL ${state.fuel}/3 FIRST`, CYAN, 1);
            }
          } else if (e.tag && /^rock\d/.test(e.tag)) {
            setColliderOn(w, e.tag, false);
            state.rocks++;
            g.add(2500);
            g.popups.push({ x: e.x, y: e.y, text: '+2500', age: 0 });
            booms.push({ x: e.x, y: e.y, t: 0 });
            const name = DESTINATIONS[state.dest].name;
            if (state.rocks >= 3 && !state.bases.includes(name)) {
              state.bases.push(name);
              g.add(25000);
              g.say(`${name} BASE 25000`, YELLOW, 2.4);
              g.flash('all', 1);
              if (!state.moonBase) g.raiseRail('ring');
              state.moonBase = true;
            } else g.say(`${name} ROCK ${state.rocks}/3`, YELLOW, 1.4);
          }
          break;
        case 'kick':
          if (/^bumper/.test(e.tag) && state.planets[e.tag]) {
            const p = state.planets[e.tag];
            p.hits++;
            if (p.hits >= PLANET_HITS) burst(g, e.tag, e.x, e.y);
            else g.caps.set(e.tag, { kind: p.kind, wear: p.hits / (PLANET_HITS - 1) * 0.9, pop: 0 });
          } else if (/^storm/.test(e.tag)) {
            // Hitting an asteroid destroys it.
            setColliderOn(w, e.tag, false);
            g.add(1000);
            g.popups.push({ x: e.x, y: e.y, text: '+1000', age: 0 });
            booms.push({ x: e.x, y: e.y, t: 0 });
            g.shake.x = 2;
            const left = w.colliders.filter((c) => c.tag?.startsWith('storm') && !c.off).length;
            if (left === 0) endStorm(g, true);
          }
          break;
        case 'wellPass':
          if (state.charge < CHARGE_LEVELS) {
            setCharge(g, Math.min(CHARGE_LEVELS, state.charge + CHARGE_STEP));
            g.add(250);
            g.wellFlare = Math.max(g.wellFlare, 0.45);
          }
          break;
        case 'capture':
          state.captures++;
          setCharge(g, 0);
          if (state.captures % 3 === 0) {
            g.add(25000);
            g.say('EVENT HORIZON 25000', MAGENTA, 2);
          }
          break;
        case 'drain':
          if (w.balls.length === 0 && state.storm) endStorm(g, false);
          break;
      }
    },

    update(g, dt) {
      const w = g.world;
      // The fuel-up show: pad lights chase, the rocket glows white.
      if (fuelShow > 0) fuelShow = Math.max(0, fuelShow - dt);
      const pads = [1, 2, 3, 4, 5, 6].map((i) => `pad${i}`);
      if (launch || fuelShow > 0) {
        // Runway lights: they sweep outwards from the middle, faster during the countdown.
        const step = Math.floor((launch ? launch.t * 16 : w.time * 10)) % 3;
        pads.forEach((id, i) => g.lamps.set(id, Math.abs(i - 2.5) - 0.5 === step ? 'on' : 'off'));
      } else pads.forEach((id, i) => g.lamps.set(id, i < state.fuel * 2 ? 'on' : 'off'));
      if (fuelShow > 0) g.extraLights.push({ x: ROCKET.x, y: 114, z: 28, color: [0.9, 0.95, 1.0], intensity: 2.2 * fuelShow, radius: 34 });
      if (keyHintAt >= 0 && w.time >= keyHintAt && !state.armed) {
        keyHintAt = -1;
        g.say('HIT THE LAUNCH KEY', YELLOW, 2);
      }

      // The guide line from the launch key to the gate: dim until the rocket is full, then
      // flowing towards the gate; steady once the gate is open.
      const flow = Math.floor(w.time * 9) % 4;
      for (let i = 0; i < 4; i++) {
        g.lamps.set(`guide${i + 1}`, state.armed ? 'on' : state.fuel >= 3 && i === flow ? 'on' : 'off');
      }

      // When the comet ball runs out, its dots start again from none.
      if (g.mult <= 1 && state.dots >= COMET_DOTS) {
        state.dots = 0;
        state.mega = 0;
      }
      g.hudDots = { lit: state.dots, mega: state.mega };

      // The orbit's chevrons light the way in, once every few seconds: 1, 1-2, 1-2-3, hold.
      const ct = w.time % CHEVRON_EVERY;
      const lit = ct < 1.2 ? Math.min(3, Math.floor(ct / 0.3) + 1) : 0;
      for (let i = 1; i <= 3; i++) g.lamps.set(`chev${i}`, i <= lit ? 'on' : 'off');

      // A plunger shot that makes it all the way round the top to the left (a reverse
      // orbit) brings the big comet over the planets. A soft plunge doesn't.
      if (w.time - plungeAt < 3 && w.balls.some((b) => b.active && b.layer === 0 && b.x < 45 && b.y < 120 && b.y > 0)) {
        plungeAt = -100;
        if (!g.comets.some((c) => c.top)) {
          g.comets.unshift({ ...COMET_ORBIT, phase: -Math.PI / 2, dir: 1, top: true });
          g.say('COMET', LAMP.yellow[1], 1.2);
          g.sunrise.flare = Math.max(g.sunrise.flare, 0.5);
        }
      }

      // The sunrise along the top arch: it follows a ball on its way round the orbit.
      const arch = w.colliders.find((c): c is ArcCollider => c.kind === 'arc' && c.y > 0 && c.R > 100);
      const sr = g.sunrise;
      const rider = w.time - orbitLAt < 2.5 && arch ? w.balls.find((b) => b.active && b.layer === 0) : undefined;
      if (rider && arch) {
        let u = Math.atan2(rider.y - arch.y, rider.x - arch.x);
        if (u < 0) u += Math.PI * 2;
        sr.head = Math.max(sr.head, Math.min(Math.PI * 2, Math.max(Math.PI, u)));
        sr.k += (1 - sr.k) * Math.min(1, dt * 8);
      } else {
        sr.k = Math.max(0, sr.k - dt * 1.5);
        if (sr.k === 0) sr.head = Math.PI;
      }
      sr.flare = Math.max(0, sr.flare - dt / 1.6);

      // The rocket's engines: idling once fuelled, roaring up through the countdown.
      let want = state.fuel >= 3 ? 0.35 : 0;
      if (launch) {
        launch.t += dt;
        const n = Math.floor(launch.t);
        if (n !== launch.said && n < 3) {
          launch.said = n;
          g.bigText = COUNTDOWN[n];
          g.shake.x = (n + 1) * 1.2;
        }
        want = 0.4 + launch.t * 0.5;
        if (launch.t >= 3) {
          g.bigText = null;
          g.frozen = false;
          const b = w.balls.find((x) => x.id === launch!.ball);
          if (b) launchOnRamp(w, b, 900);
          g.say('LIFT OFF', YELLOW, 1.4);
          g.flash('all', 1);
          g.shake.y = 6;
          afterburn = 2;
          launch = null;
          state.launching = false;
          state.fuel = 0;
          lamps(g, ['fuel1', 'fuel2', 'fuel3'], 'off');
          disarm(g);
          g.lamps.set('rampArrow', 'pulse');
        }
      }
      if (afterburn > 0) afterburn = Math.max(0, afterburn - dt * 1.6);
      engine += (Math.max(want, afterburn) - engine) * Math.min(1, dt * 6);
      if (engine > 0.02) {
        const flicker = 0.75 + 0.5 * Math.random();
        g.extraLights.push({ x: ROCKET.pad.x, y: ROCKET.base + 4, z: 5, color: [1.0, 0.55, 0.18], intensity: engine * flicker * 1.6, radius: 18 + engine * 10 });
      }

      // The asteroid storm: warning pulses, and it passes if you wait long enough.
      if (stormWarn > 0) {
        stormWarn = Math.max(0, stormWarn - dt);
        const on = Math.floor(stormWarn * 10) % 2 === 0;
        if (on) g.extraLights.push({ x: 110, y: 380, z: 20, color: [1.0, 0.2, 0.15], intensity: 2.5, radius: 50 });
      }
      if (state.storm && w.time > stormUntil) endStorm(g, false);

      // Explosions (asteroids, moon rocks, thrusters): a quick orange flash.
      for (const bm of booms) bm.t += dt;
      while (booms.length && booms[0].t > 0.45) booms.shift();
      for (const bm of booms) g.extraLights.push({ x: bm.x, y: bm.y, z: 10, color: [1.0, 0.6, 0.25], intensity: 3 * (1 - bm.t / 0.45), radius: 22 });

      // The dishes: a lit dish pops its antenna. With all three lit they beam together
      // (green light from each antenna meeting in one point), then fly on as one beam.
      for (const d of DISHES) {
        if (beacons.has(d.tag)) g.glowSegs.push({ ax: d.x - 2, ay: d.y, bx: d.tip[0], by: d.tip[1], style: 4, k: 1 });
      }
      if (beamT >= 0) {
        beamT += dt;
        const p1 = Math.min(1, beamT / 0.35), p2 = Math.max(0, Math.min(1, (beamT - 0.35) / 0.4));
        const fade = beamT > 0.75 ? Math.max(0, 1 - (beamT - 0.75) / 0.2) : 1;
        for (const d of DISHES) {
          const ex = d.tip[0] + (BEAM_MEET[0] - d.tip[0]) * p1, ey = d.tip[1] + (BEAM_MEET[1] - d.tip[1]) * p1;
          g.glowSegs.push({ ax: d.tip[0], ay: d.tip[1], bx: ex, by: ey, style: 3, k: fade });
        }
        if (p2 > 0) {
          const hx = BEAM_MEET[0] + (beamTo.x - BEAM_MEET[0]) * p2, hy = BEAM_MEET[1] + (beamTo.y - BEAM_MEET[1]) * p2;
          const tail = Math.max(0, p2 - 0.45);
          const tx = BEAM_MEET[0] + (beamTo.x - BEAM_MEET[0]) * tail, ty = BEAM_MEET[1] + (beamTo.y - BEAM_MEET[1]) * tail;
          g.glowSegs.push({ ax: tx, ay: ty, bx: hx, by: hy, style: 3, k: 1.3 });
          g.extraLights.push({ x: hx, y: hy, z: 14, color: [0.4, 1.0, 0.6], intensity: 2.6, radius: 34 });
        } else g.extraLights.push({ x: BEAM_MEET[0], y: BEAM_MEET[1], z: 14, color: [0.4, 1.0, 0.6], intensity: 2.2 * p1, radius: 30 });
        if (beamT >= BEAM_TIME) {
          beamT = -1;
          beacons.clear();
          lamps(g, ['beacon1', 'beacon2', 'beacon3'], 'off');
          if (beamTo.side) {
            state.kick[beamTo.side] = true;
            shieldFlash[beamTo.side] = 1;
            g.flash(beamTo.side === 'L' ? 'flashL' : 'flashR', 1);
            g.shake.y = 3;
          }
          if (state.fuel < 3) addFuel(g, beamTo.side ? 'SHIELD +' : 'BEACON');
          else g.say(beamTo.side ? 'SHIELD UP' : 'SHIELDS FULL', GREEN, 1.4);
        }
      }
      // The fuel ramp's trapdoor (shut while the track switch sends the ball to the pad).
      const rA = w.ramps.find((r) => r.def.id === 'rampA');
      if (rA) {
        if (!trap) {
          const pts = rA.pts, len = pts[pts.length - 1].s;
          const e = pts[pts.length - 1];
          const p = pts.reduce((best, q) => (Math.abs(q.s - (len - 8)) < Math.abs(best.s - (len - 8)) ? q : best));
          const l = Math.hypot(e.x - p.x, e.y - p.y) || 1, dx = (e.x - p.x) / l, dy = (e.y - p.y) / l;
          trap = { ax: e.x + dx * 0.5, ay: e.y + dy * 0.5, bx: e.x + dx * 10.5, by: e.y + dy * 10.5, z: e.z, w: rA.def.width / 2 + 2, len };
        }
        const near = w.balls.some((b) => b.ramp === rA.index && b.layer === rA.layer && b.pathS > trap!.len - 30);
        trapOpen += ((near && !state.armed ? 1 : 0) - trapOpen) * Math.min(1, dt * (near ? 16 : 5));
        g.glowSegs.push({ ax: trap.ax, ay: trap.ay, bx: trap.bx, by: trap.by, style: 5, k: trapOpen, z: trap.z, w: trap.w });
      }

      // The launch button rises out of its slab once the rocket is full; armed, it stays
      // pressed in and lit.
      // The left planet sinks away while the rocket is ready, and pops back up after.
      const away = state.fuel >= 3 || state.armed || state.launching;
      const was = planet5;
      planet5 += ((away ? 0 : 1) - planet5) * Math.min(1, dt * (away ? 4 : 3));
      const cap5 = g.caps.get('bumper5');
      if (cap5) {
        cap5.vis = planet5;
        if (!away && was < 0.5 && planet5 >= 0.5) cap5.pop = 1;
      }
      setColliderOn(w, 'bumper5', planet5 > 0.5);

      const wantOut = state.armed ? 0.45 : state.fuel >= 3 ? 1 : 0;
      button += (wantOut - button) * Math.min(1, dt * 5);
      // The target moves out with the button, so the ball hits what you see.
      const key = w.colliders.find((c) => c.tag === 'launchKey');
      if (key && key.kind === 'seg') {
        key.ax = key.bx = keyX(button);
        key.minX = key.ax - key.r;
        key.maxX = key.ax + key.r;
      }
      if (button > 0.02) {
        g.glowSegs.push({ ax: KEY.base, ay: KEY.y0 - 1, bx: KEY.base, by: KEY.y1 + 1, style: 6, k: button, w: KEY.out + 1 });
        const lit = state.armed ? 1 : 0.8 + 0.6 * Math.sin(w.time * 3);
        g.extraLights.push({ x: KEY.base + KEY.out * button * 0.6, y: (KEY.y0 + KEY.y1) / 2, z: 8, color: [1.0, 0.15, 0.1], intensity: button * lit, radius: 22 });
      }

      // The launch gate's red alarm: two blinks.
      if (gateAlarmT >= 0) {
        gateAlarmT += dt;
        const on = gateAlarmT < 0.6 && Math.floor(gateAlarmT * 6.67) % 2 === 0;
        g.gateAlarm.set('gantryDoor', on ? 1 : 0);
        if (on) g.extraLights.push({ x: 59, y: 136, z: 8, color: [1.0, 0.15, 0.1], intensity: 2.2, radius: 30 });
        if (gateAlarmT > 0.6) gateAlarmT = -1;
      }

      // The repulsor pad's flash.
      if (repulse > 0) {
        repulse = Math.max(0, repulse - dt * 4);
        g.glowSegs.push({ ax: 99, ay: 457, bx: 121, by: 457, style: 3, k: repulse });
        g.extraLights.push({ x: 110, y: 455, z: 8, color: [0.4, 0.85, 1.0], intensity: 3 * repulse, radius: 30 });
      }
      g.lamps.set('repulsor', repulse > 0 ? 'on' : 'off');

      // Shields across the outlanes, flaring as they come up.
      for (const side of ['L', 'R'] as const) {
        shieldFlash[side] = Math.max(0, shieldFlash[side] - dt * 2);
        if (!state.kick[side]) continue;
        const s4 = SHIELDS[side];
        g.glowSegs.push({ ax: s4[0], ay: s4[1], bx: s4[2], by: s4[3], style: 2, k: 1 });
        g.extraLights.push({ x: (s4[0] + s4[2]) / 2, y: s4[1], z: 8, color: [0.3, 1.0, 0.55], intensity: 0.9 + shieldFlash[side] * 3, radius: 22 + shieldFlash[side] * 20 });
      }

      if (rareAt >= 0 && w.time >= rareAt) {
        rareAt = -1;
        g.say(`RARE ${rareName} PLANET`, MAGENTA, 1.6);
      }

      // The ramp arrow: lit while the ramp gives fuel.
      if (!state.armed) g.lamps.set('rampArrow', state.fuel < 3 ? 'pulse' : 'off');
    },
  };
}
