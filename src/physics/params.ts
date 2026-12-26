// Every number that shapes the feel lives here, so the tuning panel can expose it.
// Units: distances in table pixels, time in seconds, angles in degrees.
//
// The panel shows the five "Feel" knobs up front; everything else sits under Advanced.

export interface Params {
  timeScale: number;
  lightOverhead: number;
  lightFill: number;
  lightLamps: number;
  lightReach: number;
  brightness: number;
  gravity: number;
  flipAccel: number;
  bounce: number;
  kickers: number;
  ballSave: number;

  rollingFriction: number;
  spinDamping: number;

  flipReturn: number;
  flipMass: number;
  flipRestAngle: number;
  flipSweep: number;
  flipEosBounce: number;
  flipRestBounce: number;
  flipBounce: number;
  flipBounceHard: number;
  flipFalloff: number;
  flipFriction: number;

  wallBounce: number;
  wallFriction: number;
  rubberBounce: number;
  rubberFriction: number;

  bumperKick: number;
  slingKick: number;
  slingThreshold: number;

  plungerPower: number;
  plungerPullTime: number;

  nudgeStrength: number;
  tiltTolerance: number;

  postTime: number;

  rampHelp: number;
  rampGravity: number;
}

export interface ParamDef {
  key: keyof Params;
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  def: number;
  hint?: string;
}

export const MAIN_GROUP = 'Feel';
export const LIGHT_GROUP = 'Light';

// Lighting looks to try: how much light comes from above and from everywhere, against how
// much comes from the board's own lamps, bumpers and glows (and how far those reach).
export const LIGHT_PRESETS: { name: string; v: Pick<Params, 'lightOverhead' | 'lightFill' | 'lightLamps' | 'lightReach' | 'brightness'> }[] = [
  { name: 'Board lights only', v: { lightOverhead: 0, lightFill: 0.09, lightLamps: 2.6, lightReach: 1.7, brightness: 1.5 } },
  { name: 'Moody', v: { lightOverhead: 0.35, lightFill: 0.35, lightLamps: 1.7, lightReach: 1.3, brightness: 1.25 } },
  { name: 'Classic', v: { lightOverhead: 1, lightFill: 1, lightLamps: 1, lightReach: 1, brightness: 1 } },
];

export const PARAM_DEFS: ParamDef[] = [
  { key: 'lightOverhead', group: LIGHT_GROUP, label: 'Overhead light', min: 0, max: 1.5, step: 0.05, def: 0, hint: 'The big light from above (and its reflection in the ball).' },
  { key: 'lightFill', group: LIGHT_GROUP, label: 'Fill light', min: 0, max: 1.5, step: 0.01, def: 0.09, hint: 'Soft light from everywhere. Lower = darker shadows.' },
  { key: 'lightLamps', group: LIGHT_GROUP, label: 'Board lights', min: 0.3, max: 3, step: 0.05, def: 2.6, hint: 'How bright the lamps, bumpers and glows on the board shine.' },
  { key: 'lightReach', group: LIGHT_GROUP, label: 'Light reach', min: 0.5, max: 2.2, step: 0.05, def: 1.7, hint: 'How far the board\'s own lights spread.' },
  { key: 'brightness', group: LIGHT_GROUP, label: 'Brightness', min: 0.6, max: 2.5, step: 0.05, def: 1.5, hint: 'The whole picture brighter or darker. Black stays black; the lit parts rise.' },
  { key: 'timeScale', group: MAIN_GROUP, label: 'Game speed', min: 0.3, max: 1.5, step: 0.05, def: 0.8, hint: 'Slows or speeds up everything at once; the physics stay the same.' },
  { key: 'gravity', group: MAIN_GROUP, label: 'Gravity', min: 200, max: 1500, step: 10, def: 520, hint: 'How steep the table is: higher brings the ball back down faster.' },
  { key: 'flipAccel', group: MAIN_GROUP, label: 'Flipper power', min: 300, max: 3000, step: 10, def: 900, hint: 'How hard and fast the flippers swing.' },
  { key: 'bounce', group: MAIN_GROUP, label: 'Bounciness', min: 0, max: 1.5, step: 0.05, def: 1, hint: 'Scales the bounce of every surface at once.' },
  { key: 'kickers', group: MAIN_GROUP, label: 'Bumper & slingshot power', min: 0, max: 2, step: 0.05, def: 1 },
  { key: 'rampHelp', group: MAIN_GROUP, label: 'Ramp & tube help', min: 0, max: 1, step: 0.05, def: 0.85, hint: 'A ball that hits a ramp or tube mouth at an angle is turned to go straight in, keeping its speed. 0 = pure physics.' },
  { key: 'ballSave', group: MAIN_GROUP, label: 'Ball save after launch (s)', min: 0, max: 30, step: 1, def: 10, hint: 'A ball lost this soon after launching comes straight back, once per ball. 0 = off.' },

  { key: 'rollingFriction', group: 'Table', label: 'Rolling friction', min: 0, max: 200, step: 1, def: 22 },
  { key: 'spinDamping', group: 'Table', label: 'Spin damping', min: 0, max: 10, step: 0.1, def: 1.5 },

  { key: 'flipReturn', group: 'Flippers', label: 'Return strength', min: 50, max: 3000, step: 10, def: 380, hint: 'How fast it falls back when released.' },
  { key: 'flipMass', group: 'Flippers', label: 'Flipper mass', min: 0.5, max: 30, step: 0.5, def: 6, hint: 'Heavier = the ball knocks it around less.' },
  { key: 'flipRestAngle', group: 'Flippers', label: 'Rest angle (deg down)', min: 15, max: 45, step: 1, def: 27, hint: 'Flatter = narrower centre gap and slower roll to the tips.' },
  { key: 'flipSweep', group: 'Flippers', label: 'Swing (deg)', min: 30, max: 75, step: 1, def: 52 },
  { key: 'flipEosBounce', group: 'Flippers', label: 'Top-stop bounce', min: 0, max: 0.8, step: 0.01, def: 0.1 },
  { key: 'flipRestBounce', group: 'Flippers', label: 'Bottom-stop bounce', min: 0, max: 0.8, step: 0.01, def: 0.15 },
  { key: 'flipBounce', group: 'Flippers', label: 'Rubber bounce (soft hits)', min: 0, max: 1, step: 0.01, def: 0.55 },
  { key: 'flipBounceHard', group: 'Flippers', label: 'Rubber bounce (hard hits)', min: 0, max: 1, step: 0.01, def: 0.25 },
  { key: 'flipFalloff', group: 'Flippers', label: 'Bounce falloff speed', min: 100, max: 4000, step: 10, def: 500, hint: 'Speed at which the rubber turns from bouncy to dead.' },
  { key: 'flipFriction', group: 'Flippers', label: 'Rubber grip', min: 0, max: 1.5, step: 0.01, def: 0.7 },

  { key: 'wallBounce', group: 'Surfaces', label: 'Wall bounce', min: 0, max: 1, step: 0.01, def: 0.35 },
  { key: 'wallFriction', group: 'Surfaces', label: 'Wall grip', min: 0, max: 1, step: 0.01, def: 0.12 },
  { key: 'rubberBounce', group: 'Surfaces', label: 'Rubber post bounce', min: 0, max: 1, step: 0.01, def: 0.6 },
  { key: 'rubberFriction', group: 'Surfaces', label: 'Rubber post grip', min: 0, max: 1, step: 0.01, def: 0.35 },

  { key: 'bumperKick', group: 'Kickers', label: 'Pop bumper kick', min: 0, max: 2000, step: 10, def: 400 },
  { key: 'slingKick', group: 'Kickers', label: 'Slingshot kick', min: 0, max: 2000, step: 10, def: 270 },
  { key: 'slingThreshold', group: 'Kickers', label: 'Slingshot trigger speed', min: 0, max: 400, step: 5, def: 80 },

  { key: 'plungerPower', group: 'Plunger & nudge', label: 'Plunger power', min: 300, max: 3500, step: 10, def: 1150 },
  { key: 'plungerPullTime', group: 'Plunger & nudge', label: 'Pull time (s)', min: 0.1, max: 3, step: 0.05, def: 0.9, hint: 'Keyboard: how long holding takes to reach a full pull.' },
  { key: 'nudgeStrength', group: 'Plunger & nudge', label: 'Nudge strength', min: 0, max: 600, step: 5, def: 90 },
  { key: 'tiltTolerance', group: 'Plunger & nudge', label: 'Tilt tolerance', min: 1, max: 10, step: 0.5, def: 3 },

  { key: 'rampGravity', group: 'Ramps', label: 'Ramp steepness', min: 500, max: 4000, step: 50, def: 2000, hint: 'How much going uphill slows the ball.' },

  { key: 'postTime', group: 'Rules', label: 'Centre post time (s)', min: 5, max: 60, step: 1, def: 20, hint: 'How long the centre post stays up after lighting both inlanes.' },
];

export function defaultParams(): Params {
  const p = {} as Params;
  for (const d of PARAM_DEFS) p[d.key] = d.def;
  return p;
}
