// Space board art: a deep night sky full of hand-placed pixel planets and stars. The real
// planets are the bumpers; the painted ones are printed on the playfield, shaded with the
// same light direction as the overhead key light, so the board reads as one scene.

import type { BoardArt, FloorPaint, RGB } from '../render/art.ts';
import { hexRGB, packRGB, STD_LAMPS } from '../render/art.ts';
import { rgb } from '../render/palette.ts';
import type { FB } from '../render/framebuffer.ts';
import { bayer, makeNoise, rng } from './noise.ts';
import { BLACK_HOLE, DISHES } from '../table/space.ts';
import { DESTINATIONS } from '../table/destinations.ts';

const SKY = '#121433';
const SKY_BAND = '#181b42'; // a faint milky way running across the board
const OUTLINE = '#07081a';

// Light comes from the top left, like the key light.
const LIGHT = (() => {
  const l = [-0.55, -0.66, 0.52];
  const n = Math.hypot(l[0], l[1], l[2]);
  return l.map((v) => v / n);
})();

interface PaintedPlanet {
  x: number;
  y: number;
  r: number;
  shades: string[]; // deep, dark, mid, lit, highlight
  kind: 'bands' | 'craters' | 'plain';
  ring?: { color: string; dark: string; tilt: number; R: number };
}

// Placed by hand in the open spaces between the shots.
const PLANETS: PaintedPlanet[] = [
  { x: 172, y: 214, r: 6, shades: ['#14403e', '#1e7a6a', '#36b494', '#78e6c0', '#e8fff4'], kind: 'plain', ring: { color: '#8ad8ff', dark: '#3a78b0', tilt: 0.3, R: 10 } },
  { x: 150, y: 344, r: 6, shades: ['#5a1e4a', '#9a3274', '#d65aa6', '#ff9ad4', '#fff0fa'], kind: 'plain' },
  { x: 74, y: 344, r: 4, shades: ['#1e2a5e', '#2e4a9a', '#4a78d6', '#86b4ff', '#ffffff'], kind: 'craters' },
  { x: 124, y: 206, r: 3, shades: ['#5a4a1e', '#9a7a2e', '#d6aa4a', '#ffd88a', '#ffffff'], kind: 'plain' },
  { x: 200, y: 32, r: 5, shades: ['#3a2a5e', '#6a4a9a', '#9a74d0', '#c8a8f0', '#f4e8ff'], kind: 'craters' },
];

function paintFloor(fb: FB, seed: number): FloorPaint {
  const R = rng(seed ^ 0xa11ce);
  const n = makeNoise(seed);
  const W = fb.w, H = fb.h;
  const sky = rgb(SKY), band = rgb(SKY_BAND), outline = rgb(OUTLINE);

  // Sky with a faint diagonal milky way.
  const inBand = (x: number, y: number) => {
    const d = Math.abs((y - 380 + x * 1.05) / Math.hypot(1, 1.05));
    return d + (n.fbm(x * 0.03, y * 0.03, 3) - 0.5) * 30 < 34;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) fb.data[y * W + x] = inBand(x, y) ? band : sky;

  // Dotted gravity rings round the black hole, for the lensing to bend.
  const ringCol = rgb('#2c3274');
  for (const r of [18, 27, 37]) {
    const steps = Math.round(r * 2 * Math.PI);
    for (let i = 0; i < steps; i += 3) {
      const a = (i / steps) * Math.PI * 2;
      fb.pset(BLACK_HOLE.x + Math.cos(a) * r, BLACK_HOLE.y + Math.sin(a) * r, ringCol);
    }
  }

  // Painted planets. `taken` keeps stars off them.
  const taken = new Uint8Array(W * H);
  for (const p of PLANETS) paintPlanet(fb, taken, p, outline, seed);
  // No stars round the SHIELD letters by the dishes, so they stay readable.
  const ly0 = DISHES[0].y - 10, ly1 = DISHES[DISHES.length - 1].y + 10;
  for (let y = ly0; y <= ly1; y++) for (let x = 190; x <= 204; x++) if (x >= 0 && y >= 0 && x < W && y < H) taken[y * W + x] = 1;

  const twinkle: number[] = [];
  const glow: number[] = [];
  const bigStars: { x: number; y: number }[] = [];
  const put = (x: number, y: number, c: number, list?: number[]) => {
    if (x < 0 || y < 0 || x >= W || y >= H || taken[y * W + x]) return;
    fb.data[y * W + x] = c;
    list?.push(y * W + x);
  };
  const free = (x: number, y: number, r: number) => {
    for (let j = -r - 1; j <= r + 1; j++) for (let i = -r - 1; i <= r + 1; i++) {
      const xx = x + i, yy = y + j;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && taken[yy * W + xx]) return false;
    }
    return true;
  };
  const faint = rgb('#3a4084'), dim = rgb('#6a74c4'), mid = rgb('#b4bcff');
  const white = rgb('#fff8dc'), gold = rgb('#ffd45c'), deepGold = rgb('#d0903a');
  const tints = [rgb('#ff9ad4'), rgb('#8ae4ff'), rgb('#ffd27a')];
  for (let i = 0; i < 520; i++) {
    const x = Math.floor(R() * W), y = Math.floor(R() * H);
    const k = R();
    // The milky way gets most of the faint dust.
    if (k < 0.45) {
      if (inBand(x, y) || R() < 0.35) put(x, y, R() < 0.6 ? faint : dim);
    } else if (k < 0.72) {
      put(x, y, R() < 0.8 ? mid : tints[Math.floor(R() * 3)], R() < 0.5 ? twinkle : undefined);
    } else if (k < 0.93) {
      if (!free(x, y, 1)) continue;
      put(x, y, white, twinkle);
      put(x - 1, y, gold); put(x + 1, y, gold); put(x, y - 1, gold); put(x, y + 1, gold);
    } else {
      if (!free(x, y, 3)) continue;
      bigStars.push({ x: x + 0.5, y: y + 0.5 });
      put(x, y, white, twinkle);
      put(x - 1, y, white); put(x + 1, y, white); put(x, y - 1, white); put(x, y + 1, white);
      put(x - 2, y, gold); put(x + 2, y, gold); put(x, y - 2, gold); put(x, y + 2, gold);
      put(x - 3, y, deepGold); put(x + 3, y, deepGold); put(x, y - 3, deepGold); put(x, y + 3, deepGold);
    }
  }
  return { twinkle, glow, bigStars };
}

// A pixel planet: sphere shading in four flat tones plus a highlight, bands or craters,
// a dark outline, and an optional ring that passes behind the planet at the top and in
// front of it at the bottom.
function paintPlanet(fb: FB, taken: Uint8Array, p: PaintedPlanet, outline: number, seed: number): void {
  const W = fb.w;
  const sh = p.shades.map(rgb);
  const n = makeNoise(seed + p.x * 7 + p.y);
  const ext = p.ring ? p.ring.R + 2 : p.r + 2;
  const ringPix = new Set<number>();
  const ringAt = (x: number, y: number) => {
    if (!p.ring) return 0;
    const c = Math.cos(p.ring.tilt), s = Math.sin(p.ring.tilt);
    const u = (x - p.x) * c + (y - p.y) * s;
    const v = (-(x - p.x) * s + (y - p.y) * c) / 0.32;
    const d = Math.hypot(u, v);
    if (Math.abs(d - p.ring.R * 0.86) < p.ring.R * 0.16) return v > 0 ? 2 : 1; // 2 = in front
    return 0;
  };
  for (let y = Math.floor(p.y - ext); y <= p.y + ext; y++) {
    for (let x = Math.floor(p.x - ext); x <= p.x + ext; x++) {
      if (x < 0 || y < 0 || x >= W || y >= fb.h) continue;
      const i = y * W + x;
      const dx = (x + 0.5 - p.x) / p.r, dy = (y + 0.5 - p.y) / p.r;
      const d = Math.hypot(dx, dy);
      const ring = ringAt(x + 0.5, y + 0.5);
      let c = -1;
      if (d < 1) {
        const nz = Math.sqrt(1 - d * d);
        let lam = dx * LIGHT[0] + dy * LIGHT[1] + nz * LIGHT[2];
        if (p.kind === 'bands') lam += Math.sin(dy * 7 + n.fbm(dx * 2, dy * 2, 2) * 3) * 0.12;
        if (p.kind === 'craters' && n.fbm(dx * 3 + 5, dy * 3, 2) > 0.6) lam -= 0.28;
        lam += (bayer(x, y) - 0.5) * 0.08;
        c = lam > 0.93 ? sh[4] : lam > 0.62 ? sh[3] : lam > 0.3 ? sh[2] : lam > 0.02 ? sh[1] : sh[0];
        if (ring === 2) c = ringShade(p, x, y);
      } else if (ring) {
        c = ringShade(p, x, y);
      } else if (d < 1 + 1.2 / p.r) {
        c = outline;
      }
      if (c === -1) continue;
      fb.data[i] = c;
      taken[i] = 1;
      if (ring && d >= 1) ringPix.add(i);
    }
  }
  // Outline round the ring's outer edge too.
  if (p.ring) {
    for (let y = Math.floor(p.y - ext); y <= p.y + ext; y++) {
      for (let x = Math.floor(p.x - ext); x <= p.x + ext; x++) {
        if (x < 1 || y < 1 || x >= W - 1 || y >= fb.h - 1) continue;
        const i = y * W + x;
        if (taken[i]) continue;
        if (ringPix.has(i - 1) || ringPix.has(i + 1) || ringPix.has(i - W) || ringPix.has(i + W)) {
          fb.data[i] = outline;
          taken[i] = 1;
        }
      }
    }
  }
}

function ringShade(p: PaintedPlanet, x: number, y: number): number {
  const ring = p.ring!;
  // The lit side of the ring faces the light (top left).
  const lit = (x - p.x) * LIGHT[0] + (y - p.y) * LIGHT[1] > 0;
  return rgb(lit ? ring.color : ring.dark);
}

// The moon stage: a grey cratered moon surface inside the bowl, stars around it.
function paintStage(fb: FB, seed: number, variant: number): FloorPaint {
  const W = fb.w, H = fb.h, top = -H;
  const R = rng(seed ^ 0x5a5a ^ (variant * 977));
  const f = DESTINATIONS[variant % DESTINATIONS.length].floor;
  const sky = rgb(SKY), dust = rgb(f.dust), dustLo = rgb(f.lo), dustHi = rgb(f.hi);
  const craterLo = rgb(f.craterLo), craterHi = rgb(f.craterHi);
  const cx = 110, cy = -112, cr = 92;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const wy = y + top;
      const d = Math.hypot(x + 0.5 - cx, wy + 0.5 - cy);
      // Moon dust, a little lighter towards the top left.
      const k = ((x - cx) * -0.6 + (wy - cy) * -0.8) / cr;
      fb.data[y * W + x] = d > cr ? sky : k > 0.35 ? dustHi : k < -0.45 ? dustLo : dust;
    }
  }
  const craters = [[70, -80, 9], [150, -70, 7], [118, -40, 5], [60, -150, 6], [160, -160, 8], [100, -95, 4], [132, -190, 4]];
  for (const [x, y, r] of craters) {
    for (let j = -r - 1; j <= r + 1; j++) {
      for (let i = -r - 1; i <= r + 1; i++) {
        const d = Math.hypot(i + 0.5, j + 0.5);
        if (d > r + 0.5) continue;
        const px = Math.floor(x + i), py = Math.floor(y + j - top);
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        // Dark inside, a lit rim on the bottom right (the light comes from the top left).
        const rim = d > r - 1.2;
        fb.data[py * W + px] = rim ? (i + j > 0 ? craterHi : craterLo) : craterLo;
      }
    }
  }
  const twinkle: number[] = [];
  const white = rgb('#fff8dc'), dim = rgb('#6a74c4');
  for (let n = 0; n < 160; n++) {
    const x = Math.floor(R() * W), y = Math.floor(R() * H);
    if (Math.hypot(x - cx, y + top - cy) < cr + 4) continue;
    fb.data[y * W + x] = R() < 0.7 ? dim : white;
    if (fb.data[y * W + x] === white) twinkle.push(y * W + x);
  }
  return { twinkle, glow: [] };
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

interface PlanetLook {
  kind: 'gas' | 'rock' | 'ice' | 'lava';
  base: RGB;
  accent: RGB;
  glow: RGB;
  tilt: number;
}

// Pastel planets, toy-like.
const PLANET_KINDS: PlanetLook[] = [
  { kind: 'gas', base: hexRGB('#ffb878'), accent: hexRGB('#e07a4a'), glow: hexRGB('#ffb070'), tilt: 0 },
  { kind: 'gas', base: hexRGB('#90ecc8'), accent: hexRGB('#4cb894'), glow: hexRGB('#70ffc8'), tilt: 0 },
  { kind: 'ice', base: hexRGB('#f6b0dc'), accent: hexRGB('#c86aac'), glow: hexRGB('#ff90dc'), tilt: 0 },
  { kind: 'rock', base: hexRGB('#ffe08a'), accent: hexRGB('#d8a040'), glow: hexRGB('#ffd060'), tilt: 0 },
  { kind: 'gas', base: hexRGB('#9ab8ff'), accent: hexRGB('#5a78e0'), glow: hexRGB('#80a8ff'), tilt: 0 },
];

function planets(seed: number): PlanetLook[] {
  const R = rng(seed ^ 0xbeef);
  const pool = [...PLANET_KINDS];
  const out: PlanetLook[] = [];
  for (let i = 0; i < 3; i++) {
    const p = pool.splice(Math.floor(R() * pool.length), 1)[0];
    out.push({ ...p, tilt: (R() - 0.5) * 1.2 });
  }
  return out;
}

const planetCache = new Map<number, PlanetLook[]>();
function planetsFor(seed: number): PlanetLook[] {
  let p = planetCache.get(seed);
  if (!p) planetCache.set(seed, (p = planets(seed)));
  return p;
}

const noiseCache = new Map<number, ReturnType<typeof makeNoise>>();
function noiseFor(key: number) {
  let n = noiseCache.get(key);
  if (!n) noiseCache.set(key, (n = makeNoise(key)));
  return n;
}

function cap(index: number, u: number, v: number, seed: number): number {
  // The bumpers in the moon stage are little grey moons.
  if (index >= 3) {
    const n = noiseFor(seed + index * 31);
    const c = n.fbm(u * 3 + 4, v * 3, 2) > 0.58 ? '#8a8ea8' : u + v < -0.6 ? '#e8ecff' : '#c4c8de';
    return rgb(c);
  }
  const p = planetsFor(seed)[index % 3];
  const n = noiseFor(seed + index * 101);
  const cu = u * Math.cos(p.tilt) - v * Math.sin(p.tilt);
  const cv = u * Math.sin(p.tilt) + v * Math.cos(p.tilt);
  const d = bayer(u * 20, v * 20) - 0.5;
  let c: RGB;
  switch (p.kind) {
    case 'gas': {
      const band = Math.sin(cv * 9 + n.fbm(cu * 3, cv * 3, 2) * 3);
      c = band + d * 0.4 > 0.2 ? p.base : band + d * 0.4 > -0.5 ? mix(p.base, p.accent, 0.5) : p.accent;
      break;
    }
    case 'rock': {
      const cr = n.fbm(cu * 4 + 7, cv * 4, 3);
      c = cr + d * 0.1 > 0.58 ? p.accent : cr + d * 0.1 > 0.5 ? mix(p.base, p.accent, 0.5) : p.base;
      break;
    }
    case 'ice': {
      const cr = n.fbm(cu * 5, cv * 5 + 3, 3);
      c = Math.abs(cv) > 0.72 ? [1, 1, 1] : cr + d * 0.1 > 0.6 ? p.accent : p.base;
      break;
    }
    default: {
      const cr = n.fbm(cu * 4, cv * 4 + 9, 3);
      c = cr + d * 0.1 > 0.56 ? p.accent : p.base;
    }
  }
  return packRGB(c);
}

// The comet circles the planet field.
export const COMET_ORBIT = { cx: 142, cy: 140, rx: 60, ry: 48, period: 12 };

export const spaceArt: BoardArt = {
  paintFloor,
  paintStage,
  cap,
  ramps: {
    ramp: [0.62, 0.48, 1.0],
    rampStripe: [0.95, 0.75, 1.0],
    rail: [0.97, 0.95, 1.0],
    wire: [0.92, 0.95, 1.0],
    wireDark: [0.42, 0.46, 0.66],
    glass: [0.55, 0.9, 1.0],
    glassEdge: [0.82, 0.98, 1.0],
  },
  colors: {
    wall: rgb('#e4e9f8'),
    gate: rgb('#ffd166'),
    rubber: rgb('#fff4fb'),
    post: rgb('#dfe6fb'),
    lane: rgb('#2a3282'),
    cabinet: rgb('#262c78'),
    apron: rgb('#30389a'),
    target: rgb('#ffa45a'),
    bumperBody: rgb('#7a6ad8'),
    plastic: { sling: rgb('#ff7cc4'), hud: rgb('#30389a') },
    insertRing: rgb('#1b1747'),
    outline: rgb('#1b1747'),
  },
  flipperBody: [1.0, 1.0, 1.0],
  flipperRubber: [1.0, 0.36, 0.62],
  lampColor: STD_LAMPS,
  bumperGlow: (i, seed) => (i >= 3 ? [0.75, 0.85, 1.0] : planetsFor(seed)[i % 3].glow),
  slingGlow: [1.0, 0.45, 0.75],
  // Purple-tinted shadows, a warm overhead key light low enough for long shadows.
  ambient: [0.27, 0.23, 0.52],
  ceiling: [0.45, 0.47, 0.65],
  window: [1.25, 1.18, 1.1],
  key: { dir: [-0.55, -0.66, 0.52], color: [1.1, 1.0, 0.86] },
  rig: [
    // Warm and cool pools of light along the sides.
    { id: 'giTL', x: 36, y: 110, z: 34, color: [1.0, 0.85, 0.6], intensity: 0.55, radius: 46, shadow: true, group: 'gi' },
    { id: 'giTR', x: 184, y: 110, z: 34, color: [0.6, 0.8, 1.0], intensity: 0.55, radius: 46, shadow: true, group: 'gi' },
    { id: 'giML', x: 22, y: 270, z: 30, color: [1.0, 0.55, 0.8], intensity: 0.6, radius: 44, shadow: true, group: 'gi' },
    { id: 'giMR', x: 198, y: 270, z: 30, color: [0.45, 0.9, 1.0], intensity: 0.6, radius: 44, shadow: true, group: 'gi' },
    { id: 'giSL', x: 34, y: 380, z: 30, color: [1.0, 0.85, 0.65], intensity: 0.6, radius: 42, shadow: true, group: 'gi' },
    { id: 'giSR', x: 186, y: 380, z: 30, color: [1.0, 0.85, 0.65], intensity: 0.6, radius: 42, shadow: true, group: 'gi' },
    // The moon stage is dark: only a little light seeps up from the board through the funnel.
    { id: 'stageSeep', x: 110, y: -6, z: 5, color: [0.5, 0.56, 1.0], intensity: 1.2, radius: 30, shadow: true, group: 'gi' },
    { id: 'stageSeepL', x: 80, y: -30, z: 30, color: [0.45, 0.5, 0.95], intensity: 0.45, radius: 24, group: 'gi' },
    { id: 'stageSeepR', x: 140, y: -30, z: 30, color: [0.45, 0.5, 0.95], intensity: 0.45, radius: 24, group: 'gi' },
    // Coloured glow from under the bottom of the cabinet.
    { id: 'stripL', x: 40, y: 476, z: 6, color: [1.0, 0.25, 0.65], intensity: 1.5, radius: 44, shadow: true, group: 'strip' },
    { id: 'stripR', x: 180, y: 476, z: 6, color: [0.2, 0.8, 1.0], intensity: 1.5, radius: 44, shadow: true, group: 'strip' },
    { id: 'stripM', x: 110, y: 484, z: 5, color: [0.7, 0.4, 1.0], intensity: 1.1, radius: 32, group: 'strip' },
    // Flashers at the top corners: dark until something big happens.
    { id: 'flashL', x: 22, y: 64, z: 26, color: [1.0, 0.95, 0.85], intensity: 2.4, radius: 90, shadow: true, group: 'flasher' },
    { id: 'flashR', x: 198, y: 64, z: 26, color: [1.0, 0.85, 0.95], intensity: 2.4, radius: 90, shadow: true, group: 'flasher' },
    // A comet circling the planets: its light moves, so its shadows swing round with it.
  ],
  comet: [1.0, 0.9, 0.62],
  well: { color: [1.0, 0.55, 0.3], intensity: 1.3 },
  look: { steps: 5, stepDither: 0, levels: 31, dither: 0, bloom: 0.7, threshold: 0.8, bloomSteps: 5, sharp: 0.5 },
};
