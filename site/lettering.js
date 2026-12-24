'use strict';
// Theme effects that need more than CSS:
// - the landing headline split into word and letter spans, so each theme's CSS
//   can move single letters (Neon tubes flicker, Comic letters boil, Riso
//   letters lean, Material letters thicken in a wave);
// - Chrome: the headline drawn as liquid metal in WebGL, lit like the dock
//   borders in rings.js, with drips and tendrils growing off the letters;
// - Liquid glass: the headline as glass letters that refract the wall behind,
//   and the drop of glass that follows the pointer over the wall;
// - Comic: the boiling line filter and the hand-drawn doodles for the gutters;
// - Pixel: the mosaic filters its windows open through.
(() => {
  const svgNS = 'http://www.w3.org/2000/svg';

  // ---------- SVG filters ----------
  // feTurbulence with a seed that steps a few times a second makes lines "boil",
  // like a cartoon redrawn every frame. glass-bend warps what is behind glass; glass-bend-soft warps less, for the headline.
  // With reduced motion the seed stops stepping.
  const defs = document.createElementNS(svgNS, 'svg');
  defs.setAttribute('aria-hidden', 'true');
  defs.setAttribute('width', '0'); defs.setAttribute('height', '0');
  defs.style.position = 'absolute';
  const boil = (id, scale, freq) => `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="1">
      <animate attributeName="seed" values="1;4;7;2" dur=".5s" calcMode="discrete" repeatCount="indefinite"/>
    </feTurbulence>
    <feDisplacementMap in="SourceGraphic" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
  defs.innerHTML = boil('boil', 3, .03) + boil('boil-line', 4.5, .022) + `
    <filter id="glass-bend" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency=".012 .018" numOctaves="1" seed="5" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="26" xChannelSelector="R" yChannelSelector="G"/></filter>
    <filter id="glass-bend-soft" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency=".012 .018" numOctaves="1" seed="5" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="10" xChannelSelector="R" yChannelSelector="G"/></filter>` +
    // Pixel: mosaic-n samples one pixel in every n by n block and spreads it over the block.
    [24, 12, 6, 3].map(n => `<filter id="mosaic-${n}" x="0" y="0" width="100%" height="100%">
      <feFlood x="${n / 2}" y="${n / 2}" width="1" height="1"/><feComposite width="${n}" height="${n}"/><feTile result="grid"/>
      <feComposite in="SourceGraphic" in2="grid" operator="in"/><feMorphology operator="dilate" radius="${n / 2}"/></filter>`).join('');
  document.body.prepend(defs);
  const syncBoil = () => reducedMotion.matches ? defs.pauseAnimations() : defs.unpauseAnimations();
  syncBoil();
  reducedMotion.addEventListener('change', syncBoil);

  // ---------- Comic doodles ----------
  // Small ink drawings for the horizontal gutters, on three sheets that repeat
  // every 3, 5 and 7 pitches, so the pattern as a whole repeats only every 105.
  // A sheet n pitches square has a viewBox n * 100 wide and tall, and the
  // gutters run along y = 50, 150 and so on. Each sheet keeps its doodles at
  // its own x within a pitch, so two sheets never draw over each other.
  const DOODLES = [
    // star
    (x, y) => `<path d="M${x} ${y - 10}l3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z" fill="#ffd23f"/>`,
    // spiral
    (x, y) => `<path d="M${x} ${y}c2-2 5 0 4 3s-6 4-8 1-1-9 4-10 10 3 9 9-7 9-12 7" fill="none"/>`,
    // lightning bolt
    (x, y) => `<path d="M${x + 3} ${y - 11}l-8 12h6l-4 10 10-14h-6l4-8z" fill="#ff5e3a"/>`,
    // heart
    (x, y) => `<path d="M${x} ${y + 8}c-9-6-11-10-9-14s7-3 9 1c2-4 7-5 9-1s0 8-9 14z" fill="#ff7aa8"/>`,
    // three motion dashes
    (x, y) => `<path d="M${x - 10} ${y - 5}h12M${x - 6} ${y}h15M${x - 10} ${y + 5}h10" fill="none"/>`,
    // little cloud
    (x, y) => `<path d="M${x - 9} ${y + 4}c-4 0-4-6 0-6 0-5 7-6 9-2 2-3 8-2 8 2 4 0 4 6 0 6z" fill="#fff"/>`,
    // exclamation
    (x, y) => `<path d="M${x} ${y - 10}l-1 13" fill="none"/><circle cx="${x - 1}" cy="${y + 8}" r="1.6" fill="#1c1a17"/>`,
    // swirl star
    (x, y) => `<path d="M${x - 8} ${y}h16M${x} ${y - 8}v16M${x - 6} ${y - 6}l12 12M${x + 6} ${y - 6}l-12 12" fill="none"/>`,
  ];
  // share: the part of a sheet's spots that get a doodle; the rest stay empty.
  const SHEETS = [{n: 3, x: 18, share: .45}, {n: 5, x: 52, share: .45}, {n: 7, x: 85, share: .4}];
  // Move only the shapes' coordinates; colours stay as they are.
  const wobble = (shape, amount) => shape.replace(/\b(d|cx|cy)="([^"]*)"/g, (_, name, value) =>
    `${name}="${value.replace(/-?\d+(\.\d+)?/g, n => (parseFloat(n) + (Math.random() - .5) * amount).toFixed(1))}"`);
  // A fixed seed, so the wall gets the same doodles on every visit.
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const {n, x, share} of SHEETS) {
    const spots = [];
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
      if (random() > share) continue;
      // Each doodle sits a little off its spot, turned and sized by hand.
      const sx = x + col * 100 + Math.round((random() - .5) * 8), sy = 50 + row * 100;
      spots.push([sx, sy, Math.floor(random() * DOODLES.length), Math.round((random() - .5) * 80), (.75 + random() * .5).toFixed(2)]);
    }
    const body = spots.map(([sx, sy, kind, turn, size]) => `<g transform="translate(${sx} ${sy}) rotate(${turn}) scale(${size}) translate(${-sx} ${-sy})">${wobble(DOODLES[kind](sx, sy), 1.4)}</g>`).join('');
    const svg = `<svg xmlns="${svgNS}" viewBox="0 0 ${n * 100} ${n * 100}"><g stroke="#1c1a17" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
    document.body.style.setProperty(`--doodle-${n}`, `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  }
  // The doodle sheets jig side to side four times a second (themes.css), and hold still with reduced motion.
  const wall = document.querySelector('#wall');
  setInterval(() => document.body.dataset.theme === 'comic' && !reducedMotion.matches && wall?.classList.toggle('jig'), 250);

  // ---------- Liquid glass wallpaper ----------
  // Two blurred colour wheels turn in opposite directions, the second one mixed in as light (screen). They are
  // blurred once and turned in a small canvas, because a CSS blur and blend on turning layers costs Chromium a
  // full redraw of both every frame. The wheels are soft, so 512 pixels stretched over the screen is plenty.
  const paper = document.createElement('canvas');
  paper.id = 'glass-wall';
  paper.setAttribute('aria-hidden', 'true');
  paper.width = paper.height = 512;
  document.body.prepend(paper);
  const pen = paper.getContext('2d');
  let wheels = null, wheelSide = 0, paperFrame = 0;
  // A wheel w by h (CSS px) with a conic gradient starting at `from` turns, blurred like CSS blur(px) on a box `side` wide.
  const wheel = (side, w, h, from, colors, blur, saturate) => {
    const c = document.createElement('canvas'), g = c.getContext('2d'), k = 512 / side;
    c.width = c.height = 512;
    g.filter = `blur(${blur * k}px) saturate(${saturate})`;
    const fill = g.createConicGradient((from - .25) * 2 * Math.PI, 256, 256);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    g.fillStyle = fill;
    g.beginPath(); g.ellipse(256, 256, w * k / 2, h * k / 2, 0, 0, 2 * Math.PI); g.fill();
    return c;
  };
  const turn = (image, angle, alpha, mode) => {
    pen.globalAlpha = alpha; pen.globalCompositeOperation = mode;
    pen.setTransform(1, 0, 0, 1, 256, 256); pen.rotate(angle); pen.drawImage(image, -256, -256);
  };
  const drawPaper = now => {
    paperFrame = 0;
    if (document.body.dataset.theme !== 'glass') return;
    // The canvas spans the big wheel plus three blur radii on each side (themes.css).
    const vmin = Math.min(innerWidth, innerHeight) / 100, side = 95 * vmin + 420;
    if (side !== wheelSide) {
      wheelSide = side;
      wheels = [wheel(side, 95 * vmin, 95 * vmin, 0, ['#ff5f8f', '#ffb347', '#ffe26a', '#4fe3c1', '#3d8bff', '#9b5cff', '#ff5f8f'], 70, 1.2),
        wheel(side, 60 * vmin, 80 * vmin, .5, ['#3d8bff', '#ff5f8f', '#ffe26a', '#3d8bff'], 60, 1)];
    }
    const still = reducedMotion.matches || lite, t = still ? 0 : now / 1000;
    pen.setTransform(1, 0, 0, 1, 0, 0); pen.clearRect(0, 0, 512, 512);
    turn(wheels[0], t / 40 * 2 * Math.PI, .75, 'source-over');
    turn(wheels[1], -t / 26 * 2 * Math.PI, .55, 'screen');
    if (!still) paperFrame = requestAnimationFrame(drawPaper);
  };
  const wakePaper = () => { if (!paperFrame) paperFrame = requestAnimationFrame(drawPaper); };
  document.addEventListener('themechange', wakePaper);
  addEventListener('resize', wakePaper);
  reducedMotion.addEventListener('change', wakePaper);
  wakePaper();

  // ---------- Liquid glass drop ----------
  // A lens follows the pointer over the wall, or the finger that drags it. It trails on a spring, stretches along
  // its path and rounds out when it stops, and then its loop stops too. themes.css draws it, last on the page so an
  // open window can hide it.
  const R = 86, drop = document.createElement('div');   // R is half its width in themes.css
  drop.id = 'glass-drop';
  drop.setAttribute('aria-hidden', 'true');
  document.body.append(drop);
  // Only Chromium runs an SVG filter on a backdrop. The others may still say they support the value (CSS.supports
  // checks only that it parses), so this asks for the engine. Without the filter the drop is clear, never frosted.
  if (navigator.userAgentData?.brands.some(b => b.brand === 'Chromium')) {
    // The displacement map: red and green hold how far each pixel looks towards the middle, most at the rim.
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = 2 * R;
    const image = g.createImageData(2 * R, 2 * R);
    for (let i = 0; i < image.data.length; i += 4) {
      const x = i / 4 % (2 * R) + .5 - R, y = Math.floor(i / 8 / R) + .5 - R, r = Math.hypot(x, y), t = Math.min(1, r / R);
      const bend = .5 * t + .5 * (1 - Math.sqrt(1 - t * t));
      image.data.set([128 - x / r * bend * 127, 128 - y / r * bend * 127, 128, 255], i);
    }
    g.putImageData(image, 0, 0);
    // Red bends a little more than green and blue, which leaves a thin red and cyan fringe at the rim. Bending all
    // three apart gives a rainbow, but costs 2 or 3 more frames a second.
    const channel = (name, scale, only) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/>
      <feColorMatrix values="${only} 0 0 0 1 0" result="${name}"/>`;
    defs.insertAdjacentHTML('beforeend', `<filter id="glass-lens" x="0" y="0" width="${2 * R}" height="${2 * R}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
      <feImage href="${c.toDataURL()}" x="0" y="0" width="${2 * R}" height="${2 * R}" result="map"/>
      ${channel('red', 68, '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0') + channel('cyan', 60, '0 0 0 0 0 0 1 0 0 0 0 0 1 0 0')}
      <feBlend in="red" in2="cyan" mode="screen"/></filter>`);
    drop.classList.add('bends');
  }
  let toX = 0, toY = 0, dropX = 0, dropY = 0, speedX = 0, speedY = 0, swell = 1, dropFrame = 0, dropTime = 0;
  const moveDrop = now => {
    dropFrame = 0;
    if (document.body.dataset.theme !== 'glass') return;
    if (reducedMotion.matches) { drop.style.transform = `translate(${toX}px,${toY}px)`; return; }
    const dt = dropTime ? Math.min(32, now - dropTime) / 16.67 : 1, damp = .7 ** dt;
    dropTime = now;
    speedX = (speedX + (toX - dropX) * .16 * dt) * damp; speedY = (speedY + (toY - dropY) * .16 * dt) * damp;
    dropX += speedX * dt; dropY += speedY * dt;
    const size = hoverIndex < 0 ? 1 : 1.14;   // it swells a little over a cover
    swell += (size - swell) * .15 * dt;
    const speed = Math.min(40, Math.hypot(speedX, speedY)), stretch = 1 + speed / 70, angle = Math.atan2(speedY, speedX);
    drop.style.transform = `translate(${dropX}px,${dropY}px) rotate(${angle}rad) scale(${swell * stretch},${swell / Math.sqrt(stretch)}) rotate(${-angle}rad)`;
    if (Math.abs(toX - dropX) + Math.abs(toY - dropY) + speed > .2 || Math.abs(size - swell) > .002) dropFrame = requestAnimationFrame(moveDrop);
    else dropTime = 0;
  };
  const hideDrop = () => drop.classList.remove('on');
  addEventListener('pointermove', event => {
    if (document.body.dataset.theme !== 'glass') return;
    // Over the wall only: a panel or the dock hides it. A finger shows it once it drags.
    if (!event.target.closest?.('#viewport') || event.pointerType !== 'mouse' && !drag?.moved) { hideDrop(); return; }
    toX = event.clientX; toY = event.clientY;
    // It appears where the pointer is, not where it was last seen.
    if (!drop.classList.contains('on') && getComputedStyle(drop).opacity === '0') { dropX = toX; dropY = toY; speedX = speedY = 0; }
    drop.classList.add('on');
    if (!dropFrame) dropFrame = requestAnimationFrame(moveDrop);
  });
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, event => { if (event.pointerType !== 'mouse') hideDrop(); });
  document.addEventListener('mouseleave', hideDrop);
  document.addEventListener('themechange', hideDrop);

  const title = document.querySelector('#hero-title');
  if (!title) return;

  // Gallery: the headline's shadow swings slowly as the light moves, 14 s each way (themes.css).
  // A timer moves it, because an animated filter is redrawn on the GPU every frame.
  setInterval(() => {
    if (document.body.dataset.theme !== 'gallery' || reducedMotion.matches) return;
    const k = (1 - Math.cos(performance.now() / 14000 * Math.PI)) / 2;
    title.style.setProperty('--light-x', (-.035 + .07 * k).toFixed(4) + 'em');
  }, 250);

  // ---------- split the headline into words and letters ----------
  const text = title.textContent.trim();
  title.setAttribute('aria-label', text);
  title.textContent = '';
  const letters = [];
  text.split(' ').forEach((word, w) => {
    if (w) title.append(' ');
    const span = document.createElement('span');
    span.className = 'w';
    span.setAttribute('aria-hidden', 'true');
    for (const ch of word) {
      const c = document.createElement('span');
      c.className = 'ch';
      c.textContent = ch;
      c.style.setProperty('--i', letters.length);
      c.style.setProperty('--r', Math.random().toFixed(3));
      letters.push(c);
      span.append(c);
    }
    title.append(span);
  });
  title.style.setProperty('--n', letters.length);
  // A couple of neon tubes buzz now and then.
  for (const i of [3, 11, 22]) letters[i % letters.length]?.classList.add('buzz');

  // Where the page put each letter, relative to the headline box (CSS px).
  function measure() {
    const box = title.getBoundingClientRect();
    const style = getComputedStyle(title);
    const size = parseFloat(style.fontSize);
    const font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = font;
    const ascent = probe.measureText('H').fontBoundingBoxAscent;
    const spots = letters.map(c => {
      const r = c.getBoundingClientRect();
      return {ch: c.textContent, x: r.left - box.left, y: r.top - box.top + ascent, w: r.width, top: r.top - box.top, h: r.height};
    });
    return {box, style, size, font, spots};
  }

  // ---------- Liquid glass headline ----------
  // A blurred, brightened copy of the wall shows through letter-shaped holes
  // (clip-path on a backdrop-filter layer), with a light rim on top.
  const glass = document.createElement('div');
  glass.className = 'glass-title';
  glass.setAttribute('aria-hidden', 'true');
  title.prepend(glass);
  let glassKey = '';
  function buildGlass() {
    const m = measure();
    const key = [m.box.width, m.box.height, m.font].join();
    if (key === glassKey) return;
    glassKey = key;
    const ls = m.style.letterSpacing === 'normal' ? 0 : m.style.letterSpacing;
    const texts = m.spots.map(s => `<text x="${s.x.toFixed(1)}" y="${s.y.toFixed(1)}">${s.ch.replace('&', '&amp;').replace('<', '&lt;')}</text>`).join('');
    const fontAttrs = `font-family="${m.style.fontFamily.replace(/"/g, "'")}" font-size="${m.size}" font-weight="${m.style.fontWeight}" letter-spacing="${ls}"`;
    glass.innerHTML = `
      <svg class="glass-shadow" width="${m.box.width}" height="${m.box.height}"><g ${fontAttrs}>${texts}</g></svg>
      <svg width="0" height="0" style="position:absolute"><clipPath id="glass-clip" ${fontAttrs}>${texts}</clipPath></svg>
      <div class="glass-fill"></div>
      <svg class="glass-rim" width="${m.box.width}" height="${m.box.height}">
        <defs><linearGradient id="glass-rim-light" x1="0" y1="0" x2=".3" y2="1">
          <stop offset="0" stop-color="#fff"/><stop offset=".4" stop-color="#fff" stop-opacity=".2"/>
          <stop offset=".8" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#fff" stop-opacity=".5"/></linearGradient></defs>
        <g ${fontAttrs}>${texts}</g></svg>`;
  }

  // ---------- Liquid chrome ----------
  const vs = `#version 300 es
  in vec2 aPos; out vec2 vUv;
  void main(){ vUv = aPos * .5 + .5; gl_Position = vec4(aPos, 0., 1.); }`;
  const fs = `#version 300 es
  precision highp float;
  in vec2 vUv; out vec4 outColor;
  uniform sampler2D uMask;
  uniform vec2 uSize;
  uniform float uTime, uBlur, uFont, uCount;
  uniform vec3 uAnch[32];          // x, y (px), direction (1 drips down, -1 rises)
  const int MAXA = 32;
  float t;
  float hash(float x){ return fract(sin(x * 12.9898) * 43758.5453); }
  float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
  float seg(vec2 p, vec2 a, vec2 b, float ra, float rb){
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.);
    return length(pa - ba * h) - mix(ra, rb, h);
  }
  // Slow currents that push the metal around, in px.
  vec2 flow(vec2 p){
    float a = uFont * .009;
    return a * vec2(sin(p.y * .045 + t * 1.1) + .6 * sin(p.x * .021 - t * .7 + p.y * .013),
                    sin(p.x * .038 - t * .9) + .6 * sin(p.y * .027 + t * 1.3 + p.x * .011));
  }
  // Signed distance to the metal (px, negative inside): the blurred letters,
  // thresholded low so they come out bold and round, merged with tendrils.
  float field(vec2 p){
    float m = texture(uMask, (p + flow(p)) / uSize).a;
    float F = (.36 - m) * uBlur * 2.6;
    float reach = uFont * .5;
    for (int i = 0; i < MAXA; i++) {
      float fi = float(i);
      if (fi >= uCount) break;
      vec3 A = uAnch[i];
      vec2 q = vec2(p.x - A.x, (p.y - A.y) * A.z);
      if (abs(q.x) > reach || q.y < -uFont * .12 || q.y > reach * 1.9) continue;
      float cyc = t * (.07 + .07 * hash(fi * 3.1)) + hash(fi * 7.7);
      float k = floor(cyc), u = fract(cyc), id = fi + k * 37.3;
      if (hash(id + 1.3) < .25) continue;                      // some anchors rest each cycle
      float Lmax = reach * (.4 + .6 * hash(id + 2.9)) * (A.z < 0. ? .55 : 1.);
      float grow = smoothstep(0., .45, u), shrink = smoothstep(.45, .85, u);
      float Ln = Lmax * grow * (1. - shrink);
      float bend = (hash(id + 4.4) - .5) * .7 + .15 * sin(t * 1.3 + fi);
      float r0 = max(uFont * (.024 + .014 * hash(id + 5.1)), 2.5);   // never thinner than a hairline crack
      vec2 a = vec2(0., -uFont * .04), m2 = vec2(bend * Ln * .3, Ln * .55), b = vec2(bend * Ln, Ln);
      float T = smin(seg(q, a, m2, r0, r0 * .7), seg(q, m2, b, r0 * .7, r0 * .5), 2.);
      // Sometimes a short fork off the middle, as thick as the drip's tip, so it reads as metal, not a crack.
      if (hash(id + 6.2) > .4) {
        float side = hash(id + 7.6) > .5 ? 1. : -1.;
        vec2 e = m2 + vec2(side * Lmax * (.14 + .1 * hash(id + 8.8)), Lmax * (.12 + .1 * hash(id + 9.4))) * smoothstep(.12, .5, u) * (1. - shrink);
        T = smin(T, seg(q, m2, e, r0 * .65, r0 * .5), uFont * .02);
      }
      if (Ln > .5) F = smin(F, T, uFont * .03);
      // The drop at the tip pinches off and falls, shrinking.
      float fly = smoothstep(.45, 1., u);
      float rd = r0 * .95 * (1. - smoothstep(.65, 1., u));
      if (rd > .05) {
        vec2 dp = vec2(bend * Lmax * (1. + .25 * fly), Lmax * (1. + 1.1 * fly * fly));
        F = smin(F, length(q - dp) - rd, 1.5);
      }
    }
    return F;
  }
  float height(float F){ float W = uFont * .06, dd = clamp(-F, .02, W); return sqrt(dd * (2. * W - dd)); }
  void main(){
    t = uTime;
    vec2 p = vec2(vUv.x, 1. - vUv.y) * uSize;          // px, y down
    float F = field(p);
    float aa = max(fwidth(F), .3);
    float alpha = clamp(.5 - F / aa, 0., 1.);
    // F levels off at about .94 * uBlur far from the letters; fade the shadow out before that, or it tints the whole canvas into a visible box.
    float shadow = .45 * exp(-max(F, 0.) / (uFont * .05)) * (1. - alpha) * (1. - smoothstep(0., uBlur * .85, F));
    if (alpha <= 0. && shadow < .01) discard;
    vec3 col = vec3(0.);
    if (alpha > 0.) {
      float e = .6, h0 = height(F);
      vec2 grad = vec2(height(field(p + vec2(e, 0.))) - h0, height(field(p + vec2(0., e))) - h0) / e;
      vec2 ripple = .18 * vec2(sin(p.y * .05 + t * 1.2 + p.x * .01), cos(p.x * .043 - t * .8));
      vec3 nrm = normalize(vec3(-grad * .8 + ripple, 1.));
      vec3 r = reflect(vec3(0., 0., -1.), nrm);
      float k = r.y + .25 * r.x + .12 * sin(4. * r.x + r.z + t * .4) + .3 * sin(p.y / uSize.y * 3. + p.x * .004 - t * .35);
      float light = .16 + .55 * exp(-5. * abs(k + .55)) + .94 * exp(-12. * abs(k - .12)) + .65 * smoothstep(.65, .97, k);
      col = min(vec3(1.), vec3(.91, .95, 1.) * light);
    }
    outColor = vec4(col * alpha, alpha + shadow);
  }`;

  const canvas = document.createElement('canvas');
  canvas.className = 'liquid-title';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', {premultipliedAlpha: true, antialias: false, depth: false});
  let U = null, maskTex, ready = false, raf = 0, time = 0, last = 0, w = 0, h = 0, margin = 0, bakeKey = '';
  if (gl) {
    const compile = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      U = {};
      for (const name of ['uMask', 'uSize', 'uTime', 'uBlur', 'uFont', 'uCount', 'uAnch']) U[name] = gl.getUniformLocation(prog, name);
      maskTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, maskTex);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.uniform1i(U.uMask, 0);
      gl.enable(gl.SCISSOR_TEST);   // bake() sets the box
      title.prepend(canvas);
    } else console.warn('liquid title:', gl.getProgramInfoLog(prog));
  }
  const theme = () => window.wallThemeName;

  // Draw the letters where the page put them, blur them, and pick the points
  // where drips hang (the lowest ink in a letter) and tendrils rise (the highest).
  function bake() {
    ready = false;
    const m = measure();
    if (m.box.width < 1) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    // A theme switch or resize often leaves every letter where it was; the last bake still fits then.
    const key = JSON.stringify([m.box.width, m.box.height, m.font, dpr, m.spots]);
    if (key === bakeKey) { ready = true; return; }
    bakeKey = key;
    const size = m.size;
    margin = Math.round(size * .9);
    w = m.box.width + 2 * margin; h = m.box.height + 2 * margin;
    const sharp = document.createElement('canvas'), soft = document.createElement('canvas');
    sharp.width = soft.width = Math.round(w * dpr); sharp.height = soft.height = Math.round(h * dpr);
    const g = sharp.getContext('2d', {willReadFrequently: true});
    g.scale(dpr, dpr);
    g.font = m.font;
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineWidth = size * .035; g.lineJoin = 'round';      // fattens thin serifs so the metal reads
    for (const s of m.spots) { g.fillText(s.ch, s.x + margin, s.y + margin); g.strokeText(s.ch, s.x + margin, s.y + margin); }
    const data = g.getImageData(0, 0, sharp.width, sharp.height).data;
    const ink = (x, y) => data[(Math.round(y * dpr) * sharp.width + Math.round(x * dpr)) * 4 + 3] > 128;
    const anchors = [];
    // A drip under a round-bottomed letter reads as a cedilla, so drips hang
    // only from stems and tails. A narrow or small headline gets fewer drips,
    // and small letters get no tendrils, or the metal blobs together.
    const roundBottom = /[aceogsCGOQS]/;
    const small = size < 60;
    const dripEvery = small ? 4 : m.box.width < 600 ? 3 : 2;
    let dripSpots = 0;
    m.spots.forEach((s, i) => {
      if (!/[a-z]/i.test(s.ch) || anchors.length >= 32) return;
      let low = null, high = null;
      for (let k = 1; k <= 7; k++) {
        const x = s.x + margin + s.w * k / 8;
        for (let y = s.top + s.h + margin; y > s.top + margin; y -= 1) if (ink(x, y)) { if (!low || y > low[1]) low = [x, y]; break; }
        for (let y = s.top + margin; y < s.top + s.h + margin; y += 1) if (ink(x, y)) { if (!high || y < high[1]) high = [x, y]; break; }
      }
      if (low && !roundBottom.test(s.ch) && dripSpots++ % dripEvery === 0) anchors.push([low[0], low[1] - 1, 1]);
      if (high && !small && i % 5 === 2 && anchors.length < 32) anchors.push([high[0], high[1] + 1, -1]);
    });
    const blur = Math.max(2, size * .022);
    const s2 = soft.getContext('2d');
    s2.filter = `blur(${(blur * dpr).toFixed(1)}px)`;
    s2.drawImage(sharp, 0, 0);
    Object.assign(canvas.style, {left: -margin + 'px', top: -margin + 'px', width: w + 'px', height: h + 'px'});
    canvas.width = sharp.width; canvas.height = sharp.height;
    // Metal reaches less than a margin past the letters, so shade only that strip; resizing the canvas above cleared the rest.
    const x0 = Math.min(...m.spots.map(s => s.x)), x1 = Math.max(...m.spots.map(s => s.x + s.w));
    const left = Math.max(0, Math.floor(x0 * dpr));
    gl.scissor(left, 0, Math.min(canvas.width, Math.ceil((x1 + 2 * margin) * dpr)) - left, canvas.height);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, soft);
    gl.uniform1f(U.uBlur, blur);
    gl.uniform1f(U.uFont, size);
    gl.uniform1f(U.uCount, anchors.length);
    if (anchors.length) gl.uniform3fv(U.uAnch, anchors.flat());
    ready = true;
  }

  function frame(now) {
    raf = 0;
    if (theme() === 'glass') buildGlass();
    const live = U && theme() === 'chrome' && !document.hidden;
    title.classList.toggle('liquid', live && ready);
    if (!live) { last = 0; return; }
    if (!ready) { bake(); title.classList.toggle('liquid', ready); if (!ready) return; }
    const dt = last ? Math.min(.05, (now - last) / 1000) : 1 / 60;
    last = now;
    // The metal flows faster while the wall behind it moves.
    if (!reducedMotion.matches) time += dt * (1 + 1.5 * (window.wallSheet?.motion?.() || 0));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.uSize, w, h);
    gl.uniform1f(U.uTime, time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // The headline is hidden behind an open window, so it stops until the window closes.
    if (!reducedMotion.matches && !document.querySelector('dialog[open]')) raf = requestAnimationFrame(frame);
    else last = 0;
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const rebake = () => { ready = false; glassKey = ''; wake(); };
  new ResizeObserver(rebake).observe(title);
  // A font that loads can change the letters' shapes without moving them.
  const refont = () => { bakeKey = ''; rebake(); };
  document.fonts?.ready.then(refont);
  document.fonts?.addEventListener?.('loadingdone', refont);
  document.addEventListener('themechange', rebake);
  document.addEventListener('visibilitychange', wake);
  document.addEventListener('close', wake, true);   // a window closed ('close' does not bubble)
  reducedMotion.addEventListener('change', wake);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); U = null; title.classList.remove('liquid'); });
  wake();
})();
