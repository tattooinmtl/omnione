// The face: Omi, a head made of light particles.
//
// Built on the particle-field face from Aurelia (github.com/tattooinmtl/aurelia),
// re-sculpted as a man and wired into OmniOne's emotion runtime. The head is
// a procedurally sampled cloud (omi/faceModel.js) that the GPU deforms, poses
// and colours every frame (omi/faceGL.js): expressions, blinks and gaze from
// the emotion engine, lip shapes from the voice (omi/mouthSync.js). Around it
// a 2D layer draws drifting dust, aurora ribbons — one streaming from the
// mouth while he talks — and a glowing cursor trail; the cursor also scatters
// the face particles, which settle back as it moves away.
//
// Public API, unchanged from the old wireframe face so callers need nothing new:
//   new FaceScene(canvas) · setParams(frame) · setVoice(level, samples?)
//   render(dt) · resize() · dispose()

import { BASE_YAW, MOUTH_ANCHOR, buildCloud, projectPoint } from './omi/faceModel.js';
import { createFaceRenderer } from './omi/faceGL.js';
import { MouthSync } from './omi/mouthSync.js';
import { EMOTION_COLORS } from './emotion/face.js';

// OmniOne cyan, and the background he floats on.
const BASE_HUE = 184;
const BG = { r: 3, g: 8, b: 13 };

const TRAIL_MAX = 400;
const SCATTER_SLOTS = 8;
const SCATTER_DECAY = 2.4;
const DENSITY_PER_PX2 = 0.28;

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const rand = (a, b) => a + Math.random() * (b - a);

function lerpHue(from, to, k) {
  const d = ((((to - from) % 360) + 540) % 360) - 180;
  return (from + d * k + 360) % 360;
}

function hexHue(hex) {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.08) return null; // near white or grey: no clear hue
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const EMOTION_HUES = Object.fromEntries(Object.entries(EMOTION_COLORS).map(([k, v]) => [k, hexHue(v)]));

/** Surface particles this device should draw, and the gain that keeps a thinner cloud as bright. */
function particleBudget(unit, dpr) {
  const area = Math.PI * 0.82 * 1.2 * unit * unit;
  const ideal = area * DENSITY_PER_PX2;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  let n = ideal;
  if (coarse) n *= 0.8;
  if (dpr > 1.5) n *= 0.8;
  if ((navigator.hardwareConcurrency || 4) <= 4) n *= 0.8;
  const budget = Math.round(Math.min(coarse ? 18000 : 40000, Math.max(5000, n)) / 500) * 500;
  return { budget, gain: Math.min(1.8, Math.max(1, Math.sqrt(ideal / budget))) };
}

export class FaceScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = createFaceRenderer(canvas);
    this.layer = document.createElement('canvas');
    this.ctx = this.layer.getContext('2d', { alpha: false });

    this.params = {
      smile: 0, smirk: 0, browRaise: 0, browFurrow: 0, browAsym: 0, eyeOpen: 0.65, squint: 0,
      gazeX: 0, gazeY: 0, headTilt: 0, headTurn: 0, headNod: 0, glow: 0.5, agitation: 0.2,
      hue: 0, glitch: 0, jawOpen: 0, dominant: 'calm',
    };
    this.mouth = new MouthSync();
    this.look = { hue: BASE_HUE, energy: 0.2 };
    this.time = 0;
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.cloud = null;
    this.budget = 0;
    this.gain = 1;
    this.field = [];
    this.trail = Array.from({ length: TRAIL_MAX }, () => ({ x: 0, y: 0, vx: 0, vy: 0, size: 0, life: 0, maxLife: 1, hue: 0, seed: 0 }));
    this.scatter = new Float32Array(SCATTER_SLOTS * 3);
    this.scatterSlot = 0;
    this.scatterClock = 0;
    this.scatterLast = { x: 0, y: 0 };
    this.pointer = { x: 0, y: 0, px: 0, py: 0, on: false, seen: false };
    this.emitCarry = 0;
    this.motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.reduced = !!this.motionQuery?.matches;
    this.lost = false;

    this.onPointer = (e) => this.#setPointer(e.clientX, e.clientY);
    this.onLeave = () => { this.pointer.on = false; };
    this.onMotionPref = () => { this.reduced = !!this.motionQuery?.matches; };
    this.onLost = (e) => { e.preventDefault(); this.lost = true; };
    this.onRestored = () => {
      try {
        this.renderer = createFaceRenderer(this.canvas);
        if (this.cloud) this.renderer.upload(this.cloud);
        this.lost = false;
      } catch { /* stays blank */ }
    };
    window.addEventListener('pointermove', this.onPointer, { passive: true });
    window.addEventListener('pointerdown', this.onPointer, { passive: true });
    window.addEventListener('blur', this.onLeave);
    document.addEventListener('pointerleave', this.onLeave);
    this.motionQuery?.addEventListener?.('change', this.onMotionPref);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);

    this.resize();
  }

  /* --- sizing ------------------------------------------------------------------------ */

  #frame() {
    const { w, h } = this;
    const unit = Math.min(h * 0.29, w * 0.42);
    const cx = w * 0.5;
    const low = h * 0.05 + 1.4 * unit;
    const high = h * 0.78 - 1.1 * unit;
    const cy = Math.min(Math.max(h * 0.44, low), Math.max(low, high));
    return { unit, cx, cy };
  }

  #ensureCloud() {
    const plan = particleBudget(this.#frame().unit, this.dpr);
    this.gain = plan.gain;
    if (this.cloud && Math.abs(plan.budget - this.budget) / this.budget < 0.2) return;
    this.budget = plan.budget;
    this.cloud = buildCloud(this.budget);
    this.renderer.upload(this.cloud);
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, this.canvas.clientWidth || 1);
    this.h = Math.max(1, this.canvas.clientHeight || 1);
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    // The 2D layer is soft (dust, ribbons): CSS resolution is plenty.
    this.layer.width = Math.floor(this.w);
    this.layer.height = Math.floor(this.h);
    this.ctx.fillStyle = `rgb(${BG.r}, ${BG.g}, ${BG.b})`;
    this.ctx.fillRect(0, 0, this.w, this.h);
    clearTimeout(this.resizeTimer);
    if (!this.cloud) this.#ensureCloud();
    else this.resizeTimer = setTimeout(() => this.#ensureCloud(), 250);
  }

  /* --- inputs --------------------------------------------------------------------------- */

  setParams(p) {
    Object.assign(this.params, p);
  }

  /* The agent's voice: level 0..1 and, when there is one, the waveform buffer. */
  setVoice(level, samples) {
    this.mouth.push(level, samples);
  }

  #setPointer(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    if (!inside) { this.pointer.on = false; return; }
    const pt = this.pointer;
    if (!pt.seen || !pt.on) {
      pt.px = x; pt.py = y;
      this.scatterLast.x = x; this.scatterLast.y = y;
      pt.seen = true;
    }
    pt.x = x; pt.y = y; pt.on = true;
  }

  /* --- the 2D layer: dust, ribbons, cursor trail ---------------------------------------- */

  #syncField() {
    const want = Math.max(40, Math.round((this.w * this.h) / 2600));
    while (this.field.length < want) this.field.push({ x: Math.random() * this.w, y: Math.random() * this.h, vx: 0, vy: 0, seed: Math.random() * 20 });
    if (this.field.length > want) this.field.length = want;
  }

  #spawnTrail(x, y, dirX, dirY, speed, hue) {
    let slot = this.trail.find((p) => p.life <= 0);
    if (!slot) slot = this.trail.reduce((a, b) => (b.life < a.life ? b : a));
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.random() * 7;
    const life = rand(0.45, 1.35);
    const kick = rand(8, 42);
    const spray = Math.random() * Math.PI * 2;
    slot.x = x + Math.cos(angle) * radius;
    slot.y = y + Math.sin(angle) * radius;
    slot.vx = dirX * speed * 0.22 + Math.cos(spray) * kick;
    slot.vy = dirY * speed * 0.22 + Math.sin(spray) * kick;
    slot.size = rand(1.1, 3.4);
    slot.life = life;
    slot.maxLife = life;
    slot.hue = (hue + rand(-14, 14) + 360) % 360;
    slot.seed = Math.random() * 20;
  }

  #stepTrail(dt) {
    const pt = this.pointer;
    if (this.reduced || !pt.on) {
      pt.px = pt.x; pt.py = pt.y; this.emitCarry = 0;
    } else {
      const dx = pt.x - pt.px;
      const dy = pt.y - pt.py;
      const dist = Math.hypot(dx, dy);
      const speed = dist / Math.max(dt, 1 / 240);
      this.emitCarry += dist < 2.2 ? 1.2 * dt : dist * 0.45;
      const count = Math.min(TRAIL_MAX, Math.floor(this.emitCarry));
      this.emitCarry -= count;
      const inv = dist > 1e-4 ? 1 / dist : 0;
      for (let i = 0; i < count; i++) {
        const u = count === 1 ? 1 : (i + Math.random()) / count;
        this.#spawnTrail(pt.px + dx * u, pt.py + dy * u, dx * inv, dy * inv, speed, this.look.hue + Math.sin(this.time) * 40);
      }
      pt.px = pt.x; pt.py = pt.y;
    }
    const damp = Math.pow(0.9, dt * 60);
    for (const p of this.trail) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { p.life = 0; continue; }
      const age = 1 - p.life / p.maxLife;
      p.vx += Math.sin(this.time * 1.7 + p.seed) * 18 * dt;
      p.vy += Math.cos(this.time * 1.3 + p.seed * 0.8) * 18 * dt + 6 * age * dt;
      p.vx *= damp; p.vy *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
  }

  #stepScatter(dt) {
    const decay = Math.exp(-dt * SCATTER_DECAY);
    for (let i = 0; i < SCATTER_SLOTS; i++) this.scatter[i * 3 + 2] *= decay;
    this.scatterClock += dt;
    const pt = this.pointer;
    if (this.reduced || !pt.on) return;
    const moved = Math.hypot(pt.x - this.scatterLast.x, pt.y - this.scatterLast.y);
    if (this.scatterClock < 0.03 || moved < 4) return;
    const speed = moved / this.scatterClock;
    this.scatterClock = 0;
    this.scatterLast.x = pt.x; this.scatterLast.y = pt.y;
    const i = this.scatterSlot;
    this.scatterSlot = (this.scatterSlot + 1) % SCATTER_SLOTS;
    this.scatter[i * 3] = pt.x * this.dpr;
    this.scatter[i * 3 + 1] = pt.y * this.dpr;
    this.scatter[i * 3 + 2] = Math.min(1, speed / 1400);
  }

  #drawRibbons(cx, cy, unit, hue, energy, talk, mouth) {
    const ctx = this.ctx;
    const t = this.reduced ? 0 : this.time;
    const ribbons = [
      { path: (u) => [mouth.x - u * unit * 2.6, mouth.y + u * unit * 0.35 + Math.sin(u * 5 + t * 1.3) * unit * 0.08 * u], hueA: hue - 40, hueB: hue + 10, alpha: 0.3 + talk * 1.2 + energy * 0.15, width: 0.5 },
      { path: (u) => [cx + unit * (0.55 + u * 2.2), cy - unit * 0.35 + Math.sin(u * 4 - t * 0.8) * unit * 0.16 + u * unit * 0.25], hueA: hue + 30, hueB: hue - 70, alpha: 0.5 + energy * 0.3, width: 1 },
      { path: (u) => [cx + unit * (0.45 + u * 2.3), cy + unit * 0.6 + Math.sin(u * 3.2 + t * 0.6) * unit * 0.2], hueA: hue - 60, hueB: hue + 40, alpha: 0.45 + energy * 0.25, width: 1.2 },
      { path: (u) => [cx - unit * (0.35 + u * 2.3), cy + unit * 1.05 + Math.sin(u * 3.7 + t * 0.7 + 1) * unit * 0.22 - u * unit * 0.35], hueA: hue - 80, hueB: hue - 20, alpha: 0.4 + energy * 0.2, width: 1.1 },
    ];
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const r of ribbons) {
      const [x0, y0] = r.path(0);
      const [x1, y1] = r.path(1);
      for (let strand = 0; strand < 3; strand++) {
        const off = (strand - 1) * unit * 0.025 * r.width;
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, `hsla(${r.hueA} 85% 62% / 0)`);
        grad.addColorStop(0.15, `hsla(${r.hueA} 85% 62% / ${0.05 * r.alpha})`);
        grad.addColorStop(0.6, `hsla(${(r.hueA + r.hueB) / 2} 85% 60% / ${0.04 * r.alpha})`);
        grad.addColorStop(1, `hsla(${r.hueB} 85% 58% / 0)`);
        ctx.beginPath();
        for (let k = 0; k <= 28; k++) {
          const u = k / 28;
          const [x, y] = r.path(u);
          const twist = Math.sin(u * 7 + t * 1.6 + strand * 2.1) * off;
          if (k === 0) ctx.moveTo(x, y + twist);
          else ctx.lineTo(x, y + twist);
        }
        ctx.strokeStyle = grad;
        ctx.lineWidth = unit * 0.07 * r.width * (strand === 1 ? 1 : 0.5);
        ctx.stroke();
        ctx.lineWidth = Math.max(0.6, unit * 0.004);
        ctx.globalAlpha = Math.min(1, 3.5 * r.alpha);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  #drawLayer(dt, frame, pose, energy, talk) {
    const ctx = this.ctx;
    const { w, h } = this;
    const hue = this.look.hue;
    // Fade the last frame instead of clearing it: dust and ribbons leave soft trails.
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(${BG.r}, ${BG.g}, ${BG.b}, 0.32)`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    this.#syncField();
    const wander = (8 + energy * 20) * (this.reduced ? 0.25 : 1);
    const damp = Math.pow(0.9, dt * 60);
    for (const p of this.field) {
      p.vx += Math.sin(p.y * 0.018 + this.time + p.seed) * wander * dt;
      p.vy += Math.cos(p.x * 0.018 - this.time + p.seed) * wander * dt;
      p.vx *= damp; p.vy *= damp;
      p.x += p.vx * dt * 60; p.y += p.vy * dt * 60;
      if (p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) {
        p.x = Math.random() * w; p.y = Math.random() * h; p.vx = 0; p.vy = 0;
      }
      ctx.fillStyle = `hsla(${hue + (p.seed % 30) - 15} 55% ${55 + energy * 20}% / ${0.1 + energy * 0.2})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.7 + (p.seed % 1) * 0.9 + energy * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }

    const mouth = projectPoint(MOUTH_ANCHOR[0], MOUTH_ANCHOR[1] + talk * 0.03, MOUTH_ANCHOR[2], pose, frame);
    this.#drawRibbons(frame.cx, frame.cy, frame.unit, hue, energy, talk, mouth);

    for (const p of this.trail) {
      if (p.life <= 0) continue;
      const t = Math.max(0, p.life / p.maxLife);
      const fade = t * t;
      const size = p.size * (0.7 + t * 0.5);
      ctx.fillStyle = `hsla(${p.hue} 62% 68% / ${0.16 * fade})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, size * 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `hsla(${p.hue} 70% 78% / ${0.78 * fade})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, size, 0, Math.PI * 2); ctx.fill();
    }
  }

  /* --- the frame ------------------------------------------------------------------------ */

  render(dt) {
    if (this.lost || !this.renderer) return;
    dt = Math.min(0.05, Math.max(0, dt || 0));
    this.time += dt;
    const p = this.params;

    // Colour: OmniOne cyan at rest, leaning toward the dominant emotion's colour.
    const emoHue = EMOTION_HUES[p.dominant];
    const pull = emoHue == null || p.dominant === 'calm' || p.dominant === 'neutral' ? 0 : 0.7;
    const targetHue = emoHue == null ? BASE_HUE : lerpHue(BASE_HUE, emoHue, pull);
    this.look.hue = lerpHue(this.look.hue, targetHue, 1 - Math.exp(-dt * 2));

    const m = this.mouth.update(dt);
    const speaking = m.active > 0.05;
    const energyTarget = clamp(p.agitation * 0.9 + (p.glow - 0.35) * 0.5 + m.open * 0.15);
    this.look.energy += (energyTarget - this.look.energy) * (1 - Math.exp(-dt * 3));
    const energy = this.look.energy;

    const fr = this.#frame();
    const pt = this.pointer;
    const lookX = pt.on ? clamp((pt.x - fr.cx) / (fr.unit * 2.2), -1, 1) : 0;
    const lookY = pt.on ? clamp((pt.y - fr.cy) / (fr.unit * 2.2), -1, 1) : 0;
    const breathe = this.reduced ? 0 : Math.sin(this.time * 0.85);
    const sway = this.reduced ? 0 : Math.sin(this.time * 0.23);
    const pose = {
      yaw: BASE_YAW + p.headTurn * 0.5 - lookX * 0.22 + sway * 0.04,
      pitch: p.headNod * 0.28 - lookY * 0.12 + breathe * 0.012,
      roll: 0.04 + p.headTilt * 0.22 + (this.reduced ? 0 : Math.sin(this.time * 0.17) * 0.015),
    };
    const frame = { cx: fr.cx, cy: fr.cy + breathe * fr.unit * 0.006, unit: fr.unit * (1 + breathe * 0.004) };

    // Mouth: the voice drives it while he speaks; otherwise the expression (surprise, fear) does.
    const exprJaw = clamp(p.jawOpen) * 0.6 * (1 - m.active);
    const mouthOpen = clamp(Math.max(m.open, exprJaw));

    this.#stepTrail(dt);
    this.#stepScatter(dt);
    this.#drawLayer(dt, frame, pose, energy, m.open);

    const dpr = this.dpr;
    this.renderer.draw({
      res: [this.canvas.width, this.canvas.height],
      center: [frame.cx * dpr, frame.cy * dpr],
      scale: frame.unit * dpr,
      dpr,
      time: this.time,
      motion: this.reduced ? 0 : 1,
      pose: [pose.yaw, pose.pitch, pose.roll],
      exprA: [clamp(p.smile, -1, 1), clamp(p.browRaise), clamp(p.browRaise * 0.4 - p.browFurrow, -1, 1), clamp(p.browAsym, -1, 1)],
      exprB: [
        Math.max(0.04, Math.min(1.5, p.eyeOpen * 1.55)),
        mouthOpen,
        clamp(p.gazeX + lookX * 0.8, -1, 1),
        clamp(-p.gazeY + lookY * 0.6, -1, 1),
      ],
      exprC: [clamp(p.smirk, -1, 1), speaking ? m.wide : 0, speaking ? m.round : 0, clamp(p.glitch)],
      look: [this.look.hue, 1.2, (0.78 + energy * 0.35) * (0.7 + p.glow * 0.6) * this.gain, energy],
      trail: this.scatter,
    }, this.layer);
  }

  dispose() {
    clearTimeout(this.resizeTimer);
    window.removeEventListener('pointermove', this.onPointer);
    window.removeEventListener('pointerdown', this.onPointer);
    window.removeEventListener('blur', this.onLeave);
    document.removeEventListener('pointerleave', this.onLeave);
    this.motionQuery?.removeEventListener?.('change', this.onMotionPref);
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.renderer?.dispose();
    this.renderer = null;
  }
}
