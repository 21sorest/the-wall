// Story cards: 1080x1920 pictures of someone's wall, drawn in their browser with canvas 2D from the covers
// already on the wall. app.js imports it when Share to a story is pressed. It reads the theme's own colours and fonts from the page.
const W = 1080, H = 1920;
const canvas = (w, h) => Object.assign(document.createElement('canvas'), {width: w, height: h});
const token = n => getComputedStyle(document.body).getPropertyValue(n).trim().replace(/^(#[\da-f]{6})[\da-f]{2}$/i, '$1');   // the theme editor can add an alpha, and the cards add their own
const face = n => token(n) || 'system-ui';
// The picture is drawn on a dark or a light theme.
const LIGHT = {comic: 1, riso: 1, material: 1};
// The theme's big lettering: font and colour.
const TITLE = {
  chrome: ['400', '--display', '#e9edf6'], comic: ['400', '--comic', '#ffd23f'], neon: ['400', '--display', '#29e7ff'], riso: ['400', '--display', '#2b4bff'],
  glass: ['700', '--display', '#ffffff'], material: ['700', '--display', '#0b57d0'], terminal: ['400', '--display', '#3dff6e'], gallery: ['600', '--caps', '#ecc873'],
  pixel: ['700', '--display', '#ffcd5a'], vinyl: ['800', '--display', '#f2e9d6'],
};
const loads = new Map();
const load = src => loads.get(src) || loads.set(src, new Promise(done => {
  const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => done(i); i.onerror = () => done(null); i.src = src.replace('ab67616d0000b273', 'ab67616d00001e02');
})).get(src);
const covers = async (albums, n) => {
  const found = (await Promise.all(albums.filter(a => a.cover_url).slice(0, n).map(async a => ({img: await load(a.cover_url)})))).filter(c => c.img);
  if (!found.length) throw new Error('No cover loaded');
  return found;
};
const rng = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;
const shuffled = (list, seed = 7) => { const r = rng(seed), l = [...list]; for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
const round = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };

function facts(albums) {
  const artists = new Map(); let songs = 0;
  for (const {artist, tracks} of albums) {
    const who = artist.split(/(?<!\\), ?|;/)[0].replaceAll('\\,', ',');   // Exportify escapes a comma inside a name
    songs += tracks.length;
    artists.set(who, (artists.get(who) || 0) + tracks.length);
  }
  return {albums: albums.length, songs, artists: artists.size, top: [...artists].sort((a, b) => b[1] - a[1]), best: [...albums].sort((a, b) => b.tracks.length - a.tracks.length)};
}

// The wall behind the covers.
function ground(g, w, h, t) {
  g.fillStyle = t === 'glass' ? '#14182a' : t === 'gallery' ? '#5d1d20' : token('--ground'); g.fillRect(0, 0, w, h);
  if (t === 'glass') for (const [x, y, c] of [[.25, .3, '#5a7bff'], [.7, .25, '#c45cff'], [.55, .65, '#ff7a6b'], [.2, .8, '#2ec4b6']]) { const q = g.createRadialGradient(w * x, h * y, 0, w * x, h * y, w * .55); q.addColorStop(0, c + 'aa'); q.addColorStop(1, c + '00'); g.fillStyle = q; g.fillRect(0, 0, w, h); }
  if (t === 'riso' || t === 'comic') { g.fillStyle = t === 'riso' ? '#2b4bff30' : '#1c1a1714'; for (let y = 0; y < h; y += 14) for (let x = y / 14 % 2 * 7; x < w; x += 14) { g.beginPath(); g.arc(x, y, 1.7, 0, 7); g.fill(); } }
  if (t === 'vinyl') { g.fillStyle = '#4a331f'; for (let y = 20; y < h; y += 40) for (let x = 20; x < w; x += 40) { g.beginPath(); g.arc(x, y, 3.4, 0, 7); g.fill(); } }
  if (t === 'pixel') { const c = ['#17142e', '#1d1745', '#2b1d5a', '#43246b', '#6e2f6e', '#a84263']; c.forEach((k, i) => { g.fillStyle = k; g.fillRect(0, h * i / 6, w, h / 6 + 1); }); g.fillStyle = '#fff'; const r = rng(5); for (let i = 0; i < 90; i++) g.fillRect(Math.round(r() * w / 5) * 5, Math.round(r() * h * .6 / 5) * 5, 5, 5); }
  if (t === 'material') { g.fillStyle = '#d3e3fd'; for (const [x, y, s] of [[.15, .2, .3], [.85, .45, .36], [.3, .8, .34]]) { g.beginPath(); for (let a = 0; a < 6.3; a += .02) { const q = w * s * (1 + .08 * Math.cos(a * 9)); g.lineTo(w * x + q * Math.cos(a), h * y + q * Math.sin(a)); } g.fill(); } }
}
// Space the theme keeps between covers, as a share of the cover.
const GAP = {chrome: .025, comic: .25, neon: .24, riso: .14, glass: .15, material: .12, terminal: .1, gallery: .3, pixel: .14, vinyl: .18};
// One cover, dressed as the theme dresses it. s: its size.
function hang(g, img, x, y, s, t, i) {
  const lean = ((i * 37 % 9) - 4) * .0105, u = s / 100; g.save(); g.translate(x + s / 2, y + s / 2); x = y = -s / 2;
  const shadow = (c, b, dy) => { g.shadowColor = c; g.shadowBlur = b * u; g.shadowOffsetY = dy * u; }, flat = () => { g.shadowColor = 'transparent'; };
  const pic = (p = 0, r = 0) => { g.save(); if (r) { round(g, x + p, y + p, s - 2 * p, s - 2 * p, r); g.clip(); } g.drawImage(img, x + p, y + p, s - 2 * p, s - 2 * p); g.restore(); };
  if (t === 'comic') { g.rotate(lean * .5); g.fillStyle = '#1c1a17'; g.fillRect(x + 4 * u, y + 5 * u, s + 4 * u, s + 4 * u); g.fillRect(x - 3 * u, y - 3 * u, s + 6 * u, s + 6 * u); g.fillStyle = '#fff'; g.fillRect(x, y, s, s); pic(4.5 * u); }
  else if (t === 'gallery') { const f = 9 * u; shadow('#120405d0', 14, 9); const q = g.createLinearGradient(x, y, x + s, y + s); (i % 7 === 3 ? ['#5b4c43', '#16110e'] : ['#f0d793', '#a87a2e', '#e3c06f', '#7d5a22']).forEach((c, k, l) => q.addColorStop(k / (l.length - 1), c)); g.fillStyle = q; g.fillRect(x - f, y - f, s + 2 * f, s + 2 * f); flat(); g.strokeStyle = '#2a12088c'; g.lineWidth = 1.5 * u; g.strokeRect(x - .5 * u, y - .5 * u, s + u, s + u); g.fillStyle = '#efe5cf'; g.fillRect(x, y, s, s); pic(10 * u); }
  else if (t === 'neon') { g.globalAlpha = .82; pic(0, 3 * u); g.globalAlpha = 1; const c = `hsl(${((i * 37 % 9) - 4) * 27 + 300} 100% 66%)`; g.strokeStyle = c; g.lineWidth = 2 * u; g.shadowColor = c; for (const b of [16, 6]) { g.shadowBlur = b * u; round(g, x - 7 * u, y - 7 * u, s + 14 * u, s + 14 * u, 8 * u); g.stroke(); } }
  else if (t === 'riso') { g.rotate(lean); g.fillStyle = '#ff5e3a'; g.fillRect(x + 3 * u, y + 3 * u, s, s); pic(); g.fillStyle = '#2b4bff22'; g.fillRect(x, y, s, s); }
  else if (t === 'glass') { shadow('#000a', 14, 6); g.fillStyle = '#222'; round(g, x, y, s, s, 13 * u); g.fill(); flat(); pic(0, 13 * u); const q = g.createLinearGradient(0, y, 0, y + s); q.addColorStop(0, '#ffffffc0'); q.addColorStop(.2, '#ffffff30'); q.addColorStop(1, '#ffffff40'); g.strokeStyle = q; g.lineWidth = 1.6 * u; round(g, x + u, y + u, s - 2 * u, s - 2 * u, 12 * u); g.stroke(); }
  else if (t === 'material') { shadow('#0004', 5, 2); g.fillStyle = '#fff'; round(g, x, y, s, s, 18 * u); g.fill(); flat(); pic(3 * u, 15 * u); }
  else if (t === 'pixel') { g.fillStyle = '#0e0c20'; g.fillRect(x - 4 * u, y - 2 * u, s + 8 * u, s + 4 * u); g.fillRect(x - 2 * u, y - 4 * u, s + 4 * u, s + 8 * u); g.fillStyle = '#8d8bbd'; g.fillRect(x - 2 * u, y - 2 * u, s + 4 * u, s + 4 * u); pic(); }
  else if (t === 'vinyl') { shadow('#24160ca0', 12, 6); pic(); flat(); const q = g.createLinearGradient(x, y, x + s, y + s); q.addColorStop(.3, '#fff0'); q.addColorStop(.42, '#ffffff38'); q.addColorStop(.5, '#fff0'); g.fillStyle = q; g.fillRect(x, y, s, s); }
  else if (t === 'terminal') { pic(); g.globalCompositeOperation = 'color'; g.globalAlpha = .75; g.fillStyle = '#1f9a43'; g.fillRect(x, y, s, s); g.globalCompositeOperation = 'source-over'; g.globalAlpha = .28; g.fillStyle = '#001a08'; for (let k = 0; k < s; k += 4 * u) g.fillRect(x, y + k, s, 2 * u); }
  else pic();
  g.restore();
}
// The title in the theme's lettering, shrunk until it fits.
function title(g, x, y, size, max, t) {
  const text = 'MY WALL';
  const [weight, family, colour] = TITLE[t]; g.save(); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  do g.font = `${weight} ${size}px ${face(family)}`; while (g.measureText(text).width > max && (size -= 4) > 30);
  if (t === 'neon') { g.fillStyle = '#e9feff'; g.shadowColor = colour; for (const b of [70, 34, 12]) { g.shadowBlur = b; g.fillText(text, x, y); } }
  else if (t === 'comic') { g.lineJoin = 'round'; g.fillStyle = g.strokeStyle = '#1c1a17'; g.lineWidth = size * .12; g.fillText(text, x + size * .05, y + size * .06); g.strokeText(text, x + size * .03, y + size * .04); g.strokeText(text, x, y); g.fillStyle = colour; g.fillText(text, x, y); }
  else if (t === 'riso') { g.fillStyle = '#ff5e3a'; g.fillText(text, x + size * .045, y + size * .045); g.globalCompositeOperation = 'multiply'; g.fillStyle = colour; g.fillText(text, x, y); }
  else if (t === 'chrome' || t === 'gallery') { const q = g.createLinearGradient(0, y - size * .8, 0, y + size * .15); (t === 'chrome' ? [[0, '#ffffff'], [.42, '#aab2c4'], [.5, '#3c4252'], [.58, '#d9deea'], [1, '#8d95a8']] : [[0, '#fbe9b4'], [.5, '#d9b45f'], [.55, '#a87a2e'], [1, '#ecc873']]).forEach(s => q.addColorStop(...s)); g.shadowColor = '#000c'; g.shadowBlur = size * .12; g.shadowOffsetY = size * .03; g.fillStyle = q; g.fillText(text, x, y); }
  else if (t === 'pixel') { g.fillStyle = '#0e0c20'; g.fillText(text, x, y + size * .08); g.fillStyle = colour; g.fillText(text, x, y); }
  else { if (t === 'terminal') { g.shadowColor = '#3dff6e'; g.shadowBlur = 26; } else if (!LIGHT[t]) { g.shadowColor = '#0009'; g.shadowBlur = 24; } g.fillStyle = colour; g.fillText(text, x, y); }
  g.restore();
}
const small = (g, text, x, y, size, colour, weight = 500, max = 940) => { g.save(); g.textAlign = 'center'; g.fillStyle = colour; do g.font = `${weight} ${size}px ${face('--label')}`; while (g.measureText(text).width > max && --size > 18); g.fillText(text, x, y); g.restore(); };
// The address, on a pill in the theme's own button colours.
function pill(g, y, t) {
  const text = 'wall.your-wall.workers.dev';
  g.save(); g.font = `600 38px ${face('--label')}`; const w = Math.min(960, g.measureText(text).width + 84), r = parseInt(token('--pill')) ? 44 : 0;
  g.fillStyle = {chrome: '#f3f4f8', glass: '#ffffff', comic: '#fffdf6', pixel: '#ffcd5a', vinyl: '#f2e9d6'}[t] || token('--button'); if (t === 'comic') { g.fillStyle = '#1c1a17'; round(g, 540 - w / 2 + 5, y + 7, w, 88, 12); g.fill(); g.fillStyle = '#fffdf6'; }
  round(g, 540 - w / 2, y, w, 88, t === 'comic' ? 12 : r); g.fill(); if (t === 'comic') { g.lineWidth = 5; g.strokeStyle = '#1c1a17'; g.stroke(); }
  g.fillStyle = {chrome: '#0c0d11', glass: '#14182a', comic: '#1c1a17', pixel: '#1b1430', vinyl: '#1d1814'}[t] || token('--button-ink'); g.textAlign = 'center'; g.fillText(text, 540, y + 57); g.restore();
}

// ---- Corner: the covers paper two walls that meet in the corner of a room.
async function corner(albums, t) {
  const c = canvas(W, H), g = c.getContext('2d'), F = 1000, k = Math.SQRT1_2, cx = 455, hz = 735, FLOOR = 520, TOP = -940, S = 1.6;   // S: texture detail
  const f = facts(albums), list = await covers(shuffled(f.best.slice(0, 150)), 130), tile = 122, pitch = tile * (1 + GAP[t]), sh = FLOOR - TOP;
  const gloss = {chrome: .42, neon: .5, glass: .34, terminal: .4, pixel: .22, material: .2}[t] || .1;
  // The flat walls, before the camera sees them.
  const flat = side => {
    const w = 760, q = canvas(w * S, sh * S), p = q.getContext('2d'); p.scale(S, S); if (!side) { p.translate(w, 0); p.scale(-1, 1); }   // column 0 is the one in the corner, so the left wall is drawn mirrored
    ground(p, w, sh, t);
    const cols = Math.ceil(w / pitch), rows = Math.floor((sh - 60) / pitch), y0 = sh - 62 - rows * pitch, step = list.length > 2 * rows * cols ? cols * 2 + 1 : Math.max(2, Math.round(list.length * .38));
    for (let r = 0; r < rows; r++) for (let n = 0; n < cols; n++) { const i = (r * 13 + n * 3 + side * 57 + r * n) % list.length; hang(p, list[(r * step + n + side * (cols + 1)) % list.length].img, side ? 16 + n * pitch : w - 16 - tile - n * pitch, y0 + r * pitch + (pitch - tile) / 2, tile, t, i); }
    const skirting = {gallery: '#e9dfc8', vinyl: '#e5d8bd', comic: '#fffdf6', riso: '#2b4bff', material: '#ffffff', pixel: '#4b4890', neon: '#170d26', terminal: '#0b2412', glass: '#232842', chrome: '#15171d'}[t];
    p.fillStyle = skirting; p.fillRect(0, sh - 40, w, 40); p.fillStyle = '#0003'; p.fillRect(0, sh - 40, w, 3); return q;
  };
  const wood = {gallery: ['#6b4326', '#7a4e2e', '#5c381f'], vinyl: ['#b98a58', '#c79a68', '#a97c4c'], comic: ['#ffd23f', '#ffdb66', '#f7c62a'], riso: ['#ff5e3a', '#ff6d4c', '#f4532f'], material: ['#c2e7ff', '#cdebff', '#b5dffb'], pixel: ['#24225e', '#2c2a70', '#1f1d52'], neon: ['#0a0612'], terminal: ['#031207'], glass: ['#10142a'], chrome: ['#0b0c10']}[t];
  // The floor: boards that run along the left wall.
  g.fillStyle = wood[0]; g.fillRect(0, 0, W, H);
  const spot = (a, b) => { const z = F - (a + b) * k; return [cx + F * (a - b) * k / z, hz + F * FLOOR / z]; }, far = 1220;
  for (let i = 0; i < 26; i++) { const a = i * 48, a2 = a + 48, end = q => Math.max(0, far - q); if (a2 > far) break; g.fillStyle = wood[i * 7 % wood.length]; g.beginPath(); for (const p of [[a, 0], [a, end(a)], [a2, end(a2)], [a2, 0]]) g.lineTo(...spot(...p)); g.fill(); g.strokeStyle = t === 'neon' ? '#ff3df244' : t === 'terminal' ? '#3dff6e33' : '#0000002e'; g.lineWidth = 2; g.stroke(); }
  // Each pixel column of a wall that is seen at an angle is one column of the flat wall, scaled. The floor mirrors it.
  [flat(0), flat(1)].forEach((q, side) => { const n = side ? W - cx : cx;
    for (let x = 0; x < n; x++) { const at = d => d * F / (k * (F + d)), s0 = at(x), s1 = at(x + 1), m = (F + x + .5) / F, X = side ? cx + x : cx - x - 1, y = hz + TOP * m, h = sh * m, base = hz + FLOOR * m;
      g.save(); g.globalAlpha = gloss; g.translate(0, 2 * base); g.scale(1, -1); g.drawImage(q, s0 * S, 0, Math.max(.5, (s1 - s0) * S), sh * S, X, y, 1.02, h); g.restore();
      g.drawImage(q, s0 * S, 0, Math.max(.5, (s1 - s0) * S), sh * S, X, y, 1.02, h); }
    // Less light reaches the corner, and one wall is in shade.
    const e = g.createLinearGradient(cx, 0, side ? W : 0, 0), d = LIGHT[t] ? '40' : '8c'; e.addColorStop(0, '#000000' + d); e.addColorStop(.32, side ? '#0000000f' : '#00000038'); e.addColorStop(1, side ? '#00000000' : '#00000024'); g.fillStyle = e; g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, hz + FLOOR); g.lineTo(side ? W : 0, hz + FLOOR * (F + n) / F); g.lineTo(side ? W : 0, 0); g.fill(); });
  const dark = {comic: '#3a2c00', riso: '#5a1406', material: '#5b87a8'}[t] || '#000000', v = g.createLinearGradient(0, hz + FLOOR - 40, 0, H); v.addColorStop(0, dark + '55'); v.addColorStop(.25, dark + '00'); v.addColorStop(1, dark + (LIGHT[t] ? '22' : 'b0')); g.fillStyle = v; g.beginPath(); g.moveTo(cx, hz + FLOOR); g.lineTo(W, hz + FLOOR * (F + W - cx) / F); g.lineTo(W, H); g.lineTo(0, H); g.lineTo(0, hz + FLOOR * (F + cx) / F); g.fill();
  const up = g.createLinearGradient(0, 0, 0, 420); up.addColorStop(0, LIGHT[t] ? '#0000001c' : '#000000a0'); up.addColorStop(1, '#0000'); g.fillStyle = up; g.fillRect(0, 0, W, 420);
  title(g, 540, 1672, 132, 940, t); pill(g, 1722, t); return c;
}

// ---- The wall, tilted and full of covers, with the name across it.
async function wall(albums, t) {
  const c = canvas(W, H), g = c.getContext('2d'), f = facts(albums), list = await covers(shuffled(f.best.slice(0, 130), 11), 110); ground(g, W, H, t);
  const tile = 208, pitch = tile * (1 + GAP[t]); g.save(); g.translate(540, 900); g.rotate(-.12); const n = Math.ceil(1500 / pitch); let i = 0;
  for (let r = -n; r <= n; r++) for (let q = -4; q <= 4; q++) { const x = q * pitch + (t === 'comic' && r % 2 ? pitch / 2 : 0) - tile / 2, y = r * pitch - tile / 2; if (Math.hypot(x, y) > 1400) continue; hang(g, list[i++ % list.length].img, x, y, tile, t, i); } g.restore();
  const base = LIGHT[t] ? token('--ground') : {gallery: '#2a0a0c', vinyl: '#2b1d12', glass: '#0a0c16', pixel: '#0e0c20'}[t] || token('--ground'), v = g.createLinearGradient(0, 900, 0, H); v.addColorStop(0, base + '00'); v.addColorStop(.45, base + 'e6'); v.addColorStop(1, base); g.fillStyle = v; g.fillRect(0, 900, W, H - 900);
  const ink = LIGHT[t] ? token('--ink') : t === 'gallery' || t === 'vinyl' ? '#f4eddc' : token('--ink');
  title(g, 540, 1440, 190, 960, t); small(g, [count(f.albums, 'album'), count(f.songs, 'song'), count(f.artists, 'artist')].join('   '), 540, 1524, 40, ink); small(g, `Most liked: ${f.top.slice(0, 3).map(a => a[0]).join(', ')}`, 540, 1584, 36, ink, 400); pill(g, 1640, t); return c;
}

const kinds = {corner, wall};
// kind: 'wall' or 'corner'. Resolves to the canvas, or throws when no cover loads.
export async function storyCard(kind, albums) {
  const theme = window.wallThemeName, [weight, family] = TITLE[theme];
  await Promise.all([`${weight} 100px ${face(family)}`, `600 38px ${face('--label')}`].map(font => document.fonts.load(font).catch(() => {})));
  return kinds[kind](albums, theme);
}
