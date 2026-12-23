// Planet looks for bumpers drawn live by the light shader: they spin, wear out and change.
// A board's rules pick a kind per bumper (Game.caps); the shader paints it on the bumper's
// dome, and its glow colours the bumper's ring and light.

import type { RGB } from './art.ts';
import { hexRGB } from './art.ts';

// 0 craters, 1 continents, 2 bands, 3 ice, 4 lava, 5 bands with a ring
export interface PlanetKind {
  name: string;
  style: 0 | 1 | 2 | 3 | 4 | 5;
  base: RGB;
  accent: RGB;
  glow: RGB;
}

export const PLANET_KINDS: PlanetKind[] = [
  // Main-board planets, common to rare.
  { name: 'ROCKY', style: 0, base: hexRGB('#ecd09a'), accent: hexRGB('#b0865a'), glow: hexRGB('#ffd090') },
  { name: 'OCEAN', style: 1, base: hexRGB('#4a9cff'), accent: hexRGB('#72e08e'), glow: hexRGB('#70c0ff') },
  { name: 'PEACH', style: 2, base: hexRGB('#ffc08e'), accent: hexRGB('#e0784a'), glow: hexRGB('#ffb070') },
  { name: 'MINT', style: 2, base: hexRGB('#a4f2d2'), accent: hexRGB('#48b490'), glow: hexRGB('#70ffc8') },
  { name: 'FROST', style: 3, base: hexRGB('#f6b4de'), accent: hexRGB('#c06cae'), glow: hexRGB('#ff90dc') },
  { name: 'LAVA', style: 4, base: hexRGB('#4a2a3e'), accent: hexRGB('#ff7a2c'), glow: hexRGB('#ff6a20') },
  { name: 'RINGED', style: 5, base: hexRGB('#ffe08a'), accent: hexRGB('#d49a3e'), glow: hexRGB('#ffd060') },
  // Stage moons, one look per destination.
  { name: 'MOON', style: 0, base: hexRGB('#c8ccE2'), accent: hexRGB('#878ba6'), glow: hexRGB('#c8d8ff') },
  { name: 'MARS', style: 0, base: hexRGB('#ec8a5a'), accent: hexRGB('#a24a32'), glow: hexRGB('#ff8a5a') },
  { name: 'ICE', style: 3, base: hexRGB('#d4f4ff'), accent: hexRGB('#78b6e2'), glow: hexRGB('#a0e0ff') },
  { name: 'JUNGLE', style: 1, base: hexRGB('#2e9a5e'), accent: hexRGB('#a6e874'), glow: hexRGB('#80ff90') },
  { name: 'CRYSTAL', style: 2, base: hexRGB('#d2acff'), accent: hexRGB('#7c4ed6'), glow: hexRGB('#c090ff') },
];

export const kindIndex = (name: string) => PLANET_KINDS.findIndex((k) => k.name === name);

const v3 = (c: RGB) => `vec3(${c.map((x) => x.toFixed(3)).join(', ')})`;

// GLSL tables of the kinds above, for the light shader.
export function planetGLSL(): string {
  const n = PLANET_KINDS.length;
  return `
const int PK_N = ${n};
const int PK_STYLE[${n}] = int[${n}](${PLANET_KINDS.map((k) => k.style).join(', ')});
const vec3 PK_BASE[${n}] = vec3[${n}](${PLANET_KINDS.map((k) => v3(k.base)).join(', ')});
const vec3 PK_ACC[${n}] = vec3[${n}](${PLANET_KINDS.map((k) => v3(k.accent)).join(', ')});
const vec3 PK_GLOW[${n}] = vec3[${n}](${PLANET_KINDS.map((k) => v3(k.glow)).join(', ')});
`;
}
