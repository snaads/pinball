// Shapes a table is built from. Everything is in table pixels, y pointing down.

export type MatKey = 'wall' | 'rail' | 'rubber' | 'flipper' | 'plunger' | 'bumper' | 'sling' | 'target';

interface ColliderBase {
  mat: MatKey;
  tag?: string;
  // Which level it stands on: 0 = the playfield (default), n = only for a ball riding
  // ramp layer n. `layer2` adds a second level: a ramp's mouth stands on the playfield
  // and belongs to its ramp.
  layer?: number;
  layer2?: number;
  // Solid but not drawn (the art draws it: the rocket's body).
  hidden?: boolean;
  // Drawing only: a target lit by this lamp (default: its own tag), in this lamp colour.
  lamp?: string;
  color?: string;
  // Moving parts (floating asteroids): their current velocity, set by the world.
  vx?: number;
  vy?: number;
  // Can be raised and lowered during play (like a centre post); `off` = lowered.
  toggle?: boolean;
  off?: boolean;
  // Filled in by the world: bounding box including thickness.
  minX?: number;
  minY?: number;
  maxX?: number;
  maxY?: number;
}

// A wall from a to b with half-thickness r (a capsule).
export interface SegCollider extends ColliderBase {
  kind: 'seg';
  ax: number;
  ay: number;
  bx: number;
  by: number;
  r: number;
  // Only blocks balls whose centre is on this side (a one-way gate).
  blockSide?: [number, number];
  kick?: 'sling';
  // Kick even on a soft touch (default: the slingshot trigger speed). 0 = any touch.
  kickMin?: number;
}

export interface CircleCollider extends ColliderBase {
  kind: 'circle';
  x: number;
  y: number;
  r: number;
  kick?: 'bumper';
  // Kick off at a random angle, up to this many radians either side (asteroid storms).
  kickRandom?: number;
  // Floats round an ellipse (centre cx, cy; radii rx, ry), once every `period` seconds.
  orbit?: { cx: number; cy: number; rx: number; ry: number; period: number; phase: number; z?: number };
}

// Part of a circle of radius R around (x, y), from angle a0 to a1 (radians, a0 < a1,
// angles measured with y down, so a1 > a0 runs clockwise on screen). Half-thickness r.
export interface ArcCollider extends ColliderBase {
  kind: 'arc';
  x: number;
  y: number;
  R: number;
  r: number;
  a0: number;
  a1: number;
}

export type Collider = SegCollider | CircleCollider | ArcCollider;

export interface FlipperDef {
  side: 'left' | 'right';
  px: number;
  py: number;
  length: number;
  r1: number;
  r2: number;
}

export interface PlungerDef {
  x0: number;
  x1: number;
  restY: number;
  maxPull: number;
}

export interface SensorDef {
  tag: string;
  x: number;
  y: number;
  r: number;
  layer?: number;
}

// A ramp, wire rail or glass tube: a path the ball rides above the playfield. The ball
// gets on by rolling into its mouth (the first point) and drops back onto the playfield
// at the far end. Going uphill slows it, so a weak shot rolls back out.
export interface RampDef {
  id: string;
  kind: 'ramp' | 'wire' | 'tube';
  points: [number, number, number][]; // control points: x, y, height above the floor
  width: number; // inside width
  mouth?: number; // how much of the start has walls on the playfield too (default 16)
  // Change the look part-way along (e.g. a plastic ramp that turns into a wire rail).
  looks?: { from: number; kind: 'ramp' | 'wire' | 'tube' }[];
  // Going off-screen. Once the ball passes `commit` (distance along the path) moving
  // forward, play freezes while the camera scrolls to `view`, then the ball simply carries
  // on. From there the ramp keeps it moving at least at `carry` px/s so it always makes
  // it. A ball that never reaches `commit` never moves the camera.
  transit?: { commit: number; view: 'upper' | 'main'; carry?: number };
  // Only out when needed: rises out of the board `delay` seconds after the ramp `openOn`
  // has been made, and sinks back in once a ball has ridden it. Colliders tagged `<id>Door` close off
  // its mouth while it's in.
  // `stay`: it doesn't sink by itself after being ridden; the board's rules raise and
  // lower it.
  retract?: { openOn?: string; delay?: number; stay?: boolean };
  // Leaves the far end on a fixed arc aimed at `aim`, starting downwards at `vy` px/s, so
  // the ball always ends up in the same place (an inlane, a flipper) without the rail
  // having to run all the way there.
  exit?: { aim: [number, number]; vy?: number };
  // Points and a message for making it all the way.
  reward?: { points: number; text: string };
  // A lock point (distance along the path): passing it moving forward reports a 'lock'
  // event, and the board's rules may hold the ball there (a launch pad).
  lock?: number;
  // From `from` (distance along the path) on, the ball is pushed to at least `speed`.
  turbo?: { from: number; speed: number };
  // At the far end, hand the ball straight on to this ramp if it's open (a track switch).
  then?: string;
  // Light strips along the floor (a lamp colour): they light up to wherever the ball is
  // on the ramp, go out again behind a ball rolling back, and flash when it's made.
  lights?: string;
}

export interface LightDef {
  id: string;
  x: number;
  y: number;
  shape: 'dot' | 'arrow' | 'diamond' | 'chevron';
  color: string;
  angle?: number;
  size?: number;
}

export type DecorDef =
  | { kind: 'text'; x: number; y: number; text: string; color: string }
  | { kind: 'chevrons'; x: number; y: number; angle: number; count: number; color: string }
  // A raised plastic (slingshot cover, apron). `lamp` lights it from inside.
  | { kind: 'poly'; points: number[][]; color: string; outline?: string; lamp?: string; height?: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; color: string }
  // A raised rocket standing nose-up the board, with fuel cells (lamp ids) on its body.
  | { kind: 'rocket'; x: number; nose: number; base: number; cells: string[] }
  // A thin dashed light line on the floor, from the first point to the last. Its dashes
  // take turns on the given lamps, so chasing them makes the line flow.
  | { kind: 'guide'; points: number[][]; color: string; lamps: string[] }
  // A satellite dish on a side wall, facing into the board, lit by its lamp.
  | { kind: 'dish'; x: number; y: number; lamp: string; color: string; facing: 1 | -1 }
  // A low soft-grey slab (what a pop-up button sits on).
  | { kind: 'slab'; x: number; y: number; w: number; h: number }
  // A big lumpy asteroid filling a shape (the corners below the flippers).
  | { kind: 'asteroid'; points: number[][]; seed: number }
  // Small letters stacked top to bottom from (x, y), faint until their lamp lights them.
  | { kind: 'letters'; x: number; y: number; text: string; lamp: string; color: string };

// A gravity well (the black hole): pulls the ball towards its centre, strongest in the
// middle and fading to nothing at `radius`. A slow ball that reaches the core is caught.
export interface WellDef {
  tag: string;
  x: number;
  y: number;
  radius: number;
  strength: number; // pull at the centre, px/s²
  core: number; // capture radius
  captureSpeed: number; // slower than this inside the core = caught
  // Chargeable: at charge 0 pull and catch speed are `base` times the full values above;
  // each shot through the centre charges it up (the board's rules decide how much).
  charge?: { base: number; captureBase?: number };
  // Letting go: fired out at `speed` in a random direction, but never within `wedge`
  // degrees around straight down (towards the flippers' gap).
  exit?: { speed: number; wedge: number };
}

export interface TableDef {
  name: string;
  width: number;
  height: number;
  drainY: number;
  colliders: Collider[];
  flippers: FlipperDef[];
  plunger: PlungerDef;
  sensors: SensorDef[];
  lights: LightDef[];
  decor: DecorDef[];
  wells?: WellDef[];
  ramps?: RampDef[];
  // An upper stage above the main board (negative y), shown by moving the camera up.
  // Its floor is drawn raised by `floor` pixels. The camera zooms in by `zoom`, centred
  // on world y `focus`.
  // The upper stage. `variant` and `tint` say how it's dressed (a board can re-dress it).
  upper?: { top: number; floor: number; gravity?: number; zoom?: number; focus?: number; variant?: number; tint?: [number, number, number] };
  ballStart: { x: number; y: number };
  // Practice shots. `key`: a letter that fires it (the board's own shots).
  feeds: Record<string, { x: number; y: number; vx: number; vy: number; label: string; key?: string }>;
}
