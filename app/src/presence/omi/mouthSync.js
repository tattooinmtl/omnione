// Mouth sync: turns the voice into jaw opening and a lip shape.
//
// Aurelia opened her mouth with plain loudness, which reads as a flapping
// jaw: it never closes between syllables and every sound has the same shape.
// Here, from the TTS waveform the voice already exposes:
//
//   * an envelope follower with a fast attack (~25 ms) and a short release
//     (~70 ms), behind a noise gate, so the lips meet between syllables and
//     on pauses instead of hovering half-open;
//   * a small jump on each onset, so plosives (b, p, d, t) pop open;
//   * a viseme estimate from the zero-crossing rate. Hissy, bright sounds
//     (s, sh, f, t, ee) cross zero often: the mouth goes wide, teeth show,
//     the jaw stays nearly shut. Dark vowels (oo, o, w) cross rarely: the
//     lips round and push forward. Loud open vowels (a, ah) drop the jaw.
//
// When there is no waveform (browser speech fallback), a viseme is picked
// per synthetic syllable so the mouth still changes shape.

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const MOUTH_TUNING = {
  gate: 0.035,        // levels below this are silence
  curve: 0.65,        // < 1 lifts quiet syllables so they still read
  attack: 0.025,      // seconds
  release: 0.07,      // seconds
  onsetBoost: 0.012,  // jaw pop per unit/s of envelope rise
  shapeTime: 0.05,    // seconds for lip shape to follow
  gain: 3.6,          // rms → level, when samples are present
};

export class MouthSync {
  constructor(tuning = {}) {
    this.k = { ...MOUTH_TUNING, ...tuning };
    this.level = 0;
    this.samples = null;
    this.env = 0;
    this.prevEnv = 0;
    this.open = 0;
    this.wide = 0;
    this.round = 0;
    this.active = 0;
    this.t = 0;
  }

  /* level 0..1 from the caller; samples = the time-domain buffer if any. */
  push(level, samples) {
    this.level = clamp(level || 0);
    this.samples = samples || null;
  }

  update(dt) {
    const k = this.k;
    this.t += dt;
    let lvl = this.level;
    let zcr = null;
    const s = this.samples;
    if (s && s.length > 1 && lvl > 0) {
      let sum = 0;
      let crossings = 0;
      let prev = s[0];
      for (let i = 0; i < s.length; i++) {
        const v = s[i];
        sum += v * v;
        if ((v >= 0) !== (prev >= 0)) crossings++;
        prev = v;
      }
      lvl = clamp(Math.sqrt(sum / s.length) * k.gain);
      zcr = crossings / s.length;
    }

    const gated = Math.max(0, (lvl - k.gate) / (1 - k.gate));
    const target = Math.pow(gated, k.curve);
    const tau = target > this.env ? k.attack : k.release;
    this.env += (target - this.env) * (1 - Math.exp(-dt / tau));
    const rise = Math.max(0, this.env - this.prevEnv) / Math.max(dt, 1e-3);
    this.prevEnv = this.env;
    let open = clamp(this.env * 1.05 + Math.min(0.15, rise * k.onsetBoost));

    let wideT = 0;
    let roundT = 0;
    if (zcr !== null) {
      const bright = smoothstep(0.07, 0.16, zcr);
      const dark = 1 - smoothstep(0.018, 0.034, zcr);
      wideT = bright * 0.9 + (1 - bright) * (1 - dark) * 0.2;
      roundT = (1 - bright) * dark * smoothstep(0.08, 0.35, this.env) * 0.9;
      open *= 1 - bright * 0.45;
    } else if (open > 0.02) {
      const r = hash(Math.floor(this.t * 7.5));
      wideT = r < 0.33 ? 0.7 : 0.1;
      roundT = r > 0.7 ? 0.7 : 0;
    }
    const e = 1 - Math.exp(-dt / k.shapeTime);
    this.wide += (wideT - this.wide) * e;
    this.round += (roundT - this.round) * e;
    // Fade the shapes away once speech has stopped.
    this.active += ((lvl > k.gate ? 1 : 0) - this.active) * (1 - Math.exp(-dt / (lvl > k.gate ? 0.03 : 0.25)));
    this.wide *= this.active;
    this.round *= this.active;
    this.open = open;
    return this;
  }
}
