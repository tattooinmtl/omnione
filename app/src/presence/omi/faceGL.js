// WebGL renderer for Omi's particle head, after Aurelia's face-gl.ts.
//
// All per-particle motion (expression, visemes, head pose, dissolve, eye
// streaks, cursor scatter, glitch) happens in the vertex shader, so the CPU
// only uploads uniforms each frame. A 2D layer (dust, ribbons, cursor trail)
// is drawn first as a full-screen texture, then the particles are added on
// top of it, so everything lives on the one canvas the app hands us.

import { PIVOT, STRIDE } from './faceModel.js';

const VERT = /* glsl */ `
precision highp float;
attribute vec3 aPos;
attribute vec3 aNrm;
attribute vec4 aMeta;
uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uScale;
uniform float uDpr;
uniform float uTime;
uniform float uMotion;
uniform float uMaxPoint;
uniform vec3 uPose;
uniform vec3 uPivot;
uniform vec4 uExprA; // smile, brow, browInner, browAsym
uniform vec4 uExprB; // eyeOpen, mouthOpen, gazeX, gazeY
uniform vec4 uExprC; // smirk, mouthWide, mouthRound, glitch
uniform vec4 uLook;  // hue (deg), saturation scale, brightness, energy
uniform vec3 uTrail[8];
varying vec4 vColor;
varying float vKind;
varying float vRot;

vec3 hsl(float h, float s, float l) {
  vec3 k = mod(vec3(0.0, 8.0, 4.0) + h / 30.0, 12.0);
  float a = s * min(l, 1.0 - l);
  return l - a * clamp(min(k - 3.0, 9.0 - k), -1.0, 1.0);
}
float isK(float kind, float v) { return 1.0 - step(0.5, abs(kind - v)); }
float hueMix(float a, float b, float k) { return a + (mod(b - a + 540.0, 360.0) - 180.0) * k; }
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  float seed = aMeta.x;
  float kind = aMeta.y;
  float lum = aMeta.z;
  float extra = aMeta.w;
  vKind = kind;
  vRot = seed * 6.2831 + uTime * uMotion * (0.3 + seed);
  float hue = uLook.x;
  float energy = uLook.w;
  float sizeK = clamp(uScale / (250.0 * uDpr), 0.75, 1.5);

  if (isK(kind, 5.0) > 0.5) {
    vec2 sp = aPos.xy * uRes;
    float tw = pow(0.5 + 0.5 * sin(uTime * uMotion * (0.4 + seed * 1.8) + seed * 40.0), 3.0);
    gl_Position = vec4(sp / uRes * 2.0 - 1.0, 0.0, 1.0);
    gl_Position.y = -gl_Position.y;
    gl_PointSize = (1.2 + seed * 2.0) * uDpr;
    vColor = vec4(hsl(hue + (fract(seed * 13.7) - 0.5) * 90.0, 0.45, 0.82), (0.25 + 0.9 * tw) * aPos.z * uLook.z);
    return;
  }

  vec3 p = aPos;
  float ax = abs(p.x);
  float sx = p.x < 0.0 ? -1.0 : 1.0;
  float smile = uExprA.x;
  float eyeOpen = uExprB.x;
  float mouth = uExprB.y;
  float gazeX = uExprB.z;
  float gazeY = uExprB.w;
  float smirk = uExprC.x;
  float wide = uExprC.y;
  float rnd_ = uExprC.z;
  bool isEyeLight = isK(kind, 6.0) + isK(kind, 7.0) + isK(kind, 14.0) > 0.5;
  bool isTeeth = isK(kind, 13.0) > 0.5;

  if (isEyeLight) {
    p.x += gazeX * 0.03;
    p.y += gazeY * 0.015;
  } else {
    // Visemes. Rounding (oo, o, w) pulls the lips toward the middle and
    // pushes them forward; widening (ee, s, t) stretches the corners.
    float lipZone = exp(-pow(p.x / 0.27, 2.0) - pow((p.y - 0.645) / 0.09, 2.0));
    float reach = clamp(ax / 0.21, 0.0, 1.0);
    p.x -= sx * rnd_ * 0.06 * lipZone * reach;
    p.z += rnd_ * 0.03 * lipZone;
    p.x += sx * wide * 0.024 * lipZone * reach;
    // Jaw: wide shapes open less than round or open vowels.
    float open = mouth * (1.0 - 0.4 * wide);
    float jaw = smoothstep(0.645, 0.75, p.y) * (1.0 - smoothstep(0.98, 1.1, p.y)) * exp(-pow(p.x / 0.52, 2.0));
    float lowLip = exp(-pow(p.x / 0.24, 2.0) - pow((p.y - 0.69) / 0.07, 2.0)) * step(0.648, p.y);
    float upLip = exp(-pow(p.x / 0.24, 2.0) - pow((p.y - 0.6) / 0.05, 2.0)) * step(p.y, 0.645);
    if (isTeeth) {
      // Upper teeth stay with the skull, lower teeth ride the jaw.
      p.y += extra * open * 0.1;
    } else {
      p.y += open * 0.13 * max(lowLip, jaw * 0.8);
      p.y -= open * (0.016 + 0.01 * wide) * upLip;
    }
    // Smile or frown at the corners; a smirk lifts his left corner only.
    float corner = exp(-pow((ax - 0.2) / 0.08, 2.0) - pow((p.y - 0.645) / 0.06, 2.0));
    p.y -= smile * 0.036 * corner;
    p.y -= smirk * 0.04 * corner * step(0.0, p.x);
    p.x += sx * smile * 0.016 * corner;
    float cheek = exp(-pow((ax - 0.33) / 0.14, 2.0) - pow((p.y - 0.32) / 0.12, 2.0));
    p.y -= max(smile, 0.0) * 0.016 * cheek;
    p.z += max(smile, 0.0) * 0.014 * cheek;
    // Brows: raise, inner raise (worry) or furrow, one-sided arch.
    float bz = exp(-pow((ax - 0.31) / 0.22, 2.0) - pow((p.y + 0.22) / 0.085, 2.0));
    float inner = clamp(1.0 - (ax - 0.1) / 0.3, 0.0, 1.0);
    p.y -= bz * (uExprA.y * 0.045 + uExprA.z * 0.035 * inner + uExprA.w * 0.03 * sx);
    p.x -= bz * sx * min(uExprA.z, 0.0) * -0.018 * inner;
    // Lids: blink closes the upper lid, wide eyes lift it.
    float dx = ax - 0.33;
    float ey = p.y + 0.08 + 0.12 * dx;
    float lid = exp(-pow(dx / 0.14, 2.0) - pow((ey + 0.045) / 0.05, 2.0)) * step(ey, 0.0);
    float closeAmt = clamp(1.0 - eyeOpen, 0.0, 1.0);
    float wideEye = clamp(eyeOpen - 1.0, 0.0, 0.5);
    p.y += lid * (closeAmt * 0.05 - wideEye * 0.045);
    float lowLid = exp(-pow(dx / 0.14, 2.0) - pow((ey - 0.032) / 0.03, 2.0)) * step(0.0, ey);
    p.y -= lowLid * closeAmt * 0.012;
  }

  // Head pose.
  vec3 q = p - uPivot;
  vec3 n = aNrm;
  float cy = cos(uPose.x), sy = sin(uPose.x);
  q = vec3(q.x * cy - q.z * sy, q.y, q.x * sy + q.z * cy);
  n = vec3(n.x * cy - n.z * sy, n.y, n.x * sy + n.z * cy);
  float cp = cos(uPose.y), sp = sin(uPose.y);
  q = vec3(q.x, q.y * cp - q.z * sp, q.y * sp + q.z * cp);
  n = vec3(n.x, n.y * cp - n.z * sp, n.y * sp + n.z * cp);
  q += uPivot;
  float persp = 4.0 / (4.0 - q.z);
  vec2 s = q.xy * persp;
  float cr = cos(uPose.z), sr = sin(uPose.z);
  s = vec2(s.x * cr - s.y * sr, s.x * sr + s.y * cr);
  vec2 scr = uCenter + s * uScale;

  vec3 L = normalize(vec3(-0.55, -0.5, 0.68));
  float lam = max(dot(n, L), 0.0);
  float lit = smoothstep(0.3, 0.95, lam);
  float facing = n.z;
  float rim = pow(1.0 - clamp(facing, 0.0, 1.0), 3.0);
  float vis = smoothstep(-0.12, 0.12, facing);
  float tw = 0.78 + 0.22 * sin(uTime * uMotion * (1.0 + seed * 3.0) + seed * 50.0);

  vec3 col = vec3(0.0);
  float a = 0.0;
  float size = (1.5 + seed * 1.8) * uDpr * sizeK;
  float flow = fract(uTime * uMotion * (0.035 + seed * 0.07) + seed * 17.13);

  if (kind < 0.5 || isK(kind, 9.0) > 0.5) {
    // Lit skin glows pale; the turned-away side stays deep.
    float h = hueMix(hue - 28.0, hue + 6.0, lit) + (seed - 0.5) * 30.0 - rim * 45.0;
    float hollow = clamp(-extra, 0.0, 1.0);
    float ridge = clamp(extra, 0.0, 1.0);
    float sat = clamp(mix(0.95, 0.55, lit) + rim * 0.1, 0.0, 1.0) * uLook.y;
    col = hsl(h, sat, max(mix(0.56, 0.78, lit), rim * 0.7));
    a = (0.85 * (1.0 - lit) + 1.5 * lit * lit + 0.7 * rim + 0.5 * ridge * (0.3 + lit)) * vis * tw * (1.0 - 0.75 * hollow);
    // A few large, faint sprites give the skin soft volume, like bloom.
    if (seed > 0.82) { size *= 3.4; a *= 0.2; }
    if (kind > 0.5) a *= 0.7 * smoothstep(0.0, 0.45, facing) * (1.0 - smoothstep(1.25, 1.85, aPos.y));
  } else if (isK(kind, 10.0) > 0.5) {
    col = hsl(hue + 10.0 + (seed - 0.5) * 50.0, 0.75 * uLook.y, 0.4 + 0.22 * lit);
    float spark = pow(0.5 + 0.5 * sin(uTime * uMotion * (0.7 + seed * 2.5) + seed * 80.0), 8.0);
    a = (0.32 + 0.3 * lit + 0.55 * rim + 1.1 * spark) * vis;
  } else if (isK(kind, 15.0) > 0.5) {
    // Beard: a denser, more saturated grain in a shifted hue that sparkles with the light.
    col = hsl(hue - 34.0 + (seed - 0.5) * 30.0, 0.9 * uLook.y, 0.5 + 0.2 * lit);
    float glint = pow(0.5 + 0.5 * sin(uTime * uMotion * (0.9 + seed * 2.0) + seed * 60.0), 10.0);
    a = (0.55 + 0.5 * lit + 0.45 * rim + 0.9 * glint) * vis;
    size *= 0.85;
  } else if (isK(kind, 1.0) > 0.5) {
    col = hsl(hue + 28.0, 0.55 * uLook.y, mix(0.5, 0.78, lit));
    a = (0.3 + 0.8 * lit + 0.3 * rim) * vis;
  } else if (isK(kind, 2.0) > 0.5) {
    float dx0 = ax - 0.33;
    vec2 de = vec2(dx0 - gazeX * 0.03 * sx * sx, aPos.y + 0.08 - gazeY * 0.015);
    float r = length(de);
    float iris = smoothstep(0.046, 0.024, r);
    float ring = exp(-pow((r - 0.036) / 0.008, 2.0));
    float ey0 = aPos.y + 0.08 + 0.12 * dx0;
    float lidY = -0.044 * clamp(eyeOpen, 0.0, 1.3);
    float openE = smoothstep(lidY - 0.004, lidY + 0.006, ey0) * smoothstep(0.06, 0.35, eyeOpen);
    float pupil = smoothstep(0.016, 0.006, r);
    col = hsl(hue + 8.0 - 30.0 * ring, 0.8, 0.55 + 0.35 * iris);
    a = (0.07 + 0.9 * iris + 0.9 * ring - 0.5 * pupil) * vis * openE;
    size *= 1.1;
  } else if (isK(kind, 11.0) > 0.5) {
    col = hsl(hue + 18.0, 0.6 * uLook.y, 0.42 + 0.26 * lit);
    a = (0.42 + 0.45 * lit + 0.3 * rim) * vis;
  } else if (isK(kind, 12.0) > 0.5) {
    col = hsl(hue - 22.0, 0.6, 0.78);
    a = (0.4 + 0.45 * lit) * lum * vis * (0.4 + 0.6 * smoothstep(0.1, 0.5, eyeOpen) + (1.0 - eyeOpen) * 0.5);
  } else if (isTeeth) {
    col = hsl(hue, 0.1, 0.92);
    a = (0.4 + 0.25 * wide) * lum * smoothstep(0.06, 0.3, mouth) * vis;
  } else if (isK(kind, 3.0) > 0.5 || isK(kind, 4.0) > 0.5) {
    vec2 out2 = normalize(s - vec2(0.0, -0.15) + 0.0001);
    vec2 dir = normalize(out2 + vec2(0.55, -0.6));
    float sw = sin(flow * 6.0 + seed * 30.0) * 0.25;
    dir = vec2(dir.x * cos(sw) - dir.y * sin(sw), dir.x * sin(sw) + dir.y * cos(sw));
    scr += dir * flow * flow * (0.25 + seed * 0.6) * uScale * 1.2;
    float fade = smoothstep(0.0, 0.08, flow) * (1.0 - flow);
    if (kind < 3.5) {
      col = hsl(hue + (seed - 0.5) * 70.0, 0.75, 0.68);
      a = fade * 0.8 * (0.55 + energy * 0.6);
      size *= 1.15;
    } else {
      col = hsl(hue + (seed - 0.5) * 80.0 - 30.0 * lum, 0.65, 0.76);
      a = fade * 0.95;
      size = (3.0 + seed * 6.5) * uDpr * sizeK;
    }
  } else if (isK(kind, 6.0) > 0.5) {
    float eyeVis = smoothstep(0.08, 0.5, eyeOpen) * vis;
    if (lum < 0.5) {
      col = hsl(hue + 6.0, 0.5, 0.9);
      a = 1.5 * eyeVis * (0.8 + 0.4 * energy);
      size = uScale * 0.11;
    } else {
      col = hsl(hue, 0.95, 0.6);
      a = 0.55 * eyeVis * (0.6 + 0.8 * energy);
      size = uScale * 0.5;
    }
  } else if (isK(kind, 7.0) > 0.5) {
    float t = pow(fract(uTime * uMotion * (0.22 + lum * 0.5) + lum * 9.1 + seed * 3.0), 1.4);
    float len = (0.18 + lum * 0.6) * uScale * (0.7 + 0.6 * energy);
    scr.x += sx * t * len;
    scr.y += (-0.12 * t + (fract(lum * 7.3) - 0.5) * 0.035 + (seed - 0.5) * 0.02) * uScale;
    col = hsl(hue - 10.0 + lum * 35.0, 0.7, 0.76);
    a = pow(1.0 - t, 1.3) * 1.6 * smoothstep(0.08, 0.5, eyeOpen) * vis;
    size *= 1.5 - t * 0.8;
  } else if (isK(kind, 14.0) > 0.5) {
    // Light beams from the eyes: the far vertex sweeps out and fades.
    float sweep = 0.75 + 0.25 * sin(uTime * uMotion * (0.6 + seed * 1.4) + seed * 30.0);
    float len = (0.25 + lum * 0.85) * uScale * sweep * (0.7 + 0.6 * energy);
    float ang = (fract(seed * 7.77) - 0.5) * 0.12 - 0.08;
    scr += extra * len * vec2(sx * cos(ang), sin(ang));
    col = hsl(hue - 15.0 + seed * 40.0, 0.75, 0.75);
    a = (1.0 - extra) * (0.55 + 0.45 * lum) * smoothstep(0.08, 0.5, eyeOpen) * vis * (0.7 + 0.5 * energy);
  } else if (isK(kind, 8.0) > 0.5) {
    float pulse = 0.55 + 0.45 * sin(uTime * uMotion * (0.8 + seed * 2.0) + seed * 20.0 + aPos.y * 6.0);
    col = hsl(hue - 45.0 + (seed - 0.5) * 40.0, 0.85, 0.66);
    a = (0.1 + 0.26 * lum) * pulse * vis * (0.6 + 0.6 * energy);
    if (extra > 0.5) a *= 1.0 - smoothstep(1.4, 1.8, aPos.y);
  }

  // Cursor trail scatters nearby particles; they return as it fades.
  if (uMotion > 0.5) {
    float R = 70.0 * uDpr;
    float ang = (seed - 0.5) * 1.6;
    for (int i = 0; i < 8; i++) {
      vec3 tr = uTrail[i];
      if (tr.z < 0.002) continue;
      vec2 d = scr - tr.xy;
      float f = tr.z * exp(-dot(d, d) / (R * R));
      vec2 dn = d / (length(d) + 1.0);
      dn = vec2(dn.x * cos(ang) - dn.y * sin(ang), dn.x * sin(ang) + dn.y * cos(ang));
      scr += dn * f * R * (0.5 + seed * 0.9);
    }
  }

  // Signal-loss glitch: horizontal bands jump sideways.
  float glitch = uExprC.w;
  if (glitch > 0.02) {
    float tick = floor(uTime * 14.0);
    float band = floor(scr.y / uRes.y * 38.0 + tick * 7.0);
    float jump = step(1.0 - glitch * 0.35, rnd(vec2(band, tick)));
    scr.x += (rnd(vec2(band, uTime)) - 0.5) * 0.08 * glitch * jump * uRes.x;
  }

  gl_Position = vec4(scr / uRes * 2.0 - 1.0, 0.0, 1.0);
  gl_Position.y = -gl_Position.y;
  gl_PointSize = min(size, uMaxPoint);
  vColor = vec4(col, clamp(a, 0.0, 1.6) * uLook.z);
}
`;

const FRAG = /* glsl */ `
precision mediump float;
varying vec4 vColor;
varying float vKind;
varying float vRot;
void main() {
  if (abs(vKind - 8.0) < 0.5 || abs(vKind - 14.0) < 0.5) {
    gl_FragColor = vec4(vColor.rgb * vColor.a, 1.0);
    return;
  }
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a;
  if (abs(vKind - 4.0) < 0.5) {
    float c = cos(vRot), s = sin(vRot);
    q = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
    float d = max(abs(q.x) * 0.866 + q.y * 0.5, -q.y);
    a = (1.0 - smoothstep(0.42, 0.5, d)) * (0.45 + 0.55 * smoothstep(0.2, 0.46, d));
  } else if (abs(vKind - 6.0) < 0.5) {
    float r2 = dot(q, q);
    a = exp(-r2 * 3.5) * 0.7 + exp(-r2 * 26.0);
  } else {
    a = exp(-dot(q, q) * 4.5);
  }
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor.rgb * vColor.a * a, 1.0);
}
`;

// The 2D layer as a full-screen quad, with the same glitch (bands + RGB split).
const BG_VERT = /* glsl */ `
attribute vec2 aXY;
varying vec2 vUv;
void main() { vUv = vec2(aXY.x * 0.5 + 0.5, 0.5 - aXY.y * 0.5); gl_Position = vec4(aXY, 0.0, 1.0); }
`;
const BG_FRAG = /* glsl */ `
precision mediump float;
uniform sampler2D uTex;
uniform float uGlitch;
uniform float uTime;
varying vec2 vUv;
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = vUv;
  float tick = floor(uTime * 14.0);
  float band = floor(uv.y * 38.0 + tick * 7.0);
  float jump = step(1.0 - uGlitch * 0.35, rnd(vec2(band, tick)));
  uv.x += (rnd(vec2(band, uTime)) - 0.5) * 0.08 * uGlitch * jump;
  float split = 0.006 * uGlitch * (0.4 + jump);
  vec4 c = texture2D(uTex, uv);
  c.r = texture2D(uTex, uv + vec2(split, 0.0)).r;
  c.b = texture2D(uTex, uv - vec2(split, 0.0)).b;
  gl_FragColor = vec4(c.rgb, 1.0);
}
`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

function link(gl, vsSrc, fsSrc) {
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`program link failed: ${gl.getProgramInfoLog(prog)}`);
  return prog;
}

/**
 * Returns { upload(cloud), draw(uniforms, layer), dispose() }, or throws if
 * WebGL is unavailable.
 */
export function createFaceRenderer(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL is not available');

  const program = link(gl, VERT, FRAG);
  const bgProgram = link(gl, BG_VERT, BG_FRAG);

  const buffer = gl.createBuffer();
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const loc = (name) => gl.getUniformLocation(program, name);
  const U = {
    res: loc('uRes'), center: loc('uCenter'), scale: loc('uScale'), dpr: loc('uDpr'),
    time: loc('uTime'), motion: loc('uMotion'), maxPoint: loc('uMaxPoint'), pose: loc('uPose'),
    pivot: loc('uPivot'), exprA: loc('uExprA'), exprB: loc('uExprB'), exprC: loc('uExprC'),
    look: loc('uLook'), trail: loc('uTrail[0]'),
  };
  const B = {
    tex: gl.getUniformLocation(bgProgram, 'uTex'),
    glitch: gl.getUniformLocation(bgProgram, 'uGlitch'),
    time: gl.getUniformLocation(bgProgram, 'uTime'),
  };
  const aXY = gl.getAttribLocation(bgProgram, 'aXY');
  const aPos = gl.getAttribLocation(program, 'aPos');
  const aNrm = gl.getAttribLocation(program, 'aNrm');
  const aMeta = gl.getAttribLocation(program, 'aMeta');
  const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
  const maxPoint = range ? range[1] : 64;
  let points = 0;
  let lines = 0;

  return {
    gl,
    upload(cloud) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, cloud.data, gl.STATIC_DRAW);
      points = cloud.points;
      lines = cloud.lines;
    },
    draw(u, layer) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);

      if (layer) {
        gl.useProgram(bgProgram);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer);
        gl.uniform1i(B.tex, 0);
        gl.uniform1f(B.glitch, u.exprC[3]);
        gl.uniform1f(B.time, u.time);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(aXY);
        gl.vertexAttribPointer(aXY, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(aXY);
      }

      if (!points) return;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const stride = STRIDE * 4;
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(aNrm);
      gl.vertexAttribPointer(aNrm, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(aMeta);
      gl.vertexAttribPointer(aMeta, 4, gl.FLOAT, false, stride, 24);
      gl.uniform2f(U.res, u.res[0], u.res[1]);
      gl.uniform2f(U.center, u.center[0], u.center[1]);
      gl.uniform1f(U.scale, u.scale);
      gl.uniform1f(U.dpr, u.dpr);
      gl.uniform1f(U.time, u.time);
      gl.uniform1f(U.motion, u.motion);
      gl.uniform1f(U.maxPoint, maxPoint);
      gl.uniform3f(U.pose, u.pose[0], u.pose[1], u.pose[2]);
      gl.uniform3f(U.pivot, PIVOT[0], PIVOT[1], PIVOT[2]);
      gl.uniform4fv(U.exprA, u.exprA);
      gl.uniform4fv(U.exprB, u.exprB);
      gl.uniform4fv(U.exprC, u.exprC);
      gl.uniform4fv(U.look, u.look);
      gl.uniform3fv(U.trail, u.trail);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.POINTS, 0, points);
      if (lines) gl.drawArrays(gl.LINES, points, lines);
      gl.disableVertexAttribArray(aPos);
      gl.disableVertexAttribArray(aNrm);
      gl.disableVertexAttribArray(aMeta);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteBuffer(quad);
      gl.deleteTexture(tex);
      gl.deleteProgram(program);
      gl.deleteProgram(bgProgram);
    },
  };
}
