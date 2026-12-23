// Shared test helpers: a Moonshot game, and a loop that plays like the real one.

import { Game } from '../src/game.ts';
import { addBall, step, STEP_DT } from '../src/physics/world.ts';
import type { Ball, PhysEvent } from '../src/physics/world.ts';
import { defaultParams } from '../src/physics/params.ts';
import type { Params } from '../src/physics/params.ts';
import { spaceTable } from '../src/table/space.ts';
import { moonshotRules } from '../src/boards/moonshot.ts';

export const FRAME = 1 / 60;

export function moonshot(over: Partial<Params> = {}) {
  const rules = moonshotRules();
  const g = new Game(spaceTable, { ...defaultParams(), timeScale: 1, ...over }, rules);
  return { g, rules, state: rules.state };
}

// Physics in 1200 Hz steps unless frozen, then one game frame, like main.ts. `each` runs
// after every frame; return true to stop early. `onEvent` sees every physics event.
export function play(g: Game, seconds: number, each?: () => boolean | void, onEvent?: (e: PhysEvent) => void): void {
  for (let t = 0; t < seconds; t += FRAME) {
    if (!g.frozen) {
      for (let i = 0; i < Math.round(FRAME / STEP_DT); i++) {
        step(g.world);
        for (const e of g.world.events) {
          g.handle(e);
          onEvent?.(e);
        }
        g.world.events.length = 0;
        if (g.frozen) break;
      }
    }
    g.update(FRAME);
    if (each?.()) return;
  }
}

export function shoot(g: Game, x: number, y: number, vx: number, vy: number): Ball {
  g.world.balls = [];
  return addBall(g.world, x, y, vx, vy);
}

export function feed(g: Game, name: string): Ball {
  const f = spaceTable.feeds[name];
  return shoot(g, f.x, f.y, f.vx, f.vy);
}

// A game with the rocket fuelled and the launch armed (by hitting the key).
export function armed() {
  const m = moonshot();
  m.state.fuel = 3;
  feed(m.g, 'key');
  play(m.g, 1.5, () => m.state.armed);
  if (!m.state.armed) throw new Error('could not arm the launch');
  play(m.g, 1.2); // let the switch rail come all the way out
  return m;
}

export const rampIndex = (g: Game, id: string) => g.world.ramps.findIndex((r) => r.def.id === id);
