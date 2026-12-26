// Shapes, all drawn for this site, as SVG paths in a 100 x 100 box.

const P = (n) => +n.toFixed(2);
const ngon = (n, turn = -90, r = 50) => 'M' + Array.from({ length: n }, (_, i) => { const a = (turn + i * 360 / n) * Math.PI / 180; return `${P(50 + r * Math.cos(a))} ${P(50 + r * Math.sin(a))}`; }).join('L') + 'Z';
const star = (n, inner, turn = -90) => 'M' + Array.from({ length: n * 2 }, (_, i) => { const a = (turn + i * 180 / n) * Math.PI / 180, r = i % 2 ? inner : 50; return `${P(50 + r * Math.cos(a))} ${P(50 + r * Math.sin(a))}`; }).join('L') + 'Z';
const circle = (x, y, r) => `M${P(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const gear = (n) => { const p = []; for (let i = 0; i < n; i++) for (const [o, r] of [[-0.3, 38], [-0.2, 50], [0.2, 50], [0.3, 38]]) { const a = (i + o) * 2 * Math.PI / n; p.push(`${P(50 + r * Math.cos(a))} ${P(50 + r * Math.sin(a))}`); } return 'M' + p.join('L') + 'Z' + circle(50, 50, 17); };
const wave = (() => { let s = 'M0 62'; for (let i = 0; i < 2; i++) s += `C${i * 50 + 12} 28 ${i * 50 + 20} 28 ${i * 50 + 25} 45S${i * 50 + 42} 70 ${i * 50 + 50} 62`; return s + 'V100H0Z'; })();
const splat = (() => { const r = [48, 26, 42, 24, 50, 28, 38, 25, 47, 27, 40, 23, 49, 26, 36, 25], q = r.map((v, i) => { const a = i / r.length * 2 * Math.PI; return [50 + v * Math.cos(a), 50 + v * Math.sin(a)]; }); let s = ''; q.forEach((p, i) => { const n = q[(i + 1) % q.length], m = [(p[0] + n[0]) / 2, (p[1] + n[1]) / 2]; s += i ? `Q${P(p[0])} ${P(p[1])} ${P(m[0])} ${P(m[1])}` : `M${P(m[0])} ${P(m[1])}`; }); const f = q[0], g = q[1]; return s + `Q${P(f[0])} ${P(f[1])} ${P((f[0] + g[0]) / 2)} ${P((f[1] + g[1]) / 2)}Z`; })();

/** id: [name, group, path]. Holes come from the even-odd rule. */
export const SHAPES = {
  rect: ['Rectangle', 'Basic', 'M0 0H100V100H0Z'],
  round: ['Rounded', 'Basic', null],
  circle: ['Circle', 'Basic', circle(50, 50, 50)],
  triangle: ['Triangle', 'Basic', 'M50 0L100 100H0Z'],
  right: ['Corner', 'Basic', 'M0 0L100 100H0Z'],
  diamond: ['Diamond', 'Basic', 'M50 0L100 50L50 100L0 50Z'],
  pentagon: ['Pentagon', 'Basic', ngon(5)],
  hexagon: ['Hexagon', 'Basic', 'M25 0H75L100 50L75 100H25L0 50Z'],
  octagon: ['Octagon', 'Basic', 'M29 0H71L100 29V71L71 100H29L0 71V29Z'],
  slant: ['Slant', 'Basic', 'M22 0H100L78 100H0Z'],
  trapezoid: ['Trapezoid', 'Basic', 'M18 0H82L100 100H0Z'],
  half: ['Half circle', 'Basic', 'M0 100A50 100 0 0 1 100 100Z'],
  quarter: ['Quarter', 'Basic', 'M0 0A100 100 0 0 1 100 100H0Z'],
  ring: ['Ring', 'Basic', circle(50, 50, 50) + circle(50, 50, 34)],
  frame: ['Frame', 'Basic', 'M0 0H100V100H0ZM12 12V88H88V12Z'],
  plus: ['Plus', 'Basic', 'M34 0H66V34H100V66H66V100H34V66H0V34H34Z'],
  cross: ['Cross', 'Basic', 'M18 0L50 32L82 0L100 18L68 50L100 82L82 100L50 68L18 100L0 82L32 50L0 18Z'],

  cut: ['Cut plate', 'Plates', 'M10 0H100V68L90 100H0V32Z'],
  notch: ['Notched plate', 'Plates', 'M6 0H94L100 24V76L94 100H62L58 86H42L38 100H6L0 76V24Z'],
  tech: ['Tech plate', 'Plates', 'M0 18L6 0H46L50 12H88L100 48V82L94 100H54L50 88H12L0 52Z'],
  arrowplate: ['Arrow plate', 'Plates', 'M0 0H82L100 50L82 100H0L14 50Z'],
  ribbon: ['Ribbon', 'Plates', 'M0 14H14V0H86V14H100L92 50L100 86H86V100H14V86H0L8 50Z'],
  ticket: ['Ticket', 'Plates', 'M0 0H100V34A16 16 0 0 0 100 66V100H0V66A16 16 0 0 0 0 34Z'],
  brush: ['Brush stroke', 'Plates', 'M3 30L12 12L20 18L44 4L52 10L97 2L92 24L100 38L94 58L98 78L80 88L72 82L40 98L30 92L6 96L10 74L0 60L8 46Z'],
  torn: ['Torn edge', 'Plates', 'M0 0H100V72L92 88L86 70L77 96L69 74L60 90L52 68L43 100L34 76L27 92L18 70L9 86L0 74Z'],
  pennant: ['Pennant', 'Plates', 'M0 0H100V78L50 100L0 78Z'],
  swallow: ['Swallowtail', 'Plates', 'M0 0H100V100L50 82L0 100Z'],
  shield: ['Shield', 'Plates', 'M50 0C66 9 82 13 100 13V48C100 74 80 91 50 100C20 91 0 74 0 48V13C18 13 34 9 50 0Z'],
  crest: ['Crest', 'Plates', 'M0 0H36L50 10L64 0H100V56L50 100L0 56Z'],
  bracket: ['Brackets', 'Plates', 'M0 0H26V10H10V90H26V100H0ZM100 0H74V10H90V90H74V100H100Z'],

  star: ['Star', 'Symbols', star(5, 21)],
  star4: ['Sparkle', 'Symbols', 'M50 0C54 34 66 46 100 50C66 54 54 66 50 100C46 66 34 54 0 50C34 46 46 34 50 0Z'],
  star6: ['Six-point star', 'Symbols', star(6, 28)],
  burst: ['Burst', 'Symbols', star(12, 36)],
  shuriken: ['Shuriken', 'Symbols', 'M50 0L62 30L100 28L72 52L82 92L50 72L20 100L28 60L0 38L36 32Z' + circle(50, 50, 8)],
  bolt: ['Lightning', 'Symbols', 'M62 0L14 56H44L32 100L86 38H55Z'],
  heart: ['Heart', 'Symbols', 'M50 96C18 72 0 54 0 30C0 12 13 3 27 3C38 3 46 9 50 18C54 9 62 3 73 3C87 3 100 12 100 30C100 54 82 72 50 96Z'],
  flame: ['Flame', 'Symbols', 'M54 0C60 22 88 34 88 64C88 86 71 100 50 100C28 100 12 85 12 64C12 48 22 40 27 27C33 33 36 38 37 46C47 36 55 20 54 0ZM51 92C62 92 69 84 69 73C69 61 57 56 55 43C46 52 33 60 33 74C33 85 40 92 51 92Z'],
  drop: ['Drop', 'Symbols', 'M50 0C60 24 86 42 86 66A36 34 0 0 1 14 66C14 42 40 24 50 0Z'],
  moon: ['Moon', 'Symbols', 'M66 2A50 50 0 1 0 98 66A40 40 0 1 1 66 2Z'],
  sun: ['Sun', 'Symbols', star(16, 38) + circle(50, 50, 29)],
  planet: ['Planet', 'Symbols', 'M50 18A32 32 0 0 1 80 39C94 32 101 26 99 22C97 18 87 19 75 23L70 18C86 12 99 10 100 20C101 31 82 47 56 59C29 71 4 76 1 66C-1 58 8 48 21 39L20 46C11 53 6 59 8 62C10 65 18 64 27 61A32 32 0 0 1 50 18ZM81 52A32 32 0 0 1 36 79C54 74 71 64 81 52Z'],
  crown: ['Crown', 'Symbols', 'M0 22L26 48L50 8L74 48L100 22L88 78H12ZM12 84H88V96H12Z'],
  skull: ['Skull', 'Symbols', 'M50 0C78 0 96 18 96 44C96 60 89 70 78 75V92L69 100H31L22 92V75C11 70 4 60 4 44C4 18 22 0 50 0ZM30 38A12 12 0 1 0 30 62A12 12 0 1 0 30 38ZM70 38A12 12 0 1 0 70 62A12 12 0 1 0 70 38ZM50 61L43 74H57ZM39 84V100H43V84ZM57 84V100H61V84Z'],
  crosshair: ['Crosshair', 'Symbols', 'M46 0H54V14A36 36 0 0 1 86 46H100V54H86A36 36 0 0 1 54 86V100H46V86A36 36 0 0 1 14 54H0V46H14A36 36 0 0 1 46 14ZM50 24A26 26 0 1 0 50 76A26 26 0 1 0 50 24Z' + circle(50, 50, 7)],
  disc: ['Disc', 'Symbols', circle(50, 50, 50) + circle(50, 50, 41) + circle(50, 50, 33) + circle(50, 50, 16)],
  gear: ['Gear', 'Symbols', gear(9)],
  atom: ['Atom', 'Symbols', circle(50, 50, 9) + [0, 60, 120].map((d) => { const r = d * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), e = (a, b) => `M${P(50 - a * c)} ${P(50 - a * s)}A${a} ${b} ${d} 1 0 ${P(50 + a * c)} ${P(50 + a * s)}A${a} ${b} ${d} 1 0 ${P(50 - a * c)} ${P(50 - a * s)}Z`; return e(50, 18) + e(45, 13); }).join('')],
  eye: ['Eye', 'Symbols', 'M0 50C18 24 34 14 50 14S82 24 100 50C82 76 66 86 50 86S18 76 0 50ZM50 26A24 24 0 1 0 50 74A24 24 0 1 0 50 26Z' + circle(50, 50, 13)],
  note: ['Music note', 'Symbols', 'M34 8L92 0V72A17 14 0 1 1 82 60V24L44 30V84A17 14 0 1 1 34 72Z'],
  paw: ['Paw', 'Symbols', 'M50 46C68 46 86 70 82 86C78 100 62 92 50 92S22 100 18 86C14 70 32 46 50 46Z' + 'M14 34a11 14 0 1 0 .1 0ZM36 8a11 15 0 1 0 .1 0ZM64 8a11 15 0 1 0 .1 0ZM86 34a11 14 0 1 0 .1 0Z'],
  splat: ['Splat', 'Symbols', splat],

  cat: ['Cat', 'Creatures', 'M6 2L30 20C42 16 58 16 70 20L94 2V56C94 82 74 98 50 98S6 82 6 56ZM28 48L46 58C44 66 30 66 28 48ZM72 48L54 58C56 66 70 66 72 48ZM44 74H56L50 82Z'],
  fox: ['Fox', 'Creatures', 'M0 0L32 22H68L100 0L92 58L50 100L8 58ZM24 46L44 56L30 60ZM76 46L56 56L70 60ZM42 84H58L50 93Z'],
  ghost: ['Ghost', 'Creatures', 'M50 0C78 0 92 20 92 46V100L78 88L64 100L50 88L36 100L22 88L8 100V46C8 20 22 0 50 0ZM34 34A8 11 0 1 0 34 56A8 11 0 1 0 34 34ZM66 34A8 11 0 1 0 66 56A8 11 0 1 0 66 34Z'],
  robot: ['Robot', 'Creatures', 'M46 0H54V14H82L92 24V82L82 92H62V100H38V92H18L8 82V24L18 14H46ZM0 40H5V66H0ZM95 40H100V66H95ZM20 34V52H44V34ZM56 34V52H80V34ZM26 66V76H74V66Z'],
  alien: ['Alien', 'Creatures', 'M50 0C80 0 98 20 96 46C94 74 68 100 50 100S6 74 4 46C2 20 20 0 50 0ZM16 42C18 62 32 70 44 68C44 54 32 42 16 42ZM84 42C82 62 68 70 56 68C56 54 68 42 84 42Z'],
  bird: ['Bird', 'Creatures', 'M0 30C22 22 38 32 50 50C62 32 78 22 100 30C88 36 82 44 78 54C72 70 62 74 58 74L50 96L42 74C38 74 28 70 22 54C18 44 12 36 0 30Z'],
  wing: ['Wing', 'Creatures', 'M100 4C60 0 20 10 0 34C12 34 20 34 26 36C20 40 14 46 12 54C22 50 32 50 38 52C32 58 30 64 30 72C38 66 46 64 52 66C48 72 48 80 50 88C72 78 96 48 100 4Z'],
  spider: ['Spider', 'Creatures', 'M50 28C60 28 64 36 62 44C72 48 74 62 70 72C66 84 58 88 50 88S34 84 30 72C26 62 28 48 38 44C36 36 40 28 50 28ZM60 42L78 30L76 4L84 32L64 48ZM66 52L94 46L98 26L100 52L68 58ZM68 64L92 70L98 92L86 76L67 70ZM62 78L74 90L72 100L66 92L56 84ZM40 42L22 30L24 4L16 32L36 48ZM34 52L6 46L2 26L0 52L32 58ZM32 64L8 70L2 92L14 76L33 70ZM38 78L26 90L28 100L34 92L44 84Z'],

  mountain: ['Mountains', 'Scenery', 'M0 100L30 30L44 56L62 10L100 100ZM62 10L52 36L60 32L66 40L73 36Z'],
  wave: ['Waves', 'Scenery', wave],
  tree: ['Pine', 'Scenery', 'M50 0L78 34H66L88 62H72L96 88H56V100H44V88H4L28 62H12L34 34H22Z'],
  leaf: ['Leaf', 'Scenery', 'M98 2C100 60 72 96 30 86L12 100L4 94L18 78C0 40 40 4 98 2ZM28 78C40 52 60 34 80 20C52 32 34 50 24 72Z'],
  city: ['Skyline', 'Scenery', 'M0 100V52H12V34H26V60H32V18H38V8H42V18H50V46H58V28L72 20V66H78V40H90V56H100V100Z'],
  flake: ['Snowflake', 'Scenery', [0, 60, 120, 180, 240, 300].map((d) => { const r = d * Math.PI / 180, q = ([x, y]) => `${P(50 + x * Math.cos(r) - y * Math.sin(r))} ${P(50 + x * Math.sin(r) + y * Math.cos(r))}`; return 'M' + [[4, -3], [22, -3], [30, -14], [35, -11], [29, -3], [48, -3], [48, 3], [29, 3], [35, 11], [30, 14], [22, 3], [4, 3]].map(q).join('L') + 'Z'; }).join('')],
};

const cache = new Map();
/** The shape's Path2D for a box of w x h centred on 0, 0. */
export function shapePath(id, w, h, corner = 20) {
  const key = `${id}|${w}|${h}|${corner}`;
  let p = cache.get(key);
  if (p) return p;
  p = new Path2D();
  if (id === 'round') p.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 2 * corner / 100);
  else p.addPath(new Path2D(SHAPES[id]?.[2] ?? SHAPES.rect[2]), new DOMMatrix([w / 100, 0, 0, h / 100, -w / 2, -h / 2]));
  if (cache.size > 400) cache.clear();
  cache.set(key, p);
  return p;
}
