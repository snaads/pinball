// Boot and main loop.
//
// Physics runs in fixed 1200 Hz game-time steps, decoupled from the screen's refresh
// rate. Each frame we step from where the simulation was up to "now", applying every
// input event on the exact step its timestamp falls in.

import { labTable } from './table/lab.ts';
import { spaceTable } from './table/space.ts';
import { spaceArt } from './art/space.ts';
import { labArt } from './render/art.ts';
import { moonshotRules } from './boards/moonshot.ts';
import type { BoardRules } from './game.ts';
import { Game } from './game.ts';
import { Renderer } from './render/renderer.ts';
import { GLRenderer } from './render/glRenderer.ts';
import { Input } from './input/input.ts';
import type { InputEvent } from './input/input.ts';
import { Sfx } from './audio/sfx.ts';
import { Panel, loadParams, saveParams } from './ui/panel.ts';
import { LIGHT_PRESETS } from './physics/params.ts';
import { C } from './render/palette.ts';
import type { ViewFlags } from './ui/panel.ts';
import { setFlipper, setPlunger, step, STEP_DT } from './physics/world.ts';

// ?board=lab for the physics lab, ?seed=123 to replay a generated board.
const query = new URLSearchParams(location.search);
const boards: Record<string, { table: typeof spaceTable; art: typeof spaceArt; rules?: () => BoardRules }> = {
  space: { table: spaceTable, art: spaceArt, rules: moonshotRules },
  lab: { table: labTable, art: labArt },
};
const board = boards[query.get('board') ?? 'space'] ?? boards.space;
const table = board.table;
// The board art is designed, not random: a fixed seed unless asked for another.
const seed = Number(query.get('seed')) || 3;

const params = loadParams();
const game = new Game(table, params, board.rules?.() ?? null);
const world = game.world;

const stage = document.getElementById('stage')!;
const display = document.getElementById('screen') as HTMLCanvasElement;
const panelEl = document.getElementById('panel')!;
const hint = document.getElementById('hint')!;

// The light engine needs WebGL2; without it the old flat renderer takes over.
const renderer = GLRenderer.create(display, table, board.art, seed) ?? new Renderer(display, table);
renderer.buildStatic(world);

const sfx = new Sfx();
const flags: ViewFlags = { slow: false, trail: false, debug: false, muted: false };
const input = new Input(stage, display, renderer, table);
input.plungerReady = () => game.world.balls.some((b) => b.x > table.plunger.x0 - 3 && b.y > 300);
input.onFirstInput = () => {
  sfx.unlock();
  hint.classList.add('gone');
};

const panel = new Panel(panelEl, params, flags, table, {
  feed: (name) => game.feed(name),
  newBall: () => game.newBall(),
  reseed: renderer instanceof GLRenderer ? () => renderer.reseed(Math.floor(Math.random() * 1e9)) : undefined,
  flagsChanged: () => sfx.setMuted(flags.muted),
  // On a phone the panel covers the table, so the game waits while it is open.
  openChanged: (open) => {
    if (window.innerWidth <= 760) game.paused = open;
  },
});
panel.setOpen(window.innerWidth >= 1000);
document.getElementById('gear')!.addEventListener('click', (e) => {
  e.stopPropagation();
  panel.setOpen(!panel.isOpen);
});
document.getElementById('gear')!.addEventListener('pointerdown', (e) => e.stopPropagation());

const isTouch = matchMedia('(pointer: coarse)').matches;
hint.textContent = isTouch
  ? 'Hold left / right half to flip · drag the plunger lane down and let go'
  : 'Shift or ← → flip · hold Space to pull the plunger · Tab for the tuning panel';

function layout(): void {
  const r = stage.getBoundingClientRect();
  renderer.resize(r.width, r.height);
}
window.addEventListener('resize', layout);
layout();

// --------------------------------------------------------------- input

const UI_ACTIONS = new Set(['pause', 'reset', 'debug', 'trail', 'panel', 'slow', 'mute', 'feed', 'reseed', 'light']);

function applyGame(ev: InputEvent): void {
  switch (ev.action) {
    case 'left':
    case 'right':
      // Each button works every flipper on its side (the board's pair, and any mini ones).
      for (const f of world.flippers) if (f.def.side === ev.action) setFlipper(world, f.index, ev.down);
      break;
    case 'plunger':
      setPlunger(world, ev.down, typeof ev.value === 'number' ? ev.value : null);
      break;
    case 'nudgeL':
      game.nudge(-1, 0);
      break;
    case 'nudgeR':
      game.nudge(1, 0);
      break;
    case 'nudgeU':
      game.nudge(0, -1);
      break;
  }
}

function applyUi(ev: InputEvent): void {
  switch (ev.action) {
    case 'pause':
      game.paused = !game.paused;
      break;
    case 'reset':
      game.newBall();
      break;
    case 'debug':
      flags.debug = !flags.debug;
      break;
    case 'trail':
      flags.trail = !flags.trail;
      break;
    case 'slow':
      flags.slow = !flags.slow;
      break;
    case 'mute':
      flags.muted = !flags.muted;
      sfx.setMuted(flags.muted);
      break;
    case 'panel':
      panel.setOpen(!panel.isOpen);
      break;
    case 'feed':
      if (typeof ev.value === 'string') game.feed(ev.value);
      break;
    case 'light': {
      // Cycle the lighting looks.
      const i = LIGHT_PRESETS.findIndex((p) => (Object.keys(p.v) as (keyof typeof p.v)[]).every((k) => params[k] === p.v[k]));
      const next = LIGHT_PRESETS[(i + 1) % LIGHT_PRESETS.length];
      Object.assign(params, next.v);
      saveParams(params);
      game.say(`LIGHT: ${next.name.toUpperCase()}`, C.accent, 1.2);
      break;
    }
    case 'reseed':
      // A new universe: same board, freshly generated art.
      if (renderer instanceof GLRenderer) renderer.reseed(Math.floor(Math.random() * 1e9));
      break;
  }
  panel.refresh();
}

function apply(ev: InputEvent): void {
  if (UI_ACTIONS.has(ev.action)) applyUi(ev);
  else applyGame(ev);
}

// --------------------------------------------------------------- loop

let simTime = performance.now();
let lastFrame = simTime;

function frame(now: number): void {
  input.pollGamepads(now);
  const frameDt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (now - simTime > 200) simTime = now - 200; // tab was in the background

  // Paused, or frozen for a transit (the camera scrolling off-screen): time stands still.
  if (game.paused || game.frozen) {
    for (const ev of input.take(now)) {
      // While paused only menus react, but releases still register so nothing sticks.
      if (UI_ACTIONS.has(ev.action) || !ev.down) apply(ev);
    }
    simTime = now;
  } else {
    const speed = params.timeScale * game.speed * (flags.slow ? 0.25 : 1);
    const stepMs = (STEP_DT * 1000) / speed;
    while (simTime + stepMs <= now) {
      simTime += stepMs;
      for (const ev of input.take(simTime)) apply(ev);
      step(world);
      for (const e of world.events) {
        game.handle(e);
        sfx.handle(e);
      }
      world.events.length = 0;
      if (game.paused || game.frozen) break;
    }
  }

  game.update(frameDt);
  sfx.update(world);
  renderer.draw(game, flags);
  renderer.present(game.shake.x, game.shake.y);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Handy for poking at the simulation from the browser console.
(window as unknown as { pinball: unknown }).pinball = { game, world, params, renderer };
