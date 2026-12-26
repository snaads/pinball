// What a board looks like, separate from how it plays: colours, materials, the painted
// playfield and the lights. The light engine turns this plus the table's shapes into a
// lit pixel-art board.

import { rgb } from './palette.ts';
import type { FB } from './framebuffer.ts';
import { bayer } from '../art/noise.ts';

export type RGB = [number, number, number];

export function hexRGB(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export function packRGB(c: RGB): number {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return ((0xff << 24) | (f(c[2]) << 16) | (f(c[1]) << 8) | f(c[0])) >>> 0;
}

export interface RigLight {
  id: string;
  x: number;
  y: number;
  z: number; // height above the playfield, in pixels
  color: RGB;
  intensity: number;
  radius: number; // distance at which it has dropped to half
  shadow?: boolean; // traces shadows through the height map (costs more)
  // gi: general illumination, dims when the lights go out. strip: under-cabinet glow.
  // flasher: off until an event fires it. well: the black hole's own light.
  // mover: travels along `orbit`, its shadows traced live every frame.
  group: 'gi' | 'strip' | 'flasher' | 'well' | 'mover';
  orbit?: { cx: number; cy: number; rx: number; ry: number; period: number };
}

export interface FloorPaint {
  // Pixels (table coords, index y * w + x) that twinkle like stars or glow steadily.
  twinkle: number[];
  glow: number[];
  // The biggest stars (board coords): they shimmer and cast a soft warm light.
  bigStars?: { x: number; y: number }[];
}

export interface BoardArt {
  // Paint the playfield into `fb` (table coordinates, 240 x 480).
  paintFloor(fb: FB, seed: number): FloorPaint;
  // Paint the upper stage (if the table has one) into `fb`: rows are y - top.
  paintStage?(fb: FB, seed: number, variant: number): FloorPaint;
  // Colour of a bumper cap at (u, v) on its unit disc, for bumper `index`. Optional.
  cap?(index: number, u: number, v: number, seed: number): number;
  colors: {
    wall: number;
    gate: number;
    rubber: number;
    post: number;
    lane: number;
    cabinet: number;
    apron: number;
    target: number;
    bumperBody: number;
    plastic: Record<string, number>;
    insertRing: number;
    // Dark line drawn round every raised piece, cartoon style.
    outline: number;
  };
  // Ramps, wire rails and glass tubes.
  ramps: { ramp: RGB; rampStripe: RGB; rail: RGB; wire: RGB; wireDark: RGB; glass: RGB; glassEdge: RGB };
  flipperBody: RGB;
  flipperRubber: RGB;
  lampColor: Record<string, RGB>;
  bumperGlow: (index: number, seed: number) => RGB;
  slingGlow: RGB;
  ambient: RGB;
  ceiling: RGB; // what the chrome ball reflects above it
  window: RGB; // the big soft highlight on the ball
  // Overhead key light: direction towards the light (x right, y down the table, z up).
  key: { dir: RGB; color: RGB };
  rig: RigLight[];
  well?: { color: RGB; intensity: number };
  // A little comet that flies the mover's orbit, drawn glowing.
  comet?: RGB;
  // steps: light falls off in this many bands (0 = smooth). stepDither: 0 = hard bands,
  // 1 = fully dithered between them. levels: colour levels per channel (31 = GBA).
  // bloomSteps: the glow cut into flat rings, like hand-drawn pixel glow (0 = smooth).
  // sharp: extra contrast at pixel edges of the lit image, so details stay crisp (0 = none).
  look: { steps: number; stepDither: number; levels: number; dither: number; bloom: number; threshold: number; bloomSteps: number; sharp: number };
}

export const STD_LAMPS: Record<string, RGB> = {
  yellow: [1, 0.82, 0.3],
  red: [1, 0.22, 0.3],
  green: [0.35, 1, 0.55],
  cyan: [0.3, 0.85, 1],
  magenta: [1, 0.3, 0.85],
  orange: [1, 0.55, 0.2],
  blue: [0.35, 0.5, 1],
  white: [1, 1, 1],
  dim: [0.3, 0.45, 0.7],
};

export const STD_RAMPS: BoardArt['ramps'] = {
  ramp: [0.55, 0.75, 1.0],
  rampStripe: [0.85, 0.95, 1.0],
  rail: [0.95, 0.97, 1.0],
  wire: [0.9, 0.93, 1.0],
  wireDark: [0.45, 0.5, 0.62],
  glass: [0.7, 0.9, 1.0],
  glassEdge: [0.85, 0.97, 1.0],
};

// The physics lab, re-dressed for the light engine: the old blue board.
export const labArt: BoardArt = {
  paintFloor(fb) {
    const f1 = rgb('#13223d'), f2 = rgb('#182b4c'), f3 = rgb('#1e365e');
    fb.shade(0, 0, fb.w, fb.h, (x, y) => {
      const pool1 = Math.exp(-(((x - 110) / 70) ** 2 + ((y - 165) / 60) ** 2));
      const pool2 = Math.exp(-(((x - 110) / 60) ** 2 + ((y - 330) / 70) ** 2)) * 0.7;
      const light = Math.min(1, pool1 + pool2) * 2;
      const d = bayer(x, y);
      return light > 1 + d ? f3 : light > d ? f2 : f1;
    });
    return { twinkle: [], glow: [] };
  },
  colors: {
    wall: rgb('#9aa6b8'),
    gate: rgb('#ffd166'),
    rubber: rgb('#ece6d6'),
    post: rgb('#c9d2de'),
    lane: rgb('#0c1528'),
    cabinet: rgb('#0a0f1c'),
    apron: rgb('#1a2236'),
    target: rgb('#e23b55'),
    bumperBody: rgb('#ff7a3d'),
    plastic: { sling: rgb('#2fbf9f'), hud: rgb('#1a2236') },
    insertRing: rgb('#0a0d16'),
    outline: rgb('#070a12'),
  },
  ramps: STD_RAMPS,
  flipperBody: [0.97, 0.95, 0.9],
  flipperRubber: [0.89, 0.23, 0.33],
  lampColor: STD_LAMPS,
  bumperGlow: () => [1, 0.6, 0.3],
  slingGlow: [0.4, 1, 0.85],
  ambient: [0.32, 0.36, 0.45],
  ceiling: [0.08, 0.09, 0.14],
  window: [0.9, 0.95, 1.0],
  key: { dir: [-0.35, -0.6, 0.72], color: [0.35, 0.35, 0.32] },
  rig: [
    { id: 'giTL', x: 30, y: 120, z: 30, color: [1, 0.95, 0.85], intensity: 0.9, radius: 90, shadow: true, group: 'gi' },
    { id: 'giTR', x: 190, y: 120, z: 30, color: [1, 0.95, 0.85], intensity: 0.9, radius: 90, shadow: true, group: 'gi' },
    { id: 'giBL', x: 30, y: 360, z: 30, color: [1, 0.95, 0.85], intensity: 0.8, radius: 90, shadow: true, group: 'gi' },
    { id: 'giBR', x: 190, y: 360, z: 30, color: [1, 0.95, 0.85], intensity: 0.8, radius: 90, shadow: true, group: 'gi' },
  ],
  look: { steps: 0, stepDither: 0, levels: 31, dither: 0.5, bloom: 0.6, threshold: 0.85, bloomSteps: 0, sharp: 0 },
};
