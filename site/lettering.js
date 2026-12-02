'use strict';
// Animated lettering for the landing headline, plus the hand-drawn line filter
// the Paper theme uses on its panels.
//
// The headline is split into word and letter spans so each theme's CSS can move
// letters on their own (Neon flickers single tubes, Paper boils like stop-motion,
// Riso pastes letters up crooked, Aqua bobs them). Chrome draws the headline as
// liquid metal in WebGL, lit like the dock borders in rings.js; without WebGL2
// it keeps the CSS gradient.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- hand-drawn line filter ----------
  // feTurbulence with a seed that steps a few times a second makes lines "boil",
  // like a cartoon redrawn on every frame.
  const svgNS = 'http://www.w3.org/2000/svg';
  const defs = document.createElementNS(svgNS, 'svg');
  defs.setAttribute('aria-hidden', 'true');
  defs.setAttribute('width', '0'); defs.setAttribute('height', '0');
  defs.style.position = 'absolute';
  const boil = (id, scale, freq) => `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="1">
      ${reduced.matches ? '' : '<animate attributeName="seed" values="1;4;7;2" dur=".5s" calcMode="discrete" repeatCount="indefinite"/>'}
    </feTurbulence>
    <feDisplacementMap in="SourceGraphic" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
  defs.innerHTML = boil('boil', 3, .03) + boil('boil-line', 4.5, .022);
  document.body.prepend(defs);

  const title = document.querySelector('#hero-title');
  if (!title) return;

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
  // A couple of neon tubes buzz now and then.
  for (const i of [3, 11, 22]) letters[i % letters.length]?.classList.add('buzz');

  // ---------- liquid chrome ----------
  const vs = `#version 300 es
  in vec2 aPos; out vec2 vUv;
  void main(){ vUv = aPos * .5 + .5; gl_Position = vec4(aPos, 0., 1.); }`;
  const fs = `#version 300 es
  precision highp float;
  in vec2 vUv; out vec4 outColor;
  uniform sampler2D uSharp, uSoft;
  uniform vec2 uSize;
  uniform float uTime, uBlur, uAmp;
  float t;
  // Slow currents that push the metal around, in px.
  vec2 flow(vec2 p){
    return uAmp * vec2(sin(p.y * .045 + t * 1.1) + .6 * sin(p.x * .021 - t * .7 + p.y * .013),
                       sin(p.x * .038 - t * .9) + .6 * sin(p.y * .027 + t * 1.3 + p.x * .011));
  }
  float soft(vec2 p){ return texture(uSoft, (p + flow(p)) / uSize).a; }
  void main(){
    t = uTime;
    vec2 p = vec2(vUv.x, 1. - vUv.y) * uSize;          // px, y down
    float m = texture(uSharp, (p + flow(p)) / uSize).a;
    float aa = max(fwidth(m), .02);
    float alpha = smoothstep(.5 - aa, .5 + aa, m);
    float s0 = soft(p);
    float shadow = .45 * s0 * (1. - alpha);
    if (alpha <= 0. && shadow < .01) discard;
    vec3 col = vec3(0.);
    if (alpha > 0.) {
      // The blurred mask is the height of the metal: round at the edges, flat inside.
      float e = 1.5;
      vec2 grad = vec2(soft(p + vec2(e, 0.)) - soft(p - vec2(e, 0.)), soft(p + vec2(0., e)) - soft(p - vec2(0., e))) / (2. * e);
      vec2 ripple = .22 * vec2(sin(p.y * .05 + t * 1.2 + p.x * .01), cos(p.x * .043 - t * .8));
      vec3 nrm = normalize(vec3(-grad * uBlur * 2.2 + ripple, 1.));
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
  const gl = canvas.getContext('webgl2', {premultipliedAlpha: true, antialias: false});
  let U = null, sharpTex, softTex, ready = false, raf = 0, time = 0, last = 0, w = 0, h = 0;
  const MARGIN = 24;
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
      for (const name of ['uSharp', 'uSoft', 'uSize', 'uTime', 'uBlur', 'uAmp']) U[name] = gl.getUniformLocation(prog, name);
      const tex = unit => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
      };
      sharpTex = tex(0); softTex = tex(1);
      gl.uniform1i(U.uSharp, 0); gl.uniform1i(U.uSoft, 1);
      title.prepend(canvas);
    } else console.warn('liquid title:', gl.getProgramInfoLog(prog));
  }
  const chrome = () => U && window.wallThemeName === 'chrome';

  // Draw the letters where the page put them, so wrapping and kerning match.
  function bake() {
    ready = false;
    if (!chrome()) return;
    const box = title.getBoundingClientRect();
    w = box.width + 2 * MARGIN; h = box.height + 2 * MARGIN;
    if (box.width < 1) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const style = getComputedStyle(title);
    const size = parseFloat(style.fontSize);
    const sharp = document.createElement('canvas'), soft = document.createElement('canvas');
    sharp.width = soft.width = Math.round(w * dpr); sharp.height = soft.height = Math.round(h * dpr);
    const g = sharp.getContext('2d');
    g.scale(dpr, dpr);
    g.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
    g.fillStyle = '#fff';
    const ascent = g.measureText('H').fontBoundingBoxAscent;
    g.filter = `blur(${(size * .008).toFixed(2)}px)`;   // rounds the corners a little, like a liquid
    for (const c of letters) {
      const r = c.getBoundingClientRect();
      g.fillText(c.textContent, r.left - box.left + MARGIN, r.top - box.top + MARGIN + ascent);
    }
    const blur = Math.max(3, size * .04);
    const s = soft.getContext('2d');
    s.filter = `blur(${(blur * dpr).toFixed(1)}px)`;
    s.drawImage(sharp, 0, 0);
    Object.assign(canvas.style, {left: -MARGIN + 'px', top: -MARGIN + 'px', width: w + 'px', height: h + 'px'});
    canvas.width = sharp.width; canvas.height = sharp.height;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sharpTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sharp);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, softTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, soft);
    gl.uniform1f(U.uBlur, blur);
    gl.uniform1f(U.uAmp, Math.max(.8, size * .011));
    ready = true;
  }

  function frame(now) {
    raf = 0;
    const live = chrome() && !document.hidden;
    title.classList.toggle('liquid', live && ready);
    if (!live) { last = 0; return; }
    if (!ready) { bake(); title.classList.toggle('liquid', ready); if (!ready) return; }
    const dt = last ? Math.min(.05, (now - last) / 1000) : 1 / 60;
    last = now;
    // The metal flows faster while the wall behind it moves.
    if (!reduced.matches) time += dt * (1 + 1.5 * (window.wallSheet?.motion?.() || 0));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.uSize, w, h);
    gl.uniform1f(U.uTime, time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!reduced.matches) raf = requestAnimationFrame(frame);
    else last = 0;
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const rebake = () => { ready = false; wake(); };
  if (U) {
    new ResizeObserver(rebake).observe(title);
    document.fonts?.ready.then(rebake);
    document.addEventListener('themechange', rebake);
    document.addEventListener('visibilitychange', wake);
    reduced.addEventListener('change', wake);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); U = null; title.classList.remove('liquid'); });
    wake();
  }
})();
