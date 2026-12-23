// The rules on top of the physics: score, lamps, tilt, serving balls, practice feeds.
// For the lab this stays deliberately small; modes and collecting come later.

import { addBall, BALL_R, createWorld, nudge as physNudge, releaseBall, setColliderOn, setFlipper, setRampOpen } from './physics/world.ts';
import type { PhysEvent, World } from './physics/world.ts';
import type { RGB } from './render/art.ts';

// A board's own story (fuel the rocket, storms, ...), on top of the general rules here.
export interface BoardRules {
  reset(g: Game): void; // a new game
  serve(g: Game): void; // a new ball
  handle(g: Game, e: PhysEvent): void;
  update(g: Game, dt: number): void; // real seconds since the last frame
  // A practice shot was just fired (some need the board set up, like the comet's timing).
  onFeed?(g: Game, name: string): void;
}

export interface ExtraLight {
  x: number;
  y: number;
  z: number;
  color: RGB;
  intensity: number;
  radius: number;
}
import type { Params } from './physics/params.ts';
import type { TableDef } from './physics/types.ts';
import { C, cometColor, LAMP } from './render/palette.ts';

export interface Comet {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  period: number;
  phase: number;
  dir: 1 | -1;
  top?: boolean; // the big one over the planets
}

// Where a comet is at time t, and which way it's heading.
export function cometPos(c: Comet, t: number): { x: number; y: number; dx: number; dy: number } {
  const a = c.phase + c.dir * (t / c.period) * Math.PI * 2;
  const dx = -Math.sin(a) * c.rx * c.dir, dy = Math.cos(a) * c.ry * c.dir;
  const l = Math.hypot(dx, dy) || 1;
  return { x: c.cx + Math.cos(a) * c.rx, y: c.cy + Math.sin(a) * c.ry, dx: dx / l, dy: dy / l };
}

export type LampState = 'off' | 'on' | 'blink' | 'pulse'; // pulse: a slow, soft breathing

// Transits (going off-screen): how long play stays frozen while the camera scrolls.
// The dark upper stage: each hit lights this much of it, and it fades this much a second.
export const STAGE_FILL = 0.05;
export const STAGE_FADE = 0.035;
export const STAGE_JACKPOT = 50000;
export const SCROLL_TIME = 0.75;
// Comet mode: the top lanes make the ball a comet for a while, scoring double (triple if
// you make them again), with a burning tail and play a touch faster.
export const COMET_TIME = 20;
export const COMET_SPEED = 1.08;
// Retractable rails: how long they take to rise out of the board and sink back in.
export const RAIL_OUT_TIME = 0.8;
export const RAIL_IN_TIME = 0.9;


export class Game {
  readonly world: World;
  score = 0;
  best = 0;
  ballNum = 1;
  paused = false;
  lamps = new Map<string, LampState>();
  message: { text: string; color: number; until: number } | null = null;
  lastShot: { speed: number; angle: number } | null = null;
  tiltMeter = 0;
  tiltWarnings = 0;
  tilted = false;
  shake = { x: 0, y: 0 };
  // Ball save: armed for each new ball, starts counting at launch, saves once.
  ballSaveUntil = -1;
  private saveArmed = false;
  private relaunchAt = -1;
  // Centre post, raised by lighting both inlanes.
  postUntil = -1;
  private serveAt = -1;
  // Light show. gi = general illumination (1 = normal, 0 = lights out); the lamps in
  // the inserts keep their own state. Flashers jump to 1 and fade.
  gi = 1;
  private giTarget = 1;
  private giHoldUntil = -1;
  flashers = new Map<string, number>();
  // Black hole: when it caught the ball, and when it spits it out again.
  wellFlare = 0;
  captureAt = -1;
  private releaseAt = -1;
  // Camera (world y at the top of the view) and transits. While `frozen`, the physics
  // stands still while the camera scrolls; then the ball carries on as it was.
  camY = 0;
  camZoom = 1;
  frozen = false;
  private transit: { t: number; from: number; to: number; zFrom: number; zTo: number } | null = null;
  // Retractable rails: how far out each one is (0 = sunk in, 1 = fully out).
  rampExt = new Map<string, number>();
  // How far along its light strips each lit ramp is (0..1), and when a made ramp's
  // strips stop flashing.
  rampLit = new Map<string, number>();
  private rampFlashUntil = new Map<string, number>();
  private rampWant = new Map<string, number>();
  private rampCloseAt = new Map<string, number>();
  private rampOpenAt = new Map<string, number>();
  // Points popping up where something was hit, and the tally of the current stage visit.
  popups: { x: number; y: number; text: string; age: number }[] = [];
  stagePoints = 0;
  // How awake the (dark) upper stage is: every hit there lights it up a little more, and it
  // slowly goes dark again. Lit all the way up, it pays a jackpot, blazes for a moment
  // (stageBurst) and goes dark again for another go.
  stageAlive = 0;
  stageBurst = 0;
  stageName = 'MOON';
  // A glow along the top arch, like sunrise over a planet's edge: how strong (k), how far
  // round it has come (head: an angle from pi, the left end, to 2 pi, the right), and a
  // flare that lights all of it.
  sunrise = { k: 0, head: Math.PI, flare: 0 };
  // A big word or number in the middle of the screen (the launch countdown), or null.
  bigText: string | null = null;
  stageFill = STAGE_FILL; // how much each hit lights (a board can set it per stage)
  // Bumped when the board re-dresses its upper stage, so the renderer rebuilds.
  stageVersion = 0;
  // Live planets on bumpers (by bumper tag), set by the board's rules: which kind
  // (render/planets.ts), how worn (0..1: its ring fades), and a flash as a new one appears (0..1).
  // `vis` (0..1, default 1): a planet that comes and goes, shrinking away into the board.
  caps = new Map<string, { kind: number; wear: number; pop: number; vis?: number }>();
  // Comet mode: points multiplier, how much tail to show (0..1), and the game speed.
  // The ball lights up a moment when it hits something (0..1, fading).
  ballFlash = 0;
  // Comets in the sky (just looks): each flies an ellipse. A board's rules add them; they
  // all explode when the ball is lost.
  comets: Comet[] = [];
  private cometBooms: { x: number; y: number; t: number }[] = [];
  mult = 1;
  comet = 0;
  speed = 1;
  // The comet's fire: blobs the ball leaves behind where it's been, shrinking and cooling
  // as they age. A ball standing still keeps burning in place.
  flames: { x: number; y: number; z: number; age: number; life: number; size: number }[] = [];
  private flameDebt = 0;
  private lastFlame: { x: number; y: number } | null = null;
  private cometUntil = -1;
  private cometTotal = COMET_TIME;
  // The board's progress dots under the score (planets towards the comet ball), or null.
  hudDots: { lit: number; mega: number } | null = null;
  // Bits flying off things that burst: drawn as bright pixels, pulled down a little.
  // `fire` bits are comet sparks: they slow down instead of falling, and burn from white
  // through orange to red as they die.
  debris: { x: number; y: number; vx: number; vy: number; life: number; color: number; fire?: boolean }[] = [];
  // Lights the board's rules add this frame (rocket engines, explosions).
  extraLights: ExtraLight[] = [];
  // Parts a board's rules draw each frame: 2 = a shield, 3 = a light beam (k = strength),
  // 4 = an antenna (a stick from a to a glowing tip at b), 5 = a hazard-striped trapdoor
  // from a to b, half-width w, at height z, open by k (0..1).
  // 6 = a big red push button seen from the side: its base plate's face runs from a to b,
  // and it sticks out from it (to the right of a->b) by k times w.
  glowSegs: { ax: number; ay: number; bx: number; by: number; style: 2 | 3 | 4 | 5 | 6; k: number; z?: number; w?: number }[] = [];
  // Gates (toggle colliders whose tag ends in Door) blinking red, by tag (0..1).
  gateAlarm = new Map<string, number>();
  readonly rules: BoardRules | null;
  private ignoreOrbitUntil = 0;
  private orbitStart: { side: 'L' | 'R'; at: number } | null = null;

  // High scores are kept per board.
  private readonly bestKey: string;

  constructor(table: TableDef, params: Params, rules: BoardRules | null = null) {
    this.world = createWorld(table, params);
    this.rules = rules;
    this.bestKey = table.name === 'Physics Lab' ? 'pinball.best.v1' : `pinball.best.${table.name.toLowerCase()}`;
    try {
      this.best = Number(localStorage.getItem(this.bestKey)) || 0;
    } catch {
      this.best = 0;
    }
    this.resetLamps();
    for (const r of this.world.ramps) if (r.def.retract) this.rampExt.set(r.def.id, 0);
    this.rules?.reset(this);
    this.serve();
  }

  private resetLamps(): void {
    for (const l of this.world.table.lights) this.lamps.set(l.id, 'off');
    this.lamps.set('orbit', 'blink');
    this.lamps.set('center', 'blink');
  }

  serve(): void {
    const t = this.world.table;
    this.mult = 1;
    this.cometUntil = -1;
    this.world.balls = [];
    addBall(this.world, t.ballStart.x, t.ballStart.y);
    this.setTilt(false);
    this.tiltMeter = 0;
    this.tiltWarnings = 0;
    this.saveArmed = true;
    this.ballSaveUntil = -1;
    this.captureAt = -1;
    this.releaseAt = -1;
    this.endTransit();
    this.camY = 0;
    this.camZoom = 1;
    this.resetRails();
    this.lowerPost();
    this.lamps.set('inlaneL', 'off');
    this.lamps.set('inlaneR', 'off');
    this.rules?.serve(this);
  }

  // A saved ball goes back in the plunger lane, already pulled, and is fired off.
  private relaunch(): void {
    const w = this.world;
    const pl = w.table.plunger;
    const pull = pl.maxPull * 0.85;
    w.balls = [];
    addBall(w, (pl.x0 + pl.x1) / 2, pl.restY + pull - 1.5 - BALL_R);
    w.plunger.pull = pull;
    w.plunger.vel = 0;
    w.plunger.pulling = false;
  }

  private raisePost(): void {
    setColliderOn(this.world, 'centerPost', true);
    this.postUntil = this.world.time + this.world.params.postTime;
    this.say('CENTRE POST', LAMP.green[1]);
  }

  private lowerPost(): void {
    setColliderOn(this.world, 'centerPost', false);
    this.postUntil = -1;
  }

  // Practice: replace the ball with one coming in from a fixed spot.
  feed(name: string): void {
    const f = this.world.table.feeds[name];
    if (!f) return;
    this.world.balls = [];
    this.serveAt = -1;
    this.relaunchAt = -1;
    this.endTransit();
    this.camY = 0;
    this.camZoom = 1;
    this.resetRails();
    addBall(this.world, f.x, f.y, f.vx, f.vy);
    this.setTilt(false);
    this.say(f.label.toUpperCase(), C.textDim, 1);
    this.rules?.onFeed?.(this, name);
  }

  newBall(): void {
    this.serveAt = -1;
    this.relaunchAt = -1;
    this.serve();
  }

  nudge(dx: number, dy: number): void {
    if (this.tilted || this.paused) return;
    physNudge(this.world, dx, dy);
    // The table moves the other way from the ball.
    this.shake.x = -dx * 2;
    this.shake.y = -dy * 2;
    this.tiltMeter += 1;
    const tol = this.world.params.tiltTolerance;
    if (this.tiltMeter > tol) {
      this.tiltWarnings++;
      this.tiltMeter = tol * 0.6;
      if (this.tiltWarnings >= 2) {
        this.setTilt(true);
        this.say('TILT', LAMP.red[1], 3);
      } else this.say('DANGER', LAMP.yellow[1], 1.5);
    }
  }

  private setTilt(on: boolean): void {
    this.tilted = on;
    this.world.kickersEnabled = !on;
    for (const f of this.world.flippers) {
      f.enabled = !on;
      if (on) setFlipper(this.world, f.index, false);
    }
  }

  // The general illumination drops to `level` for `seconds`, then comes back up.
  lightsOut(seconds: number, level = 0.05): void {
    this.giTarget = level;
    this.giHoldUntil = this.world.time + seconds;
  }

  flash(id: 'all' | string, level = 1): void {
    if (id === 'all') {
      for (const k of ['flashL', 'flashR']) this.flashers.set(k, Math.max(this.flashers.get(k) ?? 0, level));
    } else this.flashers.set(id, Math.max(this.flashers.get(id) ?? 0, level));
  }

  // Every comet in the sky bursts into sparks and is gone.
  explodeComets(): void {
    for (const c of this.comets) {
      const p = cometPos(c, this.world.time);
      this.sparks(p.x, p.y, 22, 150);
      this.cometBooms.push({ x: p.x, y: p.y, t: 0 });
    }
    this.comets = [];
  }

  // Comet sparks, flung out from (x, y).
  sparks(x: number, y: number, n: number, speed = 160): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = speed * (0.35 + Math.random() * 0.8);
      this.debris.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.3 + Math.random() * 0.45, color: 0, fire: true });
    }
  }

  // The comet ball: `mult` x points for `seconds`, with a burning tail.
  startComet(mult: number, seconds = COMET_TIME): void {
    const w = this.world;
    this.mult = mult;
    this.cometUntil = w.time + seconds;
    this.cometTotal = seconds;
    this.say(mult >= 3 ? `MEGA COMET ${mult}X` : `COMET ${mult}X`, cometColor(mult), 2.2);
    this.shake.x = mult >= 3 ? 5 : 3;
    this.flash('all', 1);
  }

  // More time on the comet's clock (never more than it started with).
  extendComet(seconds: number): void {
    if (this.cometUntil < 0) return;
    this.cometUntil = Math.min(this.world.time + this.cometTotal, this.cometUntil + seconds);
  }

  // How much of the comet's time is left (0..1), for the timer bar.
  cometLeft(): number {
    if (this.cometUntil < 0 || this.mult <= 1) return 0;
    return Math.max(0, Math.min(1, (this.cometUntil - this.world.time) / this.cometTotal));
  }

  // The whole stage lit up: jackpot, a blaze of light, then darkness for another go.
  private stageFull(): void {
    this.stageAlive = 0;
    this.stageBurst = 1;
    this.add(STAGE_JACKPOT);
    this.stagePoints += STAGE_JACKPOT;
    this.say(`FULL ${this.stageName} ${STAGE_JACKPOT}`, LAMP.yellow[1], 2.6);
    this.flash('all', 1);
    this.shake.y = 5;
  }

  say(text: string, color: number = C.accent, seconds = 1.5): void {
    this.message = { text, color, until: this.world.time + seconds };
  }

  add(points: number): void {
    if (this.tilted) return;
    this.score += points * this.mult;
    if (this.score > this.best) {
      this.best = this.score;
      try {
        localStorage.setItem(this.bestKey, String(this.best));
      } catch {
        /* storage may be unavailable */
      }
    }
  }

  handle(e: PhysEvent): void {
    this.handleGeneral(e);
    this.rules?.handle(this, e);
  }

  private handleGeneral(e: PhysEvent): void {
    const w = this.world;
    if (e.type === 'kick' || e.type === 'shot' || (e.type === 'hit' && e.speed > 150)) this.ballFlash = 1;
    // A comet ball throws sparks whenever it hits something.
    if (this.mult > 1 && (e.type === 'kick' || (e.type === 'hit' && e.speed > 180) || e.type === 'shot')) {
      const b = w.balls.find((x) => x.active && !x.held);
      if (b) this.sparks(b.x, b.y, e.type === 'kick' ? 12 : 7);
    }
    switch (e.type) {
      case 'kick': {
        const stage = /^(moon|aster)|Door$/.test(e.tag);
        const pts = stage ? 250 : e.kind === 'bumper' ? 100 : 10;
        this.add(pts);
        if (pts >= 100) this.popups.push({ x: e.x, y: e.y, text: `+${pts}`, age: 0 });
        if (stage) {
          this.stagePoints += pts;
          this.stageAlive = Math.min(1, this.stageAlive + this.stageFill);
          if (this.stageAlive >= 1) this.stageFull();
          else this.say(`${this.stageName} ${this.stagePoints}`, LAMP.yellow[1], 1);
        } else if (e.kind === 'bumper') this.flash(e.x < 110 ? 'flashL' : 'flashR', 0.3);
        break;
      }
      case 'transit':
        this.beginTransit(e.id, e.ball);
        break;
      case 'ramp': {
        const def = w.ramps.find((r) => r.def.id === e.id)?.def;
        if (e.what !== 'made') break;
        if (def?.lights) this.rampFlashUntil.set(def.id, w.time + 1.1);
        if (def?.reward) {
          this.add(def.reward.points);
          this.say(def.reward.text, LAMP.cyan[1]);
          this.flash('all', 0.8);
        }
        if (def?.transit?.view === 'upper') {
          this.stagePoints = 0;
          this.stageAlive = 0;
        }
        // Rails that only come out for this route rise now; a rail that has just been
        // ridden sinks back in shortly after.
        for (const r of w.ramps) {
            if (r.def.retract?.openOn === e.id) this.rampOpenAt.set(r.def.id, w.time + (r.def.retract.delay ?? 0));
        }
        if (def?.retract && !def.retract.stay) this.rampCloseAt.set(def.id, w.time + 0.4);
        break;
      }
      case 'capture':
        this.add(7500);
        this.say('BLACK HOLE 7500', LAMP.yellow[1], 1.6);
        this.lightsOut(1.5, 0);
        this.wellFlare = 1;
        this.captureAt = w.time;
        this.releaseAt = w.time + 1.7;
        break;
      case 'hit':
        if (e.tag?.startsWith('target')) {
          this.add(250);
          this.lamps.set(e.tag, 'on');
          if (['target1', 'target2', 'target3'].every((t) => this.lamps.get(t) === 'on')) {
            this.add(5000);
            this.say('TARGETS 5000');
            this.flash('all');
            for (const t of ['target1', 'target2', 'target3']) this.lamps.set(t, 'blink');
            setTimeout(() => ['target1', 'target2', 'target3'].forEach((t) => this.lamps.set(t, 'off')), 1200);
          }
        }
        break;
      case 'flipper':
        // Lane change: flippers rotate which top lanes are lit, like a real machine.
        if (e.up && e.index < 2) this.rotateLanes(e.index === 0 ? -1 : 1);
        break;
      case 'sensor':
        this.sensor(e.tag);
        break;
      case 'plunger':
        this.ignoreOrbitUntil = w.time + 2.5;
        if (this.saveArmed && e.speed > 250 && w.params.ballSave > 0) {
          this.saveArmed = false;
          this.ballSaveUntil = w.time + w.params.ballSave;
        }
        break;
      case 'shot':
        this.lastShot = { speed: e.speed, angle: e.angle };
        break;
      case 'drain':
        if (w.balls.length > 0) break;
        if (w.time < this.ballSaveUntil && !this.tilted) {
          this.ballSaveUntil = -1;
          this.say('BALL SAVED', LAMP.green[1], 1.2);
          this.relaunchAt = w.time + 0.9;
        } else {
          this.say('BALL LOST', LAMP.red[1], 1.2);
          this.serveAt = w.time + 1.4;
          this.lightsOut(1.3, 0.08);
          this.explodeComets();
        }
        break;
    }
  }

  private rotateLanes(dir: number): void {
    const ids = ['laneA', 'laneB', 'laneC'];
    const st = ids.map((id) => this.lamps.get(id) ?? 'off');
    if (st.every((s) => s === st[0])) return;
    const rot = ids.map((_, i) => st[(i - dir + 3) % 3]);
    ids.forEach((id, i) => this.lamps.set(id, rot[i]));
  }

  private sensor(tag: string): void {
    const w = this.world;
    if (tag.startsWith('lane')) {
      this.add(500);
      this.lamps.set(tag, 'on');
      if (['laneA', 'laneB', 'laneC'].every((t) => this.lamps.get(t) === 'on')) {
        this.add(5000);
        this.say('LANES 5000');
        this.flash('all');
        for (const t of ['laneA', 'laneB', 'laneC']) this.lamps.set(t, 'off');
      }
    } else if (tag === 'orbitL' || tag === 'orbitR') {
      const side = tag === 'orbitL' ? 'L' : 'R';
      if (w.time < this.ignoreOrbitUntil) return;
      if (this.orbitStart && this.orbitStart.side !== side && w.time - this.orbitStart.at < 2.5) {
        this.add(2500);
        this.say('ORBIT 2500', LAMP.cyan[1]);
        this.flash('all', 0.7);
        this.orbitStart = null;
      } else this.orbitStart = { side, at: w.time };
    } else if (tag.startsWith('inlane')) {
      this.add(100);
      if (this.postUntil >= 0) return;
      this.lamps.set(tag, 'on');
      if (this.lamps.get('inlaneL') === 'on' && this.lamps.get('inlaneR') === 'on') {
        this.add(1000);
        this.lamps.set('inlaneL', 'off');
        this.lamps.set('inlaneR', 'off');
        this.raisePost();
      }
    } else if (tag.startsWith('outlane')) {
      this.add(500);
      this.blinkLamp(tag, 1.2);
    }
  }

  private blinkLamp(id: string, seconds: number): void {
    this.lamps.set(id, 'on');
    setTimeout(() => this.lamps.set(id, 'off'), seconds * 1000);
  }

  // The black hole lets go. With an exit set it fires the ball out hard in a random
  // direction (never into the wedge around straight down); otherwise it drops the ball
  // onto a flipper, alternating sides.
  private spitSide = 1;
  private spitOut(): void {
    const w = this.world;
    const b = w.balls.find((x) => x.held && w.table.wells?.some((wd) => wd.tag === x.held));
    if (!b) return;
    const ex = w.table.wells?.find((wd) => wd.tag === b.held)?.exit;
    if (ex) {
      const half = (ex.wedge / 2) * (Math.PI / 180);
      // Angles measured with y down: straight down is +90 degrees.
      const a = Math.PI / 2 + half + Math.random() * (Math.PI * 2 - 2 * half);
      releaseBall(w, b, Math.cos(a) * ex.speed, Math.sin(a) * ex.speed);
      this.shake.x = Math.cos(a) * -3;
      this.shake.y = Math.sin(a) * -3;
    } else {
      this.spitSide = -this.spitSide;
      releaseBall(w, b, 70 * this.spitSide, 230);
    }
    this.wellFlare = 1;
    this.flash('all');
    this.giHoldUntil = w.time;
  }

  private beginTransit(id: string, _ball: number): void {
    const w = this.world;
    const tr = w.ramps.find((r) => r.def.id === id)?.def.transit;
    if (!tr) return;
    const v = this.view(tr.view);
    if (v.camY === this.camY && v.zoom === this.camZoom) return;
    this.transit = { t: 0, from: this.camY, to: v.camY, zFrom: this.camZoom, zTo: v.zoom };
    this.frozen = true;
  }

  // Where the camera sits for a view: the main board, or zoomed in on the upper stage.
  view(which: 'upper' | 'main'): { camY: number; zoom: number } {
    const up = this.world.table.upper;
    if (which === 'main' || !up) return { camY: 0, zoom: 1 };
    if (up.focus === undefined) return { camY: up.top, zoom: 1 };
    return { camY: up.focus - this.world.table.height / 2, zoom: up.zoom ?? 1 };
  }

  private endTransit(): void {
    this.transit = null;
    this.frozen = false;
  }

  // The camera scrolls while play is frozen; then everything simply carries on.
  private updateTransit(dt: number): void {
    const T = this.transit!;
    T.t += dt;
    const k = Math.min(1, T.t / SCROLL_TIME);
    const e = k * k * (3 - 2 * k);
    this.camY = T.from + (T.to - T.from) * e;
    this.camZoom = T.zFrom + (T.zTo - T.zFrom) * e;
    if (k >= 1) this.endTransit();
  }

  // Raise or sink a rail by hand (for rails the board's rules control).
  raiseRail(id: string): void {
    this.rampWant.set(id, 1);
  }

  sinkRail(id: string): void {
    this.rampWant.set(id, 0);
    setRampOpen(this.world, id, false);
  }

  private resetRails(): void {
    for (const r of this.world.ramps) {
      if (!r.def.retract) continue;
      setRampOpen(this.world, r.def.id, false);
      this.rampExt.set(r.def.id, 0);
      this.rampWant.set(r.def.id, 0);
      this.rampCloseAt.delete(r.def.id);
      this.rampOpenAt.delete(r.def.id);
    }
  }

  // Retractable rails rise out of the board and sink back in. They only take the ball
  // once fully out, and stop taking it as soon as they start sinking.
  private updateRails(dt: number): void {
    const w = this.world;
    for (const r of w.ramps) {
      const id = r.def.id;
      if (!r.def.retract) continue;
      const openAt = this.rampOpenAt.get(id);
      if (openAt !== undefined && w.time >= openAt) {
        this.rampOpenAt.delete(id);
        this.rampWant.set(id, 1);
      }
      const closeAt = this.rampCloseAt.get(id);
      if (closeAt !== undefined && w.time >= closeAt) {
        this.rampCloseAt.delete(id);
        this.rampWant.set(id, 0);
        setRampOpen(w, id, false);
      }
      const want = this.rampWant.get(id) ?? 0;
      let ext = this.rampExt.get(id) ?? 0;
      ext = want > ext ? Math.min(want, ext + dt / RAIL_OUT_TIME) : Math.max(want, ext - dt / RAIL_IN_TIME);
      this.rampExt.set(id, ext);
      if (want === 1 && ext >= 1) setRampOpen(w, id, true);
    }
  }

  // Once per rendered frame, with real seconds since the last frame.
  update(dt: number): void {
    const w = this.world;
    if (this.transit && !this.paused) this.updateTransit(dt);
    // While paused the rules don't run, so what they drew last stays up.
    if (!this.paused) {
      this.extraLights = [];
      this.glowSegs = [];
      this.rules?.update(this, dt);
    }
    if (!this.paused) {
      this.updateRails(dt);
      for (const p of this.popups) p.age += dt;
      for (const d of this.debris) {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        if (d.fire) {
          d.vx *= Math.exp(-dt * 5);
          d.vy *= Math.exp(-dt * 5);
        } else d.vy += 260 * dt;
        d.life -= dt;
      }
      // Exploding comets flash.
      for (const bm of this.cometBooms) bm.t += dt;
      this.cometBooms = this.cometBooms.filter((bm) => bm.t < 0.6);
      for (const bm of this.cometBooms) this.extraLights.push({ x: bm.x, y: bm.y, z: 14, color: [1.0, 0.75, 0.4], intensity: 3.5 * (1 - bm.t / 0.6), radius: 40 });

      // The comet ball leaves fire behind it.
      for (const f of this.flames) f.age += dt;
      this.flames = this.flames.filter((f) => f.age < f.life);
      const fb = this.comet > 0.05 ? w.balls.find((b) => b.active) : undefined;
      if (fb) {
        // A blob every few pixels travelled (so a fast ball leaves an unbroken trail), and
        // a steady flicker of them while it's slow or still. The oldest go first.
        const moved = this.lastFlame ? Math.hypot(fb.x - this.lastFlame.x, fb.y - this.lastFlame.y) : 0;
        if (moved > 40) this.lastFlame = null;
        this.flameDebt += dt * 60 + (this.lastFlame ? moved / 5 : 0);
        const ground = fb.layer > 0 ? fb.z : fb.y < 0 ? (w.table.upper?.floor ?? 0) : 0;
        const n = Math.min(8, Math.floor(this.flameDebt));
        for (let i = 0; i < n; i++) {
          const t = (i + 1) / n;
          const px = this.lastFlame ? this.lastFlame.x + (fb.x - this.lastFlame.x) * t : fb.x;
          const py = this.lastFlame ? this.lastFlame.y + (fb.y - this.lastFlame.y) * t : fb.y;
          const a = Math.random() * Math.PI * 2, d = Math.random() * fb.r * 0.3;
          const big = this.mult >= 3 ? 1.5 : 1; // the mega comet burns bigger
          this.flames.push({ x: px + Math.cos(a) * d, y: py + Math.sin(a) * d, z: ground + fb.r, age: 0, life: (0.3 + Math.random() * 0.14) * big, size: fb.r * (0.8 + Math.random() * 0.35) * this.comet * big });
        }
        this.flameDebt -= n;
        this.lastFlame = { x: fb.x, y: fb.y };
        if (this.flames.length > 40) this.flames.splice(0, this.flames.length - 40);
      } else this.lastFlame = null;
      // A comet ball sheds the odd ember as it flies.
      const cb = this.comet > 0.5 ? w.balls.find((b) => b.active && !b.held) : undefined;
      if (cb && Math.hypot(cb.vx, cb.vy) > 250 && Math.random() < dt * 14) this.sparks(cb.x, cb.y, 1, 40);
      this.debris = this.debris.filter((d) => d.life > 0);
      for (const c of this.caps.values()) c.pop = Math.max(0, c.pop - dt * 2.2);
      this.stageAlive = Math.max(0, this.stageAlive - dt * STAGE_FADE);
      this.stageBurst = Math.max(0, this.stageBurst - dt / 1.8);
      if (this.cometUntil >= 0 && w.time > this.cometUntil) {
        this.cometUntil = -1;
        this.mult = 1;
      }
      this.comet += ((this.mult > 1 ? 1 : 0) - this.comet) * Math.min(1, dt * 3);
      // Ramp light strips follow the ball up (and back down); a made ramp flashes them.
      for (const r of w.ramps) {
        if (!r.def.lights) continue;
        const until = this.rampFlashUntil.get(r.def.id) ?? -1;
        let lit = 0;
        if (w.time < until) lit = Math.floor((until - w.time) * 7) % 2 === 0 ? 1 : 0;
        else {
          const b = w.balls.find((x) => x.ramp === r.index && x.layer === r.layer);
          if (b) lit = Math.max(0, b.pathS / (r.pts[r.pts.length - 1].s || 1));
        }
        this.rampLit.set(r.def.id, lit);
      }
      this.speed = 1 + (COMET_SPEED - 1) * this.comet;
      this.popups = this.popups.filter((p) => p.age < 0.9);
    }
    this.tiltMeter = Math.max(0, this.tiltMeter - dt * 0.8);
    this.ballFlash = Math.max(0, this.ballFlash - dt * 4);
    this.shake.x *= Math.max(0, 1 - dt * 25);
    this.shake.y *= Math.max(0, 1 - dt * 25);
    if (this.message && w.time > this.message.until) this.message = null;
    if (this.serveAt >= 0 && w.time >= this.serveAt) {
      this.serveAt = -1;
      this.ballNum++;
      this.serve();
    }
    if (this.relaunchAt >= 0 && w.time >= this.relaunchAt) {
      this.relaunchAt = -1;
      this.relaunch();
    }
    if (this.postUntil >= 0 && w.time >= this.postUntil) this.lowerPost();
    if (this.releaseAt >= 0 && w.time >= this.releaseAt) {
      this.releaseAt = -1;
      this.spitOut();
    }
    // Lights fall fast and come back up slowly, like big incandescent bulbs.
    if (this.giHoldUntil >= 0 && w.time >= this.giHoldUntil) {
      this.giHoldUntil = -1;
      this.giTarget = 1;
    }
    const rate = this.giTarget < this.gi ? 9 : 2.2;
    this.gi += (this.giTarget - this.gi) * Math.min(1, dt * rate);
    for (const [k, v] of this.flashers) this.flashers.set(k, v * Math.exp(-dt * 7));
    this.wellFlare *= Math.exp(-dt * 2.5);
    // The shoot-again lamp blinks while the ball save runs.
    this.lamps.set('shootAgain', w.time < this.ballSaveUntil ? 'blink' : 'off');
    for (const b of w.balls) {
      b.trail.push(b.x, b.y);
      if (b.trail.length > 120) b.trail.splice(0, 2);
    }
  }
}
