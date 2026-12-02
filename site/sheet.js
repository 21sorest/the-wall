'use strict';
// The wall as one continuous sheet.
//
// The whole wall is drawn as a single WebGL mesh. Every cover is sampled from
// one atlas, so artwork and seams always bend together. app.js still owns the
// camera, wrapping, panning, search and the dialog. The DOM cover buttons stay
// in place (invisible) for focus, screen readers and click handling; a click
// is routed to the button whose cover is drawn under the pointer.
//
// Two sheet themes share this renderer (window.wallTheme.sheet):
// chrome: spring-damper sim on a node grid (in-plane offset + height)
//         + hover lens that follows the cursor on a spring
//         + edge bunching driven by camera velocity, lit like polished metal.
// paper:  matte and flat, rows staggered. A fast flick of the pointer folds a
//         crease into the paper that slowly relaxes; a hovered print lifts
//         and casts a shadow.
// Other themes, no WebGL2, or a lost context: the DOM wall runs instead.
(() => {
  const canvas = document.createElement('canvas');
  canvas.id = 'sheet';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', {antialias: true, alpha: false});
  if (!gl) return;
  viewport.append(canvas);

  let contextLost = false;
  const on = () => !contextLost && window.wallTheme?.renderer === 'sheet';
  const paperMode = () => window.wallTheme?.sheet === 'paper';

  // ---------- tuning (lengths in px at a 64px tile, scaled to the real tile) ----------
  const K = {
    restore: 70, damp: 10, neighbour: 600, grip: 9, gripSigma: 40, maxOffset: 20,
    hRestore: 55, hDamp: 10.4, lift: 420, liftSpeed: 1000, bulge: 24, maxBulge: 9,
    lensGain: .36, lensSigma: 46, lensHeight: 10, lensFreq: 16, lensZeta: .8,
    bunch: .55, bunchHeight: 18, bunchFreq: 7.5, bunchZeta: .55,
    panSpeed: 260, sheetDrag: .5,
  };
  const QUALITY = [{scale: 1, dpr: 2}, {scale: 1.5, dpr: 1.5}, {scale: 2, dpr: 1}];
  let quality = 0;
  const MARGIN = 64;

  // ---------- atlas tier ----------
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const big = maxTex >= 4096 && (navigator.deviceMemory ?? 8) >= 4 && !matchMedia('(pointer: coarse)').matches;
  const ATLAS = big ? 4096 : 2048, SLOT = big ? 128 : 64, PAD = 2, INNER = SLOT - 2 * PAD;
  const PER_ROW = ATLAS / SLOT, CAPACITY = PER_ROW * PER_ROW;

  // ---------- shaders ----------
  const vs = `#version 300 es
  in vec2 aRest; in vec2 aPos; in vec2 aGrad; in float aLens;
  uniform vec2 uSize;
  out vec2 vRest; out vec2 vGrad; out float vLens;
  void main(){
    vRest = aRest; vGrad = aGrad; vLens = aLens;
    gl_Position = vec4(aPos.x / uSize.x * 2. - 1., 1. - aPos.y / uSize.y * 2., 0., 1.);
  }`;
  const fs = `#version 300 es
  precision highp float;
  in vec2 vRest; in vec2 vGrad; in float vLens;
  uniform sampler2D uAtlas, uLookup;
  uniform vec2 uCam, uGrid, uHover;
  uniform float uTile, uPitch, uHoverOn, uNormal, uMode, uStagger;
  uniform vec4 uCrease[12];      // paper creases in screen px: a.xy, b.xy
  uniform float uCreaseW[12];    // crease strength, 0 = unused
  out vec4 outColor;
  const float SLOT = ${SLOT.toFixed(1)}, PAD = ${PAD.toFixed(1)}, INNER = ${INNER.toFixed(1)};
  const float PER_ROW = ${PER_ROW.toFixed(1)}, ATLAS = ${ATLAS.toFixed(1)};
  // Studio light reflected in the sheet. Zero on a flat surface.
  float studio(vec3 n){
    vec3 r = reflect(vec3(0., 0., -1.), n);
    float k = r.y + .35 * r.x;
    return .95 * exp(-26. * abs(k - .16)) + .45 * exp(-9. * abs(k + .32)) + .5 * smoothstep(.55, .9, k);
  }
  // Paper: folds, grain and the shadow under a lifted print.
  vec3 paper(vec3 art, float inside, float hov, float ink){
    vec2 tilt = vec2(0.); float crease = 0.;
    for (int i = 0; i < 12; i++) {
      float w = uCreaseW[i];
      if (w <= 0.) continue;
      vec2 a = uCrease[i].xy, ab = uCrease[i].zw - a;
      float len = max(length(ab), 1.);
      vec2 dir = ab / len, nrm = vec2(-dir.y, dir.x), p = vRest - a;
      float t = dot(p, dir), sd = dot(p, nrm);
      float taper = smoothstep(-.1 * len, .25 * len, t) * (1. - smoothstep(.75 * len, 1.1 * len, t));
      float k = w * taper * exp(-abs(sd) / (uTile * .6));
      tilt += nrm * sign(sd) * k;                       // each side of the fold slopes away from it
      crease += w * taper * exp(-abs(sd) / 1.3);        // the fold line itself
    }
    vec3 n = normalize(vec3(-tilt * .8, 1.));
    vec3 light = normalize(vec3(-.42, -.55, .72));
    float diffuse = clamp(dot(n, light) / light.z, .5, 1.4);
    float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
    vec3 sheet = vec3(.955, .94, .905) - grain * .035;
    // Shadow of the hovered print, offset down and to the right.
    vec2 cw = vRest + uCam, period = uGrid * uPitch;
    vec2 hpos = vec2((uHover.x + uStagger * mod(uHover.y, 2.)) * uPitch, uHover.y * uPitch);
    vec2 d = cw - hpos; d -= period * floor(d / period + .5);
    vec2 q = d - vec2(uTile * .07, uTile * .11);
    vec2 e = max(max(-q, q - uTile), 0.);
    float shadow = uHoverOn * (1. - hov) * exp(-length(e) / (uTile * .08));
    vec3 col = mix(sheet, art * (.96 + .1 * hov), inside) * (1. - .3 * shadow);
    col = mix(col, vec3(.11, .1, .09), ink);
    return col * diffuse * (1. - .38 * min(crease, 1.));
  }
  void main(){
    vec2 c = vRest + uCam;
    c.x -= mod(floor(c.y / uPitch), 2.) * uStagger * uPitch;   // staggered rows
    vec2 cell = floor(c / uPitch);
    vec2 f = c - cell * uPitch;
    vec2 g = mod(cell, uGrid);
    vec4 L = texelFetch(uLookup, ivec2(g), 0);
    float slot = floor(L.r * 255. + .5) + floor(L.g * 255. + .5) * 256.;
    vec2 sxy = vec2(mod(slot, PER_ROW), floor(slot / PER_ROW));
    vec2 uv = (sxy * SLOT + PAD + clamp(f, 0., uTile) / uTile * INNER) / ATLAS;
    float s = INNER / uTile / ATLAS;
    vec3 art = textureGrad(uAtlas, uv, dFdx(c) * s, dFdy(c) * s).rgb;

    float aa = max(fwidth(c.x), fwidth(c.y)) + 1e-4;
    float inX = smoothstep(0., aa, f.x) * (1. - smoothstep(uTile - aa, uTile, f.x));
    float inY = smoothstep(0., aa, f.y) * (1. - smoothstep(uTile - aa, uTile, f.y));
    float inside = inX * inY;

    float hov = uHoverOn * float(all(equal(g, uHover)));
    if (uMode > .5) {
      // A hand-inked outline around each print: it wobbles a little and the
      // pen overshoots at the corners.
      vec2 id = cell * vec2(1.7, 3.1);
      vec2 wob = vec2(sin(f.y * .09 + id.x) + .5 * sin(f.y * .23 + id.y), sin(f.x * .08 + id.y) + .5 * sin(f.x * .21 + id.x)) * .9;
      float lx = min(abs(f.x + wob.x), abs(f.x - uTile + wob.x));
      float ly = min(abs(f.y + wob.y), abs(f.y - uTile + wob.y));
      float over = uTile * .05;
      float alongX = step(-over, f.y) * step(f.y, uTile + over), alongY = step(-over, f.x) * step(f.x, uTile + over);
      float wid = .75 + .3 * sin(f.x * .05 + f.y * .04 + id.x);
      float ink = max((1. - smoothstep(wid, wid + aa, lx)) * alongX, (1. - smoothstep(wid, wid + aa, ly)) * alongY);
      outColor = vec4(paper(art, inside, hov, ink), 1.);
      return;
    }
    vec3 n = normalize(vec3(-vGrad * uNormal, 1.));
    float slope = length(vGrad * uNormal);
    float spec = max(0., studio(n) - studio(vec3(0., 0., 1.)));
    vec3 silver = vec3(.91, .95, 1.);

    float bright = min(1.02, .6 + .26 * vLens + .38 * hov);
    vec3 cover = art * bright * (1. - .32 * min(slope * 1.4, 1.)) + silver * spec * .3;
    float edge = min(min(f.x, uTile - f.x), min(f.y, uTile - f.y));
    cover += silver * .55 * hov * (1. - smoothstep(1.1, 1.1 + aa, edge));
    vec3 seam = vec3(.012, .014, .018) + silver * (spec * 1.15 + .08 * smoothstep(0., .5, slope));
    outColor = vec4(mix(seam, cover, inside), 1.);
  }`;
  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.remove(); console.warn(gl.getProgramInfoLog(prog)); return; }
  gl.useProgram(prog);
  const U = {};
  for (const name of ['uSize', 'uAtlas', 'uLookup', 'uCam', 'uGrid', 'uHover', 'uTile', 'uPitch', 'uHoverOn', 'uNormal', 'uMode', 'uStagger', 'uCrease', 'uCreaseW']) U[name] = gl.getUniformLocation(prog, name);
  const A = {};
  for (const name of ['aRest', 'aPos', 'aGrad', 'aLens']) A[name] = gl.getAttribLocation(prog, name);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const restBuf = gl.createBuffer(), dynBuf = gl.createBuffer(), idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, restBuf);
  gl.enableVertexAttribArray(A.aRest); gl.vertexAttribPointer(A.aRest, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
  gl.enableVertexAttribArray(A.aPos); gl.vertexAttribPointer(A.aPos, 2, gl.FLOAT, false, 20, 0);
  gl.enableVertexAttribArray(A.aGrad); gl.vertexAttribPointer(A.aGrad, 2, gl.FLOAT, false, 20, 8);
  gl.enableVertexAttribArray(A.aLens); gl.vertexAttribPointer(A.aLens, 1, gl.FLOAT, false, 20, 16);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.uniform1i(U.uAtlas, 0);
  gl.uniform1i(U.uLookup, 1);

  // ---------- atlas ----------
  const atlasTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  const lookupTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, lookupTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.activeTexture(gl.TEXTURE0);

  const slotCanvas = document.createElement('canvas');
  slotCanvas.width = slotCanvas.height = SLOT;
  const sctx = slotCanvas.getContext('2d');

  const ALBUM_BIG = 'ab67616d0000b273', ALBUM_THUMB = 'ab67616d00004851', ALBUM_FULL = 'ab67616d00001e02';
  const ARTIST_BIG = 'ab6761610000e5eb', ARTIST_THUMB = 'ab6761610000f178', ARTIST_FULL = 'ab67616100005174';
  function variant(url, full) {
    if (url.includes(ALBUM_BIG)) return url.replace(ALBUM_BIG, full ? ALBUM_FULL : ALBUM_THUMB);
    if (url.includes(ARTIST_BIG)) return url.replace(ARTIST_BIG, full ? ARTIST_FULL : ARTIST_THUMB);
    return url;
  }

  let atlasItems = null, gen = 0, levels = new Uint8Array(0), loading = new Uint8Array(0);
  let inflight = 0, mipDirty = false, lastMip = 0, loadsStarted = 0;
  const LIMIT = 12;

  function resetAtlas() {
    gen++;
    atlasItems = items;
    levels = new Uint8Array(items.length);
    loading = new Uint8Array(items.length);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ATLAS, ATLAS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  function upload(slotIndex) {
    const s = slotIndex % CAPACITY;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, (s % PER_ROW) * SLOT, Math.floor(s / PER_ROW) * SLOT, gl.RGBA, gl.UNSIGNED_BYTE, slotCanvas);
    mipDirty = true;
  }
  // Fill the slot (padding included) the way object-fit: cover would.
  function paintImage(img) {
    const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h);
    sctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SLOT, SLOT);
  }
  function paintMissing() {
    sctx.fillStyle = '#08090b'; sctx.fillRect(0, 0, SLOT, SLOT);
    const c = SLOT / 2;
    for (const [r, color] of [[.46, '#1c1e24'], [.40, '#0e0f12'], [.30, '#24262d'], [.29, '#0e0f12'], [.10, '#8d919c'], [.04, '#08090b']]) {
      sctx.beginPath(); sctx.arc(c, c, SLOT * r, 0, Math.PI * 2); sctx.fillStyle = color; sctx.fill();
    }
  }
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }
  async function fill(index, full) {
    const item = atlasItems[index], myGen = gen, url = item.cover_url;
    loading[index] = 1; inflight++; loadsStarted++;
    let level = full ? 2 : 1;
    try {
      if (item.kind === 'artist' && !item.image_url && item.covers.length > 1) {
        const imgs = await Promise.all([0, 1, 2, 3].map(i => loadImage(variant(item.covers[i % item.covers.length], false))));
        if (myGen !== gen) return;
        sctx.fillStyle = '#08090b'; sctx.fillRect(0, 0, SLOT, SLOT);
        const half = SLOT / 2;
        imgs.forEach((img, i) => sctx.drawImage(img, (i % 2) * half + (i % 2 ? .5 : 0), Math.floor(i / 2) * half + (i > 1 ? .5 : 0), half - .5, half - .5));
        level = 2;   // a collage of thumbnails is already sharp enough
      } else if (item.cover_url) {
        let img;
        try { img = await loadImage(variant(item.cover_url, full)); }
        catch (error) {
          if (item.kind === 'artist' && item.covers?.[0]) img = await loadImage(variant(item.covers[0], full));
          else throw error;
        }
        if (myGen !== gen) return;
        paintImage(img);
      } else { paintMissing(); level = 2; }
    } catch {
      if (myGen !== gen) return;
      paintMissing(); level = 2;
    } finally {
      if (myGen === gen) loading[index] = 0;
      inflight--;
    }
    if (myGen !== gen) return;
    upload(index);
    // The picture changed while this one loaded (an artist photo arrived): load it again.
    levels[index] = item.cover_url === url ? Math.max(levels[index], level) : 0;
    wake();
  }
  // On-screen covers first: thumbnails, then sharper versions, then the rest.
  let thumbCursor = 0;
  function pumpLoads(visible) {
    if (!atlasItems) return;
    for (const index of visible) {
      if (inflight >= LIMIT) return;
      if (!levels[index] && !loading[index]) fill(index, false);
    }
    if (big) for (const index of visible) {
      if (inflight >= LIMIT) return;
      if (levels[index] === 1 && !loading[index]) fill(index, true);
    }
    while (inflight < LIMIT && thumbCursor < atlasItems.length) {
      const index = thumbCursor++;
      if (!levels[index] && !loading[index]) fill(index, false);
    }
    if (thumbCursor >= atlasItems.length) thumbCursor = 0;
  }
  function visibleItems() {
    const set = new Set();
    if (!items.length) return set;
    const c0 = Math.floor(cameraX / pitch), r0 = Math.floor(cameraY / pitch);
    const cn = Math.ceil(W / pitch) + 1, rn = Math.ceil(H / pitch) + 1;
    // Centre-out order, so the middle of the screen sharpens first.
    const order = [];
    for (let r = 0; r <= rn; r++) for (let c = 0; c <= cn; c++) order.push([c, r, Math.hypot(c - cn / 2, r - rn / 2)]);
    order.sort((a, b) => a[2] - b[2]);
    for (const [c, r] of order) set.add((wrap(r0 + r, rows) * columns + wrap(c0 + c, columns)) % items.length);
    return set;
  }

  function buildLookup() {
    const data = new Uint8Array(columns * rows * 4);
    for (let i = 0; i < columns * rows; i++) {
      const slot = (i % items.length) % CAPACITY;
      data[i * 4] = slot & 255; data[i * 4 + 1] = slot >> 8;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lookupTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, columns, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ---------- sheet geometry ----------
  let W = 0, H = 0, dpr = 1, S = 1;
  let spacing, gcols, grows, count;
  let restX, restY, ux, uy, vx, vy, h, hv, ax, ay, ah, heightAll, posX, posY, outBuf;
  let live = {i0: 1, i1: 0, j0: 1, j1: 0};
  let layoutKey = '';

  function buildGrid() {
    const base = Math.max(8, Math.ceil(Math.sqrt((W + 2 * MARGIN) * (H + 2 * MARGIN) / 24000)));
    spacing = Math.round(base * QUALITY[quality].scale);
    gcols = Math.ceil((W + 2 * MARGIN) / spacing) + 1;
    grows = Math.ceil((H + 2 * MARGIN) / spacing) + 1;
    count = gcols * grows;
    restX = new Float32Array(count); restY = new Float32Array(count);
    for (let j = 0; j < grows; j++) for (let i = 0; i < gcols; i++) {
      restX[j * gcols + i] = -MARGIN + i * spacing;
      restY[j * gcols + i] = -MARGIN + j * spacing;
    }
    [ux, uy, vx, vy, h, hv, ax, ay, ah, heightAll, posX, posY] = Array.from({length: 12}, () => new Float32Array(count));
    outBuf = new Float32Array(count * 5);
    live = {i0: 1, i1: 0, j0: 1, j1: 0};
    const rest = new Float32Array(count * 2);
    for (let k = 0; k < count; k++) { rest[2 * k] = restX[k]; rest[2 * k + 1] = restY[k]; }
    gl.bindBuffer(gl.ARRAY_BUFFER, restBuf);
    gl.bufferData(gl.ARRAY_BUFFER, rest, gl.STATIC_DRAW);
    const idx = new Uint32Array((gcols - 1) * (grows - 1) * 6);
    let n = 0;
    for (let j = 0; j < grows - 1; j++) for (let i = 0; i < gcols - 1; i++) {
      const a = j * gcols + i, b = a + 1, c = a + gcols, d = c + 1;
      idx[n++] = a; idx[n++] = b; idx[n++] = d;   // must match pickRest()
      idx[n++] = a; idx[n++] = d; idx[n++] = c;
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
    gl.bufferData(gl.ARRAY_BUFFER, outBuf.byteLength, gl.DYNAMIC_DRAW);
    for (let k = 0; k < count; k++) { posX[k] = restX[k]; posY[k] = restY[k]; }
  }

  // Follow app.js: rebuild whenever its layout, size or collection changes.
  function syncLayout() {
    if (items !== atlasItems) { resetAtlas(); thumbCursor = 0; }
    const w = viewport.clientWidth, hh = viewport.clientHeight;
    const key = [w, hh, columns, rows, tile, pitch, quality, items.length, window.wallThemeName].join();
    if (key === layoutKey) return;
    layoutKey = key;
    composedFlat = false;
    W = w; H = hh; S = tile / 64;
    dpr = Math.min(devicePixelRatio || 1, QUALITY[quality].dpr);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    buildGrid();
    buildLookup();
    cam.lastX = cameraX; cam.lastY = cameraY;
  }

  // ---------- simulation ----------
  const cam = {lastX: 0, lastY: 0, vx: 0, vy: 0};
  const ptr = {x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, inside: false, seen: false};
  const lens = {x: 0, y: 0, vx: 0, vy: 0, amt: 0};
  const bunch = {x: 0, y: 0, vx: 0, vy: 0};
  const motionOff = () => reducedMotion.matches;
  const engaged = () => ptr.inside && !albumDialog.open && !drag;

  function simulate(dt) {
    const kN = K.neighbour * (8 / spacing) ** 2;
    const grip = engaged() && !motionOff();
    const rvx = clamp(ptr.vx + cam.vx * K.sheetDrag, -1600, 1600);
    const rvy = clamp(ptr.vy + cam.vy * K.sheetDrag, -1600, 1600);
    const lift = K.lift * Math.min(1.4, Math.hypot(rvx, rvy) / K.liftSpeed);
    const sigma = K.gripSigma * S;
    const inv2s2 = 1 / (2 * sigma * sigma), reach = sigma * 3.2;
    const g0 = Math.max(0, Math.floor((ptr.x - reach + MARGIN) / spacing)), g1 = Math.min(gcols - 1, Math.ceil((ptr.x + reach + MARGIN) / spacing));
    const h0 = Math.max(0, Math.floor((ptr.y - reach + MARGIN) / spacing)), h1 = Math.min(grows - 1, Math.ceil((ptr.y + reach + MARGIN) / spacing));
    // Only nodes inside `live` can be non-zero; it grows one node per substep.
    let i0 = live.i0 - 1, i1 = live.i1 + 1, j0 = live.j0 - 1, j1 = live.j1 + 1;
    if (live.i0 > live.i1) { i0 = gcols; i1 = -1; j0 = grows; j1 = -1; }
    if (grip) { i0 = Math.min(i0, g0); i1 = Math.max(i1, g1); j0 = Math.min(j0, h0); j1 = Math.max(j1, h1); }
    i0 = Math.max(0, i0); i1 = Math.min(gcols - 1, i1); j0 = Math.max(0, j0); j1 = Math.min(grows - 1, j1);
    for (let j = j0; j <= j1; j++) {
      const up = j > 0 ? -gcols : 0, dn = j < grows - 1 ? gcols : 0;
      for (let i = i0; i <= i1; i++) {
        const k = j * gcols + i;
        const lf = i > 0 ? k - 1 : k, rt = i < gcols - 1 ? k + 1 : k;
        let fx = -K.restore * ux[k] - K.damp * vx[k] + kN * (ux[lf] + ux[rt] + ux[k + up] + ux[k + dn] - 4 * ux[k]);
        let fy = -K.restore * uy[k] - K.damp * vy[k] + kN * (uy[lf] + uy[rt] + uy[k + up] + uy[k + dn] - 4 * uy[k]);
        let fh = -K.hRestore * h[k] - K.hDamp * hv[k] + kN * (h[lf] + h[rt] + h[k + up] + h[k + dn] - 4 * h[k]);
        if (grip && i >= g0 && i <= g1 && j >= h0 && j <= h1) {
          const dx = restX[k] - ptr.x, dy = restY[k] - ptr.y;
          const w = Math.exp(-(dx * dx + dy * dy) * inv2s2);
          fx += K.grip * w * (rvx - vx[k]);
          fy += K.grip * w * (rvy - vy[k]);
          fh += lift * w;
        }
        ax[k] = fx; ay[k] = fy; ah[k] = fh;
      }
    }
    let energy = 0;
    const next = {i0: gcols, i1: -1, j0: grows, j1: -1};
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * gcols + i;
      vx[k] += ax[k] * dt; vy[k] += ay[k] * dt; hv[k] += ah[k] * dt;
      ux[k] += vx[k] * dt; uy[k] += vy[k] * dt; h[k] += hv[k] * dt;
      const motion = Math.abs(vx[k]) + Math.abs(vy[k]) + Math.abs(hv[k]);
      const offset = Math.abs(ux[k]) + Math.abs(uy[k]) + Math.abs(h[k]);
      if (motion < .004 && offset < .002) { ux[k] = uy[k] = h[k] = vx[k] = vy[k] = hv[k] = 0; continue; }
      energy = Math.max(energy, motion, offset * 4);
      if (i < next.i0) next.i0 = i; if (i > next.i1) next.i1 = i;
      if (j < next.j0) next.j0 = j; if (j > next.j1) next.j1 = j;
    }
    live = next;
    return energy;
  }
  function clearSim() {
    if (live.i0 <= live.i1) { [ux, uy, vx, vy, h, hv].forEach(a => a.fill(0)); live = {i0: 1, i1: 0, j0: 1, j1: 0}; }
  }
  function spring(s, key, vkey, target, freq, zeta, dt) {
    s[vkey] += (freq * freq * (target - s[key]) - 2 * zeta * freq * s[vkey]) * dt;
    s[key] += s[vkey] * dt;
  }

  function compose() {
    const L = Math.min(2.8 * pitch, Math.min(W, H) * .22);
    const ls = K.lensSigma * S, inv2l = 1 / (2 * ls * ls), lensCut = (4.5 * ls) ** 2;
    const bxv = clamp(bunch.x, -1.3, 1.3), byv = clamp(bunch.y, -1.3, 1.3);
    const um = K.maxOffset * S, maxBulge = K.maxBulge * S, bulge = K.bulge * S;
    for (let k = 0; k < count; k++) {
      const x = restX[k], y = restY[k];
      let ox = ux[k], oy = uy[k];
      const m = Math.abs(ox) + Math.abs(oy);
      if (m > 1e-3) { const mm = Math.hypot(ox, oy), sc = um * Math.tanh(mm / um) / mm; ox *= sc; oy *= sc; }
      const lx = x - lens.x, ly = y - lens.y, r2 = lx * lx + ly * ly;
      const e = lens.amt > 1e-4 && r2 < lensCut ? lens.amt * Math.exp(-r2 * inv2l) : 0;
      let bx = 0, by = 0, bh = 0;
      if (bxv) {
        const d = bxv > 0 ? Math.max(0, x) : Math.max(0, W - x);
        if (d < 8 * L) { const q = Math.exp(-d / L), a = Math.abs(bxv); bx = -Math.sign(bxv) * K.bunch * a * d * q; bh += K.bunchHeight * a * (d / L) * q; }
      }
      if (byv) {
        const d = byv > 0 ? Math.max(0, y) : Math.max(0, H - y);
        if (d < 8 * L) { const q = Math.exp(-d / L), a = Math.abs(byv); by = -Math.sign(byv) * K.bunch * a * d * q; bh += K.bunchHeight * a * (d / L) * q; }
      }
      // Paper: the sheet is drawn in slightly toward each fold.
      for (let i = 0; i < creases.length; i++) {
        const w = creaseWeight[i];
        if (w <= 0) continue;
        const ax0 = creaseData[i * 4], ay0 = creaseData[i * 4 + 1], abx = creaseData[i * 4 + 2] - ax0, aby = creaseData[i * 4 + 3] - ay0;
        const len = Math.hypot(abx, aby) || 1, dxn = abx / len, dyn = aby / len;
        const px = x - ax0, py = y - ay0, t = px * dxn + py * dyn, sd = -px * dyn + py * dxn;
        if (t < -.2 * len || t > 1.2 * len || Math.abs(sd) > tile * 3) continue;
        const taper = Math.min(1, Math.max(0, (t + .1 * len) / (.35 * len))) * Math.min(1, Math.max(0, (1.1 * len - t) / (.35 * len)));
        const pull = -Math.sign(sd) * w * taper * Math.exp(-Math.abs(sd) / (tile * .6)) * tile * .07;
        ox += -dyn * pull; oy += dxn * pull;
      }
      posX[k] = x + ox + lx * K.lensGain * e + bx;
      posY[k] = y + oy + ly * K.lensGain * e + by;
      heightAll[k] = h[k] + K.lensHeight * e + bh;
      outBuf[k * 5 + 4] = e;
    }
    const inv = 1 / (2 * spacing);
    for (let j = 0; j < grows; j++) for (let i = 0; i < gcols; i++) {
      const k = j * gcols + i;
      const lf = i > 0 ? k - 1 : k, rt = i < gcols - 1 ? k + 1 : k;
      const up = j > 0 ? k - gcols : k, dn = j < grows - 1 ? k + gcols : k;
      // The swell pushes the sheet outward like a lens.
      let bx = 0, by = 0;
      if (h[k] || h[rt] || h[lf] || h[up] || h[dn]) {
        bx = -bulge * (h[rt] - h[lf]) * inv; by = -bulge * (h[dn] - h[up]) * inv;
        const bm = Math.hypot(bx, by);
        if (bm > maxBulge) { bx *= maxBulge / bm; by *= maxBulge / bm; }
      }
      outBuf[k * 5] = posX[k] + bx;
      outBuf[k * 5 + 1] = posY[k] + by;
      outBuf[k * 5 + 2] = (heightAll[rt] - heightAll[lf]) * inv;
      outBuf[k * 5 + 3] = (heightAll[dn] - heightAll[up]) * inv;
    }
    for (let k = 0; k < count; k++) { posX[k] = outBuf[k * 5]; posY[k] = outBuf[k * 5 + 1]; }
  }

  // ---------- picking: hit-test the drawn triangles ----------
  function pickRest(qx, qy) {
    const R = 90 * Math.max(1, S);
    const i0 = Math.max(0, Math.floor((qx - R + MARGIN) / spacing)), i1 = Math.min(gcols - 2, Math.ceil((qx + R + MARGIN) / spacing));
    const j0 = Math.max(0, Math.floor((qy - R + MARGIN) / spacing)), j1 = Math.min(grows - 2, Math.ceil((qy + R + MARGIN) / spacing));
    let best = null, bestH = -Infinity;
    const test = (a, b, c) => {
      const x0 = posX[a], y0 = posY[a], x1 = posX[b], y1 = posY[b], x2 = posX[c], y2 = posY[c];
      const det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(det) < 1e-9) return;
      const l0 = ((y1 - y2) * (qx - x2) + (x2 - x1) * (qy - y2)) / det;
      const l1 = ((y2 - y0) * (qx - x2) + (x0 - x2) * (qy - y2)) / det;
      const l2 = 1 - l0 - l1;
      if (l0 < -1e-5 || l1 < -1e-5 || l2 < -1e-5) return;
      const hh = l0 * heightAll[a] + l1 * heightAll[b] + l2 * heightAll[c];
      if (hh > bestH) {
        bestH = hh;
        best = {x: l0 * restX[a] + l1 * restX[b] + l2 * restX[c], y: l0 * restY[a] + l1 * restY[b] + l2 * restY[c]};
      }
    };
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const a = j * gcols + i, b = a + 1, c = a + gcols, d = c + 1;
      test(a, b, d); test(a, d, c);
    }
    return best || {x: qx, y: qy};
  }
  // Grid cell (wrapped column/row) of the cover drawn at a screen point.
  function cellAtScreen(x, y) {
    const rest = pickRest(x, y);
    const gap = pitch - tile;
    const rowRaw = Math.floor((rest.y + cameraY + gap / 2) / pitch);
    const shift = (wrap(rowRaw, 2) ? stagger() : 0) * pitch;
    const col = wrap(Math.floor((rest.x + cameraX - shift + gap / 2) / pitch), columns);
    const row = wrap(rowRaw, rows);
    return {col, row, index: row * columns + col};
  }

  // ---------- loop ----------
  let composedFlat = false, mipTimer = 0, raf = 0, last = 0, acc = 0, slowTime = 0, frameMs = 16.7;
  let hover = null, down = null;
  const startedAt = performance.now();
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }
  const stagger = () => window.wallTheme?.stagger || 0;

  // ---------- paper creases (stored in wall px, sent to the shader in screen px) ----------
  const creases = [];
  const creaseData = new Float32Array(48), creaseWeight = new Float32Array(12);
  let lastCrease = 0;
  const CREASE_LIFE = 7;   // seconds for a fold to mostly relax
  function addCrease(now, sx = ptr.x, sy = ptr.y, vx = ptr.vx, vy = ptr.vy) {
    const speed = Math.hypot(vx, vy);
    // Folds run roughly across the flick, at a random angle.
    const angle = Math.atan2(vy, vx) + Math.PI / 2 + (Math.random() - .5) * 1.2;
    const half = pitch * (.8 + Math.random() * 1.4) * Math.min(1.6, speed / 1400);
    const ux = Math.cos(angle) * half, uy = Math.sin(angle) * half;
    const x = sx + cameraX, y = sy + cameraY;
    creases.push({ax: x - ux, ay: y - uy, bx: x + ux, by: y + uy, born: now, depth: .7 + Math.random() * .5, w: 0});
    if (creases.length > 12) creases.shift();
    lastCrease = now;
  }
  function updateCreases(now) {
    for (let i = creases.length - 1; i >= 0; i--) {
      const c = creases[i], age = (now - c.born) / 1000;
      c.w = c.depth * Math.min(1, age / .09) * Math.exp(-age / (CREASE_LIFE / 3));
      if (age > .2 && c.w < .015) creases.splice(i, 1);
    }
    creaseWeight.fill(0);
    creases.forEach((c, i) => {
      creaseData.set([c.ax - cameraX, c.ay - cameraY, c.bx - cameraX, c.by - cameraY], i * 4);
      creaseWeight[i] = c.w;
    });
  }

  function frame(now) {
    raf = 0;
    const active = on();
    document.body.classList.toggle('sheet-on', active);
    if (!active) { last = 0; return; }
    syncLayout();
    const raw = last ? (now - last) / 1000 : 1 / 60;
    const dt = Math.max(.001, Math.min(.05, raw));
    const wasRunning = !!last;
    last = now;
    const off = motionOff();
    const isPaper = paperMode();

    if (raw >= .004) {
      if (engaged()) {
        const k = 1 - Math.exp(-dt / .04);
        ptr.vx += ((ptr.x - ptr.px) / dt - ptr.vx) * k;
        ptr.vy += ((ptr.y - ptr.py) / dt - ptr.vy) * k;
      } else { ptr.vx *= .5; ptr.vy *= .5; }
      ptr.px = ptr.x; ptr.py = ptr.y;
    }
    // Camera velocity from app.js; ignore jumps from layout or focus centring.
    let dx = cameraX - cam.lastX, dy = cameraY - cam.lastY;
    if (Math.abs(dx) > W / 2 || Math.abs(dy) > H / 2) dx = dy = 0;
    const camMoving = dx !== 0 || dy !== 0;
    cam.vx = dx / dt; cam.vy = dy / dt;
    cam.lastX = cameraX; cam.lastY = cameraY;

    spring(lens, 'x', 'vx', ptr.x, K.lensFreq, K.lensZeta, dt);
    spring(lens, 'y', 'vy', ptr.y, K.lensFreq, K.lensZeta, dt);
    lens.amt = off || isPaper ? 0 : lens.amt + ((engaged() ? 1 : 0) - lens.amt) * (1 - Math.exp(-dt / .16));
    if (off || isPaper) bunch.x = bunch.y = bunch.vx = bunch.vy = 0;
    else {
      spring(bunch, 'x', 'vx', clamp(cam.vx / K.panSpeed, -1, 1), K.bunchFreq, K.bunchZeta, dt);
      spring(bunch, 'y', 'vy', clamp(cam.vy / K.panSpeed, -1, 1), K.bunchFreq, K.bunchZeta, dt);
    }

    let energy = 0;
    if (isPaper) {
      if (!off && engaged() && Math.hypot(ptr.vx, ptr.vy) > 1100 && now - lastCrease > 110) addCrease(now);
      updateCreases(now);
    } else if (creases.length) { creases.length = 0; updateCreases(now); }
    if (off || isPaper) clearSim();
    else {
      acc += dt;
      let steps = 0;
      while (acc >= 1 / 120 && steps < 4) { energy = Math.max(energy, simulate(1 / 120)); acc -= 1 / 120; steps++; }
      if (steps === 4) acc = 0;
      if (!steps && live.i0 <= live.i1) energy = 1;
    }
    // A flat sheet needs no recompose; covers streaming in only need a redraw.
    const flat = live.i0 > live.i1 && lens.amt < 1e-4 && Math.abs(bunch.x) + Math.abs(bunch.y) < 1e-4 && !creases.length;
    if (!flat || !composedFlat) compose();
    composedFlat = flat;

    // Highlight: keyboard focus wins, otherwise whatever is drawn under the cursor.
    const focused = document.activeElement?.classList?.contains('cover') && document.activeElement.matches(':focus-visible') ? cells.indexOf(document.activeElement) : -1;
    if (focused >= 0) hover = {col: focused % columns, row: Math.floor(focused / columns)};
    else if (engaged()) hover = cellAtScreen(ptr.x, ptr.y);
    else hover = null;

    pumpLoads(visibleItems());
    draw(now);

    // Step quality down after sustained slow frames (not while covers stream in).
    if (wasRunning && raw < .25 && !document.hidden && (inflight === 0 || now - startedAt > 8000)) {
      frameMs += (raw * 1000 - frameMs) * .05;
      slowTime = frameMs > 24 ? slowTime + raw : 0;
      if (slowTime > 1.2 && quality < QUALITY.length - 1) { quality++; slowTime = 0; frameMs = 16.7; layoutKey = ''; }
    }

    if (mipDirty && !mipTimer) mipTimer = setTimeout(() => { mipTimer = 0; wake(); }, 320);
    const settling = energy > .02 || camMoving
      || Math.hypot(ptr.vx, ptr.vy) > 1 || Math.abs(lens.vx) + Math.abs(lens.vy) > .5 || Math.abs(ptr.x - lens.x) + Math.abs(ptr.y - lens.y) > .2
      || Math.abs(bunch.x) + Math.abs(bunch.y) + Math.abs(bunch.vx) + Math.abs(bunch.vy) > .002
      || (!isPaper && (engaged() ? lens.amt < .995 : lens.amt > .005))
      || creases.length > 0;
    if (settling) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function draw(now) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    if (mipDirty && (inflight === 0 || now - lastMip > 300)) { gl.generateMipmap(gl.TEXTURE_2D); mipDirty = false; lastMip = now; }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lookupTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (paperMode()) gl.clearColor(.955, .94, .905, 1); else gl.clearColor(.012, .014, .02, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, outBuf);
    gl.uniform2f(U.uSize, W, H);
    gl.uniform2f(U.uCam, wrap(cameraX, columns * pitch), wrap(cameraY, rows * pitch));
    gl.uniform2f(U.uGrid, columns, rows);
    gl.uniform1f(U.uTile, tile);
    gl.uniform1f(U.uPitch, pitch);
    gl.uniform2f(U.uHover, hover ? hover.col : -999, hover ? hover.row : -999);
    gl.uniform1f(U.uHoverOn, hover ? 1 : 0);
    gl.uniform1f(U.uNormal, 1.7);
    gl.uniform1f(U.uMode, paperMode() ? 1 : 0);
    gl.uniform1f(U.uStagger, stagger());
    gl.uniform4fv(U.uCrease, creaseData);
    gl.uniform1fv(U.uCreaseW, creaseWeight);
    gl.drawElements(gl.TRIANGLES, (gcols - 1) * (grows - 1) * 6, gl.UNSIGNED_INT, 0);
  }

  // ---------- input ----------
  viewport.addEventListener('pointermove', e => {
    if (!on() || e.pointerType !== 'mouse') return;
    if (!ptr.seen) { ptr.px = e.clientX; ptr.py = e.clientY; lens.x = e.clientX; lens.y = e.clientY; }
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.inside = true; ptr.seen = true;
    wake();
  });
  const leave = () => { ptr.inside = false; ptr.seen = false; wake(); };
  viewport.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);
  albumDialog.addEventListener('close', wake);
  // Mouse: resolve the cover on pointerdown, from the frame the user saw.
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) { down = null; return; }
    down = {x: e.clientX, y: e.clientY, cell: cells[cellAtScreen(e.clientX, e.clientY).index]};
  });
  canvas.addEventListener('click', e => {
    const d = down; down = null;
    if (e.defaultPrevented || !d || !d.cell) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    d.cell.click();
  });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); contextLost = true; document.body.classList.remove('sheet-on'); });
  window.addEventListener('resize', () => { layoutKey = ''; wake(); });
  reducedMotion.addEventListener('change', wake);
  document.addEventListener('themechange', () => { clearSim(); creases.length = 0; updateCreases(performance.now()); layoutKey = ''; composedFlat = false; wake(); });
  document.addEventListener('focusin', wake);

  window.wallSheet = {
    on,
    // 0..1: how hard the wall is moving (panning or a fast pointer sweep).
    motion: () => on() ? Math.min(1, Math.hypot(bunch.x, bunch.y) + Math.hypot(ptr.vx, ptr.vy) / 2000) : 0,
    // app.js calls wake() on every camera tick and relayout() when the grid changes.
    wake,
    relayout() { layoutKey = ''; wake(); },
    // Reload one item's picture, for example when an artist photo arrives.
    refresh(item) {
      const index = atlasItems ? atlasItems.indexOf(item) : -1;
      if (index >= 0 && !loading[index]) { levels[index] = 0; wake(); }
    },
    // Touch taps: the DOM button for the cover drawn under this pointer event.
    // Crease the paper at a screen point as if flicked with velocity (vx, vy) px/s.
    crumple(x, y, vx, vy) { if (on() && paperMode() && !motionOff() && pitch) { addCrease(performance.now(), x, y, vx, vy); wake(); } },
    coverAt(e) { return on() && posX ? cells[cellAtScreen(e.clientX, e.clientY).index] || null : null; },
  };
  wake();
})();
