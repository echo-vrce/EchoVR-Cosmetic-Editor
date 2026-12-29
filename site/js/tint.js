// What Echo VR does with a cosmetic's colours, worked out from the game's own
// shader (gui_color_mask_ps) and the code that fills in its three colours.
//
//   seen = saturate(red * A + green * B + blue * C), in linear light, alpha too.
//
// The picture's own alpha is never used for tinted cosmetics: black is
// see-through, and dark colours are half see-through. The editor's app has the
// same rules in Data/tintpreview.go; the two must agree.
//
// Tags and banners also have a layer underneath, which shows through where the
// picture is red: a grey copy of the pattern the player wears, times the accent
// colour. Without a pattern (or with the Default one) it is the plain accent.
// The app's preview always shows it plain.

export const KINDS = {
  tag: { name: 'Tag', plural: 'Tags', w: 2048, h: 512, slots: { r: 'secondary', g: null, b: 'primary' }, under: true, blurb: 'The strip your name sits on', app: 'Tags', chassis: true },
  banner: { name: 'Banner', plural: 'Banners', w: 2048, h: 4096, slots: { r: 'secondary', g: 'secondary', b: 'primary' }, under: true, blurb: 'The tall flag behind your profile', app: 'Banners', chassis: true },
  emblem: { name: 'Emblem', plural: 'Emblems', w: 512, h: 512, slots: { r: 'white', g: null, b: 'primary' }, blurb: 'Your icon, on the banner and suit', app: 'Decals', chassis: true },
  pip: { name: 'Pip', plural: 'Pips', w: 1024, h: 512, slots: { r: 'primary', g: null, b: 'secondary' }, blurb: 'The small plate for your level', app: 'Pips', chassis: true },
  pattern: { name: 'Pattern', plural: 'Patterns', w: 1024, h: 1024, slots: { r: 'secondary', g: null, b: 'primary' }, cloth: true, tiles: true, blurb: 'Fabric print across the whole suit', app: 'Patterns', chassis: true },
  medal: { name: 'Medal', plural: 'Medals', w: 512, h: 512, full: true, blurb: 'Full colour, low on your banner', app: 'Medals', chassis: true },
  emote: { name: 'Emote', plural: 'Emotes', w: 256, h: 256, glow: true, blurb: 'Animated face for your visor', app: 'Emotes', chassis: true },
  tint: { name: 'Tint', plural: 'Tints', blurb: 'The two colours everything wears', app: 'Tints', chassis: true },
  emissive: { name: 'Emissive', plural: 'Emissives', blurb: 'The light strips on your suit', app: 'Emissives', chassis: true },
  title: { name: 'Title', plural: 'Titles', blurb: 'The words under your name', app: 'Titles', chassis: true },
};
/** Where the worn pattern lies: how often it repeats across and down, and from where. From the game's canvases e0c230a7e461f3e5 and 2f544c95a8289028. */
const LAID = { tag: [576 / 460, 144 / 460, 139 / 460, 176 / 460], banner: [1, 2, 0, 0] };
export const isArt = (kind) => !!KINDS[kind]?.w;
export const isSlotted = (kind) => !!KINDS[kind]?.slots;

export const hexToRgb = (h) => { const n = parseInt(h.replace('#', '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3'), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
export const rgbToHex = (r, g, b) => '#' + ((1 << 24) + (Math.round(r) << 16) + (Math.round(g) << 8) + Math.round(b)).toString(16).slice(1);
export const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export const LINEAR = Float64Array.from({ length: 256 }, (_, i) => toLinear(i / 255));

/** A slot's colour as [r, g, b, a] in linear light (or as stored, on cloth). */
export function slotColour(kind, channel, tint) {
  const k = KINDS[kind], what = k.slots?.[channel];
  if (!what) return [0, 0, 0, 0];
  const rgb = what === 'white' ? [1, 1, 1] : hexToRgb(tint[what]).map((v) => v / 255);
  return [...(k.cloth ? rgb : rgb.map(toLinear)), 1];
}

/**
 * What the game stores of an edited pixel: its colour over black, since alpha
 * is not used. `clean` treats a blend of two pure slot colours (the smooth edge
 * between two shapes) as shares of each, so no dark seam shows between them.
 * Returns linear light, or stored values on cloth.
 */
function stored(r, g, b, a, k, clean) {
  const sum = r + g + b;
  const share = k.cloth || (clean && sum > 242 && sum < 268 && Math.max(r, g, b) < 252);
  return share ? [r / 255 * a, g / 255 * a, b / 255 * a] : [LINEAR[r] * a, LINEAR[g] * a, LINEAR[b] * a];
}

/** The exact picture to hand to the game, from an edited one. Changes `img`. */
export function bake(img, kind, clean) {
  const k = KINDS[kind], d = img.data;
  if (k.full) return img;
  for (let i = 0; i < d.length; i += 4) {
    if (k.glow) {
      const v = Math.max(d[i], d[i + 1], d[i + 2]) * d[i + 3] / 255;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
      continue;
    }
    const s = stored(d[i], d[i + 1], d[i + 2], d[i + 3] / 255, k, clean);
    for (let c = 0; c < 3; c++) d[i + c] = Math.round((k.cloth ? s[c] : toSrgb(s[c])) * 255);
    // The game does not read alpha here; it stays the outline, as in its own pictures.
    if (k.cloth) d[i + 3] = 255;
  }
  return img;
}

/** One baked pixel as the game shows it: [r, g, b, a], 0..255. `grey` is the worn pattern there. The reference the shader below is tested against. */
export function seen(r, g, b, kind, tint, grey = 255) {
  const k = KINDS[kind];
  const t = k.cloth ? [r / 255, g / 255, b / 255] : [LINEAR[r], LINEAR[g], LINEAR[b]];
  const [A, B, C] = ['r', 'g', 'b'].map((c) => slotColour(kind, c, tint));
  const own = k.under ? [0, 0, 0, 0] : A;
  const out = [0, 1, 2, 3].map((i) => Math.min(1, t[0] * own[i] + t[1] * B[i] + t[2] * C[i]));
  if (k.cloth) return [...out.slice(0, 3).map((v) => v * 255), 255];
  if (k.under) {
    const below = t[0] * (1 - out[3]), a = out[3] + below;
    if (a > 0) for (let i = 0; i < 3; i++) out[i] = (out[i] * out[3] + A[i] * LINEAR[grey] * below) / a;
    out[3] = a;
  }
  return [...out.slice(0, 3).map((v) => toSrgb(v) * 255), out[3] * 255];
}

const FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D art, worn; uniform vec4 A, B, C, laid; uniform bool cloth, under, clean, glow, baked;
vec3 dec(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec4 t = texture(art, uv);
  if (glow) { float v = max(t.r, max(t.g, t.b)) * t.a; o = vec4(enc(min(v * vec3(0.18, 0.78, 1.0) + pow(v, 6.0) * 0.35, 1.0)), 1); return; }
  float sum = t.r + t.g + t.b;
  bool share = cloth || (clean && sum > 0.949 && sum < 1.051 && max(t.r, max(t.g, t.b)) < 0.988);
  vec3 s = (share ? t.rgb : dec(t.rgb)) * (baked ? 1.0 : t.a);
  vec4 c = clamp((under ? vec4(0) : s.r * A) + s.g * B + s.b * C, 0.0, 1.0);
  if (cloth) { o = vec4(c.rgb, 1); return; }
  if (under) { float below = s.r * (1.0 - c.a), a = c.a + below; c = vec4(a > 0.0 ? (c.rgb * c.a + A.rgb * texture(worn, uv * laid.xy + laid.zw).rgb * below) / a : vec3(0), a); }
  o = vec4(enc(c.rgb), c.a);
}`;

let gl, canvas, at, texture, wornTexture, wornNow;
function setup() {
  canvas = document.createElement('canvas');
  gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return false;
  canvas.addEventListener('webglcontextlost', () => { gl = undefined; canvas = undefined; });
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, '#version 300 es\nout vec2 uv; void main() { uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0; gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0, 1); }'], [gl.FRAGMENT_SHADER, FS]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p); gl.useProgram(p);
  at = Object.fromEntries('A B C cloth under clean glow baked art worn laid'.split(' ').map((n) => [n, gl.getUniformLocation(p, n)]));
  gl.uniform1i(at.art, 0); gl.uniform1i(at.worn, 1);
  wornTexture = gl.createTexture(); wornNow = undefined;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, wornTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); // it repeats, the default
  gl.activeTexture(gl.TEXTURE0);
  texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  return true;
}

/** Hands the worn pattern's grey copy to the card, decoded to linear light by it as in the game. */
function putOn(pattern) {
  if (wornNow === pattern) return;
  wornNow = pattern;
  gl.activeTexture(gl.TEXTURE1);
  if (pattern) gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, pattern);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.of(255, 255, 255, 255));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.activeTexture(gl.TEXTURE0);
}

/**
 * Tints an edited picture as the game would. Returns a canvas of the same size
 * that is reused by the next call: draw it somewhere straight away. `pattern`
 * is the grey copy of the worn pattern (see worn.js), for tags and banners.
 */
export function tinted(source, kind, tint, { clean = true, baked = false, pattern = null } = {}) {
  const k = KINDS[kind];
  if (k.full) return source;
  if (!gl && !setup()) return tintedSlowly(source, kind, tint, clean, baked, pattern);
  if (canvas.width !== source.width || canvas.height !== source.height) { canvas.width = source.width; canvas.height = source.height; }
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (k.under) { putOn(pattern); gl.uniform4fv(at.laid, LAID[kind]); }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  if (k.slots) for (const [u, c] of [['A', 'r'], ['B', 'g'], ['C', 'b']]) gl.uniform4fv(at[u], slotColour(kind, c, tint));
  gl.uniform1i(at.cloth, !!k.cloth); gl.uniform1i(at.under, !!k.under); gl.uniform1i(at.clean, clean); gl.uniform1i(at.glow, !!k.glow); gl.uniform1i(at.baked, baked);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return canvas;
}

function tintedSlowly(source, kind, tint, clean, baked, pattern) {
  const c = new OffscreenCanvas(source.width, source.height), g = c.getContext('2d');
  g.drawImage(source, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  if (!baked) bake(img, kind, clean);
  const worn = KINDS[kind].under && pattern?.getContext('2d').getImageData(0, 0, pattern.width, pattern.height), [sx, sy, ox, oy] = LAID[kind] ?? [];
  const greyAt = (i) => { const x = (i / 4 % c.width + 0.5) / c.width * sx + ox, y = (Math.floor(i / 4 / c.width) + 0.5) / c.height * sy + oy; return worn.data[4 * (Math.floor(y % 1 * worn.height) * worn.width + Math.floor(x % 1 * worn.width))]; };
  if (!KINDS[kind].glow) for (let i = 0; i < d.length; i += 4) { const s = seen(d[i], d[i + 1], d[i + 2], kind, tint, worn ? greyAt(i) : 255); d[i] = s[0]; d[i + 1] = s[1]; d[i + 2] = s[2]; d[i + 3] = s[3]; }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * The tints beyond the two: colours that fill two of the game's slots at once,
 * or one of them partly, so it mixes a third, fourth... out of the player's
 * two. [hex, name, what it does], only those that really look different.
 */
const mixed = {};
export function mixes(kind) {
  const k = KINDS[kind];
  if (!k?.slots) return [];
  if (mixed[kind]) return mixed[kind];
  const names = { primary: 'Main', secondary: 'Accent', white: 'White' }, half = k.cloth ? 128 : 188; // half the light, as stored
  // On a banner red only shows where nothing else is: green is what mixes.
  const other = k.slots.g ? 1 : 0, [X, Y] = [names[k.slots[other ? 'g' : 'r']], names[k.slots.b]];
  const hexOf = (x, y) => rgbToHex(...(other ? [0, x, y] : [x, 0, y])), weak = k.cloth ? 'Dark' : 'Faded', weakly = k.cloth ? 'a darker' : 'a half see-through';
  const probe = { primary: '#3a62a0', secondary: '#b86a30' }, look = (c) => seen(...hexToRgb(c), kind, probe);
  const taken = ['#ff0000', '#0000ff', '#000000'].map(look), out = [];
  for (const [c, name, what] of [
    [hexOf(255, 255), 'Both', `${X} and ${Y} added together, brighter`],
    ...(k.under && !other ? [[hexOf(255, half), 'Blend', `half ${X}, half ${Y}`], [hexOf(half, half), 'Soft blend', `half ${X}, half ${Y}, a little see-through`]] : [[hexOf(half, half), 'Blend', `half ${X}, half ${Y}`]]),
    [hexOf(half, 255), `${Y} plus`, `all of ${Y} with half of ${X} added`],
    [hexOf(255, half), `${X} plus`, `all of ${X} with half of ${Y} added`],
    [hexOf(0, half), `${weak} ${Y}`, `${weakly} ${Y}`],
    [hexOf(half, 0), `${weak} ${X}`, `${weakly} ${X}`],
  ]) {
    const s = look(c);
    if (taken.some((t) => t.every((v, i) => Math.abs(v - s[i]) < 6))) continue;
    taken.push(s);
    out.push([c, name, what]);
  }
  return mixed[kind] = out;
}

/** How a plain colour ends up in the game, as CSS. */
export function seenCss(hex, kind, tint, clean) {
  if (!isSlotted(kind)) return hex;
  const k = KINDS[kind], rgb = hexToRgb(hex), s = seen(...(clean && !k.cloth ? stored(...rgb, 1, k, true).map((v) => Math.round(toSrgb(v) * 255)) : rgb), kind, tint);
  return `rgba(${s.slice(0, 3).map(Math.round)},${(s[3] / 255).toFixed(3)})`;
}
/** Whether a plain colour shows the worn pattern: on tags and banners what has red in it, as far as nothing covers it. */
export function isPatterned(hex, kind) {
  if (!KINDS[kind]?.under) return false;
  const tint = { primary: '#000000', secondary: '#ffffff' }, [a, b] = [255, 0].map((grey) => seen(...hexToRgb(hex), kind, tint, grey));
  return a[3] > 20 && Math.abs(a[0] - b[0]) > 60;
}
