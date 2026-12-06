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
// terminal: flat. Every cover plays like a worn VHS tape on a green CRT:
//         tinted, scan lines, colour bleed and grain. The hovered cover
//         brightens and a scan line sweeps down it once.
// While covers on screen wait for their pictures, Chrome runs light across the
// empty tiles and Terminal fills them with tracking noise. A picture that comes
// after a moment settles in: Chrome's pools out from the middle of its tile,
// Terminal's noise and wobble resolve into the tape.
// Other themes, no WebGL2, or a lost context: the DOM wall runs instead.
(() => {
  const canvas = document.createElement('canvas');
  canvas.id = 'sheet';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', {antialias: true, alpha: false, depth: false});
  if (!gl) return;
  viewport.append(canvas);

  let contextLost = false;
  const on = () => !contextLost && window.wallTheme?.renderer === 'sheet';
  const flatMode = () => window.wallTheme?.sheet !== 'chrome';   // no bending, lens or bunching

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
  uniform float uTile, uPitch, uHoverOn, uNormal, uMode, uRowShift, uColumnShift, uDecode, uLoad;
  uniform vec3 uGround, uPhosphor;   // the gutters' colour and Terminal's green (the theme editor in app.js can change both)
  out vec4 outColor;
  const float SLOT = ${SLOT.toFixed(1)}, PAD = ${PAD.toFixed(1)}, INNER = ${INNER.toFixed(1)};
  const float PER_ROW = ${PER_ROW.toFixed(1)}, ATLAS = ${ATLAS.toFixed(1)};
  // Studio light reflected in the sheet. Zero on a flat surface.
  float studio(vec3 n){
    vec3 r = reflect(vec3(0., 0., -1.), n);
    float k = r.y + .35 * r.x;
    return .95 * exp(-26. * abs(k - .16)) + .45 * exp(-9. * abs(k + .32)) + .5 * smoothstep(.55, .9, k);
  }
  // Atlas coordinates of wall point c (wall px), the cell it falls in, and how
  // far that cover's picture has arrived: 0 still loading, rising to 1 as it settles in.
  vec2 atlasUv(vec2 c, out vec2 f, out vec2 g, out float ready){
    vec2 cell = floor(c / uPitch);
    f = c - cell * uPitch;
    g = mod(cell, uGrid);
    vec4 L = texelFetch(uLookup, ivec2(g), 0);
    ready = L.b;
    float slot = floor(L.r * 255. + .5) + floor(L.g * 255. + .5) * 256.;
    vec2 sxy = vec2(mod(slot, PER_ROW), floor(slot / PER_ROW));
    return (sxy * SLOT + PAD + clamp(f, 0., uTile) / uTile * INNER) / ATLAS;
  }
  float cellHash(vec2 g){ return fract(sin(dot(g, vec2(12.9898, 78.233))) * 43758.5453); }
  // uLoad: seconds the wall has waited for pictures on screen (0 when none). The
  // motion fades in after .3s, so a cached picture never shows it, and fades out
  // before the loop stops at LOAD_MS, so it never freezes halfway.
  float waiting(){ return smoothstep(.3, .8, uLoad) * (1. - smoothstep(28., 30., uLoad)); }
  // A flat grey per cell stands in for a cover until its picture arrives. While
  // the wall waits, a soft band of light runs diagonally across it, like liquid metal.
  vec3 placeholder(vec2 g, vec2 f){
    float h = cellHash(g), d = (f.x + f.y) / (2. * uTile) + .4 - fract(uLoad * .25 - (g.x + g.y) * .05) * 2.4;
    return vec3(.13, .14, .16) * (.7 + .6 * h) + vec3(.91, .95, 1.) * .12 * exp(-d * d * 14.) * waiting();
  }
  // Terminal: the cover as a worn VHS tape on a green CRT: a light green tint,
  // the red channel bleeding a little to the right, faint scan lines every
  // 4 px and grain. The hovered cover plays clean, in its own colours.
  vec3 terminal(vec3 art, vec2 c, vec2 grad, float inside, float hov, vec2 f, vec2 g, float ready){
    float worn = 1. - hov;
    vec2 f2, g2;
    float r2;
    float bleed = textureGrad(uAtlas, atlasUv(c - vec2(2.5, 0.), f2, g2, r2), grad.xy, grad.xy).r;
    vec3 tape = vec3(mix(art.r, bleed, .6 * worn), art.g, art.b);
    float lum = dot(tape, vec3(.299, .587, .114));
    vec3 green = mix(tape, uPhosphor * lum * 1.3, .28 * worn);
    float scan = 1. - .12 * worn * step(3., mod(gl_FragCoord.y, 4.));
    float grain = fract(sin(dot(floor(gl_FragCoord.xy / 2.), vec2(12.9898, 78.233))) * 43758.5453) - .5;
    vec3 col = (green * (.88 + .12 * hov) + grain * .04 * worn) * scan;
    // An empty tape is dark. While the wall waits it fills with snow and a bright
    // tracking band rolling down; an arriving picture comes up through the noise.
    float snow = fract(sin(dot(floor(gl_FragCoord.xy / 2.) + floor(uLoad * 18.) * vec2(17., 31.), vec2(12.9898, 78.233))) * 43758.5453);
    float band = exp(-pow(fract(f.y / uTile * .7 - uLoad * .6 + cellHash(g)) - .5, 2.) * 60.);
    vec3 empty = vec3(.02, .07, .03) + uPhosphor * waiting() * (.05 * snow + .12 * band * (.4 + snow));
    col = mix(empty, col, smoothstep(0., 1., ready));
    vec2 dots = fract(vRest / 12.) - .5;   // faint dots mark the gutters
    vec3 gutter = uGround + uPhosphor * .05 * step(length(dots), .12);
    col = mix(gutter, col, inside);
    // The hovered cover gets one soft white scan line sweeping down it.
    col += vec3(.35) * inside * hov * exp(-abs(f.y / uTile - uDecode) * uTile / 2.) * step(uDecode, .999);
    return col;
  }
  void main(){
    vec2 c = vRest + uCam;
    // Odd columns shifted down, odd rows shifted right (app.js uses one or the other).
    c.y -= mod(floor(c.x / uPitch), 2.) * uColumnShift * uPitch;
    c.x -= mod(floor(c.y / uPitch), 2.) * uRowShift * uPitch;
    vec2 f, g;
    float ready;
    vec2 uv = atlasUv(c, f, g, ready);
    float s = INNER / uTile / ATLAS;
    vec3 tex = textureGrad(uAtlas, uv, dFdx(c) * s, dFdy(c) * s).rgb;

    float aa = max(fwidth(c.x), fwidth(c.y)) + 1e-4;
    float inX = smoothstep(0., aa, f.x) * (1. - smoothstep(uTile - aa, uTile, f.x));
    float inY = smoothstep(0., aa, f.y) * (1. - smoothstep(uTile - aa, uTile, f.y));
    float inside = inX * inY;

    float hov = uHoverOn * float(all(equal(g, uHover)));
    if (uMode > .5) {
      // While the scan line sweeps, the hovered tape wobbles sideways like VHS tracking, inside its
      // own cover. An arriving tape wobbles harder and settles.
      vec2 gx = dFdx(c) * s, gy = dFdy(c) * s;
      float shift = (hov > 0. && uDecode < 1. ? (1. - uDecode) * 3. * sin(c.y * .35 + uDecode * 40.) : 0.) + (1. - ready) * 7. * sin(c.y * .12 + uLoad * 30.);
      if (shift != 0.) {
        vec2 c2 = vec2(clamp(c.x + shift, c.x - f.x, c.x - f.x + uTile), c.y), f2, g2;
        float r2;
        tex = textureGrad(uAtlas, atlasUv(c2, f2, g2, r2), gx, gy).rgb;
      }
      outColor = vec4(terminal(tex, c, gx, inside, hov, f, g, ready), 1.);
      return;
    }
    // An arriving picture pools out from the middle of its tile, a bright rim on its edge.
    float pool = 1.3 * (1. - pow(1. - ready, 3.)), r = length(f / uTile - .5) / .7072;
    vec3 art = mix(placeholder(g, f), tex, 1. - smoothstep(pool - .25, pool, r)) + vec3(.91, .95, 1.) * 1.2 * ready * (1. - ready) * exp(-pow((r - pool) / .1, 2.));
    vec3 n = normalize(vec3(-vGrad * uNormal, 1.));
    float slope = length(vGrad * uNormal);
    float spec = max(0., studio(n) - studio(vec3(0., 0., 1.)));
    vec3 silver = vec3(.91, .95, 1.);

    float bright = min(1.02, .6 + .26 * vLens + .38 * hov);
    vec3 cover = art * bright * (1. - .32 * min(slope * 1.4, 1.)) + silver * spec * .3;
    float edge = min(min(f.x, uTile - f.x), min(f.y, uTile - f.y));
    cover += silver * .55 * hov * (1. - smoothstep(1.1, 1.1 + aa, edge));
    vec3 seam = uGround + silver * (spec * 1.15 + .08 * smoothstep(0., .5, slope));
    outColor = vec4(mix(seam, cover, inside), 1.);
  }`;
  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    return sh;
  }
  const prog = gl.createProgram();
  const shaders = [compile(gl.VERTEX_SHADER, vs), compile(gl.FRAGMENT_SHADER, fs)];
  for (const sh of shaders) gl.attachShader(prog, sh);
  gl.linkProgram(prog);
  // Asking about each shader would wait for its compile; the link status covers both.
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.remove(); console.warn(gl.getProgramInfoLog(prog), ...shaders.map(sh => gl.getShaderInfoLog(sh))); return; }
  gl.useProgram(prog);
  const U = {};
  for (const name of ['uSize', 'uAtlas', 'uLookup', 'uCam', 'uGrid', 'uHover', 'uTile', 'uPitch', 'uHoverOn', 'uNormal', 'uMode', 'uRowShift', 'uColumnShift', 'uDecode', 'uLoad', 'uGround', 'uPhosphor']) U[name] = gl.getUniformLocation(prog, name);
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

  // The atlas holds CAPACITY covers. A bigger collection shares the slots: each
  // cover on screen gets one, taking the slot that has been off screen longest.
  // levels: 0 not loaded, 1 thumbnail, 2 sharp. shown: the slot holds this
  // item's picture at every mip level. seen: the pumpLoads() round that last saw
  // a slot on screen. unmipped: items uploaded since the last mip rebuild.
  let atlasItems = null, gen = 0, levels = new Uint8Array(0), loading = new Uint8Array(0), shown = new Uint8Array(0), unmipped = [];
  let slotOf = new Int32Array(0), owner = new Int32Array(CAPACITY), seen = new Uint32Array(CAPACITY), nextFree = 0, round = 0;
  let inflight = 0, mipDirty = false, lastMip = 0, loadsStarted = 0, lookupDirty = false;
  const LIMIT = 24;
  // since: when an item's picture started loading. arriveAt: when it was shown,
  // if it came late enough to settle in (0 otherwise). arriving: some still are.
  // onScreen: items the last frame showed.
  let since = new Float64Array(0), arriveAt = new Float64Array(0), arriving = false, onScreen = new Set();
  const ARRIVE_MS = 520;

  // Pictures stay in the atlas when the items change, so switching between
  // Albums and Artists, or to a new collection, only loads the ones not there
  // yet. stash maps a slot to the picture it holds: {key, level, shown}. A
  // picture's key is its URL, or the cover URLs of an artist collage.
  const stash = new Map();
  const pictureKey = item => item.kind === 'artist' && !item.image_url && item.covers.length > 1 ? item.covers.join() : item.cover_url || '';
  function resetAtlas() {
    if (atlasItems) for (let s = 0; s < nextFree; s++) {
      const old = owner[s];
      if (old >= 0 && levels[old]) stash.set(s, {key: pictureKey(atlasItems[old]), level: levels[old], shown: shown[old]});
      else if (old >= 0) stash.delete(s);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ATLAS, ATLAS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gen++;
    atlasItems = items;
    levels = new Uint8Array(items.length);
    loading = new Uint8Array(items.length);
    shown = new Uint8Array(items.length);
    since = new Float64Array(items.length); arriveAt = new Float64Array(items.length);
    slotOf = new Int32Array(items.length).fill(-1);
    // seen stays: when the atlas is full, slots the last view showed are the last to go.
    owner.fill(-1); unmipped = [];
    const slotByKey = new Map([...stash].map(([slot, picture]) => [picture.key, slot]));
    items.forEach((item, index) => {
      const key = pictureKey(item), slot = slotByKey.get(key);
      if (slot === undefined) return;
      slotByKey.delete(key);   // one item per slot
      const picture = stash.get(slot);
      stash.delete(slot);
      slotOf[index] = slot; owner[slot] = index; levels[index] = picture.level; shown[index] = picture.shown;
      if (!picture.shown) { unmipped.push(index); mipDirty = true; }
    });
    lookupDirty = true;
  }
  function upload(s) {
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
    if (!shown[index]) since[index] = performance.now();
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
    if (myGen !== gen || slotOf[index] < 0) return;
    upload(slotOf[index]);
    // Until the mips are rebuilt, the smaller levels still hold the slot's last cover.
    if (!shown[index]) unmipped.push(index);
    // The picture changed while this one loaded (an artist photo arrived): load it again.
    levels[index] = item.cover_url === url ? Math.max(levels[index], level) : 0;
    wake();
  }
  function claimSlot(index) {
    if (slotOf[index] >= 0) return slotOf[index];
    let slot = -1;
    if (nextFree < CAPACITY) slot = nextFree++;
    else {
      let oldest = Infinity;
      for (let s = 0; s < CAPACITY; s++) {
        if (seen[s] < oldest && seen[s] !== round && !loading[owner[s]]) { oldest = seen[s]; slot = s; }
      }
      if (slot < 0) return -1;   // every slot is on screen
      const old = owner[slot];
      slotOf[old] = -1; levels[old] = 0; shown[old] = 0;
    }
    owner[slot] = index; slotOf[index] = slot; seen[slot] = 0; stash.delete(slot);
    lookupDirty = true;
    return slot;
  }
  // On-screen covers first: thumbnails, then sharper versions, then the rest
  // while free slots last.
  let thumbCursor = 0;
  function pumpLoads(visible) {
    if (!atlasItems) return;
    round++;
    // Mark every on-screen slot first, so a claim below never takes one of them.
    for (const index of visible) if (slotOf[index] >= 0) seen[slotOf[index]] = round;
    for (const index of visible) {
      if (slotOf[index] >= 0) continue;
      const slot = claimSlot(index);
      if (slot >= 0) seen[slot] = round;
    }
    for (const index of visible) {
      if (inflight >= LIMIT) return;
      if (!levels[index] && !loading[index] && slotOf[index] >= 0) fill(index, false);
    }
    if (big) for (const index of visible) {
      if (inflight >= LIMIT) return;
      if (levels[index] === 1 && !loading[index] && slotOf[index] >= 0) fill(index, true);
    }
    while (inflight < LIMIT && thumbCursor < atlasItems.length) {
      const index = thumbCursor++;
      if (levels[index] || loading[index] || (slotOf[index] < 0 && nextFree >= CAPACITY)) continue;
      claimSlot(index);
      fill(index, false);
    }
    if (thumbCursor >= atlasItems.length) thumbCursor = 0;
  }
  let order = [], orderKey = '';
  function visibleItems() {
    const set = new Set();
    if (!items.length) return set;
    const c0 = Math.floor(cameraX / pitch), r0 = Math.floor(cameraY / pitch);
    const cn = Math.ceil(W / pitch) + 1, rn = Math.ceil(H / pitch) + 1;
    // Centre-out order, so the middle of the screen sharpens first. It changes only with the screen's size in covers.
    if (orderKey !== cn + ',' + rn) {
      orderKey = cn + ',' + rn;
      order = [];
      // From -1: a shifted row or column brings in part of the one before it.
      for (let r = -1; r <= rn; r++) for (let c = -1; c <= cn; c++) order.push([c, r, Math.hypot(c - cn / 2, r - rn / 2)]);
      order.sort((a, b) => a[2] - b[2]);
    }
    for (const [c, r] of order) set.add(cellItems[wrap(r0 + r, rows) * columns + wrap(c0 + c, columns)]);
    return set;
  }

  // One texel per grid cell: the atlas slot of its cover, and how far its
  // picture has arrived (0 not there, 255 settled in).
  function buildLookup() {
    const now = performance.now();
    lookupDirty = arriving = false;
    const data = new Uint8Array(columns * rows * 4);
    for (let i = 0; i < columns * rows; i++) {
      const index = cellItems[i], slot = slotOf[index];
      if (slot < 0) continue;
      const settled = Math.min(1, (now - arriveAt[index]) / ARRIVE_MS);
      if (settled < 1) lookupDirty = arriving = true;   // rebuild on the next frame
      data[i * 4] = slot & 255; data[i * 4 + 1] = slot >> 8; data[i * 4 + 2] = shown[index] ? settled * 255 : 0;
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
  // A finger dragging the Chrome sheet bends it as the mouse does.
  const engaged = () => ptr.inside && !albumDialog.open && (!drag || window.wallTheme?.sheet === 'chrome');

  function simulate(dt) {
    const kN = K.neighbour * (8 / spacing) ** 2;
    const grip = engaged() && !motionOff();
    const rvx = clamp(ptr.vx + cam.vx * K.sheetDrag, -1600, 1600);
    const rvy = clamp(ptr.vy + cam.vy * K.sheetDrag, -1600, 1600);
    const lift = K.lift * look.ripple * Math.min(1.4, Math.hypot(rvx, rvy) / K.liftSpeed), gripK = K.grip * look.ripple;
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
          fx += gripK * w * (rvx - vx[k]);
          fy += gripK * w * (rvy - vy[k]);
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
    const lensGain = K.lensGain * look.magnify, lensHeight = K.lensHeight * look.magnify;   // the magnify setting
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
      posX[k] = x + ox + lx * lensGain * e + bx;
      posY[k] = y + oy + ly * lensGain * e + by;
      heightAll[k] = h[k] + lensHeight * e + bh;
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
    // Upload here, not in draw(): a flat sheet redraws often with the same vertices.
    gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, outBuf);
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
    const at = cellAt((rest.x + cameraX + gap / 2) / pitch, (rest.y + cameraY + gap / 2) / pitch);
    const col = wrap(at.col, columns), row = wrap(at.row, rows);
    return {col, row, index: row * columns + col};
  }

  // ---------- loop ----------
  let composedFlat = false, mipTimer = 0, raf = 0, last = 0, acc = 0, slowTime = 0, frameMs = 16.7;
  // When covers on screen started waiting for pictures (0: none are). Their motion fades out by LOAD_MS.
  let waitStart = 0;
  const LOAD_MS = 30000;
  let hover = null, down = null;
  const startedAt = performance.now();
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }

  // Terminal: when the hovered cover changes, its scan line sweeps again from the top.
  let decodeKey = '', decodeStart = 0;
  const DECODE_MS = 380;

  function frame(now) {
    raf = 0;
    const active = on(), wasOn = document.body.classList.contains('sheet-on');
    document.body.classList.toggle('sheet-on', active);
    if (!active) { last = 0; return; }
    // Behind an open window the canvas keeps its last frame (once it has one); closing the window wakes the loop.
    if (wasOn && document.querySelector('dialog[open]')) { last = 0; return; }
    syncLayout();
    const raw = last ? (now - last) / 1000 : 1 / 60;
    const dt = Math.max(.001, Math.min(.05, raw));
    const wasRunning = !!last;
    last = now;
    const off = motionOff();
    const isFlat = flatMode();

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
    lens.amt = off || isFlat ? 0 : lens.amt + ((engaged() ? 1 : 0) - lens.amt) * (1 - Math.exp(-dt / .16));
    if (off || isFlat) bunch.x = bunch.y = bunch.vx = bunch.vy = 0;
    else {
      spring(bunch, 'x', 'vx', clamp(cam.vx / K.panSpeed, -1, 1), K.bunchFreq, K.bunchZeta, dt);
      spring(bunch, 'y', 'vy', clamp(cam.vy / K.panSpeed, -1, 1), K.bunchFreq, K.bunchZeta, dt);
    }

    let energy = 0;
    if (off || isFlat) clearSim();
    else {
      acc += dt;
      let steps = 0;
      while (acc >= 1 / 120 && steps < 4) { energy = Math.max(energy, simulate(1 / 120)); acc -= 1 / 120; steps++; }
      if (steps === 4) acc = 0;
      if (!steps && live.i0 <= live.i1) energy = 1;
    }
    // A flat sheet needs no recompose; covers streaming in only need a redraw.
    const flat = live.i0 > live.i1 && lens.amt < 1e-4 && Math.abs(bunch.x) + Math.abs(bunch.y) < 1e-4;
    if (!flat || !composedFlat) compose();
    composedFlat = flat;

    // Highlight: keyboard focus wins, otherwise whatever is drawn under the cursor.
    const focused = document.activeElement?.classList?.contains('cover') && document.activeElement.matches(':focus-visible') ? cells.indexOf(document.activeElement) : -1;
    // A cover lit by app.js (under a finger, or found by search) comes next.
    const marked = focused >= 0 ? focused : lit;
    if (marked >= 0) hover = {col: marked % columns, row: Math.floor(marked / columns), index: marked};
    else if (engaged()) hover = cellAtScreen(ptr.x, ptr.y);
    else hover = null;
    const key = hover ? hover.col + ',' + hover.row : '';
    if (key !== decodeKey) { decodeKey = key; decodeStart = now; }
    setCaption(hover && !drag ? hover.index : -1, isFlat ? 1 : 1 + look.magnify / 2);

    onScreen = visibleItems();
    pumpLoads(onScreen);
    if (off || !arriving && ![...onScreen].some(index => !shown[index])) waitStart = 0;
    else if (!waitStart) waitStart = now;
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
      || (!isFlat && (engaged() ? lens.amt < .995 : lens.amt > .005))
      || (isFlat && hover && now - decodeStart < DECODE_MS + 50)
      || (waitStart && now - waitStart < LOAD_MS) || arriving;
    if (settling) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function draw(now) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    if (mipDirty && (inflight === 0 || now - lastMip > 300)) {
      gl.generateMipmap(gl.TEXTURE_2D); mipDirty = false; lastMip = now;
      for (const index of unmipped) if (slotOf[index] >= 0 && levels[index]) {
        shown[index] = 1; lookupDirty = true;
        if (onScreen.has(index) && !motionOff() && now - since[index] > 300) arriveAt[index] = now;
      }
      unmipped = [];
    }
    if (lookupDirty) buildLookup();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lookupTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    // A background colour from the theme editor, else the theme's own. Terminal's tapes take its accent, else its
    // text colour when that is light; a dark one would turn the tapes black.
    const edited = key => document.body.dataset.edit?.split(' ').includes(key) && [1, 3, 5].map(i => parseInt(document.body.style.getPropertyValue('--' + key).trim().slice(i, i + 2), 16) / 255);
    const ink = edited('ink');
    const ground = edited('ground');
    if (ground) gl.clearColor(...ground, 1); else if (flatMode()) gl.clearColor(.004, .02, .008, 1); else gl.clearColor(.012, .014, .02, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform3fv(U.uGround, ground || (flatMode() ? [.004, .02, .008] : [.012, .014, .018]));
    gl.uniform3fv(U.uPhosphor, edited('accent') || ink && Math.max(...ink) > .5 && ink || [.25, 1, .45]);
    gl.uniform2f(U.uSize, W, H);
    gl.uniform2f(U.uCam, wrap(cameraX, columns * pitch), wrap(cameraY, rows * pitch));
    gl.uniform2f(U.uGrid, columns, rows);
    gl.uniform1f(U.uTile, tile);
    gl.uniform1f(U.uPitch, pitch);
    gl.uniform2f(U.uHover, hover ? hover.col : -999, hover ? hover.row : -999);
    gl.uniform1f(U.uHoverOn, hover ? 1 : 0);
    gl.uniform1f(U.uNormal, 1.7);
    gl.uniform1f(U.uMode, window.wallTheme?.sheet === 'terminal' ? 1 : 0);
    gl.uniform1f(U.uRowShift, rowShift);
    gl.uniform1f(U.uColumnShift, columnShift);
    gl.uniform1f(U.uDecode, motionOff() ? 1 : Math.min(1, (now - decodeStart) / DECODE_MS));
    gl.uniform1f(U.uLoad, waitStart ? Math.min(now - waitStart, LOAD_MS) / 1000 : 0);
    gl.drawElements(gl.TRIANGLES, (gcols - 1) * (grows - 1) * 6, gl.UNSIGNED_INT, 0);
  }

  // ---------- input ----------
  viewport.addEventListener('pointermove', e => {
    if (!on() || (e.pointerType !== 'mouse' && !drag)) return;
    if (!ptr.seen) { ptr.px = e.clientX; ptr.py = e.clientY; lens.x = e.clientX; lens.y = e.clientY; }
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.inside = true; ptr.seen = true;
    wake();
  });
  const leave = () => { ptr.inside = false; ptr.seen = false; wake(); };
  viewport.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);
  document.addEventListener('close', wake, true);   // a window closed ('close' does not bubble)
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
  document.addEventListener('themechange', () => { clearSim(); layoutKey = ''; composedFlat = false; wake(); });
  document.addEventListener('focusin', wake);

  window.wallSheet = {
    on,
    // 0..1: how hard the wall is moving (panning or a fast pointer sweep).
    motion: () => on() ? Math.min(1, Math.hypot(bunch.x, bunch.y) + Math.hypot(ptr.vx, ptr.vy) / 2000) : 0,
    // app.js calls wake() on every camera tick while the sheet is on, and relayout() when the grid changes.
    wake,
    relayout() { layoutKey = ''; wake(); },
    // Reload one item's picture, for example when an artist photo arrives.
    refresh(item) {
      const index = atlasItems ? atlasItems.indexOf(item) : -1;
      if (index >= 0 && !loading[index]) { levels[index] = 0; wake(); }
    },
    // Touch taps: the DOM button for the cover drawn under this pointer event.
    coverAt(e) { return on() && posX ? cells[cellAtScreen(e.clientX, e.clientY).index] || null : null; },
    // 0..1: the share of covers on screen with their picture drawn (the landing page waits on it).
    loaded: () => onScreen.size ? [...onScreen].filter(index => shown[index]).length / onScreen.size : 0,
  };
  wake();
})();
