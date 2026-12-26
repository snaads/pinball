import { planetGLSL } from './planets.ts';
// GLSL for the light engine. All passes run at the low internal resolution (240 x 500),
// so per-pixel lighting with shadows is cheap even on a phone. Image rows count from the
// top in every off-screen pass; only the final present flips to the canvas.

export const MAX_LIGHTS = 52;

export const VERT = /* glsl */ `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
float bayer4(vec2 p) {
  ivec2 i = ivec2(mod(floor(p), 4.0));
  return (float(BAYER[i.y * 4 + i.x]) + 0.5) / 16.0;
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1, 0)), c = hash12(i + vec2(0, 1)), d = hash12(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

export const LIGHT_FRAG = COMMON + /* glsl */ `
#define MAXL ${MAX_LIGHTS}
uniform sampler2D uAlb;   // rgb colour, a = material
uniform sampler2D uGeo;   // rg normal, b height, a lamp
uniform sampler2D uAux;   // r ambient occlusion
uniform sampler2D uAlb1;  // ramp layer: rgb colour, a = material
uniform sampler2D uGeo1;  // ramp layer: rg normal, b height, a opacity
uniform sampler2D uAux1;  // ramp layer: r ramp index + 1, g distance along it, b retracts
uniform vec4 uRampExt[2]; // how far out each ramp is (retractable rails), by index
uniform vec4 uRampLit[2]; // how far along each ramp its light strips are lit (0..1)
uniform vec3 uRampLitCol; // the colour they light up in
uniform vec4 uAst[8];     // floating asteroids: x, y, radius, centre height
uniform vec4 uAstLit[2];
uniform int uNA;
uniform vec4 uSeg[12];     // parts that come and go: segment ends
uniform vec4 uSegInfo[12]; // style (0 gate, 1 rock, 2 shield, 3 beam, 4 antenna, 5 trapdoor), z, k, width
uniform int uNS;
uniform sampler2D uPrev;  // last frame, lit (for reflections)
uniform highp sampler2DArray uShadow; // baked static shadows, 16 slots
uniform vec2 uRes;        // screen buffer size
uniform vec2 uGRes;       // G-buffer size
uniform float uHud;       // score bar rows at the top of the screen
uniform float uCamY;      // world y at the top of the view
uniform float uGOff;      // world y -> G-buffer row
uniform vec2 uWorld;      // world y range
uniform vec3 uCabinet;
uniform float uTime;
uniform float uGI;
uniform float uStageLit;  // 0 = the upper stage is pitch dark, 1 = fully awake
uniform vec3 uStageTint;  // the colour of the stage's own light (per destination)
uniform float uSteps;
uniform float uStepDither;
uniform vec3 uAmbient;
uniform vec3 uCeiling;
uniform vec3 uWindow;
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
uniform vec4 uL[MAXL * 2];
uniform int uNL;
uniform vec4 uLamp[16];
uniform vec4 uBall[4];    // x, y, radius, centre height
uniform vec4 uBallUp;     // 1 = riding a ramp
uniform int uNB;
uniform vec4 uFlip[4];
uniform vec4 uFlipDim[4];
uniform int uNF;
uniform vec4 uFlipNeon[4]; // each flipper's neon outline: colour, strength
uniform vec3 uFlipBody;
uniform vec3 uFlipRubber;
uniform vec4 uPost[4];
uniform int uNP;
uniform vec4 uFlame[40];  // the comet's fire left behind: x, y, size, heat (1 new .. 0 dying)
uniform vec4 uFlameZ[10]; // and each blob's height
uniform int uNFl;
uniform vec3 uTrailCol;
uniform vec4 uCometBall;  // the comet ball: x, y, radius, strength (its burning aura)
uniform vec4 uArch;       // the top arch: centre x, y, the radius of its inner face
uniform vec4 uSun;        // the sunrise along it: strength, head angle, flare
uniform float uCometTop;  // the height of its top: anything higher hides its flames
uniform vec4 uPlan[8];    // live planets on bumpers: x, y, dome radius, spin
uniform vec4 uPlanFx[8];  // kind, wear 0..1 (its ring fades), pop 0..1 (a new one appearing), ring tilt
uniform int uNPl;
uniform vec4 uPlanLive[2]; // 0: baked into the board; else drawn whole here, at this size (0..1)
uniform vec4 uPlanLamp[2]; // a live planet's lamp (its hit flash)
uniform vec3 uPostRubber;
uniform vec4 uPlunger;   // x0, x1, tip y, bottom y
uniform vec4 uWell;      // x, y, lens radius, on
uniform vec4 uWellFx;    // horizon r, disk r, flare, einstein r
uniform vec3 uWellCol;
uniform vec3 uOutline;
uniform vec4 uComets[6]; // comets in the sky: x, y, heading x, heading y
uniform int uNComets;
uniform vec3 uCometCol;
out vec4 outCol;

const float MAXH = 64.0;
const vec3 V = vec3(0.0, 0.48, 0.877); // towards the player's eye

// kind: 0 board, 1 ball, 2 flipper, 3 ball outline, 4 ramp layer, 5 floating asteroid
struct Surf { vec3 alb; int mat; vec3 n; float h; int lamp; float ao; int kind; int idx; vec3 emit; };
${planetGLSL()}
// A planet's surface at sphere coordinates tc (longitude + spin, latitude), pixel-art toned.
vec3 planetAlb(int k, vec2 tc, float lat, float dz, out vec3 emit) {
  int st = PK_STYLE[k];
  vec3 b = PK_BASE[k], a = PK_ACC[k];
  vec2 q = tc * 1.7 + float(k) * 7.3;
  emit = vec3(0.0);
  if (st == 0) {
    float n = vnoise(q * 1.6) * 0.6 + vnoise(q * 3.7) * 0.4 + dz;
    return n > 0.64 ? a : n > 0.57 ? mix(b, a, 0.5) : b;
  }
  if (st == 1) {
    float n = vnoise(q * 1.3) * 0.65 + vnoise(q * 3.1) * 0.35 + dz;
    if (abs(lat) > 1.12) return vec3(0.96, 0.98, 1.0);
    return n > 0.52 ? a : n > 0.49 ? mix(a, b, 0.5) : b;
  }
  if (st == 2 || st == 5) {
    float band = sin(lat * 7.5 + (vnoise(q * 1.2) - 0.5) * 2.6) + dz * 2.0;
    return band > 0.25 ? b : band > -0.45 ? mix(b, a, 0.5) : a;
  }
  if (st == 3) {
    float n = vnoise(q * vec2(1.2, 4.5)) + dz;
    if (abs(lat) > 1.0) return vec3(1.0);
    return n > 0.62 ? a : n > 0.5 ? mix(b, vec3(1.0), 0.45) : b;
  }
  // Lava: dark crust with glowing seams.
  float n = abs(vnoise(q * 2.2) - 0.5) + dz * 0.3;
  if (n < 0.07) { emit = a * 1.2; return a; }
  return n < 0.12 ? mix(b, a, 0.35) : b;
}

float rampExt(int k) { return uRampExt[k >> 2][k & 3]; }
float rampLit(int k) { return uRampLit[k >> 2][k & 3]; }

float lampLevel(int i) { return uLamp[i >> 2][i & 3]; }
float ballUp(int i) { return uBallUp[i]; }

ivec2 gpos(vec2 tp) {
  return ivec2(clamp(floor(tp + vec2(0.0, uGOff)), vec2(0.0), uGRes - 1.0));
}
vec4 tex(sampler2D s, vec2 tp) { return texelFetch(s, gpos(tp), 0); }

// Everything that stands still, both layers: what the moving light's shadows trace.
float staticH(vec2 tp) {
  float h = tex(uGeo, tp).b * MAXH;
  vec4 g1 = tex(uGeo1, tp);
  if (g1.a > 0.4 && tex(uAux1, tp).b < 0.5) h = max(h, g1.b * MAXH);
  return h;
}

float sdUneven(vec2 p, float r1, float r2, float h) {
  p.x = abs(p.x);
  float b = (r1 - r2) / h;
  float a = sqrt(1.0 - b * b);
  float k = dot(p, vec2(-b, a));
  if (k < 0.0) return length(p) - r1;
  if (k > a * h) return length(p - vec2(0.0, h)) - r2;
  return dot(p, vec2(a, b)) - r1;
}
float flipSd(int i, vec2 tp) {
  vec4 f = uFlip[i];
  vec4 d = uFlipDim[i];
  vec2 q = tp - f.xy;
  float c = cos(f.z), s = sin(f.z);
  vec2 l = vec2(q.x * c + q.y * s, -q.x * s + q.y * c);
  return sdUneven(vec2(l.y, l.x), d.y, d.z, d.x);
}

// Shadows of the flippers: sample the flipper shapes along the stretch of the ray that
// is still below their top.
float flipShadow(vec3 P, vec3 Lp) {
  if (Lp.z <= 9.0 || P.z >= 9.0) return 1.0;
  vec3 d = Lp - P;
  float t9 = min((9.0 - P.z) / d.z, 1.0);
  vec2 a = P.xy, b = P.xy + d.xy * t9;
  vec2 ab = b - a;
  float s = 1.0;
  for (int i = 0; i < uNF; i++) {
    vec4 f = uFlip[i];
    float tt = clamp(dot(f.xy - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
    if (distance(f.xy, a + ab * tt) > uFlipDim[i].x + uFlipDim[i].y + 1.0) continue;
    for (int k = 1; k <= 6; k++) {
      float sd = flipSd(i, mix(a, b, float(k) / 6.0));
      s = min(s, smoothstep(-0.6, 0.9, sd));
    }
  }
  return s;
}

// Live shadow for lights that move (they can't be baked).
float marchStatic(vec3 P, vec3 Lp) {
  vec3 d = Lp - P;
  float len = length(d.xy);
  if (len < 0.5) return 1.0;
  float span = min(len, 70.0);
  float s = 1.0;
  for (int i = 1; i <= 14; i++) {
    float f = float(i) / 14.0;
    vec3 q = P + d * (f * span / len);
    float diff = staticH(q.xy) - q.z;
    s = min(s, 1.0 - clamp(diff / (0.4 + f * span * 0.035), 0.0, 1.0));
    if (s <= 0.0) break;
  }
  return s;
}

float ballOcc(vec3 P, vec3 Lp, int skip) {
  float occ = 0.0;
  for (int i = 0; i < uNB; i++) {
    if (i == skip) continue;
    vec4 b = uBall[i];
    vec3 C = vec3(b.xy, b.w);
    vec3 d = Lp - P;
    float t = clamp(dot(C - P, d) / dot(d, d), 0.0, 1.0);
    float dist = length(C - (P + d * t));
    float soft = 0.4 + t * length(d) * 0.05;
    occ = max(occ, 1.0 - smoothstep(b.z - soft, b.z + soft, dist));
  }
  // Floating asteroids cast shadows too (but not on themselves).
  for (int i = 0; i < uNA; i++) {
    vec4 a = uAst[i];
    vec3 C = vec3(a.xy, a.w);
    if (distance(P, C) < a.z + 0.6) continue;
    vec3 d = Lp - P;
    float t = clamp(dot(C - P, d) / dot(d, d), 0.0, 1.0);
    float dist = length(C - (P + d * t));
    float soft = 0.4 + t * length(d) * 0.05;
    occ = max(occ, 1.0 - smoothstep(a.z - soft, a.z + soft, dist));
  }
  return occ;
}

vec2 lens(vec2 tp) {
  if (uWell.w < 0.5) return tp;
  vec2 d = tp - uWell.xy;
  float r = length(d);
  if (r > uWell.z || r < 0.01) return tp;
  float E = uWellFx.w;
  float rs = r - E * E / r;
  float f = smoothstep(uWell.z, uWell.z * 0.55, r);
  return uWell.xy + d / r * mix(r, rs, f);
}

// Up in the stage (y < 0) the light depends on how awake the stage is.
// The board's light seeps up into the bottom of the stage through the funnel.
float seep(float y) { float k = smoothstep(-95.0, 8.0, y); return k * k * k; }
float stageAmb(float y) { return mix(mix(0.04, 0.8, uStageLit), 1.0, seep(y)); }
float stageKey(float y) { return mix(uStageLit * 0.6, 1.0, seep(y)); }

vec3 decodeN(vec2 rg) {
  vec3 n = vec3(rg * 2.0 - 1.0, 0.0);
  n.z = sqrt(max(0.05, 1.0 - dot(n.xy, n.xy)));
  return n;
}

// The playfield layer: board, posts, plunger, flippers and balls rolling on it.
Surf surface(vec2 tp) {
  Surf s;
  vec2 lp = lens(tp);
  vec4 a = tex(uAlb, lp);
  vec4 g = tex(uGeo, lp);
  s.alb = a.rgb;
  s.mat = int(a.a * 255.0 + 0.5);
  s.n = decodeN(g.rg);
  s.h = g.b * MAXH;
  s.lamp = int(g.a * 255.0 + 0.5);
  s.ao = tex(uAux, lp).r;
  s.kind = 0;
  s.idx = 0;
  s.emit = vec3(0.0);

  // Live planets on the bumper domes: spinning, wearing out, popping into new ones.
  for (int i = 0; i < uNPl; i++) {
    vec4 P = uPlan[i], F = uPlanFx[i];
    vec2 dv = tp - P.xy;
    float d = length(dv), R = P.z;
    if (d > R * 1.65 + 1.5) continue;
    int k = int(F.x + 0.5);
    float dz = (bayer4(tp) - 0.5) * 0.07;
    // A live planet (one that comes and goes) is drawn whole: its dome, its coloured
    // plastic ring and its outline, all shrinking as it sinks away.
    float live = uPlanLive[i >> 2][i & 3];
    if (live > 0.0) {
      R *= live;
      float ringO = R + 3.0 * live;
      if (d >= ringO + 1.0) continue;
      int li = int(uPlanLamp[i >> 2][i & 3] + 0.5);
      s.ao = 1.0; s.kind = 0; s.emit = vec3(0.0);
      if (d >= ringO) { s.alb = uOutline; s.mat = 0; s.n = vec3(0, 0, 1); s.h = 0.5; s.lamp = 0; continue; }
      if (d >= R) {
        float t = (d - (R + ringO) * 0.5) / max((ringO - R) * 0.5, 0.01);
        s.n = normalize(vec3(dv / max(d, 0.001) * t * 1.2, 1.0));
        s.h = 1.5 + 3.5 * sqrt(max(0.0, 1.0 - t * t)) * live;
        s.mat = 2; s.lamp = li;
        s.alb = PK_GLOW[k] * 0.85 * (1.0 - F.y * 0.8) + vec3(0.05) * F.y;
        continue;
      }
      vec2 q = dv / R;
      float nz = sqrt(max(0.0, 1.0 - dot(q, q)));
      s.n = normalize(vec3(q, nz)); s.h = (7.0 + 8.0 * nz) * live; s.mat = 5; s.lamp = li;
    }
    // A ringed planet's ring: in front of it at the bottom, behind it at the top.
    if (PK_STYLE[k] == 5) {
      float c = cos(F.w), sn = sin(F.w);
      vec2 rr = vec2(c * dv.x + sn * dv.y, -sn * dv.x + c * dv.y) / R;
      float e = length(vec2(rr.x, rr.y / 0.34));
      bool front = rr.y > 0.0;
      if (e > 1.15 && e < 1.62 && (front || d >= R + 0.5)) {
        if (e > 1.5) { s.alb = uOutline; s.mat = 0; }
        else { s.alb = e < 1.3 ? vec3(0.62, 0.86, 1.0) : vec3(0.86, 0.78, 1.0); s.mat = 2; }
        s.n = vec3(0, 0, 1); s.h = max(s.h, 13.0); s.lamp = 0; s.ao = 1.0;
        continue;
      }
    }
    if (d < R) {
      vec2 q = dv / R;
      float nz = sqrt(max(0.0, 1.0 - dot(q, q)));
      float lat = asin(clamp(q.y, -1.0, 1.0)) * 1.4;
      vec2 tc = vec2(atan(q.x, nz) + P.w, lat);
      vec3 em;
      s.alb = planetAlb(k, tc, lat, dz, em);
      s.emit += em;
      if (F.z > 0.0) {
        s.alb = mix(s.alb, vec3(1.0), F.z);
        s.emit += PK_GLOW[k] * F.z * 1.2;
      }
    } else if (d < R + 3.2 && s.mat == 2) {
      // The bumper's plastic ring takes the planet's colour, and fades with every hit
      // (F.y) until the planet bursts.
      s.alb = PK_GLOW[k] * 0.85 * (1.0 - F.y * 0.8) + vec3(0.05) * F.y;
    }
  }

  for (int i = 0; i < uNP; i++) {
    vec4 p = uPost[i];
    float d = distance(tp, p.xy);
    if (d > p.z + 1.0) continue;
    if (p.w < 0.5) {
      if (d < p.z) { s.alb = vec3(0.02); s.mat = 0; s.n = vec3(0, 0, 1); s.h = 0.0; s.lamp = 0; s.ao = 0.4; }
    } else if (d > p.z + 0.2) {
      s.alb = uOutline; s.mat = 0; s.n = vec3(0, 0, 1); s.h = 0.0; s.lamp = 0;
    } else {
      bool core = d < 1.6;
      s.alb = core ? vec3(0.8) : uPostRubber;
      s.mat = core ? 1 : 3;
      vec2 o = (tp - p.xy) / max(d, 0.001);
      float t = core ? d / 1.6 : (d - 1.6) / (p.z + 1.0 - 1.6) * 2.0 - 1.0;
      s.n = normalize(vec3(o * t * 1.4, 1.0));
      s.h = core ? 10.0 : 5.0;
      s.lamp = 0;
    }
  }

  float cx = (uPlunger.x + uPlunger.y) * 0.5;
  // The plunger: a steel head, and a steel spring round its rod in a dark channel.
  if (tp.x > uPlunger.x && tp.x < uPlunger.y + 1.0 && tp.y > uPlunger.z - 1.0 && tp.y < uPlunger.z + 3.0) {
    s.alb = vec3(0.86, 0.88, 0.94); s.mat = 1; s.h = 6.0; s.lamp = 0;
    s.n = normalize(vec3(0.0, (tp.y - uPlunger.z - 1.0) * 0.6, 1.0));
    s.emit = vec3(0.12, 0.13, 0.15);
  } else if (tp.y > uPlunger.z + 3.0 && tp.y < uPlunger.w && abs(tp.x - cx) < 6.5) {
    float ph = mod(tp.y - uPlunger.z, 3.0);
    float ax = (tp.x - cx) / 5.5;
    if (abs(tp.x - cx) < 5.5 && ph < 1.6) {
      // A coil: round steel wire, catching light along its middle.
      s.alb = vec3(0.82, 0.84, 0.9); s.mat = 1; s.h = 5.0 + 1.5 * (1.0 - ax * ax);
      s.n = normalize(vec3(ax * 0.9, (ph - 0.8) * 0.9, 1.0)); s.lamp = 0;
      s.emit = vec3(0.1, 0.1, 0.12) * (1.0 - ax * ax);
    } else if (abs(tp.x - cx) < 1.3) {
      s.alb = vec3(0.6, 0.62, 0.68); s.mat = 1; s.h = 4.0; s.n = normalize(vec3(tp.x - cx, 0.0, 1.5)); s.lamp = 0;
    } else {
      s.alb = vec3(0.07, 0.07, 0.09); s.mat = 0; s.h = 1.0; s.n = vec3(0, 0, 1); s.lamp = 0;
    }
  }

  for (int i = 0; i < uNF; i++) {
    vec4 f = uFlip[i];
    if (distance(tp, f.xy) > uFlipDim[i].x + uFlipDim[i].y + 14.0) continue;
    float d = flipSd(i, tp);
    vec4 neon = uFlipNeon[i];
    if (d > 13.0) continue;
    // Underglow: the neon is under the flipper, so you see it on the board round it,
    // brightest right at its edge and fading out wide.
    if (d > 1.1) {
      float hf = 1.0 - (d - 1.1) / 11.9;
      s.emit += neon.rgb * neon.a * 0.75 * hf * hf;
      continue;
    }
    if (d > 0.15) {
      s.alb = uOutline; s.mat = 0; s.n = vec3(0, 0, 1); s.h = f.w; s.lamp = 0; s.kind = 0;
      s.emit = neon.rgb * neon.a * 0.35;
      continue;
    }
    vec2 gr = vec2(flipSd(i, tp + vec2(0.5, 0.0)) - flipSd(i, tp - vec2(0.5, 0.0)),
                   flipSd(i, tp + vec2(0.0, 0.5)) - flipSd(i, tp - vec2(0.0, 0.5)));
    gr = normalize(gr + 1e-5);
    bool rim = d > -2.1;
    float edge = smoothstep(-2.6, 0.4, d);
    s.alb = rim ? uFlipRubber : uFlipBody;
    s.mat = rim ? 3 : 2;
    s.n = normalize(vec3(gr * edge * 2.2, 1.0));
    s.h = f.w + 9.0 - edge * 3.0;
    // Up in the dark stage a flipper glows a little, so you can always find it.
    s.emit = f.w > 0.0 ? (rim ? uFlipRubber : uFlipBody) * 0.3 : vec3(0.0);
    s.lamp = 0;
    s.ao = 1.0;
    if (distance(tp, f.xy) < 1.6) { s.alb = vec3(0.75, 0.78, 0.85); s.mat = 1; s.n = vec3(0, 0, 1); }
    s.kind = 2;
  }

  // Parts that come and go: glowing gates (launch pads, the gantry gate), moon rocks, and
  // what the rules draw: shields, light beams and pop-up antennas.
  for (int i = 0; i < uNS; i++) {
    vec4 sg = uSeg[i];
    vec4 inf = uSegInfo[i];
    int st = int(inf.x + 0.5);
    vec2 pa = tp - sg.xy, ba = sg.zw - sg.xy;
    float t = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
    vec2 off = pa - ba * t;
    float dd = length(off);
    if (st == 0) {
      if (dd < 2.2) {
        float pulse = 0.7 + 0.3 * sin(uTime * 9.0);
        // inf.z: the gate blinking red (hit while it's shut).
        s.alb = mix(vec3(0.5, 0.9, 1.0), vec3(1.0, 0.4, 0.4), inf.z); s.mat = 2; s.n = normalize(vec3(off * 0.4, 1.0));
        s.h = inf.y + 3.0; s.lamp = 0; s.kind = 5;
        s.emit = mix(vec3(0.35, 0.85, 1.1) * pulse, vec3(1.6, 0.15, 0.12), inf.z) * (dd < 1.2 ? 1.0 : 0.5);
      }
    } else if (st == 1) {
      if (dd < 4.2) {
        if (dd > 3.2) { s.alb = uOutline; s.mat = 0; s.n = vec3(0, 0, 1); s.h = inf.y; s.lamp = 0; s.kind = 5; s.emit = vec3(0.0); continue; }
        float rock = vnoise(tp * 0.9 + float(i) * 3.1);
        s.alb = rock > 0.55 ? vec3(1.0, 0.75, 0.3) : vec3(1.0, 0.86, 0.45);
        s.mat = 2; s.n = normalize(vec3(off / 3.2 * 1.2, 1.0)); s.h = inf.y + 8.0; s.lamp = 0; s.kind = 5;
        s.emit = vec3(0.25, 0.16, 0.04);
      }
    } else if (st == 2) {
      // A shield: a shimmering green energy bar.
      if (dd < 2.0) {
        float shimmer = 0.65 + 0.35 * sin(uTime * 11.0 + t * 14.0);
        s.alb = vec3(0.6, 1.0, 0.75); s.mat = 2; s.n = normalize(vec3(off * 0.4, 1.0));
        s.h = inf.y + 3.0; s.lamp = 0; s.kind = 5;
        s.emit = vec3(0.3, 1.0, 0.55) * shimmer * (dd < 1.0 ? 1.3 : 0.6);
      }
    } else if (st == 3) {
      // A light beam: a white-hot core in a green glow.
      if (dd < 1.6) {
        s.alb = vec3(1.0); s.mat = 7; s.n = vec3(0, 0, 1); s.h = inf.y + 14.0; s.lamp = 0; s.kind = 5;
        s.emit = (dd < 0.7 ? vec3(1.2, 1.3, 1.1) : vec3(0.35, 1.1, 0.6)) * inf.z * 1.6;
      }
    } else if (st == 6) {
      // A big red push button seen from the side: a steel collar on the base plate, then a
      // glossy red cylinder with a rounded cap, sticking out by k * w. It pulses slowly.
      float H = length(ba);
      vec2 dn = ba / max(H, 0.001), nrm = vec2(-dn.y, dn.x);
      if (nrm.x < 0.0) nrm = -nrm;
      float along = dot(pa, nrm), across = dot(tp - (sg.xy + sg.zw) * 0.5, dn);
      float L = inf.w * inf.z, hh = H * 0.5 * 0.86;
      if (along > -0.2 && along < L + 1.0 && abs(across) < hh + 1.0) {
        s.lamp = 0; s.kind = 5; s.ao = 1.0; s.emit = vec3(0.0);
        float cap = max(0.0, along - (L - 3.0)) / 3.0;
        float inside = (along < L - 3.0 ? 0.0 : cap * cap) + (across / hh) * (across / hh);
        if (along < 1.4 && abs(across) < hh * 0.8) {
          s.alb = vec3(0.72, 0.74, 0.82); s.mat = 1; s.n = normalize(vec3(0.0, 0.0, 1.0) + vec3(dn * across / hh, 0.0) * 0.8); s.h = inf.y + 7.0;
        } else if (along >= 1.4 && inside < 1.0 && along <= L) {
          float ny = across / hh;
          vec3 n = normalize(vec3(nrm * cap * 1.2 + dn * ny * 1.1, sqrt(max(0.0, 1.0 - ny * ny))));
          s.n = n; s.mat = 2; s.h = inf.y + 4.0 + 6.0 * n.z;
          float pulse = 0.5 + 0.5 * sin(uTime * 3.0);
          s.alb = vec3(1.0, 0.2, 0.18);
          s.emit = vec3(1.0, 0.12, 0.08) * (0.25 + 0.75 * pulse) * inf.z;
        } else if (along <= L + 1.0 && inside < 1.35 && along > 1.0) {
          s.alb = uOutline; s.mat = 0; s.n = vec3(0, 0, 1); s.h = inf.y + 3.0;
        }
      }
    } else if (st == 5) {
      // A lid hinged at a (the end of a ramp), reaching to b: hazard stripes. Opening (k),
      // it swings down, so from above it gets shorter towards its hinge.
      float L = length(ba) * (1.0 - 0.8 * inf.z);
      vec2 dir = ba / max(length(ba), 0.001);
      float al = dot(pa, dir), ac = dot(pa, vec2(-dir.y, dir.x));
      if (al > -0.8 && al < L + 0.8 && abs(ac) < inf.w + 0.8) {
        s.h = inf.y + 1.2 - 4.0 * inf.z; s.lamp = 0; s.kind = 5; s.emit = vec3(0.0); s.ao = 1.0;
        s.n = normalize(vec3(dir * inf.z * 1.2, 1.0));
        if (abs(ac) > inf.w || al < 0.0 || al > L) { s.alb = uOutline; s.mat = 0; }
        else { s.alb = mod(floor((al + ac) * 0.5), 2.0) < 0.5 ? vec3(1.0, 0.78, 0.2) : vec3(0.17, 0.15, 0.24); s.mat = 1; }
      }
    } else {
      // An antenna: a thin steel stick with a glowing bulb at its tip.
      float tipD = distance(tp, sg.zw);
      if (tipD < 1.6) {
        s.alb = vec3(0.8, 1.0, 0.85); s.mat = 2; s.n = normalize(vec3((tp - sg.zw) / 1.6, 1.0));
        s.h = inf.y + 10.0; s.lamp = 0; s.kind = 5; s.emit = vec3(0.35, 1.1, 0.6) * (1.0 + 0.4 * sin(uTime * 12.0));
      } else if (dd < 0.65) {
        s.alb = vec3(0.82, 0.84, 0.9); s.mat = 1; s.n = normalize(vec3(off, 1.0));
        s.h = inf.y + 9.0; s.lamp = 0; s.kind = 5; s.emit = vec3(0.0);
      }
    }
  }

  // Floating asteroids: rocky little spheres hovering above the floor.
  for (int i = 0; i < uNA; i++) {
    vec4 A = uAst[i];
    vec2 d = (tp - A.xy) / A.z;
    float d2 = dot(d, d);
    float ro = (A.z + 1.0) / A.z;
    if (d2 >= ro * ro) continue;
    if (d2 >= 1.0) { s.alb = uOutline; s.mat = 0; s.n = vec3(0, 0, 1); s.h = A.w - A.z; s.lamp = 0; s.kind = 5; s.emit = vec3(0.0); continue; }
    vec3 n = vec3(d, sqrt(1.0 - d2));
    vec2 q = d * 2.6 + float(i) * 5.3;
    float rock = vnoise(q) * 0.6 + vnoise(q * 2.3) * 0.4;
    s.alb = rock > 0.58 ? vec3(0.36, 0.32, 0.34) : rock > 0.42 ? vec3(0.6, 0.55, 0.52) : vec3(0.74, 0.69, 0.64);
    s.n = normalize(n + vec3(vnoise(q * 1.7) - 0.5, vnoise(q * 1.7 + 11.0) - 0.5, 0.0) * 0.5);
    s.mat = 5; s.h = A.w + A.z * n.z; s.lamp = 0; s.ao = 1.0; s.kind = 5;
    s.emit = vec3(1.0, 0.85, 0.6) * uAstLit[i >> 2][i & 3] * 0.9;
  }

  for (int i = 0; i < uNB; i++) {
    if (ballUp(i) > 0.5) continue;
    vec4 b = uBall[i];
    vec2 d = (tp - b.xy) / b.z;
    float d2 = dot(d, d);
    if (d2 >= 1.0) continue;
    if (d2 > 0.7 && b.z > 3.0) { s.kind = 3; s.alb = uOutline; s.h = b.w; continue; }
    s.kind = 1;
    s.idx = i;
    s.n = vec3(d, sqrt(1.0 - d2));
    s.h = b.w + b.z * s.n.z;
    s.ao = 1.0;
  }
  return s;
}

float att(float d, float rad) {
  float a = 1.0 / (1.0 + d * d / (rad * rad));
  float w = clamp(1.0 - d / (rad * 4.5), 0.0, 1.0);
  return a * w * w;
}

vec3 sampleLit(vec2 tp) {
  return texture(uPrev, vec2(tp.x, tp.y - uCamY + uHud) / uRes).rgb;
}

// What a mirror surface at P facing N sees: the lit board nearby, a dark room above,
// a big soft window of light towards the back of the machine, and glints of each lamp.
vec3 reflection(vec3 P, vec3 N, int skipBall, float ballR, vec2 ballC, float skyK) {
  vec3 R = reflect(-V, N);
  float t = P.z / max(-R.z, 0.15);
  vec2 hit = P.xy + R.xy * t;
  if (skipBall >= 0) {
    vec2 aw = hit - ballC;
    float la = length(aw);
    if (la < ballR + 1.5) hit = ballC + (la > 0.001 ? aw / la : vec2(0.0, 1.0)) * (ballR + 1.5);
  }
  vec3 floorC = sampleLit(hit);
  vec2 farP = P.xy + normalize(R.xy + vec2(1e-4)) * (10.0 + 34.0 * (1.0 - R.z));
  vec3 farC = sampleLit(farP) * 0.6;
  vec3 ceil = uCeiling * skyK * (0.5 + 0.5 * R.z) * stageAmb(P.y);
  float up = smoothstep(-0.1, 0.4, R.z);
  vec3 env = mix(floorC, mix(farC, ceil, smoothstep(0.3, 0.85, R.z)), up);
  float win = pow(max(dot(R, normalize(vec3(-0.3, -0.85, 0.45))), 0.0), 7.0);
  env += uWindow * win * (0.25 + 0.75 * uGI) * stageKey(P.y);
  for (int i = 0; i < uNL; i++) {
    vec4 lp = uL[i * 2];
    vec4 lc = uL[i * 2 + 1];
    vec3 L = lp.xyz - P;
    float d = length(L);
    float g = pow(max(dot(R, L / d), 0.0), 26.0);
    env += lc.rgb * g * att(d, lp.w) * 7.0;
  }
  return env;
}

uniform float uBallGlow; // how much the ball lights up by itself (more just after a hit)
vec3 ballGlow(int i, vec2 tp) {
  vec4 b = uBall[i];
  vec2 d = (tp - b.xy) / b.z;
  float nz = sqrt(max(0.0, 1.0 - dot(d, d)));
  return vec3(0.85, 0.9, 1.0) * uBallGlow * (0.45 + 0.55 * nz);
}

vec3 shadeBall(int i, vec2 tp) {
  vec4 b = uBall[i];
  vec2 d = (tp - b.xy) / b.z;
  vec3 n = vec3(d, sqrt(max(0.0, 1.0 - dot(d, d))));
  vec3 P = vec3(tp, b.w + b.z * n.z);
  vec3 env = reflection(P, n, i, b.z, b.xy, 2.4);
  float fres = 0.62 + 0.38 * pow(1.0 - n.z, 2.0);
  vec3 col = env * fres * vec3(0.93, 0.95, 1.0);
  float rim = smoothstep(0.72, 1.0, 1.0 - n.z);
  return col * (1.0 - rim * 0.55);
}

// Light one surface. board = it is the playfield layer (baked shadows apply).
vec3 shade(Surf s, vec2 tp, float dith, bool board) {
  if (s.kind == 1) return shadeBall(s.idx, tp) + ballGlow(s.idx, tp);
  if (s.kind == 3) return uOutline;
  vec3 P = vec3(tp, s.h);
  float diffK = 1.0, specK = 0.25, shin = 50.0, metal = 0.0, emitK = 0.0, envK = 0.0;
  if (s.mat == 1) { diffK = 0.35; specK = 1.4; shin = 70.0; metal = 0.85; envK = 0.75; }
  else if (s.mat == 2) { diffK = 0.85; specK = 0.55; shin = 40.0; emitK = 1.3; envK = 0.08; }
  else if (s.mat == 3) { diffK = 0.85; specK = 0.12; shin = 10.0; }
  else if (s.mat == 4) { diffK = 0.5; specK = 0.8; shin = 60.0; emitK = 2.0; }
  else if (s.mat == 5) { diffK = 0.9; specK = 0.6; shin = 45.0; emitK = 0.75; envK = 0.06; }
  else if (s.mat == 6) { diffK = 0.6; specK = 0.2; shin = 20.0; }
  else if (s.mat == 7) { diffK = 0.0; specK = 0.0; emitK = 1.0; }
  else if (s.mat == 8) { diffK = 0.35; specK = 1.8; shin = 90.0; envK = 0.45; }

  // Up in the stage the ambient is cool moonlight, not the board's warm fill.
  vec3 amb = uAmbient * uGI * (0.55 + 0.45 * s.n.z) * s.ao * stageAmb(tp.y) * mix(uStageTint, vec3(1.0), seep(tp.y));
  for (int i = 0; i < uNB; i++) {
    vec4 b = uBall[i];
    if (abs(b.w - b.z - s.h) > 4.0) continue; // only balls resting on this surface
    amb *= mix(0.3, 1.0, smoothstep(b.z * 0.5, b.z * 1.7, distance(tp, b.xy)));
  }
  vec3 Ld = amb;
  vec3 spec = vec3(0.0);

  float sm[16];
  bool baked = board && s.kind == 0;
  for (int k = 0; k < 4; k++) {
    vec4 v = baked ? texelFetch(uShadow, ivec3(gpos(tp), k), 0) : vec4(1.0);
    sm[k * 4] = v.r; sm[k * 4 + 1] = v.g; sm[k * 4 + 2] = v.b; sm[k * 4 + 3] = v.a;
  }

  // Overhead key light.
  {
    float ndl = dot(s.n, uKeyDir);
    if (ndl > 0.0) {
      float sh = sm[0] * flipShadow(P, P + uKeyDir * 60.0);
      sh *= 1.0 - ballOcc(P, P + uKeyDir * 60.0, -1) * 0.9;
      float sp = pow(max(dot(s.n, normalize(uKeyDir + V)), 0.0), shin) * specK * sh;
      Ld += uKeyCol * uGI * ndl * sh * stageKey(tp.y);
      spec += uKeyCol * uGI * sp * stageKey(tp.y);
    }
  }

  for (int i = 0; i < uNL; i++) {
    vec4 lp = uL[i * 2];
    vec4 lc = uL[i * 2 + 1];
    if (lc.r + lc.g + lc.b < 0.002) continue;
    vec3 L = lp.xyz - P;
    float d = length(L);
    if (d > lp.w * 4.5) continue;
    vec3 l = L / d;
    float ndl = dot(s.n, l);
    if (ndl <= 0.0) continue;
    float a = att(d, lp.w);
    float sh = 1.0;
    int slot = int(lc.a + 0.5);
    if (slot == 99) sh = (board && s.kind == 0 ? marchStatic(P + s.n * 0.4, lp.xyz) : 1.0) * flipShadow(P, lp.xyz);
    else if (slot > 0) sh = sm[slot] * flipShadow(P, lp.xyz);
    sh *= 1.0 - ballOcc(P, lp.xyz, -1) * 0.93;
    float sp = pow(max(dot(s.n, normalize(l + V)), 0.0), shin) * specK * a * sh;
    Ld += lc.rgb * a * ndl * sh;
    spec += lc.rgb * sp;
  }
  // All diffuse light is summed first and cut into steps once, so the bands follow the
  // combined light like a pixel artist's shading, not one ring set per lamp.
  if (uSteps > 0.5) Ld = floor(Ld * uSteps + 0.5 + (dith - 0.5) * uStepDither) / uSteps;
  vec3 col = s.alb * Ld * diffK + mix(vec3(1.0), s.alb, metal) * spec;
  if (envK > 0.0) col += reflection(P, s.n, -1, 0.0, vec2(0.0), 1.0) * s.alb * envK;

  if (s.lamp > 0 && s.lamp < 64) col += s.alb * lampLevel(s.lamp) * emitK;
  else if (s.lamp == 255) {
    // Stars: some fade slowly in and out, some flicker, the rest glint gently.
    float ph = hash12(tp) * 6.283, kindR = hash12(tp + 3.7), sp = hash12(tp + 7.0);
    if (kindR < 0.4) {
      float f = smoothstep(-0.55, 0.75, sin(uTime * (0.35 + sp * 0.7) + ph));
      col = col * (0.08 + 0.92 * f) + s.alb * f * 0.9;
    } else if (kindR < 0.6) {
      float fl = hash12(vec2(floor(uTime * (7.0 + sp * 6.0)), ph));
      col = col * (fl < 0.3 ? 0.25 : 1.0) + s.alb * (fl > 0.8 ? 1.3 : 0.5);
    } else {
      float tw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (1.2 + sp * 2.5) + ph), 3.0);
      col += s.alb * tw * 0.9;
    }
  } else if (s.lamp == 254) col += s.alb * 0.5;
  else if (s.lamp == 253) {
    // Walls: a soft glow, magenta on the left through violet to cyan on the right,
    // breathing slowly, fading out towards the dark top of the board.
    float u = clamp(tp.x / 240.0, 0.0, 1.0);
    vec3 wc = u < 0.5 ? mix(vec3(1.0, 0.32, 0.72), vec3(0.62, 0.42, 1.0), u * 2.0) : mix(vec3(0.62, 0.42, 1.0), vec3(0.3, 0.78, 1.0), u * 2.0 - 1.0);
    float breathe = 0.85 + 0.15 * sin(uTime * 0.9 + tp.y * 0.02);
    col += wc * 0.2 * breathe * smoothstep(70.0, 150.0, tp.y);
  }
  return col + s.emit;
}

void main() {
  vec2 px = gl_FragCoord.xy;
  if (px.y < uHud) { outCol = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 tp = vec2(px.x, px.y - uHud + uCamY);
  if (tp.y < uWorld.x || tp.y >= uWorld.y) { outCol = vec4(uCabinet * 0.4, 1.0); return; }
  float dith = bayer4(px);

  // 1. The playfield, with the black hole on it.
  Surf s = surface(tp);
  bool isBall = s.kind == 1 || s.kind == 3;
  float wr = uWell.w > 0.5 ? distance(tp, uWell.xy) : 1e9;
  vec3 col = (wr < uWellFx.x && !isBall) ? vec3(0.0) : shade(s, tp, dith, true);
  if (uWell.w > 0.5 && wr < uWellFx.y && !isBall) {
    vec2 d = tp - uWell.xy;
    float ang = atan(d.y, d.x);
    float h0 = uWellFx.x;
    float k = (wr - h0) / (uWellFx.y - h0);
    float spin = uTime * (2.4 / (0.35 + k));
    float swirl = vnoise(vec2(ang * 3.0 - spin, wr * 0.45)) * 0.7 + vnoise(vec2(ang * 7.0 - spin * 1.7, wr * 0.9)) * 0.5;
    float dop = 0.55 + 0.6 * cos(ang + 0.9);
    float dens = smoothstep(0.0, 0.15, k) * (1.0 - smoothstep(0.55, 1.0, k));
    float I = dens * swirl * dop * (1.0 + uWellFx.z * 2.0);
    vec3 hot = mix(vec3(1.0, 0.95, 0.8), uWellCol, smoothstep(0.0, 0.5, k));
    hot = mix(hot, uWellCol * vec3(0.7, 0.3, 0.4), smoothstep(0.5, 1.0, k));
    I = floor(I * 4.0 + dith) / 4.0;
    col = mix(col, hot * I * 1.6, clamp(I, 0.0, 0.85));
    float ring = 1.0 - smoothstep(0.0, 1.1, abs(wr - h0 - 0.6));
    col += vec3(1.0, 0.9, 0.75) * ring * (0.8 + uWellFx.z);
  }

  // 2. Ramps, wire rails and glass tubes above it (only where they're higher).
  vec4 g1 = tex(uGeo1, tp);
  vec3 c1 = vec3(0.0);
  float h1 = -1.0;
  // Retractable rails: only the part that is out shows, sinking into the board at a
  // glowing edge as it pulls back in towards its end.
  float sink = 1.0;
  vec4 x1 = tex(uAux1, tp);
  if (g1.a > 0.0) {
    int k = int(x1.r * 255.0 + 0.5) - 1;
    if (k >= 0) {
      float edge = x1.g - (1.0 - rampExt(k));
      if (edge < 0.0) g1.a = 0.0;
      else if (edge < 0.06) sink = edge / 0.06;
    }
  }
  if (g1.a > 0.0) {
    vec4 a1 = tex(uAlb1, tp);
    Surf t;
    t.alb = a1.rgb; t.mat = int(a1.a * 255.0 + 0.5); t.n = decodeN(g1.rg); t.h = g1.b * MAXH * sink;
    // Floating parts (the rocket) keep a lamp in the spare channel; ramps leave it at 255.
    int la = int(x1.a * 255.0 + 0.5);
    t.lamp = la > 0 && la < 64 ? la : 0; t.ao = 1.0; t.kind = 4; t.idx = 0; t.emit = vec3(0.0);
    // A plastic ramp's side rails glow softly, so the ramp reads in the dark.
    if (la == 250) t.emit = t.alb * 0.4;
    // A ramp's light strips: lit up to where the ball is, faint beyond.
    int rk = int(x1.r * 255.0 + 0.5) - 1;
    if (t.mat == 4 && rk >= 0) {
      float on = x1.g <= rampLit(rk) ? 1.0 : 0.0;
      t.emit = uRampLitCol * on * 1.5;
      t.alb = mix(t.alb, uRampLitCol, on * 0.6);
      t.mat = 2;
      // Unlit they're nearly invisible plastic; lit they glow solid.
      if (on > 0.5) g1.a = 0.95;
    }
    h1 = t.h;
    c1 = shade(t, tp, dith, false) * (0.45 + 0.55 * sink) + vec3(0.55, 0.8, 1.0) * (1.0 - sink) * 0.9;
    if (h1 > s.h) col = mix(col, c1, g1.a);
  }

  // 3. Balls riding the ramps: drawn where they're above the ramp layer.
  for (int i = 0; i < uNB; i++) {
    if (ballUp(i) < 0.5) continue;
    vec4 b = uBall[i];
    vec2 d = (tp - b.xy) / b.z;
    float d2 = dot(d, d);
    if (d2 >= 1.0) continue;
    float zp = b.w + b.z * sqrt(max(0.0, 1.0 - d2));
    vec3 cb = d2 > 0.7 ? uOutline : shadeBall(i, tp) + ballGlow(i, tp);
    if (g1.a > 0.0 && h1 > zp) cb = mix(cb, c1, g1.a);
    col = cb;
  }

  // The sunrise: a thin white-hot rim along the top arch, an atmosphere of gold, orange and
  // pink fading in from it, lit behind a ball going round the orbit (and all of it in a flare).
  if (uSun.x > 0.01 || uSun.z > 0.01) {
    vec2 q = tp - uArch.xy;
    float dd = length(q), depth = uArch.z - dd;
    if (depth > -3.0 && depth < 28.0 && q.y < 10.0) {
      float u = atan(q.y, q.x);
      if (u < 0.0) u += 6.2832;
      float along = u >= 3.1 ? smoothstep(uSun.y - 1.8, uSun.y, u) * step(u, uSun.y + 0.06) : 0.0;
      float lit = max(uSun.x * along, uSun.z) * smoothstep(10.0, -4.0, q.y);
      if (lit > 0.01) {
        float dq = max(depth, 0.0);
        vec3 sc = dq < 1.8 ? vec3(1.3, 1.25, 1.1) : dq < 5.0 ? vec3(1.2, 0.85, 0.35) : dq < 11.0 ? vec3(1.0, 0.42, 0.3) : vec3(0.65, 0.2, 0.55);
        float fall = depth < 0.0 ? 0.8 : exp(-dq / 8.5);
        float I = floor(lit * fall * 6.0 + dith) / 6.0;
        col += sc * I * 2.1;
      }
    }
  }

  // 4. Comet mode: the fire the ball leaves behind, under the ball itself. Each blob is
  // solid pixel fire, hottest in its middle: white, yellow, orange, then red as it cools.
  bool flamesHidden = g1.a > 0.5 && h1 > uCometTop + 1.0;
  if (uNFl > 0 && distance(tp, uCometBall.xy) > uCometBall.z - 0.2) {
    float heat = 0.0;
    for (int i = 0; i < uNFl; i++) {
      vec4 F = uFlame[i];
      float d = distance(tp, F.xy);
      if (d >= F.z * 1.3) continue;
      if (g1.a > 0.5 && h1 > uFlameZ[i >> 2][i & 3] + 2.0) continue;
      // Ragged, flickering edges, so it reads as fire rather than discs.
      float de = d / F.z + (vnoise(tp * 0.8 + vec2(uTime * 9.0, float(i) * 3.7)) - 0.5) * 0.7;
      if (de >= 1.0) continue;
      heat = max(heat, pow(F.w, 0.8) * (1.0 - 0.75 * max(de, 0.0)) + 0.06);
    }
    if (heat > 0.0) {
      float hq = floor(heat * 6.0 + dith * 0.7) / 6.0;
      vec3 fc = hq > 0.82 ? vec3(1.0, 0.98, 0.9) : hq > 0.62 ? vec3(1.0, 0.86, 0.38) : hq > 0.42 ? uTrailCol : hq > 0.22 ? vec3(0.9, 0.26, 0.12) : vec3(0.5, 0.1, 0.1);
      col = mix(col, fc * 1.45, hq > 0.22 ? 1.0 : 0.5);
    }
  }

  // Its aura: flames licking all round the ball, always on while it's a comet.
  if (uCometBall.w > 0.01 && !flamesHidden) {
    vec2 q = tp - uCometBall.xy;
    float d = length(q), R = uCometBall.z;
    if (d > R - 0.4 && d < R + 4.5) {
      float ang = atan(q.y, q.x);
      float lick = vnoise(vec2(ang * 2.6 + uTime * 3.1, uTime * 7.0)) * 0.7 + vnoise(vec2(ang * 5.3 - uTime * 4.7, uTime * 11.0)) * 0.5;
      float reach = 1.2 + 3.2 * lick;
      float f = 1.0 - (d - R) / reach;
      if (f > 0.0) {
        float I = floor(clamp(f, 0.0, 1.0) * 4.0 + dith) / 4.0 * min(1.0, uCometBall.w * 1.3);
        vec3 fc = mix(uTrailCol, vec3(1.0, 0.96, 0.85), smoothstep(0.55, 0.95, f));
        col = mix(col, fc * 1.5, I);
      }
    }
  }

  // 5. Comets: hot little heads with fading tails, flying above everything.
  for (int ci = 0; ci < uNComets; ci++) {
    vec4 cmt = uComets[ci];
    vec2 q = tp - cmt.xy;
    if (dot(q, q) > 260.0) continue;
    float head = 1.0 - smoothstep(1.2, 2.4, length(q));
    vec2 back = -normalize(cmt.zw);
    float along = dot(q, back);
    float perp = abs(q.x * back.y - q.y * back.x);
    float tail = along > 0.0 && along < 14.0 ? (1.0 - along / 14.0) * (1.0 - smoothstep(0.4, 0.4 + 1.6 * (1.0 - along / 14.0), perp)) : 0.0;
    float I = max(head, tail * 0.8);
    I = floor(I * 4.0 + dith) / 4.0;
    col = mix(col, uCometCol * (1.2 + head), clamp(I, 0.0, 1.0));
  }

  outCol = vec4(max(col, 0.0), 1.0);
}
`;

// Bakes static shadows for four lights into one layer of the G-buffer's size. A light is a
// point (w = 1) or a direction (w = 2), traced through both layers' heights.
export const BAKE_FRAG = COMMON + /* glsl */ `
uniform sampler2D uGeo;
uniform sampler2D uGeo1;
uniform sampler2D uAux1;
uniform vec2 uRes;
uniform vec4 uLp[4];
out vec4 outCol;
const float MAXH = 64.0;
float hS(vec2 p) {
  ivec2 i = ivec2(clamp(floor(p), vec2(0.0), uRes - 1.0));
  float h = texelFetch(uGeo, i, 0).b * MAXH;
  vec4 g1 = texelFetch(uGeo1, i, 0);
  // Rails that come and go aren't baked: they'd leave shadows behind when sunk in.
  if (g1.a > 0.4 && texelFetch(uAux1, i, 0).b < 0.5) h = max(h, g1.b * MAXH);
  return h;
}
float trace(vec3 P, vec3 d, float span, int steps) {
  float s = 1.0;
  for (int i = 1; i <= 24; i++) {
    if (i > steps) break;
    float f = float(i) / float(steps);
    vec3 q = P + d * f * span;
    float diff = hS(q.xy) - q.z;
    s = min(s, 1.0 - clamp(diff / (0.4 + f * span * length(d.xy) * 0.035), 0.0, 1.0));
    if (s <= 0.0) break;
  }
  return s;
}
void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 g = texelFetch(uGeo, ivec2(px), 0);
  vec3 n = vec3(g.rg * 2.0 - 1.0, 0.0);
  n.z = sqrt(max(0.05, 1.0 - dot(n.xy, n.xy)));
  vec3 P = vec3(px, g.b * MAXH) + n * 0.4;
  float o[4];
  for (int k = 0; k < 4; k++) {
    vec4 L = uLp[k];
    o[k] = 1.0;
    if (L.w > 1.5) {
      vec3 d = normalize(L.xyz);
      o[k] = trace(P, d / max(length(d.xy), 0.05), 44.0, 22);
    } else if (L.w > 0.5) {
      vec3 d = L.xyz - P;
      float len = length(d.xy);
      if (len > 0.5) o[k] = trace(P, d / len, min(len, 90.0), 24);
    }
  }
  outCol = vec4(o[0], o[1], o[2], o[3]);
}
`;

export const BRIGHT_FRAG = COMMON + /* glsl */ `
uniform sampler2D uSrc;
uniform float uThresh;
out vec4 outCol;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  vec3 c = texelFetch(uSrc, p, 0).rgb + texelFetch(uSrc, p + ivec2(1, 0), 0).rgb
         + texelFetch(uSrc, p + ivec2(0, 1), 0).rgb + texelFetch(uSrc, p + ivec2(1, 1), 0).rgb;
  c *= 0.25;
  outCol = vec4(max(c - uThresh, 0.0), 1.0);
}
`;

export const BLUR_FRAG = COMMON + /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uDir;
out vec4 outCol;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 sz = textureSize(uSrc, 0);
  float w[5] = float[5](0.2042, 0.1802, 0.1238, 0.0663, 0.0276);
  vec3 c = texelFetch(uSrc, p, 0).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    ivec2 o = ivec2(uDir * float(i));
    c += texelFetch(uSrc, clamp(p + o, ivec2(0), sz - 1), 0).rgb * w[i];
    c += texelFetch(uSrc, clamp(p - o, ivec2(0), sz - 1), 0).rgb * w[i];
  }
  outCol = vec4(c, 1.0);
}
`;

export const FINAL_FRAG = COMMON + /* glsl */ `
uniform sampler2D uLit;
uniform sampler2D uBloom;
uniform sampler2D uOverlay;
uniform vec2 uRes;
uniform float uBloomK;
uniform float uLevels;
uniform float uDither;
uniform float uBright;     // overall brightness (exposure): black stays black, lit parts rise
uniform float uBloomSteps; // glow cut into flat rings, like hand-drawn pixel glow (0 = smooth)
uniform float uSharp;      // pixel-edge contrast on the lit image (0 = none)
out vec4 outCol;
vec3 knee(vec3 c) {
  vec3 over = max(c - 0.8, 0.0);
  return min(c, 0.8) + 0.2 * (1.0 - exp(-over / 0.2));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(uLit, p, 0).rgb;
  if (uSharp > 0.0) {
    ivec2 hi = ivec2(uRes) - 1;
    vec3 n = texelFetch(uLit, clamp(p + ivec2(1, 0), ivec2(0), hi), 0).rgb
           + texelFetch(uLit, clamp(p - ivec2(1, 0), ivec2(0), hi), 0).rgb
           + texelFetch(uLit, clamp(p + ivec2(0, 1), ivec2(0), hi), 0).rgb
           + texelFetch(uLit, clamp(p - ivec2(0, 1), ivec2(0), hi), 0).rgb;
    c = max(c + uSharp * (c - n * 0.25), 0.0);
  }
  vec3 b = texture(uBloom, gl_FragCoord.xy / uRes).rgb * uBloomK;
  if (uBloomSteps > 0.5) {
    float l = max(b.r, max(b.g, b.b));
    b *= floor(l * uBloomSteps + 0.35) / uBloomSteps / max(l, 1e-4);
  }
  c = (c + b) * uBright;
  c = knee(c);
  float d = bayer4(gl_FragCoord.xy);
  c = floor(c * uLevels + 0.5 + (d - 0.5) * uDither) / uLevels;
  vec4 o = texelFetch(uOverlay, p, 0);
  outCol = vec4(mix(c, o.rgb, o.a), 1.0);
}
`;

export const PRESENT_FRAG = COMMON + /* glsl */ `
uniform sampler2D uFinal;
uniform vec2 uLow;
uniform vec2 uOffset;
uniform float uScale;
uniform float uCanvasH;
uniform vec3 uBg;
uniform float uZoom;      // camera zoom on the play area (the score bar stays as it is)
uniform float uHud;
out vec4 outCol;
void main() {
  vec2 fc = vec2(gl_FragCoord.x, uCanvasH - gl_FragCoord.y);
  vec2 lp = (fc - uOffset) / uScale;
  if (lp.x < 0.0 || lp.y < 0.0 || lp.x >= uLow.x || lp.y >= uLow.y) { outCol = vec4(uBg, 1.0); return; }
  float sc = uScale;
  if (lp.y >= uHud && uZoom != 1.0) {
    vec2 c = vec2(uLow.x * 0.5, (uHud + uLow.y) * 0.5);
    lp = c + (lp - c) / uZoom;
    lp.y = max(lp.y, uHud);
    sc *= uZoom;
  }
  // Sharp pixels at any scale: hard inside each pixel, a one-screen-pixel blend at its
  // edges, so a 2.7x scale doesn't leave some pixels wider than others.
  vec2 uv = (floor(lp) + 0.5 + clamp((fract(lp) - 0.5) * sc, -0.5, 0.5)) / uLow;
  outCol = vec4(texture(uFinal, uv).rgb, 1.0);
}
`;
