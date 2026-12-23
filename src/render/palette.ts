// One small palette for everything, so placeholder art still looks like one game.

export function rgb(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

export const C = {
  void: rgb('#06070d'),
  field: rgb('#13223d'),
  field2: rgb('#182b4c'),
  field3: rgb('#1e365e'),
  fieldLine: rgb('#2a4a7a'),
  lane: rgb('#0c1528'),
  shadow: rgb('#000000'),

  railDark: rgb('#2b3242'),
  rail: rgb('#8e9cb0'),
  railLight: rgb('#e4ebf3'),

  rubberDark: rgb('#2a2420'),
  rubber: rgb('#ece6d6'),
  rubberShade: rgb('#b3aa96'),

  flipOutline: rgb('#160f1f'),
  flipRubber: rgb('#e23b55'),
  flipBody: rgb('#f7f2e6'),
  flipShade: rgb('#cfc5b0'),

  ball0: rgb('#ffffff'),
  ball1: rgb('#dde4ec'),
  ball2: rgb('#a7b2c1'),
  ball3: rgb('#6b788b'),
  ball4: rgb('#343c4c'),
  ballEnv: rgb('#56719c'),

  bumperCap: rgb('#ff7a3d'),
  bumperCapDark: rgb('#b24a24'),
  bumperTop: rgb('#ffd166'),
  bumperLit: rgb('#fff6cc'),

  sling: rgb('#2fbf9f'),
  slingDark: rgb('#1a6e5c'),
  slingLit: rgb('#d2fff4'),

  plunger: rgb('#c9d2de'),
  plungerDark: rgb('#59657a'),
  spring: rgb('#e2a64a'),

  text: rgb('#f7f2e6'),
  textDim: rgb('#7d8ba3'),
  accent: rgb('#ffd166'),
  hud: rgb('#0a0f1c'),
  debug: rgb('#ff3df2'),
  debug2: rgb('#3dffb0'),
};

// Inserts (lamps under the playfield): [off, on].
export const LAMP: Record<string, [number, number]> = {
  yellow: [rgb('#3e3417'), rgb('#ffd166')],
  red: [rgb('#3f1720'), rgb('#ff4d6d')],
  green: [rgb('#143628'), rgb('#5ee0a0')],
  cyan: [rgb('#123245'), rgb('#5fd4ff')],
  dim: [rgb('#24406c'), rgb('#3a5f95')],
};

// Comet mode's colours: gold at 2x, hot pink at 3x.
export const cometColor = (mult: number) => rgb(mult >= 3 ? '#ff6ad8' : '#ffb347');

export function named(name: string): number {
  return LAMP[name]?.[1] ?? (C as Record<string, number>)[name] ?? C.text;
}
