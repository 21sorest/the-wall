'use strict';
// Themes. Each one picks a renderer and the wall's geometry and hover feel;
// themes.css holds the colours and type. Load this before app.js.
//
// renderer 'sheet': sheet.js draws the wall as one WebGL mesh (chrome bends like
//   liquid metal, paper creases). Without WebGL2 these fall back to the DOM wall.
// renderer 'dom': every cover is its own element, styled by CSS.
// gap: px between covers. stagger: share of a tile each odd row shifts right.
// density: roughly how many covers fit on one screen (bigger means smaller covers).
// hover (DOM wall only): radius in tiles that react, scale of the hovered cover,
//   spread (how much neighbours grow) and push (how far neighbours move away).
window.THEMES = {
  chrome: {label: 'Chrome', renderer: 'sheet', sheet: 'chrome', rings: true, gap: 2, stagger: 0, density: 150,
    hover: {radius: 2, scale: 1.85, spread: .6, push: .28}, swatch: ['#08090c', '#e7eaf5']},
  paper: {label: 'Paper', renderer: 'sheet', sheet: 'paper', gap: 10, stagger: .5, density: 165,
    hover: {radius: 0, scale: 1.18}, swatch: ['#f3efe6', '#1c1a17']},
  neon: {label: 'Neon', renderer: 'dom', gap: 18, stagger: 0, density: 175,
    hover: {radius: 0, scale: 1.34}, swatch: ['#05030a', '#ff3df2']},
  riso: {label: 'Riso poster', renderer: 'dom', gap: 16, stagger: 0, density: 175, lean: true,
    hover: {radius: 0, scale: 1.3}, swatch: ['#f4ede1', '#ff5e3a']},
  aqua: {label: 'Aqua glass', renderer: 'dom', gap: 16, stagger: 0, density: 170,
    hover: {radius: 1, scale: 1.3, spread: .1, push: .1}, swatch: ['#0b3d6e', '#9ff3ff']},
};
window.THEME_ORDER = ['chrome', 'paper', 'neon', 'riso', 'aqua'];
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
