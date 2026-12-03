'use strict';
// Themes. Each one picks a renderer and the wall's geometry and hover feel;
// themes.css holds the colours and type. Load this before app.js.
//
// renderer 'sheet': sheet.js draws the wall in WebGL. Chrome bends it like
//   liquid metal; Terminal draws it flat as VHS tape. Without WebGL2 these fall back
//   to the DOM wall.
// renderer 'dom': every cover is its own element, styled by CSS.
// rings: the liquid-metal panel borders from rings.js (Chrome only).
// gap: px between covers. stagger: share of a tile each odd row shifts right.
// density: roughly how many covers fit on one screen (bigger means smaller covers).
// hover (DOM wall only): radius in tiles that react, scale of the hovered cover,
//   spread (how much neighbours grow) and push (how far neighbours move away).
window.THEMES = {
  chrome: {label: 'Chrome', renderer: 'sheet', sheet: 'chrome', rings: true, gap: 2, stagger: 0, density: 150,
    hover: {radius: 2, scale: 1.85, spread: .6, push: .28}, swatch: ['#08090c', '#e7eaf5']},
  comic: {label: 'Comic', renderer: 'dom', gap: 28, stagger: .5, density: 140,
    hover: {radius: 0, scale: 1.24}, swatch: ['#f1ead8', '#ffd23f']},
  neon: {label: 'Neon', renderer: 'dom', gap: 18, stagger: 0, density: 175,
    hover: {radius: 0, scale: 1.34}, swatch: ['#05030a', '#ff3df2']},
  riso: {label: 'Riso poster', renderer: 'dom', gap: 16, stagger: 0, density: 175, lean: true,
    hover: {radius: 0, scale: 1.3}, swatch: ['#f4ede1', '#ff5e3a']},
  glass: {label: 'Liquid glass', renderer: 'dom', gap: 20, stagger: 0, density: 160,
    hover: {radius: 0, scale: 1.2}, swatch: ['#1a1d29', '#dfe8ff']},
  material: {label: 'Material', renderer: 'dom', gap: 14, stagger: 0, density: 155,
    hover: {radius: 0, scale: 1.04}, swatch: ['#f8fafd', '#0b57d0']},
  terminal: {label: 'Terminal', renderer: 'sheet', sheet: 'terminal', gap: 14, stagger: 0, density: 150,
    hover: {radius: 0, scale: 1}, swatch: ['#020a04', '#3dff6e']},
  gallery: {label: 'Gallery', renderer: 'dom', gap: 30, stagger: 0, density: 120,
    hover: {radius: 0, scale: 1.16}, swatch: ['#561a1c', '#d9b45f']},
  pixel: {label: 'Pixel', renderer: 'dom', gap: 16, stagger: 0, density: 150,
    hover: {radius: 0, scale: 1.16}, swatch: ['#17142e', '#ffcd5a']},
  vinyl: {label: 'Vinyl', renderer: 'dom', gap: 22, stagger: 0, density: 160,
    hover: {radius: 0, scale: 1.12}, swatch: ['#1d1814', '#dca12f']},
};
window.THEME_ORDER = ['chrome', 'comic', 'neon', 'riso', 'glass', 'material', 'terminal', 'gallery', 'pixel', 'vinyl'];
window.wallTheme = window.THEMES.chrome;
window.wallThemeName = 'chrome';

// Switch theme. app.js, sheet.js and rings.js listen for 'themechange'.
window.setWallTheme = function (name) {
  if (!window.THEMES[name]) name = 'chrome';
  window.wallThemeName = name;
  window.wallTheme = window.THEMES[name];
  document.body.dataset.theme = name;
  document.dispatchEvent(new CustomEvent('themechange', {detail: name}));
};
