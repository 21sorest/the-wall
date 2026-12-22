// Makes the explore page's stills: the sample wall in each theme, as site/previews/<theme>.webp (640x400).
// Run from the repo root after a theme changes: node scripts/previews.mjs
// It drives headless Edge through the verify skill's harness and needs the network for the cover pictures.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {start, sleep} from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'site', 'previews');
fs.mkdirSync(out, {recursive: true});
const h = await start(path.join(root, 'site'), path.join(root, '.verify', 'previews'));
let total = 0;
for (const theme of JSON.parse(await (async () => { await h.open('wall.html?sample'); return h.evaluate('JSON.stringify(THEME_ORDER)'); })())) {
  await h.open('wall.html?sample=' + theme);
  // Most covers on screen loaded (the same test the landing page waits on), then the corner buttons go.
  await h.until(`(window.wallSheet?.on() ? wallSheet.loaded() : document.querySelectorAll('#wall .cover:not(.off,.loading)').length / document.querySelectorAll('#wall .cover:not(.off)').length) > .97`, 15000);
  await h.evaluate(`document.querySelectorAll('#home,#make-own,#theme-select').forEach(e => e.style.visibility = 'hidden')`);
  await sleep(800);
  const {data} = await h.send('Page.captureScreenshot', {format: 'webp', quality: 72, clip: {x: 0, y: 0, width: 1280, height: 800, scale: .5}});
  const file = path.join(out, theme + '.webp');
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  total += fs.statSync(file).size;
  console.log(theme, Math.round(fs.statSync(file).size / 1024) + ' KB');
}
console.log('total', Math.round(total / 1024) + ' KB');
h.quit(0);
