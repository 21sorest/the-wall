'use strict';
// Themes. Each one picks a renderer and the wall's geometry and hover feel;
// themes.css holds the colours and type. Load this before app.js.
//
// renderer 'sheet': sheet.js draws the wall in WebGL. Chrome bends it like
//   liquid metal; Terminal draws it flat as VHS tape. Without WebGL2 these fall back
//   to the DOM wall.
// renderer 'dom': every cover is its own element, styled by CSS.
// rings: the liquid-metal panel borders from rings.js (Chrome only).
// gap: px between covers. minGap: the tightest the Spacing setting goes (0 if unset), so
//   the frames, tubes and outlines drawn around covers never overlap. stagger: share of a tile each odd row shifts right.
// density: roughly how many covers fit on one screen (bigger means smaller covers).
// hover: scale of the hovered cover (DOM wall only), and ripple, how strongly its
//   neighbours grow and make room (0 to 2). The visitor's wall settings adjust
//   gap, stagger, density and hover from here (app.js, readLook).
window.THEMES = {
  chrome: {label: 'Chrome', renderer: 'sheet', sheet: 'chrome', rings: true, gap: 2, stagger: 0, density: 150,
    hover: {scale: 1.85, ripple: 1}, swatch: ['#08090c', '#e7eaf5']},
  comic: {label: 'Comic', renderer: 'dom', gap: 28, minGap: 12, stagger: .5, density: 140,
    hover: {scale: 1.24}, swatch: ['#f1ead8', '#ffd23f']},
  neon: {label: 'Neon', renderer: 'dom', gap: 18, minGap: 6, stagger: 0, density: 175,
    hover: {scale: 1.34}, swatch: ['#05030a', '#ff3df2']},
  riso: {label: 'Riso poster', renderer: 'dom', gap: 16, minGap: 8, stagger: 0, density: 175,
    hover: {scale: 1.3}, swatch: ['#f4ede1', '#ff5e3a']},
  glass: {label: 'Liquid glass', renderer: 'dom', gap: 20, minGap: 4, stagger: 0, density: 160,
    hover: {scale: 1.06}, swatch: ['#1a1d29', '#dfe8ff']},
  material: {label: 'Material', renderer: 'dom', gap: 14, minGap: 2, stagger: 0, density: 155,
    hover: {scale: 1.3, ripple: 1.5}, swatch: ['#f8fafd', '#0b57d0']},
  terminal: {label: 'Terminal', renderer: 'sheet', sheet: 'terminal', gap: 14, stagger: 0, density: 150,
    hover: {scale: 1}, swatch: ['#020a04', '#3dff6e']},
  gallery: {label: 'Gallery', renderer: 'dom', gap: 30, minGap: 12, stagger: 0, density: 120,
    hover: {scale: 1.16}, swatch: ['#561a1c', '#d9b45f']},
  pixel: {label: 'Pixel', renderer: 'dom', gap: 16, stagger: 0, density: 150,
    hover: {scale: 1.16}, swatch: ['#17142e', '#ffcd5a']},
  vinyl: {label: 'Vinyl', renderer: 'dom', gap: 22, minGap: 6, stagger: 0, density: 160,
    hover: {scale: 1.12}, swatch: ['#1d1814', '#dca12f']},
};
window.THEME_ORDER = ['chrome', 'material', 'pixel', 'vinyl', 'comic', 'glass', 'riso', 'gallery', 'neon', 'terminal'];
window.wallTheme = window.THEMES.chrome;
window.wallThemeName = 'chrome';

// Switch theme. app.js, sheet.js and rings.js listen for 'themechange'.
window.setWallTheme = function (name) {
  if (!window.THEMES[name]) name = 'chrome';
  window.wallThemeName = name;
  window.wallTheme = window.THEMES[name];
  // The new theme lands at once. Without .swap every cover would start a transition
  // for each property the theme changes, hundreds of them running for half a second.
  document.body.classList.add('swap');
  document.body.dataset.theme = name;
  document.dispatchEvent(new Event('themechange'));
  void document.body.offsetWidth;   // style the new theme while .swap holds
  document.body.classList.remove('swap');
};
