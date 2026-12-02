// Omi's head, as a field of particles.
//
// The technique comes from Aurelia (github.com/tattooinmtl/aurelia): the face
// is a heightfield z = height(x, y) in face units (x right, y down, z toward
// the viewer; eyes near y = -0.08, chin near y = 1.05, crown near y = -1.3).
// Particles are rejection-sampled on that surface with density following
// light, rim and curvature, so the form and shading read like a real face.
// Nothing is loaded from disk; every particle is generated here.
//
// Omi is sculpted male: a wider, squarer jaw and chin, a heavier brow ridge
// with thick flat brows, deeper-set eyes, a stronger nose, thinner lips,
// close-cropped hair with a slight recession at the temples, a short beard
// along the jaw, and a thicker neck.
//
// Each particle is 10 floats: position (3), normal (3), meta (4) where
// meta = [seed 0..1, kind, lum, extra]. The renderer (faceGL.js) deforms,
// poses and colours them on the GPU.

export const KIND = {
  Skin: 0,
  Lip: 1,
  Eye: 2,
  Dissolve: 3,
  Shard: 4,
  Star: 5,
  Glow: 6,
  Streak: 7,
  Line: 8,
  Neck: 9,
  Hair: 10,
  Brow: 11,
  Lash: 12,
  Teeth: 13,
  Beam: 14,
  Beard: 15,
};

export const STRIDE = 10;
export const EYE_X = 0.33;
export const EYE_Y = -0.08;
/** Pivot the head turns around, in face units. */
export const PIVOT = [0, 0.1, -0.25];
/** Default three-quarter turn (radians); positive turns him to his right. */
export const BASE_YAW = 0.3;

const MOUTH_Y = 0.645;
const MOUTH_W = 0.2;

function gauss(x, y, cx, cy, sx, sy) {
  const a = (x - cx) / sx;
  const b = (y - cy) / sy;
  return Math.exp(-a * a - b * b);
}

function smooth(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Half width of the head silhouette at height y. The high power keeps the jaw wide and square. */
export function halfWidth(y) {
  if (y < -1.3 || y > 1.06) return 0;
  if (y < -0.15) {
    const t = (y + 0.15) / 1.15;
    return 0.82 * Math.sqrt(Math.max(0, 1 - t * t));
  }
  const t = (y + 0.15) / 1.21;
  return 0.82 * Math.sqrt(Math.max(0, 1 - Math.pow(t, 3.2)));
}

function depth(y) {
  const t = (y - 0.05) / 1.47;
  return 0.64 * Math.sqrt(Math.max(0, 1 - t * t));
}

function lipBounds(x) {
  const u = x / MOUTH_W;
  const k = Math.max(0, 1 - u * u);
  const seam = MOUTH_Y - 0.006 * u * u;
  const top = MOUTH_Y - 0.045 * Math.pow(k, 0.6) + 0.008 * Math.exp(-((x / 0.03) ** 2));
  const bottom = MOUTH_Y + 0.064 * Math.pow(k, 0.7);
  return { seam, top, bottom };
}

/** Front surface height; NaN outside the head. */
export function height(x, y) {
  const W = halfWidth(y);
  if (W <= 0) return Number.NaN;
  const s = x / W;
  if (Math.abs(s) >= 1) return Number.NaN;
  const ax = Math.abs(x);
  let z = depth(y) * Math.sqrt(1 - s * s);
  // Heavy brow ridge and glabella, deep sockets, eyeballs, lid crease.
  z += 0.085 * gauss(ax, y, 0.27, -0.24, 0.28, 0.065);
  z += 0.03 * gauss(x, y, 0, -0.22, 0.12, 0.06);
  z -= 0.12 * gauss(ax, y, EYE_X, EYE_Y, 0.16, 0.1);
  z += 0.05 * gauss(ax, y, EYE_X, EYE_Y, 0.11, 0.055);
  z -= 0.012 * gauss(ax, y, EYE_X, -0.14, 0.12, 0.02);
  // Nose: a stronger bridge widening to the tip, tip, wings, nostril shadow.
  const along = Math.min(1, Math.max(0, (y + 0.1) / 0.45));
  const ridgeW = 0.05 + 0.065 * along;
  const ridge = Math.exp(-((x / ridgeW) ** 2)) * smooth(-0.18, 0, y) * (1 - smooth(0.3, 0.4, y)) * (0.6 + 0.4 * along);
  z += 0.23 * ridge;
  z += 0.11 * gauss(x, y, 0, 0.33, 0.075, 0.06);
  z += 0.06 * gauss(ax, y, 0.105, 0.36, 0.055, 0.04);
  z -= 0.03 * gauss(ax, y, 0.055, 0.42, 0.04, 0.02);
  z -= 0.04 * gauss(x, y, 0, 0.45, 0.09, 0.03);
  z -= 0.012 * gauss(x, y, 0, 0.52, 0.025, 0.05);
  // Thinner lips, seam, a broad square chin, labiomental fold.
  z += 0.04 * gauss(x, y, 0, 0.61, 0.19, 0.03);
  z += 0.055 * gauss(x, y, 0, 0.685, 0.17, 0.04);
  z -= 0.03 * gauss(x, y, 0, MOUTH_Y, 0.19, 0.012);
  z += 0.07 * gauss(x, y, 0, 0.93, 0.2, 0.08);
  z += 0.02 * gauss(ax, y, 0.13, 0.95, 0.07, 0.06);
  z -= 0.03 * gauss(x, y, 0, 0.8, 0.13, 0.03);
  // Cheekbones, cheek hollows, temples, and the jaw angle.
  z += 0.06 * gauss(ax, y, 0.46, 0.12, 0.18, 0.12);
  z -= 0.035 * gauss(ax, y, 0.5, 0.46, 0.15, 0.12);
  z -= 0.03 * gauss(ax, y, 0.62, -0.25, 0.1, 0.15);
  z += 0.03 * gauss(ax, y, 0.62, 0.72, 0.12, 0.15);
  return z;
}

const E = 0.004;
function surface(x, y) {
  const z = height(x, y);
  if (Number.isNaN(z)) return null;
  const zx1 = height(x + E, y);
  const zx0 = height(x - E, y);
  const zy1 = height(x, y + E);
  const zy0 = height(x, y - E);
  if ([zx1, zx0, zy1, zy0].some(Number.isNaN)) return null;
  const hx = (zx1 - zx0) / (2 * E);
  const hy = (zy1 - zy0) / (2 * E);
  const len = Math.hypot(hx, hy, 1);
  const lap = (zx1 + zx0 + zy1 + zy0 - 4 * z) / (E * E);
  return { z, nx: -hx / len, ny: -hy / len, nz: 1 / len, lap };
}

// Light in face space for the default pose (matches the shader's view light).
const LIGHT = (() => {
  const v = [-0.25, -0.48, 0.83];
  const l = Math.hypot(v[0], v[1], v[2]);
  return v.map((c) => c / l);
})();
const SIN_Y = Math.sin(BASE_YAW);
const COS_Y = Math.cos(BASE_YAW);

function eyeCoords(x, y) {
  const dx = Math.abs(x) - EYE_X;
  const ey = y - EYE_Y + 0.12 * dx;
  return { dx, ey };
}

function inEye(x, y) {
  const { dx, ey } = eyeCoords(x, y);
  const rx = 0.115;
  if (Math.abs(dx) >= rx) return false;
  const k = Math.pow(1 - (dx / rx) ** 2, 0.7);
  return ey < 0 ? -ey < 0.044 * k : ey < 0.03 * k;
}

/** Thick, nearly straight brows sitting low over the eyes. */
function browBand(x, y) {
  const ax = Math.abs(x);
  if (ax < 0.1 || ax > 0.53) return 0;
  const t = (ax - 0.1) / 0.43;
  const yb = -0.215 - 0.022 * Math.sin(Math.PI * (t * 0.8 + 0.15));
  const th = 0.042 * (1 - t * 0.4);
  const d = Math.abs(y - yb) / th;
  return d < 1 ? 1 - d * d : 0;
}

/** Short beard: sideburns, jaw, chin and moustache. 0 outside, up to 1 inside. */
function beardMask(x, y) {
  const W = halfWidth(y);
  if (W <= 0 || y > 1.06) return 0;
  const ax = Math.abs(x);
  const e = Math.min(1, ax / W);
  const top = 0.52 - 0.42 * e * e;
  if (y < top) return 0;
  if (ax < MOUTH_W + 0.015) {
    const lb = lipBounds(Math.min(ax, MOUTH_W - 1e-3));
    if (y > lb.top - 0.01 && y < lb.bottom + 0.008) return 0;
  }
  return smooth(top, top + 0.08, y) * (0.55 + 0.45 * smooth(0.5, 0.85, y));
}

function hairline(ax) {
  // Slight recession at the temples, lower at the sideburns.
  return -0.82 - 0.1 * Math.exp(-(((ax - 0.42) / 0.13) ** 2)) + 0.12 * (ax / 0.75) ** 2;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build the particle cloud. `budget` is the number of surface particles;
 * extras such as stars, shards and streaks scale with it.
 * Returns { data: Float32Array, points, lines } — points first, then line pairs.
 */
export function buildCloud(budget) {
  const rnd = mulberry(11);
  const out = [];
  const push = (x, y, z, nx, ny, nz, kind, lum, extra = 0) => {
    out.push(x, y, z, nx, ny, nz, rnd(), kind, lum, extra);
  };
  const q = budget / 16000;

  // --- Face surface: skin, lips, eyes, brows, beard, hair at the hairline. ---
  const faceTarget = Math.round(budget * 0.64);
  let placed = 0;
  let guard = 0;
  while (placed < faceTarget && guard++ < faceTarget * 40) {
    const x = -0.84 + rnd() * 1.68;
    const y = -1.32 + rnd() * 2.4;
    const s = surface(x, y);
    if (!s) continue;
    const ax = Math.abs(x);
    const W = halfWidth(y);
    const edge = ax / W;
    const lam = Math.max(0, s.nx * LIGHT[0] + s.ny * LIGHT[1] + s.nz * LIGHT[2]);
    const lit = Math.pow(lam, 1.25);
    const facing = s.nx * SIN_Y + s.nz * COS_Y;
    const rim = Math.pow(1 - Math.min(1, Math.max(0, facing)), 2.2);
    const curv = Math.min(1, Math.max(0, (Math.abs(s.lap) - 3) / 22));
    // Signed shape cue for shading: ridges catch light, hollows hold shadow.
    const shape = Math.max(-1, Math.min(1, -(s.lap + 2) / 18));
    const hl = hairline(ax);
    let kind = KIND.Skin;
    let accept;
    let lift = 0;
    if (y < hl || (edge > 0.9 && y < -0.05)) {
      kind = rnd() < 0.22 ? KIND.Dissolve : KIND.Hair;
      accept = 0.5 + 0.4 * rim;
      lift = rnd() * 0.035;
    } else if (inEye(x, y)) {
      kind = KIND.Eye;
      accept = 0.95;
    } else if (browBand(x, y) > 0) {
      kind = KIND.Brow;
      accept = 0.6 + 0.4 * browBand(x, y);
    } else {
      const lb = ax < MOUTH_W ? lipBounds(x) : null;
      const bm = beardMask(x, y);
      if (lb && y > lb.top && y < lb.bottom) {
        kind = KIND.Lip;
        const seamGap = Math.abs(y - lb.seam) < 0.007 ? 0.12 : 1;
        accept = (0.5 + 0.4 * lit) * seamGap;
      } else if (bm > 0 && rnd() < bm * 0.6) {
        kind = KIND.Beard;
        accept = 0.45 + 0.35 * lit + 0.3 * rim;
        lift = rnd() * 0.012;
      } else {
        accept = 0.3 + 0.5 * lit + 0.55 * rim + 0.8 * curv;
        accept *= 1 - 0.85 * gauss(ax, y, 0.065, 0.415, 0.03, 0.016); // nostrils
        if (edge > 0.94 && rnd() < 0.2) kind = KIND.Dissolve;
      }
    }
    if (rnd() > Math.min(1, accept)) continue;
    push(x, y, s.z + lift, s.nx, s.ny, s.nz, kind, lit, shape);
    placed++;
  }

  // --- Extra density for the features that carry the likeness. ---
  const fill = (target, x0, x1, y0, y1, kind, test, lift = 0.004) => {
    for (let i = 0, g = 0; i < target && g++ < target * 60;) {
      const x = x0 + rnd() * (x1 - x0);
      const y = y0 + rnd() * (y1 - y0);
      const w = test(x, y);
      if (w <= 0 || rnd() > w) continue;
      const s = surface(x, y);
      if (!s) continue;
      const lam = Math.max(0, s.nx * LIGHT[0] + s.ny * LIGHT[1] + s.nz * LIGHT[2]);
      push(x, y, s.z + lift, s.nx, s.ny, s.nz, kind, Math.pow(lam, 1.25), 0);
      i++;
    }
  };
  fill(Math.round(budget * 0.035), -MOUTH_W, MOUTH_W, 0.58, 0.72, KIND.Lip, (x, y) => {
    const lb = lipBounds(x);
    if (y <= lb.top || y >= lb.bottom) return 0;
    return Math.abs(y - lb.seam) < 0.007 ? 0.1 : 1;
  });
  fill(Math.round(budget * 0.03), -0.46, 0.46, -0.14, 0.0, KIND.Eye, (x, y) => (inEye(x, y) ? 1 : 0));
  fill(Math.round(budget * 0.045), -0.54, 0.54, -0.3, -0.15, KIND.Brow, (x, y) => browBand(x, y));
  fill(Math.round(budget * 0.07), -0.82, 0.82, 0.08, 1.06, KIND.Beard, (x, y) => beardMask(x, y), 0.01);

  // --- Upper lid line and a few short lashes (no flicks). ---
  const lashCount = Math.round(budget * 0.014);
  for (let i = 0; i < lashCount; i++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const u = rnd() * 2 - 1;
    const dx = u * 0.115;
    const k = Math.pow(1 - u * u, 0.7);
    const upper = rnd() < 0.8;
    const ey = upper ? -0.044 * k : 0.03 * k;
    const ax = EYE_X + dx;
    const y = EYE_Y + ey - 0.12 * dx;
    const x = side * ax;
    const s = surface(x, y);
    if (!s) continue;
    push(x, y, s.z + 0.012, s.nx, s.ny, s.nz, KIND.Lash, upper ? 0.85 : 0.35);
  }

  // --- Upper and lower teeth, only visible when the mouth opens. ---
  for (let i = 0; i < Math.round(200 * q) + 50; i++) {
    const lower = rnd() < 0.35;
    const x = (rnd() * 2 - 1) * (lower ? 0.1 : 0.12);
    const y = lower ? MOUTH_Y + 0.012 + rnd() * 0.014 : MOUTH_Y - 0.004 + rnd() * 0.018;
    const z = height(x, y);
    if (Number.isNaN(z)) continue;
    push(x, y, z - 0.014, 0, 0, 1, KIND.Teeth, lower ? 0.6 : 1, lower ? 1 : 0);
  }

  // --- Side and back of the head, seen past his left cheek: cropped hair above the ear. ---
  const backTarget = Math.round(budget * 0.17);
  for (let i = 0; i < backTarget; i++) {
    const right = rnd() < 0.82;
    const y = -1.28 + rnd() * (right ? 1.88 : 1.58);
    const W = Math.max(halfWidth(Math.min(y, 0.3)), y > 0.3 ? 0.66 - (y - 0.3) * 0.5 : 0);
    if (W <= 0) continue;
    const s = Math.pow(rnd(), 0.6);
    const puff = 1 + rnd() * 0.05;
    const x = s * W * (right ? 1 : -1) * puff;
    const db = depth(Math.min(y, 0.3)) * 1.1 * puff;
    const z = -db * Math.sqrt(1 - s * s);
    let nx = x / W / W;
    let nz = z / (db * db);
    const ny = (y + 0.15) * 0.4;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    nz /= len;
    const hair = y < 0.0;
    const kind = hair ? (rnd() < 0.25 ? KIND.Dissolve : KIND.Hair) : y < 0.5 && rnd() < 0.5 ? KIND.Beard : KIND.Neck;
    push(x, y, z, nx, ny / len, nz, kind, 0.5);
  }

  // --- A thicker neck with an Adam's apple, fading toward the shoulders. ---
  const NECK_R = 0.36;
  const neckTarget = Math.round(budget * 0.12);
  for (let i = 0, guardN = 0; i < neckTarget && guardN++ < neckTarget * 8;) {
    const y = 0.55 + rnd() * 1.4;
    const th = (rnd() * 2 - 1) * Math.PI * 0.55;
    const apple = 0.03 * Math.exp(-(((y - 1.2) / 0.05) ** 2) - ((th / 0.25) ** 2));
    const r = NECK_R + apple + Math.max(0, y - 1.55) * 0.55;
    const x = 0.03 + r * Math.sin(th);
    const z = -0.2 + r * Math.cos(th);
    const W = halfWidth(y);
    if (y < 1.06 && Math.abs(x) < W * 0.97) continue;
    const nx = Math.sin(th);
    const nz = Math.cos(th);
    const lam = Math.max(0, nx * LIGHT[0] + nz * LIGHT[2]);
    if (rnd() > 0.35 + 0.5 * lam + 0.4 * (1 - Math.abs(nz)) + apple * 12) continue;
    push(x, y, z, nx, 0, nz, y > 1.5 && rnd() < 0.35 ? KIND.Dissolve : KIND.Neck, lam);
    i++;
  }

  // --- Crystal shards drifting off the crown and the far edge. ---
  const shardCount = Math.round(170 * q) + 24;
  for (let i = 0; i < shardCount; i++) {
    const y = -1.3 + Math.pow(rnd(), 1.6) * 1.4;
    const W = halfWidth(y);
    if (W <= 0) continue;
    const top = y < -0.75;
    const x = W * (top ? rnd() * 1.05 : 0.8 + rnd() * 0.3) * (rnd() < 0.85 ? 1 : -1);
    push(x, y, (top ? 0.1 : -0.25) + (rnd() - 0.5) * 0.3, 0, 0, 1, KIND.Shard, rnd());
  }

  // --- Eye glow (core + bloom per eye) and light streaks. ---
  const eyeZ = height(EYE_X, EYE_Y) + 0.03;
  for (const side of [-1, 1]) {
    push(side * EYE_X, EYE_Y, eyeZ, 0, 0, 1, KIND.Glow, 0);
    push(side * EYE_X, EYE_Y, eyeZ, 0, 0, 1, KIND.Glow, 1);
    const streaks = Math.round(220 * Math.min(1.2, q)) + 50;
    for (let i = 0; i < streaks; i++) push(side * EYE_X, EYE_Y, eyeZ, 0, 0, 1, KIND.Streak, rnd());
  }

  // --- Starfield, in screen fractions (z = brightness). ---
  const stars = Math.round(650 * Math.min(1.3, q)) + 120;
  for (let i = 0; i < stars; i++) push(rnd(), rnd(), 0.35 + rnd() * 0.65, 0, 0, 1, KIND.Star, 0);

  const points = out.length / STRIDE;

  // --- Filament lines on the cheek, jaw and neck (GL_LINES pairs). ---
  const linePts = [];
  const addPolyline = (pts) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const t = i / Math.max(1, pts.length - 2);
      const lum = Math.sin(Math.PI * t);
      for (const p of [pts[i], pts[i + 1]]) {
        const s = surface(p[0], p[1]);
        const n = s ? [s.nx, s.ny, s.nz] : [0.6, 0, 0.8];
        linePts.push(p[0], p[1], p[2], n[0], n[1], n[2], rnd(), KIND.Line, lum, 0);
      }
    }
  };
  const onFace = (x, y) => {
    const z = height(x, y);
    return Number.isNaN(z) ? null : [x, y, z + 0.006];
  };
  // Contours that follow the jaw and cheek at fixed fractions of the width.
  for (const frac of [0.97, 0.9, 0.78]) {
    for (const side of frac > 0.85 ? [1, -1] : [1]) {
      const pts = [];
      const phase = rnd() * 6;
      for (let y = -0.35; y <= 1.04; y += 0.03) {
        const W = halfWidth(y);
        const f = frac + Math.sin(y * 9 + phase) * 0.015;
        const p = onFace(side * W * Math.min(0.985, f), y);
        if (p) pts.push(p);
      }
      if (pts.length > 2) addPolyline(pts);
    }
  }
  // Wandering circuit veins with occasional branches, mostly on the far cheek.
  const walk = (x0, y0, steps, ang0, depthLeft) => {
    let x = x0;
    let y = y0;
    let ang = ang0;
    const pts = [];
    for (let i = 0; i < steps; i++) {
      const p = onFace(x, y);
      if (!p || inEye(x, y) || (Math.abs(x) < 0.16 && y > -0.2 && y < 0.5) || (Math.abs(x) < 0.25 && y > 0.55 && y < 0.78)) break;
      pts.push(p);
      ang += (rnd() - 0.5) * 0.7;
      x += Math.cos(ang) * 0.02;
      y += Math.sin(ang) * 0.02;
      if (depthLeft > 0 && rnd() < 0.07) walk(x, y, Math.floor(steps * 0.5), ang + (rnd() < 0.5 ? 0.9 : -0.9), depthLeft - 1);
    }
    if (pts.length > 2) addPolyline(pts);
  };
  const veins = Math.round(14 * Math.min(1.2, q)) + 6;
  for (let i = 0; i < veins; i++) {
    const y = -0.3 + rnd() * 1.2;
    const W = halfWidth(y);
    const x = W * (0.45 + rnd() * 0.5) * (rnd() < 0.85 ? 1 : -1);
    walk(x, y, 18 + Math.floor(rnd() * 22), Math.PI * (0.35 + rnd() * 0.5), 2);
  }
  // Neck strands.
  for (let i = 0; i < 10; i++) {
    const th = (rnd() * 1.2 - 0.25) * Math.PI * 0.5;
    const pts = [];
    let a = th;
    for (let y = 1.02; y < 1.8; y += 0.035) {
      a += (rnd() - 0.5) * 0.08;
      pts.push([0.03 + (NECK_R + 0.01) * Math.sin(a), y, -0.2 + (NECK_R + 0.01) * Math.cos(a)]);
    }
    for (let k = 0; k + 1 < pts.length; k++) {
      for (const p of [pts[k], pts[k + 1]]) {
        linePts.push(p[0], p[1], p[2], Math.sin(a), 0, Math.cos(a), rnd(), KIND.Line, Math.sin((Math.PI * k) / pts.length) * 0.8, 1);
      }
    }
  }

  // Eye beams: line pairs from the iris outward (the shader sweeps the far end).
  for (const side of [-1, 1]) {
    const beams = 20 + Math.round(10 * Math.min(1.5, q));
    for (let i = 0; i < beams; i++) {
      const seed = rnd();
      const lum = rnd();
      for (const end of [0, 1]) linePts.push(side * EYE_X, EYE_Y, eyeZ, 0, 0, 1, seed, KIND.Beam, lum, end);
    }
  }

  const data = new Float32Array(out.length + linePts.length);
  data.set(out, 0);
  data.set(linePts, out.length);
  return { data, points, lines: linePts.length / STRIDE };
}

/** Screen projection matching the shader (no expression deformation). */
export function projectPoint(x, y, z, pose, frame) {
  let qx = x - PIVOT[0];
  let qy = y - PIVOT[1];
  let qz = z - PIVOT[2];
  const cy = Math.cos(pose.yaw);
  const sy = Math.sin(pose.yaw);
  [qx, qz] = [qx * cy - qz * sy, qx * sy + qz * cy];
  const cp = Math.cos(pose.pitch);
  const sp = Math.sin(pose.pitch);
  [qy, qz] = [qy * cp - qz * sp, qy * sp + qz * cp];
  qx += PIVOT[0];
  qy += PIVOT[1];
  qz += PIVOT[2];
  const persp = 4 / (4 - qz);
  let sx = qx * persp;
  let syy = qy * persp;
  const cr = Math.cos(pose.roll);
  const sr = Math.sin(pose.roll);
  [sx, syy] = [sx * cr - syy * sr, sx * sr + syy * cr];
  return { x: frame.cx + sx * frame.unit, y: frame.cy + syy * frame.unit, z: qz };
}

export const MOUTH_ANCHOR = [0, 0.66, height(0, 0.66) + 0.02];
