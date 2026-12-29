// The player's body in 3D, painted the way the game paints it.
//
// Two steps, both following the game's own shaders. `customization_ps` paints
// tint, pattern and emblem into the suit's colour map; the `r15player` shader
// then lights it, reading metal, roughness, cloth and occlusion from the suit's
// maps and adding the lamps. What cannot be the same is the light around you:
// in the game that is baked per level, here it is a studio.

import { readModel, readSkeleton } from './model.js';
import { readTexture, isSrgb } from './texture.js';
import { TYPES } from './package.js';
import { Plate, PLATE } from './plate.js';

const BODY = 'dac6537a23236325', BOOSTER = 'b31cde9f9dad0030';
const ARMS = ['22043ffad2810d69', 'cf6492713da2eb5d']; // the forearms' first twist joints, right and left
const TEAM_GLOW = { blue: [0.118, 0.812, 1], orange: [1, 0.494, 0.129] };

const PAINT_VS = `#version 300 es
layout(location=0) in vec2 a; layout(location=1) in vec2 b; layout(location=2) in vec2 c; layout(location=3) in vec2 d;
uniform bool ground; uniform ivec2 sets;
out vec2 vBase, vPattern, vEmblem;
void main() {
  if (ground) {
    vec2 p = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0;
    vBase = vPattern = vEmblem = p; gl_Position = vec4(2.0 * p - 1.0, 0, 1); return;
  }
  vec2 all[4] = vec2[4](a, b, c, d);
  vBase = a; vPattern = all[sets.x]; vEmblem = all[sets.y];
  gl_Position = vec4(2.0 * a - 1.0, 0, 1);
}`;
const PAINT_FS = `#version 300 es
precision highp float;
in vec2 vBase, vPattern, vEmblem; out vec4 o;
uniform sampler2D baseMap, firstMask, secondMask, patternMap, emblemMap;
uniform vec3 first, second; uniform bool ground, visor, hasPattern, hasEmblem; uniform float scale;
vec3 p22(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(2.2)); }
vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec3 base = texture(baseMap, vBase).rgb;
  vec2 share = hasPattern ? texture(patternMap, vPattern * scale).rb : vec2(1, 0);
  vec3 mixed = clamp(first * share.x + second * share.y, 0.0, 1.0);
  if (visor) { o = vec4(enc(base * mixed), 1); return; }
  float m2 = texture(secondMask, vBase).r, m1 = texture(firstMask, vPattern).r;
  vec3 c = base * mix(mix(vec3(1), p22(second), m2), p22(mixed), m1);
  if (!ground && hasEmblem && all(greaterThanEqual(vEmblem, vec2(0))) && all(lessThanEqual(vEmblem, vec2(1))))
    c = mix(c, vec3(1), clamp(texture(emblemMap, vEmblem).r, 0.0, 1.0));
  o = vec4(enc(c), 1);
}`;

const BODY_VS = `#version 300 es
layout(location=0) in vec3 pos; layout(location=1) in vec3 nrm; layout(location=2) in vec4 tan4;
layout(location=3) in vec2 uv0; layout(location=4) in vec2 uv1; layout(location=5) in vec2 uvRun;
uniform mat4 viewProj, model; out vec3 vPos, vN; out vec4 vT; out vec2 vUv, vUv1, vRun;
void main() {
  vec4 w = model * vec4(pos, 1); vPos = w.xyz; vN = mat3(model) * nrm; vT = vec4(mat3(model) * tan4.xyz, tan4.w);
  vUv = uv0; vUv1 = uv1; vRun = uvRun; gl_Position = viewProj * w;
}`;
const BODY_FS = `#version 300 es
precision highp float;
in vec3 vPos, vN; in vec4 vT; in vec2 vUv, vUv1, vRun; out vec4 o;
uniform sampler2D colour, specMap, normalMap, aoMap, clothMap, glowMap, runMap, emoteMap, throughMap;
uniform vec3 eye, lampA, lampB, emoteTint, glowTint; uniform float lampPower, time, runSpeed, runScale, metalMore, through; uniform bool visor, hasEmote;
vec3 studio(vec3 d, float rough) {
  // A quiet room: floor, walls, a wide ceiling light and two strips.
  float soft = mix(0.04, 0.9, rough);
  vec3 c = mix(vec3(0.05, 0.055, 0.065), vec3(0.34, 0.37, 0.42), smoothstep(-0.7 - soft, 0.8 + soft, d.y));
  float top = smoothstep(0.72 - soft, 0.80 + soft * 0.35, d.y);
  float l = smoothstep(0.86 - soft, 0.92 + soft * 0.2, dot(d, normalize(vec3(-0.9, 0.25, 0.45))));
  float r = smoothstep(0.88 - soft, 0.94 + soft * 0.2, dot(d, normalize(vec3(0.95, 0.15, -0.1))));
  return c + vec3(1.5, 1.52, 1.58) * top / (1.0 + soft) + (vec3(1.3, 1.25, 1.2) * l + vec3(0.9, 1.05, 1.3) * r) / (1.0 + 2.0 * soft);
}
vec3 light(vec3 n, vec3 v, vec3 l, vec3 power, vec3 diffuse, vec3 f0, float a) {
  float nl = clamp(dot(n, l), 0.0, 1.0); if (nl <= 0.0) return vec3(0);
  vec3 h = normalize(v + l); float nv = abs(dot(n, v)) + 1e-4, nh = clamp(dot(n, h), 0.0, 1.0), vh = clamp(dot(v, h), 0.0, 1.0);
  float a2 = a * a, q = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
  float spec = a2 / (3.14159 * q * q) * 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  vec3 f = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
  return (diffuse / 3.14159 + min(spec, 40.0) * f) * power * nl;
}
void main() {
  vec3 base = texture(colour, vUv).rgb, cloth = texture(clothMap, vUv).rgb; vec4 s = texture(specMap, vUv);
  float metal = clamp(s.r + metalMore, 0.0, 1.0), rough = max(s.g, 0.045), ao = texture(aoMap, vUv).g;
  vec3 N = normalize(vN), T = vT.xyz, B = cross(N, T) * vT.w;
  vec2 t = texture(normalMap, vUv).rg * 2.0 - 1.0;
  vec3 n = normalize(T * t.x + B * t.y + N * sqrt(clamp(1.0 - dot(t, t), 0.0, 1.0)));
  if (dot(vT.xyz, vT.xyz) < 0.1) n = N;
  vec3 v = normalize(eye - vPos);
  // As the suit's shader: what is metal gives up its diffuse, cloth lifts the reflection.
  vec3 diffuse = (base - base * metal) * s.a;
  vec3 f0 = ((base - 0.03 + (1.0 - base) * cloth.r) * metal + 0.03) * ((base - 1.0) * s.b + 1.0);
  float a = rough * rough, nv = clamp(dot(n, v), 0.0, 1.0);
  vec4 r4 = rough * vec4(-1, -0.0275, -0.572, 0.022) + vec4(1, 0.0425, 1.04, -0.04);
  float a004 = min(r4.x * r4.x, exp2(-9.28 * nv)) * r4.x + r4.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r4.zw;
  vec3 c = diffuse * studio(n, 1.0) * ao + (f0 * ab.x + ab.y) * studio(reflect(-v, n), rough) * ao;
  c += light(n, v, normalize(vec3(0.45, 0.75, 0.6)), vec3(2.6, 2.55, 2.45), diffuse, f0, a) * mix(ao, 1.0, 0.5);
  c += light(n, v, normalize(vec3(-0.8, 0.35, -0.55)), vec3(0.9, 1.1, 1.4), diffuse, f0, a);
  vec3 g = texture(glowMap, vUv).rgb;
  if (visor) c += g.r * glowTint;
  else c += g.r * lampPower * mix(lampA, lampB, texture(runMap, vRun * runScale + vec2(0, runSpeed * time)).r);
  if (hasEmote && visor) c += texture(emoteMap, vUv1).r * emoteTint * step(0.0, vUv1.x) * step(vUv1.x, 1.0) * step(0.0, vUv1.y) * step(vUv1.y, 1.0);
  // Glass: alpha is how much of what lies behind comes through.
  o = vec4(c, visor ? texture(throughMap, vUv).r * through : 0.0); // alpha: how much of the room behind shows
}`;

// The same surface for a program that knows only colour, metal, roughness and
// glow. One material's sheets: 0 colour, 1 occlusion + roughness + metal,
// 2 normals with up as up, 3 glow, 4 how clear the glass is.
const BAKE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D colour, specMap, normalMap, aoMap, clothMap, glowMap, throughMap; uniform float metalMore; uniform int sheet;
vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec4 s = texture(specMap, uv); float metal = clamp(s.r + metalMore, 0.0, 1.0); vec3 c = vec3(0);
  if (sheet == 0) {
    vec3 base = texture(colour, uv).rgb, cloth = texture(clothMap, uv).rgb;
    c = enc(clamp(mix(base * s.a, (base + (1.0 - base) * cloth.r) * ((base - 1.0) * s.b + 1.0), metal), 0.0, 1.0));
  } else if (sheet == 1) c = vec3(texture(aoMap, uv).g, max(s.g, 0.045), metal);
  else if (sheet == 2) { vec2 t = texture(normalMap, uv).rg * 2.0 - 1.0; c = vec3(t.x, -t.y, sqrt(clamp(1.0 - dot(t, t), 0.0, 1.0))) * 0.5 + 0.5; }
  else if (sheet == 3) c = enc(texture(glowMap, uv).rrr);
  else c = texture(throughMap, uv).rrr;
  o = vec4(c, 1);
}`;

const BACK_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform vec3 back;
void main() { vec2 q = uv - 0.5; o = vec4(back * (1.25 - 1.3 * dot(q, q)), 1); }`;
const PLATE_VS = `#version 300 es
uniform mat4 viewProj; uniform vec3 foot, across, up; out vec2 uv;
void main() { uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)); gl_Position = viewProj * vec4(foot + across * (uv.x - 0.5) + up * (1.0 - uv.y), 1); }`;
const PLATE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; void main() { o = texture(src, uv); }`;

const SCREEN_VS = `#version 300 es
out vec2 uv; void main() { uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0; gl_Position = vec4(uv * 2.0 - 1.0, 0, 1); }`;
const BLUR_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 dir; uniform float cut;
void main() { vec3 c = vec3(0); float w[5] = float[5](0.227, 0.194, 0.121, 0.054, 0.016);
  for (int i = -4; i <= 4; i++) { vec3 s = texture(src, uv + dir * float(i)).rgb; if (cut > 0.0) s = max(s - cut, 0.0); c += min(s, 12.0) * w[abs(i)]; }
  o = vec4(c, 1); }`;
const FINISH_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src, glowA, glowB, flag;
vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 shown(vec3 c) { c *= 0.85; c = c * (2.51 * c * 0.6 + 0.03) / (c * (2.43 * c * 0.6 + 0.59) * 0.92 + 0.10); return enc(clamp(c, 0.0, 1.0)); }
void main() {
  // The banner is in the colours of the screen already, so it goes in here, wherever the suit leaves the room open (alpha).
  vec4 s = texture(src, uv), f = texture(flag, uv);
  vec3 c = shown(s.rgb + texture(glowA, uv).rgb * 0.35 + texture(glowB, uv).rgb * 0.45);
  o = vec4(mix(c, f.rgb + c * (1.0 - f.a) + (c - shown(s.rgb)) * f.a, clamp(s.a, 0.0, 1.0)), 1);
}`;

const times = (c3, k) => (c3 ?? [1, 1, 1]).map((q) => q * (k ?? 1));
const lin = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));

// Column-major 4x4 helpers.
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const place = ([x, y, z, w], [px, py, pz], s = 1) => Float32Array.of(
  s * (1 - 2 * (y * y + z * z)), s * 2 * (x * y + z * w), s * 2 * (x * z - y * w), 0,
  s * 2 * (x * y - z * w), s * (1 - 2 * (x * x + z * z)), s * 2 * (y * z + x * w), 0,
  s * 2 * (x * z + y * w), s * 2 * (y * z - x * w), s * (1 - 2 * (x * x + y * y)), 0, px, py, pz, 1);
const perspective = (fov, aspect, near, far) => { const f = 1 / Math.tan(fov / 2); return Float32Array.of(f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0); };
const lookAt = (e, t) => {
  const n = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); }, x3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = n([e[0] - t[0], e[1] - t[1], e[2] - t[2]]), x = n(x3([0, 1, 0], z)), y = x3(z, x);
  return Float32Array.of(x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -d(x, e), -d(y, e), -d(z, e), 1);
};

// Where the lobby's cosmetics terminal (level mpl_lobby_b2) hangs the banner,
// seen from its mannequin: canvas actor 3081e3a6d9d6f972 against 2385b7622aa1190d.
// 2048 x 4096 pixels at 150 a unit, scaled by 0.15. `foot` is its lower edge's middle.
export const BANNER = { foot: [-0.3912, -0.6293, -0.8912], turn: 0.04447, w: 2.048 }; // metres, radians

export class ChassisView {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('This browser cannot draw in 3D (WebGL 2 is off).');
    this.s3tc = gl.getExtension('WEBGL_compressed_texture_s3tc');
    this.s3tcSrgb = gl.getExtension('WEBGL_compressed_texture_s3tc_srgb');
    this.rgtc = gl.getExtension('EXT_texture_compression_rgtc');
    this.bptc = gl.getExtension('EXT_texture_compression_bptc');
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (!gl.getExtension('EXT_color_buffer_float') || !this.s3tc || !this.s3tcSrgb || !this.rgtc || !this.bptc) throw new Error('This device cannot read the PC game\'s textures. Try a computer with a graphics card.');
    this.look = { tint: { primary: [0.215, 0.215, 0.215], secondary: [0.443, 0.443, 0.443] }, team: null, emissive: null, pattern: null, emblem: null, emote: null, tag: null, pip: null, name: '', title: '', plate: true, clean: true };
    this.orbit = { yaw: 0.45, pitch: 0.08, dist: 2.7, y: 0.98 };
    this.spin = false;
    this.programs = { paint: this.program(PAINT_VS, PAINT_FS), body: this.program(BODY_VS, BODY_FS), blur: this.program(SCREEN_VS, BLUR_FS), finish: this.program(SCREEN_VS, FINISH_FS), back: this.program(SCREEN_VS, BACK_FS), plate: this.program(PLATE_VS, PLATE_FS) };
    this.empty = gl.createVertexArray();
    this.plain = {};
    this.controls();
  }

  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(p, i); at[u.name] = gl.getUniformLocation(p, u.name); }
    return { p, at };
  }

  solid(r, g, b, a = 255) {
    const key = [r, g, b, a].join();
    if (this.plain[key]) return this.plain[key];
    const gl = this.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE15); // made while others are being bound: must not take a place of theirs
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.of(r, g, b, a));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return this.plain[key] = t;
  }

  filter(wrap = true) {
    const gl = this.gl, T = gl.TEXTURE_2D;
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, w, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    if (this.aniso) gl.texParameterf(T, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }

  /** A game texture on the card, still compressed. */
  upload(tex) {
    const gl = this.gl, f = tex.format, srgb = isSrgb(f);
    const c = this.s3tc, s = this.s3tcSrgb, r = this.rgtc, b = this.bptc;
    const kind = { 95: b?.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT, 96: b?.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT, 71: c.COMPRESSED_RGBA_S3TC_DXT1_EXT, 72: s.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT, 74: c.COMPRESSED_RGBA_S3TC_DXT3_EXT, 75: s.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT, 77: c.COMPRESSED_RGBA_S3TC_DXT5_EXT, 78: s.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT, 80: r.COMPRESSED_RED_RGTC1_EXT, 83: r.COMPRESSED_RED_GREEN_RGTC2_EXT, 98: b.COMPRESSED_RGBA_BPTC_UNORM_EXT, 99: b.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT }[f];
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    tex.mips.forEach((m, i) => {
      if (kind) gl.compressedTexImage2D(gl.TEXTURE_2D, i, kind, m.w, m.h, 0, m.data);
      else if (m.data.length === m.w * m.h) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, i, gl.R8, m.w, m.h, 0, gl.RED, gl.UNSIGNED_BYTE, m.data); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); }
      else if (m.data.length === 4 * m.w * m.h) gl.texImage2D(gl.TEXTURE_2D, i, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, m.w, m.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, m.data);
    });
    this.filter();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, tex.mips.length - 1);
    return t;
  }

  /** The player's own art. `srgb`: how the game stores that kind of picture. */
  art(source, srgb, old) {
    const gl = this.gl, t = old ?? gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.filter();
    return t;
  }

  /** A game texture's pixels, unpacked by the graphics card: for the kinds decode() does not know. */
  read(tex) {
    const gl = this.gl, { width: w, height: h } = tex, t = this.upload({ ...tex, format: { 72: 71, 75: 74, 78: 77, 99: 98, 29: 28 }[tex.format] ?? tex.format }), to = gl.createTexture(), fb = gl.createFramebuffer();
    const p = this.copy ??= this.program(SCREEN_VS, '#version 300 es\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; void main() { o = texelFetch(src, ivec2(gl_FragCoord.xy), 0); }');
    gl.bindTexture(gl.TEXTURE_2D, to);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
    gl.useProgram(p.p); gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    this.bind(p, 'src', 0, t);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new ImageData(w, h), px = new Uint8Array(out.data.buffer);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.deleteTexture(t); gl.deleteTexture(to); gl.deleteFramebuffer(fb);
    gl.bindVertexArray(null);
    return out; // the texture's first row is its top one
  }

  async load(pkg, progress = () => {}) {
    this.pkg = pkg;
    this.maps = new Map();
    this.painted = new Map();
    this.models = new Map();
    this.plate = await Plate.load(pkg, (t) => this.read(t)).catch((e) => (console.warn(e), null));
    await this.dress({}, progress);
  }

  /** Puts a suit on: {body, booster, bracers: [right, left], swap}, each a model of the game's. Only the last one asked for is kept. */
  async dress({ body = BODY, lost = () => {}, booster = BOOSTER, bracers = [], swap = false }, progress = () => {}) {
    const gl = this.gl, pkg = this.pkg, turn = this.turn = (this.turn ?? 0) + 1;
    const model = (name) => { if (!this.models.has(name)) { const m = readModel(pkg, name); m.catch(() => this.models.delete(name)); this.models.set(name, m); } return this.models.get(name); };
    progress('Reading the chassis…');
    // A part that a mod has left broken stays off; the suit itself gives way to the default one.
    const extra = (name, what) => name && model(name).catch((e) => { console.warn(name, e); lost(what); return null; });
    if (body !== BODY) await model(body).catch((e) => { console.warn(body, e); lost('chassis'); body = BODY; });
    const [suit, back, right, left, bones] = await Promise.all([model(body), extra(booster, 'booster'), ...[0, 1].map((i) => extra(bracers[i], 'bracers')), pkg.get(TYPES.skeleton, body)]);
    const joints = bones ? readSkeleton(bones) : [];
    const from = (name, m) => { for (let j = joints.findIndex((x) => x.name === name), n = 0; j >= 0 && n < 99; j = joints[j].parent, n++) m = mul(place(joints[j].turn, joints[j].at, joints[j].scale), m); return m; };
    const hang = suit.hook ? from(suit.hook.joint, place(suit.hook.turn, suit.hook.at)) : IDENTITY;
    const all = suit.parts.map((p) => [p, IDENTITY, p.material.visor ? 'Visor' : 'Suit']);
    if (back) all.push(...back.parts.map((p) => [p, hang, 'Booster']));
    [right, left].forEach((m, i) => m && all.push(...m.parts.map((p) => [p, from(ARMS[i], IDENTITY), i ? 'Left bracer' : 'Right bracer'])));
    const wanted = new Set(all.flatMap(([p]) => Object.entries(p.material.maps).filter(([role]) => role !== 'customization_numbersmap').map(([, name]) => name)));
    let done = 0;
    await Promise.all([...wanted].filter((name) => !this.maps.has(name)).map(async (name, _, list) => {
      const tex = await readTexture(pkg, name).catch(() => null);
      if (turn !== this.turn || this.maps.has(name)) return;
      this.maps.set(name, tex && this.upload(tex));
      progress(`Reading textures, ${++done} of ${list.length}…`);
    }));
    if (turn !== this.turn) return false;

    // Everything is here: out with the old suit, in with the new.
    for (const x of this.parts ?? []) x.free();
    for (const [name, tex] of this.maps) if (!wanted.has(name)) { if (tex) gl.deleteTexture(tex); this.maps.delete(name); }
    for (const t of this.painted.values()) gl.deleteTexture(t);
    this.painted.clear();
    this.swap = swap;
    this.head = [...from(PLATE.joint, IDENTITY).slice(12, 15)];
    this.patterned = all.some(([p]) => p.material.values['customization.enablepattern']);
    this.parts = [];
    for (const [part, at, label] of all) {
      const m = part.material, made = [], sheets = [];
      const buffer = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); made.push(b); return b; };
      const run = part.places[m.values['emissive.scrolling.scrollinguvset'] ?? 0] ?? part.places[0];
      gl.bindVertexArray(null);
      const index = buffer(part.index, gl.ELEMENT_ARRAY_BUFFER), places = part.places.map((p) => buffer(p));
      const vao = (list) => {
        const v = gl.createVertexArray();
        gl.bindVertexArray(v);
        list.forEach(([b, n], i) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 0, 0); });
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
        gl.bindVertexArray(null);
        sheets.push(v);
        return v;
      };
      const n = part.position.length / 3;
      this.parts.push({
        material: m, shape: part, run, label, model: at, count: part.index.length, sheetKey: part.name,
        vao: vao([[buffer(part.position), 3], [buffer(part.normal ?? new Float32Array(3 * n).map((_, i) => +(i % 3 === 2))), 3], [buffer(part.tangent ?? new Float32Array(4 * n)), 4], [places[0], 2], [places[1], 2], [buffer(run), 2]]),
        sheet: vao(places.map((p) => [p, 2])),
        free() { made.forEach((b) => gl.deleteBuffer(b)); sheets.forEach((v) => gl.deleteVertexArray(v)); },
      });
    }
    this.parts.sort((a, b) => a.material.visor - b.material.visor); // glass last
    this.dirty = this.plateDirty = true;
    return true;
  }

  map(m, role, r, g, b, maps = this.maps) { return maps.get(m.maps[role]) ?? this.solid(r, g, b); }

  /** Changes any of: tint, team, pattern, emblem, emissive, emote, tag, pip, name, title, plate, banner. Pictures are canvases. */
  wear(look) {
    Object.assign(this.look, look);
    for (const [kind, srgb] of [['pattern', false], ['emblem', true], ['emote', false]]) {
      if (kind in look) this[kind + 'Tex'] = look[kind] ? this.art(look[kind], srgb, this[kind + 'Tex']) : null;
    }
    this.dirty = this.plateDirty = this.bannerDirty = true;
  }

  /** Only the emote's picture, many times a second. */
  face(canvas) { this.look.emote = canvas; this.emoteTex = canvas ? this.art(canvas, false, this.emoteTex) : null; }

  bind(program, name, unit, tex) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(program.at[name], unit);
  }

  paint() {
    for (const key of new Set(this.parts.map((x) => x.sheetKey))) this.painted.set(key, this.paintSheet(key, this.parts.find((x) => x.sheetKey === key).material.visor ? 512 : 2048, this.maps, this.painted.get(key)));
    this.dirty = false;
  }

  /** One material's colours, with the tint, pattern and emblem in them, on a square texture of `size`. */
  paintSheet(key, size, maps, t) {
    const gl = this.gl, p = this.programs.paint, parts = this.parts.filter((x) => x.sheetKey === key), m = parts[0].material, v = m.values;
    let { primary, secondary } = this.look.tint;
    if (this.swap && this.look.swap) [primary, secondary] = [secondary, primary]; // tint and suit both ask for it
    gl.useProgram(p.p);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    this.fb ??= gl.createFramebuffer();
    if (!t) {
      t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size) + 1, gl.SRGB8_ALPHA8, size, size);
      this.filter();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.viewport(0, 0, size, size);
    const patterned = m.visor || !!v['customization.enablepattern'];
    this.bind(p, 'baseMap', 0, this.map(m, 'shading_basecolormap', 128, 128, 128, maps));
    this.bind(p, 'firstMask', 1, this.map(m, 'customization_primaryblendmask', 0, 0, 0, maps));
    this.bind(p, 'secondMask', 2, this.map(m, 'customization_secondaryblendmask', 0, 0, 0, maps));
    this.bind(p, 'patternMap', 3, this.patternTex ?? this.solid(255, 0, 0));
    this.bind(p, 'emblemMap', 4, this.emblemTex ?? this.solid(0, 0, 0));
    // The game takes the tint's second colour as the suit's first.
    gl.uniform3fv(p.at.first, m.visor ? lin(secondary) : secondary);
    gl.uniform3fv(p.at.second, m.visor ? lin(primary) : primary);
    gl.uniform1i(p.at.visor, m.visor);
    gl.uniform1i(p.at.hasPattern, patterned);
    gl.uniform1i(p.at.hasEmblem, !!this.emblemTex && !!v['customization.applydecal']);
    gl.uniform1f(p.at.scale, m.visor ? 1.5 : v['customization.patternuvscale'] ?? 1);
    gl.uniform2i(p.at.sets, m.visor ? 0 : v['customization.patternuvset'] & 3, v['customization.decaluvset'] & 3);
    gl.uniform1i(p.at.ground, 1);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.uniform1i(p.at.ground, 0);
    for (const x of parts) { gl.bindVertexArray(x.sheet); gl.drawElements(gl.TRIANGLES, x.count, gl.UNSIGNED_INT, 0); }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    // The target holds encoded colour written as is, so its smaller copies average in light.
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindVertexArray(null);
    return t;
  }

  /**
   * One material as plain pictures, at the full size the game has its textures in:
   * {colour, surface, normal, glow, clear}, handed over one by one to `keep(name, ImageData)`.
   */
  async bake(key, keep) {
    const gl = this.gl, { material: m } = this.parts.find((x) => x.sheetKey === key), limit = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const maps = new Map(), sizes = new Map(), made = [];
    const target = (w, h) => {
      const t = gl.createTexture(), fb = gl.createFramebuffer();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return () => { gl.deleteTexture(t); gl.deleteFramebuffer(fb); };
    };
    try {
      await Promise.all(Object.entries(m.maps).filter(([role]) => role !== 'customization_numbersmap').map(async ([, name]) => {
        const tex = await readTexture(this.pkg, name, limit).catch(() => null);
        if (!tex || maps.has(name)) return;
        gl.activeTexture(gl.TEXTURE0);
        maps.set(name, this.upload(tex)); sizes.set(name, [tex.width, tex.height]); made.push(maps.get(name));
      }));
      const size = (role) => sizes.get(m.maps[role]) ?? [4, 4];
      const most = Math.max(m.visor ? 1024 : 2048, ...Object.keys(m.maps).filter((r) => r !== 'customization_numbersmap').flatMap(size)), square = 2 ** Math.round(Math.log2(Math.min(most, limit)));
      const painted = this.paintSheet(key, square, maps), p = this.baker ??= this.program(SCREEN_VS, BAKE_FS);
      made.push(painted);
      const surface = [0, 1].map((i) => Math.max(size('shading_specmap')[i], size('shading_heightaomap')[i]));
      const list = [['colour', [square, square]], ['surface', surface], ['normal', size('shading_normalmap')], ['glow', size('emissive_map')]];
      if (m.visor) list.push(['clear', size('shading_transmittancemap')]);
      for (const [i, [name, [w, h]]] of list.entries()) {
        const drop = target(w, h), out = new ImageData(w, h);
        gl.useProgram(p.p); gl.viewport(0, 0, w, h);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
        this.bind(p, 'colour', 0, painted);
        this.bind(p, 'specMap', 1, this.map(m, 'shading_specmap', 0, 160, 0, maps));
        this.bind(p, 'normalMap', 2, this.map(m, 'shading_normalmap', 128, 128, 255, maps));
        this.bind(p, 'aoMap', 3, this.map(m, 'shading_heightaomap', 255, 255, 255, maps));
        this.bind(p, 'clothMap', 4, this.map(m, 'shading_clothmap', 0, 0, 0, maps));
        this.bind(p, 'glowMap', 5, this.map(m, 'emissive_map', 0, 0, 0, maps));
        this.bind(p, 'throughMap', 6, this.map(m, 'shading_transmittancemap', 255, 255, 255, maps));
        gl.uniform1f(p.at.metalMore, m.values['shading.metallicoffset'] ?? 0);
        gl.uniform1i(p.at.sheet, i);
        gl.bindVertexArray(this.empty);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(out.data.buffer));
        gl.bindVertexArray(null);
        drop();
        await keep(name, out);
      }
    } finally { for (const t of made) gl.deleteTexture(t); }
  }

  visorGlow(v) { return times(this.look.team ? lin(TEAM_GLOW[this.look.team]) : v['emissive.basetint'], v['emissive.baseintensity']); }

  /** The lamps' colours in light, not mixed yet, for the export: {colors, rate, picture}. */
  lampColours() {
    const { emissive, team, tint } = this.look, c = emissive?.colors ?? [];
    if (team) return { colors: [lin(TEAM_GLOW[team])], rate: 0 };
    if (!c.length) return { colors: [tint.secondary], rate: 0 };
    return emissive.picture && c.length > 1 ? { colors: c.slice(0, 2).map(lin), rate: emissive.rate ?? 0.1, picture: emissive.picture } : { colors: c.slice(0, 3).map(lin), rate: emissive.rate ?? 100 };
  }

  lamps(seconds) {
    const { emissive, team, tint } = this.look;
    if (team) { const c = lin(TEAM_GLOW[team]); return [c, c, 0]; }
    const c = emissive?.colors ?? [];
    if (!c.length) return [tint.secondary, tint.secondary, 0]; // "match tint", taken as it is written
    if (emissive.picture && c.length > 1) return [lin(c[0]), lin(c[1]), emissive.rate ?? 0.1];
    const at = (shift) => 0.5 + 0.5 * Math.sin((seconds * (emissive.rate ?? 100) / 1000 + shift) * 2 * Math.PI);
    const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
    let now = lin(c[0]);
    if (c.length > 1) now = mix(now, lin(c[1]), at(0));
    if (c.length > 2) now = mix(now, lin(c[2]), at(1 / 3));
    return [now, now, 0];
  }

  targets(w, h) {
    const gl = this.gl;
    if (this.size?.[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    for (const x of this.screens ?? []) x();
    this.screens = [];
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const rb = (format) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h); this.screens.push(() => gl.deleteRenderbuffer(r)); return r; };
    this.msaa = gl.createFramebuffer();
    const colour = rb(gl.RGBA16F), depth = rb(gl.DEPTH_COMPONENT24);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colour);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const screen = (sw, sh) => {
      const t = gl.createTexture(), fb = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, sw, sh);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      this.screens.push(() => { gl.deleteTexture(t); gl.deleteFramebuffer(fb); });
      return { t, fb, w: sw, h: sh };
    };
    const half = (n, d) => Math.max(1, Math.round(n / d));
    this.full = screen(w, h); this.flag = screen(w, h);
    this.a = [screen(half(w, 4), half(h, 4)), screen(half(w, 4), half(h, 4))];
    this.b = [screen(half(w, 12), half(h, 12)), screen(half(w, 12), half(h, 12))];
  }

  eye() { const o = this.orbit; return [Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, o.y + Math.sin(o.pitch) * o.dist, Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist]; }
  fov() { return this.canvas.width / this.canvas.height < 0.7 ? 0.95 : 0.7; }

  /** The tag over the head as a picture, `k` times the game's own size, or nothing where it is not shown. */
  tag(k) { const L = this.look; return L.plate && this.plate ? this.plate.draw(L, L, L.tintHex ?? { primary: '#373737', secondary: '#717171' }, L.team, k) : null; }

  draw(seconds = performance.now() / 1000) {
    if (!this.parts) return;
    const gl = this.gl, c = this.canvas, ratio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.round(c.clientWidth * ratio)), h = Math.max(2, Math.round(c.clientHeight * ratio));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (this.dirty) this.paint();
    this.targets(w, h);
    const o = this.orbit, eye = this.eye(), fov = this.fov(), viewProj = mul(perspective(fov, w / h, 0.05, 30), lookAt(eye, [0, o.y, 0]));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.programs.back.p);
    gl.uniform3f(this.programs.back.at.back, ...(this.backdrop ?? [0.055, 0.062, 0.075]));
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    const p = this.programs.body, [lampA, lampB, speed] = this.lamps(seconds);
    gl.useProgram(p.p);
    gl.uniformMatrix4fv(p.at.viewProj, false, viewProj);
    gl.uniform3fv(p.at.eye, eye);
    gl.uniform1f(p.at.time, seconds % 1000);
    const picture = this.look.emissive?.picture;
    if (picture && this.runFor !== picture) { this.runTex = this.art(picture, false, this.runTex); this.runFor = picture; }
    for (const x of this.parts) {
      const m = x.material, v = m.values;
      gl.uniformMatrix4fv(p.at.model, false, x.model);
      this.bind(p, 'colour', 0, this.painted.get(x.sheetKey));
      this.bind(p, 'specMap', 1, this.map(m, 'shading_specmap', 0, 160, 0));
      this.bind(p, 'normalMap', 2, this.map(m, 'shading_normalmap', 128, 128, 255));
      this.bind(p, 'aoMap', 3, this.map(m, 'shading_heightaomap', 255, 255, 255));
      this.bind(p, 'clothMap', 4, this.map(m, 'shading_clothmap', 0, 0, 0));
      this.bind(p, 'glowMap', 5, this.map(m, 'emissive_map', 0, 0, 0));
      this.bind(p, 'runMap', 6, picture ? this.runTex : this.solid(255, 255, 255));
      this.bind(p, 'emoteMap', 7, this.emoteTex ?? this.solid(0, 0, 0));
      this.bind(p, 'throughMap', 8, this.map(m, 'shading_transmittancemap', 255, 255, 255));
      gl.uniform1f(p.at.through, v['shading.transmittancescale'] ?? 0);
      gl.uniform1f(p.at.metalMore, v['shading.metallicoffset'] ?? 0);
      if (m.visor) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.SRC_ALPHA); gl.enable(gl.CULL_FACE); gl.depthMask(false); }
      gl.uniform1i(p.at.visor, m.visor);
      gl.uniform1i(p.at.hasEmote, !!this.emoteTex);
      gl.uniform3fv(p.at.glowTint, this.visorGlow(v));
      gl.uniform3fv(p.at.emoteTint, times(v['emissive.emote.tint'], v['emissive.emote.intensity']));
      gl.uniform3fv(p.at.lampA, lampA); gl.uniform3fv(p.at.lampB, lampB);
      gl.uniform1f(p.at.lampPower, v['emissive.intensity'] ?? 1);
      gl.uniform1f(p.at.runSpeed, speed);
      gl.uniform1f(p.at.runScale, v['emissive.scrolling.vscale'] ?? 1);
      gl.bindVertexArray(x.vao);
      gl.drawElements(gl.TRIANGLES, x.count, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(true);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.full.fb);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindVertexArray(this.empty);
    const q = this.programs.blur;
    gl.useProgram(q.p);
    const blur = (from, to, dx, dy, cut) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb); gl.viewport(0, 0, to.w, to.h);
      this.bind(q, 'src', 0, from.t); gl.uniform2f(q.at.dir, dx, dy); gl.uniform1f(q.at.cut, cut);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    blur(this.full, this.a[0], 1 / this.a[0].w, 0, 1); blur(this.a[0], this.a[1], 0, 1 / this.a[0].h, 0);
    blur(this.a[1], this.b[0], 1 / this.b[0].w, 0, 0); blur(this.b[0], this.b[1], 0, 1 / this.b[0].h, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.flag.fb); gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.look.banner) this.drawBanner(eye, viewProj);
    const f = this.programs.finish;
    gl.useProgram(f.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    this.bind(f, 'src', 0, this.full.t); this.bind(f, 'glowA', 1, this.a[1].t); this.bind(f, 'glowB', 2, this.b[1].t); this.bind(f, 'flag', 3, this.flag.t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.look.plate && this.plate) this.drawPlate(eye, viewProj);
    gl.bindVertexArray(null);
  }

  /** The tag over the head, turned to the viewer. */
  drawPlate(eye, viewProj) {
    const L = this.look, h = this.head;
    if (this.plateDirty) { this.plateTex = this.sheet(this.plateTex, this.tag(2)); this.plateDirty = false; }
    const n = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
    const z = n(eye.map((v, i) => v - h[i])), x = n([z[2], 0, -z[0]]), y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    this.standing(this.plateTex, viewProj, h.map((v, i) => v + y[i] * PLATE.over), x.map((v) => v * PLATE.w), y.map((v) => v * PLATE.h));
  }

  /** The banner behind the suit, as at the cosmetics terminal. From behind it, it is left out: there it would only hide the suit. */
  drawBanner(eye, viewProj) {
    if (this.bannerDirty) { this.bannerTex = this.sheet(this.bannerTex, this.look.banner); this.bannerDirty = false; }
    const { foot, turn, w } = BANNER, s = Math.sin(turn), c = Math.cos(turn);
    if ((eye[0] - foot[0]) * s + (eye[2] - foot[2]) * c <= 0) return;
    this.standing(this.bannerTex, viewProj, foot, [w * c, 0, -w * s], [0, w * 2, 0]);
  }

  /** A flat picture as a texture for `standing`. */
  sheet(tex, canvas) {
    const gl = this.gl;
    tex ??= gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.filter(false);
    return tex;
  }

  /** Draws a sheet with the middle of its lower edge at `foot`. */
  standing(tex, viewProj, foot, across, up) {
    const gl = this.gl, p = this.programs.plate;
    gl.useProgram(p.p);
    gl.uniformMatrix4fv(p.at.viewProj, false, viewProj);
    gl.uniform3fv(p.at.foot, foot);
    gl.uniform3fv(p.at.across, across);
    gl.uniform3fv(p.at.up, up);
    this.bind(p, 'src', 0, tex);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
  }

  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    const step = (now) => {
      if (!this.running) return;
      if (this.spin && !this.held) this.orbit.yaw += (now - last) / 2600;
      last = now;
      this.tick?.(now / 1000);
      this.draw(now / 1000);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  stop() { this.running = false; }

  controls() {
    const c = this.canvas, o = this.orbit, fingers = new Map();
    let gap = 0;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); this.held = true; gap = 0; });
    c.addEventListener('pointermove', (e) => {
      const was = fingers.get(e.pointerId);
      if (!was) return;
      const dx = e.clientX - was[0], dy = e.clientY - was[1];
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (gap) this.zoom(gap / d);
        gap = d;
      } else if (e.buttons & 2 || e.shiftKey) this.lift(dy);
      else { o.yaw -= dx * 0.008; o.pitch = Math.max(-1.2, Math.min(1.35, o.pitch + dy * 0.006)); }
    });
    const up = (e) => { fingers.delete(e.pointerId); this.held = fingers.size > 0; gap = 0; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  }
  zoom(k) { this.orbit.dist = Math.max(0.45, Math.min(5, this.orbit.dist * k)); }
  lift(dy) { this.orbit.y = Math.max(0.1, Math.min(1.9, this.orbit.y + dy * 0.0016 * this.orbit.dist)); }
}
