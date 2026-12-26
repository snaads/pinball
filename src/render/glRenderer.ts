// The light engine. Renders the board at 240 x 500 with real lighting: every light is a
// point in 3D, shadows are traced through the board's height map, the chrome ball
// reflects the lit board, and glow spreads from anything bright. Then the result is cut
// down to 15-bit colour with an ordered dither and scaled up with hard pixel edges, so
// it stays pixel art.

import { BAKE_FRAG, BLUR_FRAG, BRIGHT_FRAG, FINAL_FRAG, LIGHT_FRAG, MAX_LIGHTS, PRESENT_FRAG, VERT } from './shaders.ts';
import { buildScene, domeRadius, HUD_ROWS } from './scene.ts';
import type { Scene } from './scene.ts';
import type { BoardArt, RGB } from './art.ts';
import { FB } from './framebuffer.ts';
import { drawDebug, drawHud } from './renderer.ts';
import { PLANET_KINDS } from './planets.ts';

const NEON_L: RGB = [0.3, 1.0, 0.5];
const NEON_R: RGB = [0.78, 0.38, 1.0];
import type { DrawOptions } from './renderer.ts';
import { BALL_R, flipperAngle } from '../physics/world.ts';
import type { World } from '../physics/world.ts';
import type { TableDef, ArcCollider } from '../physics/types.ts';
import type { Game } from '../game.ts';
import { cometPos } from '../game.ts';
import { C } from './palette.ts';

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

interface Prog {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

export class GLRenderer {
  readonly display: HTMLCanvasElement;
  scale = 1;
  offsetX = 0;
  offsetY = 0;
  seed: number;
  private readonly gl: WebGL2RenderingContext;
  private readonly table: TableDef;
  private readonly art: BoardArt;
  private readonly W: number;
  private readonly H: number;
  private readonly overlay: FB;
  private scene!: Scene;
  private readonly progs: Record<'light' | 'bake' | 'bright' | 'blur' | 'final' | 'present', Prog>;
  // Static shadows, baked per board: 4 layers x 4 channels = 16 light slots.
  private readonly shadowTex: WebGLTexture;
  private readonly shadowFbo: WebGLFramebuffer[] = [];
  private readonly slots = new Map<string, number>();
  private readonly texAlb: WebGLTexture;
  private readonly texGeo: WebGLTexture;
  private readonly texAux: WebGLTexture;
  private readonly texAlb1: WebGLTexture;
  private readonly texGeo1: WebGLTexture;
  private readonly texAux1: WebGLTexture;
  private readonly texOverlay: WebGLTexture;
  // The G-buffer covers the whole world (main board plus any upper stage); the screen
  // shows a 480-row window into it, starting at camY.
  private readonly GH: number;
  private readonly yMin: number;
  camY = 0;
  zoom = 1;
  private lastMsg: unknown = null;
  private lastBig: string | null = null;
  private bigAt = 0;
  private msgAt = 0;
  private readonly lit: [Target, Target];
  private readonly bloomA: Target;
  private readonly bloomB: Target;
  private readonly final: Target;
  private cur = 0;
  private readonly lights = new Float32Array(MAX_LIGHTS * 8);
  private readonly lamps = new Float32Array(64);
  private readonly lampLevel = new Map<string, number>();
  private readonly kickFlash = new Map<string, number>();
  private lastTime = 0;
  frameMs = 0;

  static create(display: HTMLCanvasElement, table: TableDef, art: BoardArt, seed: number): GLRenderer | null {
    const gl = display.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    try {
      return new GLRenderer(display, gl, table, art, seed);
    } catch (e) {
      console.warn('Light engine unavailable, falling back:', e);
      return null;
    }
  }

  private constructor(display: HTMLCanvasElement, gl: WebGL2RenderingContext, table: TableDef, art: BoardArt, seed: number) {
    this.display = display;
    this.gl = gl;
    this.table = table;
    this.art = art;
    this.seed = seed;
    this.W = table.width;
    this.H = table.height + HUD_ROWS;
    this.overlay = new FB(this.W, this.H);
    this.overlay.oy = HUD_ROWS;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    this.progs = {
      light: this.program(LIGHT_FRAG),
      bake: this.program(BAKE_FRAG),
      bright: this.program(BRIGHT_FRAG),
      blur: this.program(BLUR_FRAG),
      final: this.program(FINAL_FRAG),
      present: this.program(PRESENT_FRAG),
    };

    this.yMin = table.upper?.top ?? 0;
    this.GH = table.height - this.yMin;
    this.texAlb = this.texture(this.W, this.GH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.texGeo = this.texture(this.W, this.GH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.texAux = this.texture(this.W, this.GH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.texAlb1 = this.texture(this.W, this.GH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.texGeo1 = this.texture(this.W, this.GH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.texAux1 = this.texture(this.W, this.GH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.texOverlay = this.texture(this.W, this.H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);

    // Lit frames in half floats when the GPU can render to them, so glow has headroom.
    const hdr = !!gl.getExtension('EXT_color_buffer_float');
    const [ifmt, type] = hdr ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE];
    this.lit = [this.target(this.W, this.H, ifmt, type, gl.LINEAR), this.target(this.W, this.H, ifmt, type, gl.LINEAR)];
    const bw = this.W >> 1, bh = this.H >> 1;
    this.bloomA = this.target(bw, bh, ifmt, type, gl.LINEAR);
    this.bloomB = this.target(bw, bh, ifmt, type, gl.LINEAR);
    this.final = this.target(this.W, this.H, gl.RGBA8, gl.UNSIGNED_BYTE, gl.LINEAR);

    this.shadowTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.shadowTex);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, this.W, this.GH, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const pn of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, pn, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    for (let layer = 0; layer < 4; layer++) {
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.shadowTex, 0, layer);
      this.shadowFbo.push(fbo);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ------------------------------------------------------------ setup helpers

  private program(frag: string): Prog {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error');
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      p,
      u: (name) => {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p, name));
        return cache.get(name)!;
      },
    };
  }

  private texture(w: number, h: number, ifmt: number, fmt: number, type: number, filter: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(w: number, h: number, ifmt: number, type: number, filter: number): Target {
    const gl = this.gl;
    const tex = this.texture(w, h, ifmt, gl.RGBA, type, filter);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }

  private upload(t: WebGLTexture, data: Uint8Array, h = this.GH): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.W, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  // ------------------------------------------------------------ static layer

  buildStatic(_world?: World): void {
    const t0 = performance.now();
    this.scene = buildScene(this.table, this.art, this.seed);
    this.upload(this.texAlb, this.scene.alb);
    this.upload(this.texGeo, this.scene.geo);
    this.upload(this.texAux, this.scene.aux);
    this.upload(this.texAlb1, this.scene.alb1);
    this.upload(this.texGeo1, this.scene.geo1);
    this.upload(this.texAux1, this.scene.aux1);
    this.bakeShadows();
    console.info(`board built in ${Math.round(performance.now() - t0)} ms (seed ${this.seed})`);
  }

  // Slot 0 is the overhead key light; then every rig light that casts shadows, then the
  // black hole's light. None of them move, so their shadows are traced once, here.
  private bakeShadows(): void {
    const gl = this.gl;
    const data = new Float32Array(64);
    const k = this.art.key.dir;
    data.set([k[0], k[1], k[2], 2], 0);
    this.slots.clear();
    let n = 1;
    const add = (id: string, x: number, y: number, z: number) => {
      if (n >= 16) return;
      this.slots.set(id, n);
      data.set([x, y - this.yMin, z, 1], n * 4);
      n++;
    };
    for (const r of this.art.rig) if (r.shadow) add(r.id, r.x, r.y, r.z);
    const well = this.table.wells?.[0];
    if (well && this.art.well) add('well', well.x, well.y, 4);
    const B = this.progs.bake;
    gl.useProgram(B.p);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.bind(B, 'uGeo', 0, this.texGeo);
    this.bind(B, 'uGeo1', 1, this.texGeo1);
    this.bind(B, 'uAux1', 2, this.texAux1);
    gl.uniform2f(B.u('uRes'), this.W, this.GH);
    for (let layer = 0; layer < 4; layer++) {
      gl.uniform4fv(B.u('uLp'), data.subarray(layer * 16, layer * 16 + 16));
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo[layer]);
      gl.viewport(0, 0, this.W, this.GH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  reseed(seed: number): void {
    this.seed = seed;
    this.buildStatic();
  }

  // ------------------------------------------------------------ per frame

  draw(game: Game, opt: DrawOptions): void {
    // The board re-dressed its stage (a new destination): rebuild the board image.
    if (game.stageVersion !== this.stageVersion) {
      this.stageVersion = game.stageVersion;
      if (this.scene) this.buildStatic();
    }
    const t0 = performance.now();
    const w = game.world;
    const dt = Math.min(0.1, Math.max(0, w.time - this.lastTime));
    this.lastTime = w.time;
    this.updateLamps(game, dt);
    const nl = this.collectLights(game);
    this.camY = game.camY;
    this.zoom = game.camZoom;
    const cam = Math.round(this.camY);

    const o = this.overlay;
    o.clear(0);
    o.oy = HUD_ROWS - cam;
    if (opt.trail) {
      for (const b of w.balls) {
        for (let i = 0; i < b.trail.length; i += 2) o.pset(b.trail[i], b.trail[i + 1], i / b.trail.length > 0.5 ? C.accent : C.bumperCapDark);
      }
    }
    if (opt.debug) drawDebug(o, w);
    // Points popping up where something was hit, rising and fading.
    for (const p of game.popups) {
      if (Math.floor(p.age * 14) % 2 === 1 && p.age > 0.6) continue;
      o.text(p.text, p.x, p.y - 8 - p.age * 18, p.age < 0.15 ? C.text : C.accent, 1, 'center');
    }
    // Bits of burst planets and asteroids.
    for (const d of game.debris) {
      if (d.fire) {
        // Sparks burn white, then yellow, orange and red as they die.
        const c = d.life > 0.55 ? 0xffe8f8ff : d.life > 0.4 ? 0xff5ce0ff : d.life > 0.22 ? 0xff2a9cff : 0xff3a40e0;
        o.rect(Math.round(d.x), Math.round(d.y), d.life > 0.45 ? 2 : 1, d.life > 0.45 ? 2 : 1, c);
        continue;
      }
      const sz = d.life > 0.35 ? 2 : 1;
      o.rect(Math.round(d.x), Math.round(d.y), sz, sz, d.color);
    }
    // Messages animate in real time (they keep going while play is frozen).
    if (game.message !== this.lastMsg) {
      this.lastMsg = game.message;
      this.msgAt = performance.now();
    }
    if (game.bigText !== this.lastBig) {
      this.lastBig = game.bigText;
      this.bigAt = performance.now();
    }
    drawHud(o, game, opt, cam, (performance.now() - this.msgAt) / 1000, (performance.now() - this.bigAt) / 1000);
    this.upload(this.texOverlay, new Uint8Array(o.img.data.buffer), this.H);

    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // 1. Light the board.
    const prev = this.lit[this.cur];
    this.cur ^= 1;
    const lit = this.lit[this.cur];
    const L = this.progs.light;
    gl.useProgram(L.p);
    this.bind(L, 'uAlb', 0, this.texAlb);
    this.bind(L, 'uGeo', 1, this.texGeo);
    this.bind(L, 'uAux', 2, this.texAux);
    this.bind(L, 'uPrev', 3, prev.tex);
    this.bind(L, 'uAlb1', 5, this.texAlb1);
    this.bind(L, 'uGeo1', 6, this.texGeo1);
    this.bind(L, 'uAux1', 7, this.texAux1);
    const ext = new Float32Array(8).fill(1);
    w.ramps.forEach((r, i) => {
      if (i < 8 && r.def.retract) ext[i] = game.rampExt.get(r.def.id) ?? 0;
    });
    gl.uniform4fv(L.u('uRampExt'), ext);
    const rampLit = new Float32Array(8);
    w.ramps.forEach((r, i) => { if (i < 8) rampLit[i] = game.rampLit.get(r.def.id) ?? 0; });
    gl.uniform4fv(L.u('uRampLit'), rampLit);
    const litRamp = w.ramps.find((r) => r.def.lights);
    gl.uniform3fv(L.u('uRampLitCol'), litRamp ? this.art.lampColor[litRamp.def.lights!] ?? [0.4, 1, 0.6] : [0.4, 1, 0.6]);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.shadowTex);
    gl.uniform1i(L.u('uShadow'), 4);
    gl.uniform2f(L.u('uRes'), this.W, this.H);
    gl.uniform2f(L.u('uGRes'), this.W, this.GH);
    gl.uniform1f(L.u('uHud'), HUD_ROWS);
    gl.uniform1f(L.u('uCamY'), cam);
    gl.uniform1f(L.u('uGOff'), -this.yMin);
    gl.uniform2f(L.u('uWorld'), this.yMin, this.table.height);
    gl.uniform3fv(L.u('uCabinet'), unpack(this.art.colors.cabinet));
    gl.uniform1f(L.u('uTime'), w.time);
    gl.uniform1f(L.u('uGI'), game.gi);
    gl.uniform1f(L.u('uStageLit'), Math.max(game.stageAlive, game.stageBurst));
    gl.uniform3fv(L.u('uStageTint'), this.table.upper?.tint ?? [0.7, 0.85, 1.25]);
    gl.uniform1f(L.u('uSteps'), this.art.look.steps);
    gl.uniform1f(L.u('uStepDither'), this.art.look.stepDither);
    // The light settings scale where the light comes from.
    const lp = game.world.params;
    const sc = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
    gl.uniform3fv(L.u('uAmbient'), sc(this.art.ambient, lp.lightFill));
    gl.uniform3fv(L.u('uCeiling'), sc(this.art.ceiling, lp.lightFill));
    gl.uniform3fv(L.u('uWindow'), sc(this.art.window, lp.lightOverhead));
    const kd = this.art.key.dir, kl = Math.hypot(kd[0], kd[1], kd[2]);
    gl.uniform3f(L.u('uKeyDir'), kd[0] / kl, kd[1] / kl, kd[2] / kl);
    gl.uniform3fv(L.u('uKeyCol'), sc(this.art.key.color, lp.lightOverhead));
    gl.uniform4fv(L.u('uL'), this.lights);
    gl.uniform1i(L.u('uNL'), nl);
    gl.uniform4fv(L.u('uLamp'), this.lamps);

    const balls = new Float32Array(16);
    const up = new Float32Array(4);
    let nb = 0;
    const floor = this.table.upper?.floor ?? 0;
    for (const b of w.balls) {
      if (nb >= 4) break;
      let r = BALL_R;
      if (b.held) r = BALL_R * Math.max(0, 1 - (w.time - game.captureAt) / 0.45);
      if (r < 0.6) continue;
      // Centre height: on a ramp it rides the ramp; in the upper stage, its raised floor.
      const ground = b.layer > 0 ? b.z : b.y < 0 ? floor : 0;
      balls.set([b.x, b.y, r, ground + r], nb * 4);
      up[nb] = b.layer > 0 ? 1 : 0;
      nb++;
    }
    gl.uniform4fv(L.u('uBall'), balls);
    gl.uniform4fv(L.u('uBallUp'), up);
    gl.uniform1i(L.u('uNB'), nb);

    const flips = new Float32Array(16), dims = new Float32Array(16);
    w.flippers.forEach((f, i) => {
      if (i >= 4) return;
      flips.set([f.def.px, f.def.py, flipperAngle(w, f), f.def.py < 0 ? floor : 0], i * 4);
      dims.set([f.def.length, f.def.r1, f.def.r2, 0], i * 4);
    });
    gl.uniform4fv(L.u('uFlip'), flips);
    gl.uniform4fv(L.u('uFlipNeon'), this.flipNeon(w));
    gl.uniform1f(L.u('uBallGlow'), 0.12 + 0.55 * game.ballFlash);
    gl.uniform4fv(L.u('uFlipDim'), dims);
    gl.uniform1i(L.u('uNF'), Math.min(4, w.flippers.length));
    gl.uniform3fv(L.u('uFlipBody'), this.art.flipperBody);
    gl.uniform3fv(L.u('uFlipRubber'), this.art.flipperRubber);

    const posts = new Float32Array(16);
    let np = 0;
    const blinkOn = Math.floor(w.time * 6) % 2 === 0;
    for (const c of w.colliders) {
      // Pop-up posts (bumpers that come and go are live planets, drawn elsewhere).
      if (!c.toggle || c.kind !== 'circle' || c.orbit || c.mat === 'bumper' || np >= 4) continue;
      const ending = game.postUntil >= 0 && game.postUntil - w.time < 3;
      posts.set([c.x, c.y, c.r, c.off || (ending && !blinkOn) ? 0 : 1], np * 4);
      np++;
    }
    gl.uniform4fv(L.u('uPost'), posts);
    gl.uniform1i(L.u('uNP'), np);
    gl.uniform3fv(L.u('uPostRubber'), unpack(this.art.colors.rubber));

    const pl = w.table.plunger;
    gl.uniform4f(L.u('uPlunger'), pl.x0, pl.x1, pl.restY + w.plunger.pull, pl.restY + pl.maxPull + 8);

    const well = w.table.wells?.[0];
    gl.uniform4f(L.u('uWell'), well?.x ?? 0, well?.y ?? 0, 34, well ? 1 : 0);
    const charge = well ? (w.wellCharge.get(well.tag) ?? 0) : 0;
    // The more it's charged, the bigger and brighter its glow.
    gl.uniform4f(L.u('uWellFx'), 5.5, 17 + charge * 11, Math.max(game.wellFlare, charge * 1.1), 9 + charge * 3);
    gl.uniform3fv(L.u('uWellCol'), this.art.well?.color ?? [1, 0.5, 0.2]);
    gl.uniform3fv(L.u('uOutline'), unpack(this.art.colors.outline));
    // Comets in the sky.
    const cm = new Float32Array(24);
    let ncm = 0;
    for (const c of game.comets) {
      if (ncm >= 6) break;
      const p = cometPos(c, w.time);
      cm.set([p.x, p.y, p.dx, p.dy], ncm * 4);
      ncm++;
    }
    gl.uniform4fv(L.u('uComets'), cm);
    gl.uniform1i(L.u('uNComets'), ncm);
    gl.uniform3fv(L.u('uCometCol'), this.art.comet ?? [1.0, 0.86, 0.55]);
    // Comet mode: the fire the ball leaves behind.
    const fl = new Float32Array(160), flz = new Float32Array(40);
    let nfl = 0;
    for (const f of game.flames) {
      if (nfl >= 40) break;
      const k = 1 - f.age / f.life;
      fl.set([f.x, f.y, Math.max(0.6, f.size * (0.35 + 0.65 * k)), k], nfl * 4);
      flz[nfl] = f.z;
      nfl++;
    }
    gl.uniform4fv(L.u('uFlame'), fl);
    gl.uniform4fv(L.u('uFlameZ'), flz);
    gl.uniform1i(L.u('uNFl'), nfl);
    gl.uniform3fv(L.u('uTrailCol'), this.cometRGB(game));
    const arch = w.colliders.find((c): c is ArcCollider => c.kind === 'arc' && c.y > 0 && c.R > 100);
    if (arch) gl.uniform4f(L.u('uArch'), arch.x, arch.y, arch.R - arch.r, 0);
    gl.uniform4f(L.u('uSun'), arch ? game.sunrise.k : 0, game.sunrise.head, arch ? game.sunrise.flare : 0, 0);
    // Live planets on the bumper domes, each spinning at its own slow speed.
    const plan = new Float32Array(32), planFx = new Float32Array(32), planLive = new Float32Array(8), planLamp = new Float32Array(8);
    let npl = 0;
    for (const b of this.scene.bumpers) {
      const cap = game.caps.get(b.tag);
      const c = this.bumperCol.get(b.tag);
      if (!cap || !c || npl >= 8) continue;
      if (b.live) {
        const vis = cap.vis ?? 1;
        if (vis < 0.03) continue;
        planLive[npl] = vis;
        planLamp[npl] = this.scene.lampIndex.get(b.tag) ?? 0;
      }
      plan.set([c.x, c.y, domeRadius(c.r), w.time * (0.5 + 0.14 * (b.index % 4)) + b.index * 1.7], npl * 4);
      planFx.set([cap.kind, cap.wear, cap.pop, -0.35 + 0.25 * (b.index % 3)], npl * 4);
      npl++;
    }
    gl.uniform4fv(L.u('uPlan'), plan);
    gl.uniform4fv(L.u('uPlanFx'), planFx);
    gl.uniform1i(L.u('uNPl'), npl);
    gl.uniform4fv(L.u('uPlanLive'), planLive);
    gl.uniform4fv(L.u('uPlanLamp'), planLamp);
    // Floating asteroids: drawn live, hovering above the stage floor, lit when hit.
    const ast = new Float32Array(32), astLit = new Float32Array(8);
    let na = 0;
    for (const c of w.colliders) {
      if (c.kind !== 'circle' || !c.orbit || c.off || na >= 8) continue;
      const ground = c.y < 0 ? floor : 0;
      ast.set([c.x, c.y, c.r, ground + c.r + (c.orbit.z ?? 0)], na * 4);
      astLit[na] = this.kickFlash.get(c.tag ?? '') ?? 0;
      na++;
    }
    gl.uniform4fv(L.u('uAst'), ast);
    gl.uniform4fv(L.u('uAstLit'), astLit);
    gl.uniform1i(L.u('uNA'), na);
    // Parts that come and go: gates (tags ending in Door) glow, moon rocks are gold blocks.
    const segs = new Float32Array(48), segInfo = new Float32Array(48);
    let ns = 0;
    for (const c of w.colliders) {
      if (c.kind !== 'seg' || !c.toggle || c.off || ns >= 12) continue;
      const style = c.tag?.endsWith('Door') ? 0 : /^rock\d/.test(c.tag ?? '') ? 1 : -1;
      if (style < 0) continue;
      segs.set([c.ax, c.ay, c.bx, c.by], ns * 4);
      const ground = (c.ay + c.by) / 2 < 0 ? floor : 0;
      segInfo.set([style, ground, c.tag ? game.gateAlarm.get(c.tag) ?? 0 : 0, 0], ns * 4);
      ns++;
    }
    for (const g of game.glowSegs) {
      if (ns >= 12) break;
      segs.set([g.ax, g.ay, g.bx, g.by], ns * 4);
      segInfo.set([g.style, g.z ?? ((g.ay + g.by) / 2 < 0 ? floor : 0), g.k, g.w ?? 0], ns * 4);
      ns++;
    }
    gl.uniform4fv(L.u('uSeg'), segs);
    gl.uniform4fv(L.u('uSegInfo'), segInfo);
    gl.uniform1i(L.u('uNS'), ns);

    this.pass(lit);

    // 2. Glow: bright parts, half size, blurred both ways.
    const B = this.progs.bright;
    gl.useProgram(B.p);
    this.bind(B, 'uSrc', 0, lit.tex);
    gl.uniform1f(B.u('uThresh'), this.art.look.threshold);
    this.pass(this.bloomA);
    const Bl = this.progs.blur;
    gl.useProgram(Bl.p);
    this.bind(Bl, 'uSrc', 0, this.bloomA.tex);
    gl.uniform2f(Bl.u('uDir'), 1, 0);
    this.pass(this.bloomB);
    this.bind(Bl, 'uSrc', 0, this.bloomB.tex);
    gl.uniform2f(Bl.u('uDir'), 0, 1);
    this.pass(this.bloomA);

    // 3. Combine, cut to 15-bit colour with a dither, put the score layer on top.
    const F = this.progs.final;
    gl.useProgram(F.p);
    this.bind(F, 'uLit', 0, lit.tex);
    this.bind(F, 'uBloom', 1, this.bloomA.tex);
    this.bind(F, 'uOverlay', 2, this.texOverlay);
    gl.uniform2f(F.u('uRes'), this.W, this.H);
    gl.uniform1f(F.u('uBloomK'), this.art.look.bloom);
    gl.uniform1f(F.u('uLevels'), this.art.look.levels);
    gl.uniform1f(F.u('uDither'), this.art.look.dither);
    gl.uniform1f(F.u('uBright'), game.world.params.brightness);
    gl.uniform1f(F.u('uBloomSteps'), this.art.look.bloomSteps);
    gl.uniform1f(F.u('uSharp'), this.art.look.sharp);
    this.pass(this.final);
    this.frameMs = performance.now() - t0;
  }

  private bind(p: Prog, name: string, unit: number, tex: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u(name), unit);
  }

  private pass(t: Target): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private cometRGB(game: Game): RGB {
    return game.mult >= 3 ? [1.0, 0.42, 0.85] : [1.0, 0.62, 0.22];
  }

  private stageVersion = 0;
  // Neon round the flippers: green on the left, purple on the right.
  private flipNeon(w: { flippers: { def: { side: 'left' | 'right' } }[] }): Float32Array {
    const out = new Float32Array(16);
    w.flippers.forEach((f, i) => {
      if (i < 4) out.set([...(f.def.side === 'left' ? NEON_L : NEON_R), 1], i * 4);
    });
    return out;
  }
  private blinkPace = new Map<string, { rate: number; phase: number }>();
  private rimN = -1;
  // Bumper colliders by tag (live planets need their size).
  private get bumperCol(): Map<string, { x: number; y: number; r: number }> {
    if (!this._bumperCol) {
      this._bumperCol = new Map();
      for (const c of this.table.colliders) if (c.kind === 'circle' && c.mat === 'bumper' && c.tag) this._bumperCol.set(c.tag, c);
    }
    return this._bumperCol;
  }
  private _bumperCol: Map<string, { x: number; y: number; r: number }> | null = null;
  private rimCount(): number {
    if (this.rimN < 0) this.rimN = [...this.scene.lampIndex.keys()].filter((id) => id.startsWith('rim')).length;
    return this.rimN;
  }

  // Lamp brightness follows its state with a short fade, like a real bulb.
  private updateLamps(game: Game, dt: number): void {
    const w = game.world;
    for (const c of w.colliders) {
      if (c.kind !== 'circle' || !c.orbit || !c.tag) continue;
      const hit = (w.litUntil.get(c.tag) ?? -1) > w.time;
      // In the dark stage a hit glows on for a while.
      const fade = c.y < 0 ? 1.4 : 7;
      this.kickFlash.set(c.tag, hit ? 1 : (this.kickFlash.get(c.tag) ?? 0) * Math.exp(-dt * fade));
    }
    // Stage bumpers (in the dark): a hit flashes its bumper bright and fades slowly, and
    // wakes its neighbours a little.
    for (const b of this.scene.bumpers) {
      if (b.y >= 0 || (w.litUntil.get(b.tag) ?? -1) <= w.time) continue;
      for (const n of this.scene.bumpers) {
        if (n === b || n.y >= 0 || Math.hypot(n.x - b.x, n.y - b.y) > 80) continue;
        this.kickFlash.set(n.tag, Math.max(this.kickFlash.get(n.tag) ?? 0, 0.4));
      }
    }
    // Each blinking lamp keeps its own pace, so they never blink in step.
    const blinkOn = (id: string) => {
      let b = this.blinkPace.get(id);
      if (!b) {
        let h = 2166136261;
        for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
        const u = (h >>> 0) / 4294967296, v = ((h >>> 11) & 1023) / 1024;
        b = { rate: 4.5 + 4.5 * u, phase: v };
        this.blinkPace.set(id, b);
      }
      return Math.floor(w.time * b.rate + b.phase * 2) % 2 === 0;
    };
    this.lamps.fill(0);
    const k = Math.min(1, dt * 30);
    for (const [id, i] of this.scene.lampIndex) {
      let target: number;
      if (id.startsWith('moon')) {
        const hit = (w.litUntil.get(id) ?? -1) > w.time;
        const f = hit ? 1 : (this.kickFlash.get(id) ?? 0) * Math.exp(-dt * 1.1);
        this.kickFlash.set(id, f);
        target = Math.max(game.stageAlive * 0.35, game.stageBurst * 1.4) + f * 1.6;
        this.lampLevel.set(id, target);
        this.lamps[i] = target;
        continue;
      }
      if (id.startsWith('rim')) {
        // The stage's rim ring fills up as the stage wakes; hits flash the nearest lamps.
        const ins = this.scene.inserts.find((x) => x.id === id);
        const n = Number(id.slice(3)), N = this.rimCount();
        let near = 0;
        for (const b of this.scene.bumpers) {
          if (b.y >= 0 || !ins) continue;
          const d = Math.hypot(b.x - ins.x, b.y - ins.y);
          const f = this.kickFlash.get(b.tag) ?? 0;
          near = Math.max(near, f * f * Math.max(0, 1 - d / 30));
        }
        const on = game.stageAlive >= (n - 0.5) / N ? 0.55 : 0;
        // The jackpot: the whole ring chases round in a blaze.
        const burst = game.stageBurst > 0 ? game.stageBurst * (0.6 + 0.9 * (Math.floor(w.time * 14 - n * 0.5) % 2 === 0 ? 1 : 0.2)) : 0;
        target = Math.max(on, near * 1.3, burst);
        const lv = (this.lampLevel.get(id) ?? 0) + (target - (this.lampLevel.get(id) ?? 0)) * k;
        this.lampLevel.set(id, lv);
        this.lamps[i] = lv;
        continue;
      }
      if (id.startsWith('bumper') || id.startsWith('sling')) {
        const hit = (w.litUntil.get(id) ?? -1) > w.time;
        const f = hit ? 1 : (this.kickFlash.get(id) ?? 0) * Math.exp(-dt * 9);
        this.kickFlash.set(id, f);
        target = (id.startsWith('bumper') ? 0.3 * game.gi : 0.12 * game.gi) + f * 1.4;
        this.lampLevel.set(id, target);
        this.lamps[i] = target;
        continue;
      }
      const st = game.lamps.get(id) ?? 'off';
      target = st === 'on' || (st === 'blink' && blinkOn(id)) ? 1 : id.startsWith('target') ? 0.08 : 0;
      // Pulse: a slow, soft breathing instead of a blink.
      if (st === 'pulse') target = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(w.time * 4.2));
      // Guide lines are painted dim, so their lamps drive them extra bright.
      if (id.startsWith('guide')) target *= 2.2;
      const lv = (this.lampLevel.get(id) ?? 0) + (target - (this.lampLevel.get(id) ?? 0)) * k;
      this.lampLevel.set(id, lv);
      this.lamps[i] = lv;
    }
  }

  private collectLights(game: Game): number {
    const a = this.art;
    const L = this.lights;
    L.fill(0);
    let n = 0;
    const floor = this.table.upper?.floor ?? 0;
    // Only lights that can reach what's on screen.
    const top = game.camY - 20, bottom = game.camY + this.table.height + 20;
    const lampK = game.world.params.lightLamps, reachK = game.world.params.lightReach;
    const push = (x: number, y: number, z: number, rad: number, c: RGB, k: number, slot: number) => {
      k *= lampK;
      rad *= reachK;
      if (n >= MAX_LIGHTS || k <= 0.003) return;
      if (y + rad * 2 < top || y - rad * 2 > bottom) return;
      L.set([x, y, z, rad, c[0] * k, c[1] * k, c[2] * k, slot], n * 8);
      n++;
    };
    for (const r of a.rig) {
      let k = r.intensity;
      if (r.group === 'gi' || r.group === 'mover') k *= game.gi;
      else if (r.group === 'strip') k *= 0.5 + 0.5 * game.gi;
      else if (r.group === 'flasher') k *= game.flashers.get(r.id) ?? 0;
      if (r.orbit) continue;
      push(r.x, r.y, r.z, r.radius, r.color, k, this.slots.get(r.id) ?? 0);
    }
    // Comets light the board as they fly over it; the first two cast moving shadows.
    game.comets.forEach((c, i) => {
      const p = cometPos(c, game.world.time);
      push(p.x, p.y, 24, c.top ? 46 : 38, [1.0, 0.86, 0.55], (c.top ? 1.5 : 1.1) * game.gi, i < 2 ? 99 : 0);
    });
    const well = game.world.table.wells?.[0];
    if (well && a.well) {
      const t = game.world.time;
      const charge = game.world.wellCharge.get(well.tag) ?? 0;
      const k = a.well.intensity * (0.8 + 0.2 * Math.sin(t * 2.7)) * (1 + game.wellFlare * 2 + charge * 3.5);
      push(well.x, well.y, 4, 22 + charge * 26, a.well.color, k, this.slots.get('well') ?? 0);
    }
    for (const b of this.scene.bumpers) {
      const stage = b.y < 0;
      const cap = game.caps.get(b.tag);
      const wear = (1 - (cap?.wear ?? 0) * 0.6) * (b.live ? cap?.vis ?? 1 : 1);
      push(b.x, b.y, 18 + (stage ? floor : 0), stage ? 34 : 26, cap ? PLANET_KINDS[cap.kind].glow : b.glow, (this.lampLevel.get(b.tag) ?? 0) * (stage ? 2.2 : 1.6) * wear, 0);
    }
    for (const s of this.scene.slings) {
      push(s.x, s.y, 8, 24, a.slingGlow, (this.kickFlash.get(s.tag) ?? 0) * 2.4, 0);
    }
    // Lights the board's rules ask for (rocket engines, explosions, warnings).
    for (const x of game.extraLights) push(x.x, x.y, x.z, x.radius, x.color, x.intensity, 0);
    // The flippers' neon lights the board round them.
    for (const f of game.world.flippers) {
      const a = flipperAngle(game.world, f), l = f.def.length * 0.45;
      push(f.def.px + Math.cos(a) * l, f.def.py + Math.sin(a) * l, 3 + (f.def.py < 0 ? floor : 0), 42, f.def.side === 'left' ? NEON_L : NEON_R, 0.85, 0);
    }
    // The biggest background stars shimmer and cast a soft warm light (just atmosphere).
    {
      const t = game.world.time;
      this.scene.bigStars.slice(0, 12).forEach((st, i) => {
        const sh = 0.6 + 0.4 * Math.sin(t * (0.7 + (i % 5) * 0.23) + i * 1.9);
        push(st.x, st.y, 6, 20, [1.0, 0.9, 0.72], 0.16 * sh, 0);
      });
    }
    // A small lamp over the plunger, so its steel catches some light.
    push(225, 438, 16, 28, [0.85, 0.9, 1.0], 0.35, 0);
    // The ball gives off a little light of its own (less than the board's lamps).
    for (const b of game.world.balls) {
      if (!b.active) continue;
      const ground = b.layer > 0 ? b.z : b.y < 0 ? floor : 0;
      push(b.x, b.y, ground + b.r + 7, 30 + 16 * game.ballFlash, [0.85, 0.9, 1.0], 0.5 + 1.4 * game.ballFlash, 0);
    }
    // The fuel ramp's lit bars light the board under the ramp.
    for (const r of game.world.ramps) {
      const lit = game.rampLit.get(r.def.id) ?? 0;
      if (!r.def.lights || lit <= 0) continue;
      const c = this.art.lampColor[r.def.lights] ?? [0.4, 1, 0.6];
      const len = r.pts[r.pts.length - 1].s;
      for (const f of [0.22, 0.48, 0.74, 1]) {
        const sAt = Math.min(lit, 1) * len * f;
        const p = r.pts.reduce((best, q) => (Math.abs(q.s - sAt) < Math.abs(best.s - sAt) ? q : best));
        push(p.x, p.y, p.z + 2, 28, c, 0.75, 0);
      }
    }
    // The sunrise along the top arch lights the board below it.
    const sr = game.sunrise;
    const archC = game.world.colliders.find((c): c is ArcCollider => c.kind === 'arc' && c.y > 0 && c.R > 100);
    if (archC && (sr.k > 0.05 || sr.flare > 0.05)) {
      const angs = sr.flare > 0.05 ? [Math.PI * 1.2, Math.PI * 1.5, Math.PI * 1.8] : [sr.head - 0.25, sr.head - 0.9];
      for (const a of angs) {
        const rr = archC.R - 10;
        push(archC.x + Math.cos(a) * rr, archC.y + Math.sin(a) * rr, 12, 46, [1.0, 0.7, 0.4], 1.2 * Math.max(sr.k, sr.flare), 0);
      }
    }
    // The comet burns: a flickering light on the ball, and its tail lights up the board.
    const fb = game.world.balls.find((b) => b.active);
    if (fb && game.comet > 0.02) {
      const c = this.cometRGB(game);
      push(fb.x, fb.y, 10 + (fb.y < 0 ? floor : 0), 30, c, game.comet * (1.3 + 0.5 * Math.random()), 0);
    }
    // ...and the fire it leaves behind glows on the board too.
    if (game.flames.length > 8) {
      const c = this.cometRGB(game);
      const old = game.flames.reduce((a, f) => (f.age > a.age ? f : a));
      push(old.x, old.y, old.z + 2, 22, c, game.comet * 0.9, 0);
    }
    // Floating asteroids light up their surroundings when hit.
    for (const c of game.world.colliders) {
      if (c.kind !== 'circle' || !c.orbit || !c.tag) continue;
      const f = this.kickFlash.get(c.tag) ?? 0;
      if (f > 0.02) push(c.x, c.y, (c.y < 0 ? floor : 0) + c.r + 10, 24, [1.0, 0.85, 0.6], f * 1.8, 0);
    }
    for (const ins of this.scene.inserts) {
      push(ins.x, ins.y, 6 + (ins.y < 0 ? floor : 0), 13, ins.color, (this.lampLevel.get(ins.id) ?? 0) * 1.5, 0);
    }
    return n;
  }

  // ------------------------------------------------------------ to screen

  resize(cssW: number, cssH: number): void {
    const dpr = window.devicePixelRatio || 1;
    const dw = Math.floor(cssW * dpr);
    const dh = Math.floor(cssH * dpr);
    this.display.width = dw;
    this.display.height = dh;
    this.display.style.width = `${cssW}px`;
    this.display.style.height = `${cssH}px`;
    const fit = Math.min(dw / this.W, dh / this.H);
    const whole = Math.floor(fit);
    this.scale = whole >= 1 && whole / fit > 0.9 ? whole : fit;
    this.offsetX = Math.floor((dw - this.W * this.scale) / 2);
    this.offsetY = Math.floor((dh - this.H * this.scale) / 2);
  }

  present(shakeX = 0, shakeY = 0): void {
    const gl = this.gl;
    const P = this.progs.present;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.display.width, this.display.height);
    gl.useProgram(P.p);
    this.bind(P, 'uFinal', 0, this.final.tex);
    gl.uniform2f(P.u('uLow'), this.W, this.H);
    gl.uniform2f(P.u('uOffset'), this.offsetX + Math.round(shakeX) * this.scale, this.offsetY + Math.round(shakeY) * this.scale);
    gl.uniform1f(P.u('uScale'), this.scale);
    gl.uniform1f(P.u('uZoom'), this.zoom);
    gl.uniform1f(P.u('uHud'), HUD_ROWS);
    gl.uniform1f(P.u('uCanvasH'), this.display.height);
    gl.uniform3f(P.u('uBg'), 6 / 255, 7 / 255, 13 / 255);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  toTable(cssX: number, cssY: number): { x: number; y: number } {
    const dpr = window.devicePixelRatio || 1;
    const lx = (cssX * dpr - this.offsetX) / this.scale;
    const ly = (cssY * dpr - this.offsetY) / this.scale;
    const zoomed = ly >= HUD_ROWS && this.zoom !== 1;
    return {
      x: zoomed ? this.W / 2 + (lx - this.W / 2) / this.zoom : lx,
      y: this.unzoomY(ly) - HUD_ROWS + Math.round(this.camY),
    };
  }

  playRow(cssY: number): number {
    return (cssY * (window.devicePixelRatio || 1) - this.offsetY) / this.scale - HUD_ROWS;
  }

  // Screen-buffer row to frame row, undoing the camera zoom on the play area.
  private unzoomY(ly: number): number {
    if (ly < HUD_ROWS || this.zoom === 1) return ly;
    const c = (HUD_ROWS + this.H) / 2;
    return c + (ly - c) / this.zoom;
  }

  cssPerTablePx(): number {
    return this.scale / (window.devicePixelRatio || 1);
  }
}

function unpack(c: number): RGB {
  return [(c & 255) / 255, ((c >> 8) & 255) / 255, ((c >> 16) & 255) / 255];
}
