// Synthesised sound. No samples: every sound is built from noise and oscillators,
// shaped by how hard the ball hit. The rolling rumble follows ball speed continuously.

import type { PhysEvent, World } from '../physics/world.ts';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private lastHit = 0;
  muted = false;

  // Browsers only allow audio after a user gesture.
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Rolling: looped noise through a low-pass, volume set every frame.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = 'lowpass';
    this.rollFilter.frequency.value = 300;
    this.rollFilter.Q.value = 0.7;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    src.connect(this.rollFilter).connect(this.rollGain).connect(this.master);
    src.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.02);
  }

  private burst(freq: number, q: number, gain: number, decay: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 1.5);
    src.stop(t + decay + 0.02);
  }

  private tone(f0: number, f1: number, gain: number, decay: number, type: OscillatorType = 'sine'): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + decay + 0.02);
  }

  handle(e: PhysEvent): void {
    if (!this.ctx || this.muted) return;
    switch (e.type) {
      case 'flipper':
        if (e.up) {
          this.burst(1800, 1.2, 0.35, 0.05);
          this.tone(140, 60, 0.45, 0.07);
        } else this.burst(1200, 1.5, 0.12, 0.035);
        break;
      case 'kick':
        if (e.kind === 'bumper') {
          this.tone(330, 120, 0.35, 0.12, 'square');
          this.burst(2500, 0.8, 0.3, 0.06);
        } else {
          this.burst(900, 0.9, 0.45, 0.08);
          this.tone(200, 90, 0.35, 0.08);
        }
        break;
      case 'hit': {
        const now = this.ctx.currentTime;
        if (now - this.lastHit < 0.015) return;
        this.lastHit = now;
        const v = Math.min(1, e.speed / 1500);
        if (e.mat === 'flipper' || e.mat === 'rubber') this.burst(700, 1, 0.08 + v * 0.35, 0.05, 'lowpass');
        else if (e.mat === 'target') {
          this.burst(1500, 2, 0.2 + v * 0.3, 0.05);
          this.tone(880, 860, 0.12, 0.1, 'triangle');
        } else this.burst(3200, 2.5, 0.05 + v * 0.3, 0.03);
        break;
      }
      case 'sensor':
        if (e.tag.startsWith('lane') || e.tag.startsWith('orbit')) this.tone(1200, 1500, 0.12, 0.09, 'triangle');
        break;
      case 'plunger':
        this.burst(500, 0.8, Math.min(0.6, e.speed / 2000), 0.12, 'lowpass');
        this.tone(90, 50, Math.min(0.4, e.speed / 2500), 0.1);
        break;
      case 'drain':
        this.tone(400, 90, 0.25, 0.5, 'triangle');
        break;
    }
  }

  // Once per frame: rolling rumble from the fastest ball on the playfield.
  update(w: World): void {
    if (!this.ctx || !this.rollGain || !this.rollFilter) return;
    let sp = 0;
    for (const b of w.balls) sp = Math.max(sp, Math.hypot(b.vx, b.vy));
    const v = Math.min(1, sp / 1800);
    const t = this.ctx.currentTime;
    this.rollGain.gain.setTargetAtTime(this.muted ? 0 : v * 0.35, t, 0.05);
    this.rollFilter.frequency.setTargetAtTime(160 + v * 900, t, 0.05);
  }
}
