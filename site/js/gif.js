// Animated GIFs, for emotes: written here, read with the browser's decoder.

/** frames: ImageData of one size, taken as brightness. */
export function writeGif(frames, fps) {
  const { width: w, height: h } = frames[0], out = [];
  const word = (n) => out.push(n & 255, n >> 8);
  out.push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  word(w); word(h); out.push(0xf6, 0, 0); // 128 greys
  for (let i = 0; i < 128; i++) { const v = Math.round(i * 255 / 127); out.push(v, v, v); }
  out.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  for (const f of frames) {
    out.push(0x21, 0xf9, 4, 4); word(Math.max(2, Math.round(100 / fps))); out.push(0, 0);
    out.push(0x2c); word(0); word(0); word(w); word(h); out.push(0);
    const px = new Uint8Array(w * h);
    for (let i = 0; i < px.length; i++) px[i] = Math.max(f.data[4 * i], f.data[4 * i + 1], f.data[4 * i + 2]) * f.data[4 * i + 3] / 255 / 255 * 127 + 0.5;
    out.push(7);
    const data = lzw(px, 7);
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); out.push(n); for (let j = 0; j < n; j++) out.push(data[i + j]); }
    out.push(0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}
function lzw(px, bits) {
  const clear = 1 << bits, out = [];
  let next = clear + 2, size = bits + 1, buffer = 0, held = 0, table = new Map();
  const put = (code) => { buffer |= code << held; held += size; while (held >= 8) { out.push(buffer & 255); buffer >>>= 8; held -= 8; } };
  put(clear);
  let word = px[0];
  for (let i = 1; i < px.length; i++) {
    const key = word << 8 | px[i], known = table.get(key);
    if (known !== undefined) { word = known; continue; }
    put(word);
    if (next < 4096) { table.set(key, next); if (next++ === 1 << size) size++; }
    else { put(clear); table = new Map(); next = clear + 2; size = bits + 1; }
    word = px[i];
  }
  put(word); put(clear + 1);
  if (held) out.push(buffer & 255);
  return out;
}

/** The frames of an animated picture as {frames: canvases, fps}. */
export async function readFrames(blob, most = 120) {
  if (!('ImageDecoder' in window)) throw new Error('This browser cannot open animations. Chrome, Edge and Firefox can.');
  const d = new window.ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type || 'image/gif' });
  await d.tracks.ready; await d.completed;
  const n = Math.min(d.tracks.selectedTrack.frameCount, most), frames = [];
  let time = 0;
  for (let i = 0; i < n; i++) {
    const { image } = await d.decode({ frameIndex: i }), c = document.createElement('canvas');
    c.width = image.displayWidth; c.height = image.displayHeight;
    c.getContext('2d').drawImage(image, 0, 0);
    time += image.duration ?? 100000;
    image.close();
    frames.push(c);
  }
  return { frames, fps: Math.max(1, Math.min(30, Math.round(1e6 * n / time))) };
}
