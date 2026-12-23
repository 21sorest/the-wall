'use strict';
// Liquid-metal borders. Each host (dock, search panel, album window) gets a
// canvas that draws a tube of chrome along its rounded edge. The tube's
// thickness is a handful of harmonics drifting along the perimeter, so metal
// pools into beads joined by thin threads. Tendrils grow out of the tube, some
// fork, and each pinches off a droplet before pulling back in. The pointer
// swells the metal and draws tendrils toward it, and everything flows faster
// while the wall is moving. Lighting is the same studio
// reflection the old chrome loop used.
(() => {
  const vs = `#version 300 es
  in vec2 aPos; out vec2 vUv;
  void main(){ vUv = aPos * .5 + .5; gl_Position = vec4(aPos, 0., 1.); }`;
  const fs = `#version 300 es
  precision highp float;
  in vec2 vUv; out vec4 outColor;
  uniform vec2 uCanvas, uHalf, uPointer;
  uniform float uRadius, uBase, uTime, uPull, uInset, uReach, uSeed, uNoBottom, uReveal;
  uniform vec4 uFreq;
  const float TAU = 6.2831853;
  const int MAXT = 36;
  float P, pS, pD, t;

  float sdRound(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
  float hash(float x){ return fract(sin(x * 12.9898 + uSeed) * 43758.5453); }
  float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
  // Tapered segment from a (radius ra) to b (radius rb).
  float seg(vec2 p, vec2 a, vec2 b, float ra, float rb){
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.);
    return length(pa - ba * h) - mix(ra, rb, h);
  }
  // Position along the rounded-rect perimeter (px, clockwise from the top-left of the top edge, y down).
  float arc(vec2 p){
    vec2 c = max(uHalf - uRadius, 0.);
    float r = uRadius, qr = r * 1.5707963;
    vec2 q = clamp(p, -c, c);
    if (q == p) { if (c.x - abs(p.x) < c.y - abs(p.y)) q.x = sign(p.x) * c.x; else q.y = sign(p.y) * c.y; }
    vec2 v = p - q;
    // Signs of p break ties when a side has zero length (pill shapes).
    bool L = q.x <= -c.x && p.x < 0., R = q.x >= c.x && p.x >= 0., T = q.y <= -c.y && p.y < 0., B = q.y >= c.y && p.y >= 0.;
    if (T && R) return 2. * c.x + r * atan(v.x, -v.y);
    if (B && R) return 2. * c.x + qr + 2. * c.y + r * atan(v.y, v.x);
    if (B && L) return 4. * c.x + 2. * qr + 2. * c.y + r * atan(-v.x, v.y);
    if (T && L) return 4. * c.x + 3. * qr + 4. * c.y + r * atan(-v.y, -v.x);
    if (T) return c.x + q.x;
    if (R) return 2. * c.x + qr + c.y + q.y;
    if (B) return 4. * c.x + 2. * qr + 2. * c.y - c.x - q.x;
    return 4. * c.x + 3. * qr + 2. * c.y + c.y - q.y;
  }
  float wrapd(float x){ return x - P * floor(x / P + .5); }

  // Signed distance to the metal (px, negative inside).
  float field(vec2 p){
    float d = sdRound(p, uHalf, uRadius) + uInset;
    float s = arc(p), ph = TAU * s / P;
    float n = .5 + .24 * sin(uFreq.x * ph + t * .9) + .17 * sin(uFreq.y * ph - t * 1.3 + 1.7)
                 + .12 * sin(uFreq.z * ph + t * .55 + 4.1) + .08 * sin(uFreq.w * ph - t * 2.1 + .6);
    float near = exp(-pow(wrapd(s - pS) / 70., 2.)) * exp(-max(pD, 0.) / 90.) * uPull;
    float w = uBase * (.28 + 1.7 * pow(clamp(n, 0., 1.), 2.)) * (1. + 1.2 * near);
    float c = uBase * .4 * sin(uFreq.y * ph + t * .7 + 2.);
    float F = abs(d - c) - w;
    if (d < -uBase * 2.) return F;
    // Tendrils: slots spaced around the edge. Each one grows outward, may fork,
    // pinches off a droplet that keeps travelling, then pulls back in.
    float slots = min(float(MAXT), floor(P / 62.));
    // Where the bottom edge starts and ends along the perimeter, corners included.
    vec2 cc = max(uHalf - uRadius, 0.);
    float qr = uRadius * 1.5707963, b0 = 2. * cc.x + qr + 2. * cc.y, b1 = b0 + 2. * cc.x + 2. * qr;
    for (int i = 0; i < MAXT; i++) {
      float fi = float(i);
      if (fi >= slots) break;
      float cyc = t * (.09 + .08 * hash(fi * 3.1)) + hash(fi * 7.7);
      float k = floor(cyc), u = fract(cyc), id = fi + k * 37.3;
      float s0 = (fi + .5 + (hash(id) - .5) * .8) * P / slots;
      if (uNoBottom > .5 && s0 > b0 && s0 < b1) continue;             // a panel above the dock drips nothing onto it
      float ds = wrapd(s - s0);
      float pullHere = uPull * exp(-pow(wrapd(s0 - pS) / 90., 2.)) * exp(-max(pD, 0.) / 120.);
      if (hash(id + 1.3) < .18 - .18 * pullHere) continue;             // a few slots stay idle each cycle
      float Lmax = min(uReach * .6, uReach * .62 * (.4 + .6 * hash(id + 2.9)) * (1. + .5 * pullHere));
      float grow = smoothstep(0., .45, u), shrink = smoothstep(.42, .85, u);
      float Ln = Lmax * grow * (1. - shrink);
      if (abs(ds) > Lmax * 1.1 + 14. || d > Lmax * 1.75 + 6.) continue;
      vec2 q = vec2(ds, d);
      float bend = (hash(id + 4.4) - .5) * .9 + .25 * sin(t * 1.7 + fi);
      float r0 = uBase * (.7 + .5 * hash(id + 5.1));
      vec2 a = vec2(0., -uBase * .6), m = vec2(bend * Ln * .35, Ln * .55), b = vec2(bend * Ln, Ln);
      float T = smin(seg(q, a, m, r0, r0 * .55), seg(q, m, b, r0 * .55, r0 * .32), 2.);
      // Sometimes one fork, kept thick so it reads as metal, not a crack.
      float bl = smoothstep(.12, .5, u) * (1. - shrink);
      if (hash(id + 6.2) > .25) {
        float side = hash(id + 7.6) > .5 ? 1. : -1.;
        vec2 e = m + vec2(side * Lmax * (.25 + .25 * hash(id + 8.8)), Lmax * (.2 + .2 * hash(id + 9.4))) * bl;
        T = smin(T, seg(q, m, e, r0 * .5, r0 * .32), 1.6);
      }
      if (Ln > .5) F = smin(F, T, uBase * 1.6);
      // Droplet pinched off the tip, shrinking as it flies.
      float fly = smoothstep(.42, 1., u);
      float rd = r0 * .85 * (1. - smoothstep(.6, 1., u));
      if (rd > .05) {
        vec2 dp = vec2(bend * Lmax * (1. + .5 * fly), Lmax * (1. + .65 * fly));
        F = smin(F, length(q - dp) - rd, 1.5);
      }
    }
    return F;
  }
  // Height of a liquid bead from its distance field: a round profile that
  // flattens once the metal is a couple of base widths deep.
  float height(float F){ float W = uBase * 2.4, dd = clamp(-F, .02, W); return sqrt(dd * (2. * W - dd)); }

  void main(){
    vec2 p = (vUv - .5) * uCanvas; p.y = -p.y;               // px from host centre, y down
    float d0 = sdRound(p, uHalf, uRadius) + uInset;
    if (d0 < -uBase * 3. || d0 > uReach + 4.) discard;
    vec2 c = max(uHalf - uRadius, 0.);
    P = 4. * (c.x + c.y) + TAU * uRadius;
    pS = arc(uPointer); pD = sdRound(uPointer, uHalf, uRadius);
    // A window that just opened has its metal pour round the border from the top left.
    if (uReveal < 1. && arc(p) > uReveal * P) discard;
    t = uTime;
    float F = field(p);
    float aa = max(fwidth(F), .3);
    float alpha = clamp(.5 - F / aa, 0., 1.);
    float shadow = .5 * exp(-max(F, 0.) / (uBase * .9)) * (1. - alpha);
    if (alpha <= 0. && shadow < .01) discard;
    vec3 col = vec3(0.);
    if (alpha > 0.) {
      // Normals from two extra field samples, only on metal pixels.
      float e = .35, h0 = height(F);
      vec2 grad = vec2(height(field(p + vec2(e, 0.))) - h0, height(field(p + vec2(0., e))) - h0) / e;
      vec3 nrm = normalize(vec3(-grad * .8, 1.));
      vec3 r = reflect(vec3(0., 0., -1.), nrm);
      float a = atan(p.y, p.x);
      float k = r.y + .25 * r.x + .12 * sin(4. * r.x + r.z + t * .4) + .16 * sin(a * 2. + t * .5);
      float light = .06 + .55 * exp(-5. * abs(k + .55)) + .94 * exp(-12. * abs(k - .12)) + .65 * smoothstep(.65, .97, k);
      // Thin threads read as a dim film instead of a hard bright wire.
      light *= mix(.45, 1., smoothstep(.25, 1.1, -F / uBase + .4));
      col = min(vec3(1.), vec3(.91, .95, 1.) * light);
    }
    outColor = vec4(col * alpha, alpha + shadow);
  }`;

  const rings = [];
  let time = 0, last = 0, raf = 0, built = false;

  // noBottom: no tendrils off the bottom edge (panels that open just above the dock).
  function ring(host, base, noBottom = false) {
    const canvas = document.createElement('canvas');
    canvas.className = 'liquid-ring';
    canvas.setAttribute('aria-hidden', 'true');
    const gl = canvas.getContext('webgl2', {premultipliedAlpha: true, antialias: false, depth: false});
    if (!gl) return;
    const compile = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn("liquid ring:", gl.getProgramInfoLog(prog)); return; }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = {};
    for (const name of ['uCanvas', 'uHalf', 'uPointer', 'uRadius', 'uBase', 'uTime', 'uPull', 'uInset', 'uFreq', 'uReach', 'uSeed', 'uNoBottom', 'uReveal']) U[name] = gl.getUniformLocation(prog, name);
    host.prepend(canvas);
    host.classList.add('has-liquid');
    const r = {host, canvas, gl, U, base, noBottom, margin: Math.ceil(base * 14), seed: rings.length * 1.618 + .37, w: 0, h: 0, pull: 0, aim: 0, px: 0, py: 0, dirty: true};
    new ResizeObserver(() => { r.dirty = true; wake(); }).observe(host);
    host.addEventListener('pointermove', e => {
      const b = host.getBoundingClientRect();
      r.px = e.clientX - b.left - b.width / 2; r.py = e.clientY - b.top - b.height / 2;
      r.aim = 1; r.dirty = true; wake();
    });
    host.addEventListener('pointerleave', () => { r.aim = 0; wake(); });
    // A lost context draws nothing, so give the host its CSS border back.
    canvas.addEventListener('webglcontextlost', () => {
      canvas.remove();
      host.classList.remove('has-liquid');
      rings.splice(rings.indexOf(r), 1);
    });
    rings.push(r);
  }

  function layout(r) {
    const style = getComputedStyle(r.host);
    const bw = parseFloat(style.borderLeftWidth) || 0;
    const w = r.host.offsetWidth, h = r.host.offsetHeight;
    const m = r.margin, dpr = Math.min(devicePixelRatio || 1, 2);
    Object.assign(r.canvas.style, {left: -(m + bw) + 'px', top: -(m + bw) + 'px', width: w + 2 * m + 'px', height: h + 2 * m + 'px'});
    // Setting a canvas size, even an unchanged one, throws away its drawing buffer.
    const cw = Math.round((w + 2 * m) * dpr), ch = Math.round((h + 2 * m) * dpr);
    if (r.canvas.width !== cw) r.canvas.width = cw;
    if (r.canvas.height !== ch) r.canvas.height = ch;
    r.w = w; r.h = h;
    r.radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, w / 2, h / 2);
    r.inset = bw / 2 - r.base * .6;   // centre on the CSS border, nudged outward so blobs clear the content
    const n0 = Math.max(2, Math.round(2 * (w + h) / 230));
    r.freq = [n0 + 1, n0 * 2 + 1, n0 * 3 + 2, n0 * 4 + 3];   // mixed odd and even so opposite edges differ
  }

  function draw(r) {
    const {gl, U} = r;
    gl.viewport(0, 0, r.canvas.width, r.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.uCanvas, r.w + 2 * r.margin, r.h + 2 * r.margin);
    gl.uniform2f(U.uHalf, r.w / 2, r.h / 2);
    gl.uniform2f(U.uPointer, r.px, r.py);
    gl.uniform1f(U.uRadius, r.radius);
    gl.uniform1f(U.uBase, r.base);
    gl.uniform1f(U.uTime, time);
    gl.uniform1f(U.uPull, r.pull);
    gl.uniform1f(U.uInset, r.inset);
    gl.uniform4f(U.uFreq, ...r.freq);
    gl.uniform1f(U.uReach, r.margin - 3);
    gl.uniform1f(U.uSeed, r.seed);
    gl.uniform1f(U.uNoBottom, r.noBottom ? 1 : 0);
    gl.uniform1f(U.uReveal, r.reveal);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function wake() { if (!raf) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    if (document.hidden || !window.wallTheme?.rings) { last = 0; return; }
    const dt = last ? Math.min(.05, (now - last) / 1000) : 1 / 60;
    last = now;
    const still = reducedMotion.matches;
    // Metal flows faster while the wall is moving.
    if (!still) time += dt * (1 + 2.5 * (window.wallSheet?.motion?.() || 0));
    let animating = false;
    // While a window is open, only its own border moves; the rest sits behind the backdrop.
    const modal = document.querySelector('dialog[open]');
    for (const r of rings) {
      if (!r.host.getClientRects().length) { r.shownAt = 0; continue; }   // hidden panel or closed dialog
      r.shownAt ||= now;
      r.reveal = still || r.host.tagName !== 'DIALOG' ? 1 : Math.min(1, (now - r.shownAt) / 450);
      if (modal && !modal.contains(r.host)) continue;
      if (r.dirty || r.w !== r.host.offsetWidth || r.h !== r.host.offsetHeight) layout(r);
      const target = still ? 0 : r.aim;
      r.pull += (target - r.pull) * (1 - Math.exp(-dt / .18));
      if (!still || r.dirty || Math.abs(target - r.pull) > .002) { draw(r); r.dirty = false; animating = true; }
    }
    if (animating && (!still || rings.some(r => r.dirty))) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  // Each ring compiles a heavy shader in its own context, so they wait until Chrome is first shown.
  function build() {
    if (built || !window.wallTheme?.rings) return;
    built = true;
    ring(document.querySelector('#wall-switch'), 4);
    ring(document.querySelector('#finder'), 4.2, true);
    ring(document.querySelector('#album-dialog'), 5);
    ring(document.querySelector('#make-dialog'), 5);
    // Android Chrome keeps 8 WebGL contexts a page and drops the oldest (the wall's sheet), so phones get only these.
    if (coarsePointer.matches) return;
    const corner = document.querySelector('#make-own');
    if (corner) ring(corner, 3.2);
    const home = document.querySelector('#home');
    if (home) ring(home, 3.2);
    const picker = document.querySelector('#theme-panel');
    if (picker) ring(picker, 4.2, true);
    const settings = document.querySelector('#settings-panel');
    if (settings) ring(settings, 4.2, true);
    const cta = document.querySelector('#hero-cta');
    if (cta) ring(cta, 3.2);
    ring(document.querySelector('#toast'), 3.2, true);
    const story = document.querySelector('#story-dialog');
    if (story) ring(story, 5);
  }
  build();
  document.addEventListener('themechange', () => { build(); for (const r of rings) r.dirty = true; wake(); });
  // Panels and the dialog appear without resizing the page; wake on those too.
  new MutationObserver(() => { for (const r of rings) r.dirty = true; wake(); })
    .observe(document.body, {subtree: true, attributes: true, attributeFilter: ['hidden', 'open']});
  document.addEventListener('visibilitychange', wake);
  reducedMotion.addEventListener('change', () => { for (const r of rings) r.dirty = true; wake(); });
  addEventListener('resize', () => { for (const r of rings) r.dirty = true; wake(); });
  wake();
})();
