// The chassis on show as a Blender scene: the suit with its gear, the banner,
// the tag, the lights and the camera, with every picture packed in the file.
//
// site/blend/chassis.blend.gz is the scene without anything in it; it is made
// by tools/chassis_blend.py, and the names used here are given there.

import { Blend } from './blend.js';
import { PLATE } from './plate.js';
import { BANNER } from './viewer.js';

const FPS = 30;
const turned = (x, y, z) => [x, -z, y]; // Blender's up is z

async function template() {
  const r = await fetch(new URL('../../blend/chassis.blend.gz', import.meta.url));
  if (!r.ok) throw new Error('The Blender scene could not be loaded. Check your connection and try again.');
  let blob = await r.blob();
  const [a, b] = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (a === 0x1f && b === 0x8b) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).blob(); // some servers unpack it themselves
  return new Blend(new Uint8Array(await blob.arrayBuffer()));
}

async function png(picture) {
  let c = picture;
  if (picture instanceof ImageData) { c = document.createElement('canvas'); c.width = picture.width; c.height = picture.height; c.getContext('2d').putImageData(picture, 0, 0); }
  const blob = await new Promise((done) => c.toBlob(done, 'image/png'));
  if (!blob) throw new Error('This device ran out of memory making the pictures.');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * A part as Blender keeps a mesh. The game splits a corner's vertex wherever its
 * normal or its place on the textures changes; here such corners share a vertex
 * again and keep those as their own.
 */
export function meshOf({ shape, run, model: m }) {
  const { position: P, normal: N, places, index } = shape, n = P.length / 3, same = new Map(), to = new Uint32Array(n), points = [];
  const point = (i) => { const [x, y, z] = P.subarray(3 * i, 3 * i + 3); points.push(...turned(...[0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]))); return points.length / 3 - 1; };
  const bits = new Uint32Array(P.buffer, P.byteOffset, P.length);
  for (let i = 0; i < n; i++) {
    const key = `${bits[3 * i]},${bits[3 * i + 1]},${bits[3 * i + 2]}`;
    let at = same.get(key);
    if (at === undefined) same.set(key, at = point(i));
    to[i] = at;
  }
  const faces = new Set(), edges = new Map(), ends = [], verts = [], sides = [], from = [];
  const edge = (a, b) => { const key = a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a; let e = edges.get(key); if (e === undefined) { edges.set(key, e = edges.size); ends.push(Math.min(a, b), Math.max(a, b)); } return e; };
  for (let i = 0; i < index.length; i += 3) {
    const own = [index[i], index[i + 1], index[i + 2]];
    let v = own.map((k) => to[k]);
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue; // no area
    const key = [...v].sort((a, b) => a - b).join();
    if (faces.has(key)) v = own.map(point); else faces.add(key); // two faces on the same three points: each its own
    verts.push(...v); from.push(...own);
    sides.push(edge(v[0], v[1]), edge(v[1], v[2]), edge(v[2], v[0]));
  }
  const normals = new Float32Array(from.length * 3);
  from.forEach((k, i) => {
    const [x, y, z] = N ? N.subarray(3 * k, 3 * k + 3) : [0, 0, 1], v = turned(...[0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z)), l = Math.hypot(...v) || 1;
    normals.set(v.map((q) => q / l), 3 * i);
  });
  const layer = (uv) => { const out = new Float32Array(from.length * 2); from.forEach((k, i) => { out[2 * i] = uv[2 * k]; out[2 * i + 1] = 1 - uv[2 * k + 1]; }); return out; }; // pictures start at the bottom there
  return {
    points: points.length / 3, edges: ends.length / 2, corners: from.length, faces: from.length / 3,
    layers: { position: [Float32Array.from(points), 3], '.edge_verts': [Int32Array.from(ends), 2], '.corner_vert': [Int32Array.from(verts), 1], '.corner_edge': [Int32Array.from(sides), 1], custom_normal: [normals, 3], UVMap: [layer(places[0]), 2], Lights: [layer(run), 2], Emote: [layer(places[1]), 2] },
  };
}

function fillMesh(f, me, d) {
  for (const [field, n] of [['totvert', d.points], ['totedge', d.edges], ['totloop', d.corners], ['totpoly', d.faces]]) f.set(me, field, n);
  const list = f.to(me, 'attribute_storage.dna_attributes'), size = f.struct.Attribute.size, keep = [];
  for (let i = 0; i < list.count; i++) {
    const name = f.text(f.to(list, 'name', i)), array = f.to(list, 'data', i), layer = d.layers[name];
    if (!layer) continue; // what is selected, and flat shading: neither is wanted
    f.refill(f.get(array, 'data'), layer[0]);
    f.set(array, 'size', layer[0].length / layer[1]);
    keep.push(list.data.slice(i * size, (i + 1) * size));
  }
  if (keep.length !== Object.keys(d.layers).length) throw new Error('The Blender scene is missing a mesh layer.');
  const all = new Uint8Array(keep.length * size);
  keep.forEach((x, i) => all.set(x, i * size));
  list.data = all; list.count = keep.length;
  f.set(me, 'attribute_storage.dna_attributes_num', keep.length);
  f.refill(f.get(me, 'poly_offset_indices'), Int32Array.from({ length: d.faces + 1 }, (_, i) => 3 * i));
}

function pack(f, image, bytes) {
  const file = f.part(image, 'PackedFile');
  f.set(file, 'size', bytes.length);
  f.refill(f.get(file, 'data'), bytes);
}

/** Changes a named Value or RGB node. */
function knob(f, owner, name, value) {
  const node = f.part(owner, 'bNode', (x) => f.get(x, 'name') === name), socket = f.to(node, 'outputs.first'), at = f.to(socket, 'default_value');
  f.set(at, 'value', Array.isArray(value) ? [...value, 1] : value);
}
/** The formula that a named node follows as the timeline runs. */
function formula(f, owner, name, text) {
  const curve = f.part(owner, 'FCurve', (x) => f.text(f.to(x, 'rna_path')).includes(`"${name}"`));
  f.set(f.to(curve, 'driver'), 'expression', text);
}

const num = (x) => String(+x.toFixed(6));

/** All the frames of an emote on one sheet, left to right and down. */
function sheetOf(frames) {
  const w = Math.max(...frames.map((x) => x.width)), h = Math.max(...frames.map((x) => x.height)), across = Math.ceil(Math.sqrt(frames.length)), down = Math.ceil(frames.length / across);
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = w * across; c.height = h * down;
  g.fillRect(0, 0, c.width, c.height);
  frames.forEach((x, i) => g.drawImage(x, i % across * w, Math.floor(i / across) * h, w, h));
  return { c, across, down };
}

/**
 * The scene as a Blob. `v` is the ChassisView with everything on it at full
 * size, `emote` {frames, fps, pause, once} or nothing, `say` hears how far it is.
 */
export async function blendScene(v, { emote = null, say = () => {} } = {}) {
  const f = await template(), kinds = { false: 'Suit', true: 'Visor' }, dress = {};
  const lamps = f.id('NT', 'Echo lamps'), time = `(frame-1)/${FPS}`;

  // Copies first: pictures and meshes are put in once every block is in place.
  const keys = [...new Set(v.parts.map((x) => x.sheetKey))], count = {}, fills = [];
  const called = (what) => { count[what] = (count[what] ?? 0) + 1; return count[what] > 1 ? `${what} ${count[what]}` : what; };
  for (const key of keys) {
    const part = v.parts.find((x) => x.sheetKey === key), { visor, values } = part.material, kind = kinds[visor], name = called(part.label.replace(/^(Right|Left) b/, 'B')), images = {};
    for (const what of ['colour', 'surface', 'normal', 'glow', ...(visor ? ['clear'] : [])]) images[what] = f.copy(f.id('IM', `${kind} ${what}`), `${name} ${what}`, []);
    const ma = dress[key] = f.copy(f.id('MA', kind), name, Object.entries(images).map(([what, im]) => [f.id('IM', `${kind} ${what}`), im]));
    fills.push([key, name, images]);
    if (visor) {
      knob(f, ma, 'Glow colour', v.visorGlow(values));
      knob(f, ma, 'Clear strength', values['shading.transmittancescale'] ?? 0);
      if (emote) {
        const { frames, fps, pause, once } = emote, { c, across, down } = sheetOf(frames), n = frames.length, round = n / fps + pause;
        // Which frame of the emote it is; the small extra keeps it from falling just short of a whole number.
        const at = once ? `floor(${time}*${num(fps)}+0.001)` : `floor(fmod(${time},${num(round)})*${num(fps)}+0.001)`;
        knob(f, ma, 'Emote colour', values['emissive.emote.tint'] ?? [1, 1, 1]);
        knob(f, ma, 'Emote strength', values['emissive.emote.intensity'] ?? 1);
        knob(f, ma, 'Emote width', 1 / across); knob(f, ma, 'Emote height', 1 / down);
        formula(f, ma, 'Emote column', `fmod(${at},${across})`);
        formula(f, ma, 'Emote row', `${down - 1}-floor(${at}/${across})`);
        formula(f, ma, 'Emote on', `${at}<${n}`);
        emote.sheet ??= c;
        emote.round = round;
      } else formula(f, ma, 'Emote on', '0');
    } else {
      knob(f, ma, 'Lights strength', values['emissive.intensity'] ?? 1);
      knob(f, ma, 'Lights scale', values['emissive.scrolling.vscale'] ?? 1);
    }
  }
  const bodies = [], named = {};
  for (const x of v.parts) {
    const kind = kinds[x.material.visor] + ' part', name = (named[x.label] = (named[x.label] ?? 0) + 1) > 1 ? `${x.label} ${named[x.label]}` : x.label;
    const me = f.copy(f.id('ME', kind), name, [[f.id('MA', kinds[x.material.visor]), dress[x.sheetKey]]]);
    f.enlist(f.copy(f.id('OB', kind), name, [[f.id('ME', kind), me]]), f.id('OB', kind));
    bodies.push([me, x]);
  }
  const drop = (...ids) => ids.forEach(([code, name]) => f.remove(f.id(code, name)));
  for (const kind of ['Suit', 'Visor']) {
    drop(['OB', kind + ' part'], ['ME', kind + ' part'], ['MA', kind], ...['colour', 'surface', 'normal', 'glow'].map((w) => ['IM', `${kind} ${w}`]));
  }
  drop(['IM', 'Visor clear']);

  // The lamps, shared by everything the suit is made of.
  const { colors, rate, picture } = v.lampColours(), wave = (shift) => `0.5+0.5*sin((${time}*${num(rate / 1000)}+${num(shift)})*${num(2 * Math.PI)})`;
  colors.forEach((c, i) => knob(f, lamps, `Colour ${i + 1}`, c));
  formula(f, lamps, 'Change 1', picture ? '1' : colors.length > 1 ? wave(0) : '0');
  formula(f, lamps, 'Change 2', !picture && colors.length > 2 ? wave(1 / 3) : '0');
  formula(f, lamps, 'Run', picture ? `${time}*${num(rate)}` : '0');

  // Banner and tag.
  const { look, head } = v, tag = v.tag(4);
  for (const [name, canvas] of [['Banner', look.banner], ['Tag', tag]]) {
    if (canvas) pack(f, f.id('IM', name), await png(canvas));
    else drop(['OB', name], ['ME', name], ['MA', name], ['IM', name]);
  }
  if (look.banner) { const ob = f.id('OB', 'Banner'); f.set(ob, 'loc', turned(...BANNER.foot)); f.set(ob, 'rot', [0, 0, BANNER.turn]); f.set(ob, 'size', [BANNER.w / 2.048, 1, BANNER.w / 2.048]); }
  if (tag) f.set(f.id('OB', 'Tag'), 'loc', turned(...head));
  if (picture) pack(f, f.id('IM', 'Lights'), await png(picture));
  if (emote?.sheet) pack(f, f.id('IM', 'Emote'), await png(emote.sheet)); else if (!v.parts.some((x) => x.material.visor)) drop(['IM', 'Emote']);

  // The camera, where the page's is.
  const camera = f.id('OB', 'Camera'), lens = f.id('CA', 'Camera'), scene = f.id('SC', 'Echo VR chassis');
  f.set(camera, 'loc', turned(...v.eye()));
  f.set(camera, 'rot', [Math.PI / 2 - v.orbit.pitch, 0, v.orbit.yaw]);
  f.set(lens, 'lens', f.get(lens, 'sensor_y') / 2 / Math.tan(v.fov() / 2));
  f.set(scene, 'r.xsch', 2 * Math.round(f.get(scene, 'r.ysch') * v.canvas.width / v.canvas.height / 2));
  const long = emote?.sheet ? emote.round : colors.length > 1 && !picture ? 1000 / (rate || 100) : 10;
  f.set(scene, 'r.efra', Math.max(1, Math.min(100000, Math.round(long * FPS))));
  if (emote?.sheet) f.set(scene, 'r.cfra', 1 + Math.round(emote.frames.length / 2 / emote.fps * FPS)); // opens in the middle of the emote

  say('Building the meshes…');
  await new Promise((done) => setTimeout(done));
  for (const [me, x] of bodies) fillMesh(f, me, meshOf(x));

  const total = fills.reduce((n, [, , images]) => n + Object.keys(images).length, 0);
  let done = 0;
  for (const [key, , images] of fills) {
    await v.bake(key, async (what, picture) => {
      say(`Painting full-size textures, ${++done} of ${total}…`);
      pack(f, images[what], await png(picture));
    });
  }
  return new Blob(f.pieces(), { type: 'application/x-blender' });
}
