const viewport = document.querySelector('#viewport');
const wall = document.querySelector('#wall');
const albumDialog = document.querySelector('#album-dialog');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const coarsePointer = matchMedia('(pointer: coarse)');
// Phones, weaker computers, and Firefox and Safari get lighter effects (body[data-lite], end of themes.css).
// Only Chromium has userAgentData.
const lite = coarsePointer.matches || !navigator.userAgentData || navigator.deviceMemory <= 4 || navigator.hardwareConcurrency <= 4;
document.body.toggleAttribute('data-lite', lite);
// index.html is the landing page (sample wall, cycling themes); wall.html shows a wall.
const page = document.body.dataset.page || 'wall';
const landing = page === 'landing';
// /w/<id> shows a saved wall (worker.js). It is look-only, with no theme picker, theme editor or Save,
// unless it is this browser's current wall. A browser that may edit the wall (it holds the wall's edit key,
// or its signed-in owner holds the wall) makes it the current wall below and reloads into edit mode.
const shareId = /^\/w\/([^/]+)$/.exec(location.pathname)?.[1];
// The edit link is /w/<id>#key=<key>. The key leaves the address bar at once, and the server checks it below.
const linkKey = shareId && /^#key=(\w+)$/.exec(location.hash)?.[1];
if (linkKey) history.replaceState(null, '', location.pathname);
if (shareId) addEventListener('hashchange', () => { if (location.hash.startsWith('#key=')) location.reload(); });   // pasted into a tab already on the wall
// wall.html?sample=<theme> (Explore on the landing page) shows the sample wall in that theme. It never reads or writes the visitor's
// own wall, theme, settings, edits or keys, and hides what only their own wall has, as a guest page does.
const sample = page === 'wall' && !shareId && new URLSearchParams(location.search).has('sample');
let editKeys = {}, ownId = null;
if (!sample) try { editKeys = JSON.parse(localStorage.getItem('thewall:keys')) || {}; ownId = JSON.parse(localStorage.getItem('thewall:collection'))?.id; } catch {}
const guest = shareId && ownId !== shareId ? shareId : null;
if (guest || sample) document.querySelectorAll('#theme-panel,.share' + (sample ? ',.account,#account-note,#my-walls,#new-wall,#sign-in,#make-own' : ',#theme-button')).forEach(part => part.remove());
function shuffle(list, random = Math.random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
const cells = [];
// The wall shows one collection at a time: the sample (albums.js) or one the visitor imported.
let collections, mode = 'albums', items;
// Exportify escapes a comma inside an artist name as "\,".
const unescapeNames = text => text.replaceAll('\\,', ',');
// A file from exportify.net has no album or artist ids, so import.js marks the ids it makes up.
const bySong = album => album.id.startsWith('track-'), byName = artist => artist.id.startsWith('name-');
function prepareCollection(data) {
  // The Spotify link is rebuilt from the id, since a shared wall comes from someone else.
  const albums = shuffle(data.albums.map(album => ({...album, artist: unescapeNames(album.artist), spotify_url: 'https://open.spotify.com/' + (bySong(album) ? 'track/' + encodeURIComponent(album.id.slice(6)) : 'album/' + encodeURIComponent(album.id))})));
  const albumsById = new Map(albums.map(album => [album.id,album]));
  const artists = shuffle(data.artists.map(artist => {
    const releases = artist.album_ids.map(id => albumsById.get(id)).filter(Boolean);
    const covers = [...new Set(releases.map(release => release.cover_url).filter(Boolean))].slice(0,4);
    return {id:artist.id,name:artist.name,releases:releases.length,artist:releases.length + (releases.length === 1 ? ' release' : ' releases') + ' on this wall',release_date:'',spotify_url:'https://open.spotify.com/' + (byName(artist) ? 'search/' + artist.id.slice(5) + '/artists' : 'artist/' + artist.id),cover_url:artist.image_url || covers[0] || '',image_url:artist.image_url || '',covers,tracks:releases.flatMap(release => release.tracks),kind:'artist'};
  }).filter(artist => artist.tracks.length));
  return {albums,artists};
}
function showCollection(data) {
  collections = prepareCollection(data);
  if (!viewOn(mode)) mode = mode === 'albums' ? 'artists' : 'albums';
  document.querySelectorAll('#wall-switch [data-mode]').forEach(tab => {
    tab.setAttribute('aria-pressed',String(tab.dataset.mode === mode));
    tab.hidden = !viewOn(tab.dataset.mode);
  });
  if (settingsPanel) showSettings();
  moveIndicator();
  items = collections[mode];
  if (!wall.childElementCount) return;   // first load: the call to layout() at the end builds the wall
  previousTime = 0;   // layout() stops the loop and clears hover
  if (albumDialog.open) albumDialog.close();
  closeFinder();
  wall.replaceChildren(); cells.length = 0;
  layout();
}
let columns, rows, tile, pitch, maxX, maxY, cameraX, cameraY, targetX, targetY;
let frame = 0, previousTime = 0, active = [], pointer = null, drag = null, fling = null, suppressClick = false, tapped = null;
// rowShift: share of a tile odd rows move right. columnShift: share odd columns move down.
// A grid uses one or the other (both would overlap covers).
let anchorX, anchorY, viewWidth = 0, viewHeight = 0, rowShift = 0, columnShift = 0;
const positions = [];
const clamp = (value, min, max) => Math.max(min, Math.min(max,value));
const wrap = (value, period) => ((value % period) + period) % period;
// The grid cell (unwrapped) under a wall point given in pitches, and where in that cell it falls (0 to 1).
function cellAt(x, y) {
  const row = Math.floor(y - wrap(Math.floor(x),2) * columnShift);
  const col = Math.floor(x - wrap(row,2) * rowShift);
  return {row, col, x: x - col - wrap(row,2) * rowShift, y: y - row - wrap(col,2) * columnShift};
}
// cellItems[i] is the index in items of the cover grid cell i shows (sheet.js reads it too).
// The first cells show every item once, in order. The rest repeat items in a
// shuffled order that never puts a cover next to itself, so repeats don't line up.
let cellItems = [];
function assignItems(count) {
  const n = items.length, map = Array.from({length: Math.min(n,count)}, (_,i) => i);
  let seed = 1;   // the same grid always gets the same repeats
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const besideItself = (i, item) => {
    const row = Math.floor(i / columns), col = i % columns;
    for (let r = row - 1; r <= row + 1; r++) for (let c = col - 1; c <= col + 1; c++) {
      if (map[wrap(r,rows) * columns + wrap(c,columns)] === item) return true;
    }
    return false;
  };
  for (let start = n; n && start < count; start += n) {
    const block = shuffle(Array.from({length: n}, (_,i) => i), random);
    for (let k = 0; k < n && start + k < count; k++) {
      const fits = item => !besideItself(start + k,item);
      const swap = block.findIndex((item,j) => j >= k && fits(item));
      if (swap > k) [block[k], block[swap]] = [block[swap], block[k]];
      // Near a block's end few items are left. Reuse one placed earlier rather than put a cover beside itself.
      map[start + k] = swap >= 0 ? block[k] : block.find(fits) ?? block[k];
    }
  }
  return map;
}
// Spotify serves each picture in several sizes; the id says which. Albums: 64 or
// 300px instead of 640. Artists: 160 or 320px instead of 640.
const picture = (url, sharp) => url.replace('ab67616d0000b273',sharp ? 'ab67616d00001e02' : 'ab67616d00004851').replace('ab6761610000e5eb',sharp ? 'ab67616100005174' : 'ab6761610000f178');
// Bigger covers (a small wall, or a sharp screen) swap to the sharper picture, about 15 times the size, once the small one shows.
const needSharp = () => tile * devicePixelRatio > 124;
// An artist with no photo and two or more covers shows them as a collage (sheet.js too).
const collage = item => item.kind === 'artist' && !item.image_url && item.covers.length > 1;
// Only one cover is in the tab order; arrow keys move between covers.
let rover = 0;
function createCell(index) {
  const album = items[cellItems[index]];
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cover';
  cell.item = cellItems[index];
  cell.dataset.album = album.id;
  cell.tabIndex = index === rover ? 0 : -1;
  cell.setAttribute('aria-label', album.name + ' by ' + album.artist + ', view liked tracks');
  cell.setAttribute('aria-haspopup','dialog');
  cell.style.setProperty('--lean', ((index * 37 % 9) - 4) * .6 + 'deg');   // Riso poster's lean, Neon's tube colour
  cell.addEventListener('click', event => {
    if (!event.defaultPrevented) openAlbum(album,cell);
  });
  // A cover without a picture shows its name on a plain sleeve.
  const missing = () => {
    cell.classList.remove('loading');
    cell.classList.add('missing');
    const sleeve = document.createElement('span');
    sleeve.className = 'sleeve'; sleeve.setAttribute('aria-hidden','true');
    const name = document.createElement('span'); name.textContent = album.name;   // style.css cuts a long name after a few lines
    sleeve.append(name); cell.append(sleeve);
  };
  if (index >= items.length) cell.setAttribute('aria-hidden','true');   // a repeat
  if (album.kind === 'artist' && album.image_url) cell.classList.add('artist-photo');
  if (collage(album)) {
    cell.classList.add('artist-tile');
    const art = document.createElement('span'); art.className = 'artist-collage'; art.setAttribute('aria-hidden','true');
    for (let i=0;i<4;i++) {
      const image = document.createElement('img');
      image.src = picture(album.covers[i % album.covers.length],false);
      image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.draggable = false;
      art.append(image);
    }
    cell.append(art);
  } else if (album.cover_url) {
    const image = document.createElement('img');
    cell.sharp = needSharp();
    image.src = picture(album.cover_url,false);
    image.dataset.full = picture(album.cover_url,true);
    image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.draggable = false;
    // Until the picture arrives the cover shows the theme's placeholder (themes.css).
    cell.classList.add('loading');
    cell.since = performance.now();
    cell.style.setProperty('--lag', (Math.random() * .9).toFixed(2) + 's');   // keeps neighbouring placeholders out of step
    image.addEventListener('load', () => {
      arrive(cell,image);
      if (!cell.sharp || !image.dataset.full) return;
      const full = new Image();
      full.fetchPriority = 'low';   // after the covers that show nothing yet
      full.onload = () => { if (image.dataset.full) { image.src = full.src; delete image.dataset.full; } };
      full.src = image.dataset.full;
    }, {once:true});
    image.addEventListener('error', () => {
      if (album.kind === 'artist' && album.image_url && album.covers[0]) {
        image.src = picture(album.covers[0],false);
        delete image.dataset.full;
        image.addEventListener('error',() => {image.remove(); missing();},{once:true});
      } else {image.remove(); missing();}
    }, {once:true});
    cell.append(image);
  } else missing();
  cell.addEventListener('focus', () => {
    if (index < items.length && index !== rover) {
      if (cells[rover]) cells[rover].tabIndex = -1;
      rover = index; cell.tabIndex = 0;
    }
    if (!cell.matches(':focus-visible')) return;
    wear(cell);
    pointer = null;
    centreOn(index);
  });
  return cell;
}
// Swap in a fresh cell for grid cell index, keeping its place and keyboard focus.
function renewCell(index) {
  const old = cells[index], fresh = createCell(index), focused = document.activeElement === old;
  fresh.style.translate = old.style.translate;
  fresh.inView = old.inView;
  fresh.classList.toggle('off', old.classList.contains('off'));
  old.replaceWith(fresh);
  cells[index] = fresh;
  if (focused) fresh.focus({preventScroll: true});
}
let hoverIndex = -1, hoverShift = {x: 0, y: 0}, roomTimer = 0, makeRoom = false;
function clearHover() {
  clearTimeout(roomTimer); makeRoom = false;
  hoverIndex = -1; hoverShift = {x: 0, y: 0};
  for (const cell of active) {
    for (const property of ['--scale','--dx','--dy','--z','--tilt-x','--tilt-y','--sheen-x','--sheen-y']) cell.style.removeProperty(property);
    cell.classList.remove('active');
  }
  active = [];
  setCaption(-1);
}
// The hovered cover's name and artist, under it, or above it when the dock is
// in the way. It appears after a short wait, so a quick sweep does not flicker.
// sheet.js calls this too. scale and shift describe the magnified cover.
const caption = document.querySelector('#cover-caption');
let captionIndex = -1, captionTimer = 0;
function setCaption(index, scale = 1, shiftX = 0, shiftY = 0) {
  if (index !== captionIndex) {
    captionIndex = index;
    clearTimeout(captionTimer);
    caption.classList.remove('on');
    if (index < 0) return;
    const item = items[cellItems[index]];
    caption.querySelector('b').textContent = item.name;
    caption.querySelector('span').textContent = item.kind !== 'artist' || item.releases > 1 ? item.artist : '';
    captionTimer = setTimeout(() => caption.classList.add('on'), reducedMotion.matches ? 0 : 150);
  }
  if (index < 0) return;
  const at = screenPosition(index), half = tile * scale / 2;
  const x = at.x + tile / 2 + shiftX, y = at.y + tile / 2 + shiftY;
  const above = y + half + 80 > innerHeight - 80;
  caption.classList.toggle('above', above);
  caption.style.setProperty('--x', x + 'px');
  caption.style.setProperty('--y', (above ? y - half - 10 : y + half + 10) + 'px');
  // Terminal marks the cover's top left corner.
  caption.style.setProperty('--left', x - half + 'px');
  caption.style.setProperty('--top', y - half + 'px');
}
// A cover lit with no mouse over it, under a finger. sheet.js lights it too.
let lit = -1;
function light(index) {
  cells[lit]?.classList.remove('lit');
  lit = index;
  cells[lit]?.classList.add('lit');
  wear(cells[lit]);
  window.wallSheet?.wake();
}
// Pan so a cover sits in the middle of the screen, the short way round the wrap.
function centreOn(index) {
  const at = screenPosition(index), width = columns * pitch, height = rows * pitch;
  targetX = cameraX + wrap(at.x + tile / 2 - innerWidth / 2 + width / 2,width) - width / 2;
  targetY = cameraY + wrap(at.y + tile / 2 - innerHeight / 2 + height / 2,height) - height / 2;
  wake();
}
// resize: the window's resize event. Only a resize changes the viewport's size,
// so other calls reuse the last one instead of forcing a style and layout pass.
function layout(resize) {
  if (!look) return;   // a resize while a shared wall is still loading
  window.wallSheet?.relayout();
  cancelAnimationFrame(frame); frame = 0;
  clearHover(); light(-1); pointer = null; fling = null;
  const theme = window.wallTheme;
  const fresh = resize || !viewWidth;
  const width = fresh ? viewport.clientWidth : viewWidth, height = fresh ? viewport.clientHeight : viewHeight;
  // Keep the same cover under the middle of the screen when the grid changes:
  // remember which item is there and where in its cell the middle falls.
  let keep = null;
  if (Number.isFinite(cameraX) && pitch > 0 && cellItems.length) {
    const at = cellAt((cameraX + viewWidth / 2) / pitch, (cameraY + viewHeight / 2) / pitch);
    keep = {item: cellItems[wrap(at.row,rows) * columns + wrap(at.col,columns)], x: at.x, y: at.y};
  }
  viewWidth = width; viewHeight = height; rowShift = look.rowShift; columnShift = look.columnShift;
  // A small collection gets bigger covers, so each one repeats less on screen.
  // The size limits follow the density setting, so fewer or more covers still works on any screen.
  const perScreen = Math.min(look.density, Math.max(30 * look.density / theme.density, items.length)), size = Math.sqrt(theme.density / look.density);
  tile = Math.round(clamp(Math.sqrt(width * height / perScreen),64 * size,(perScreen < look.density ? 200 : 124) * size));
  pitch = tile + look.gap;
  columns = Math.max(Math.ceil(width / pitch) + 5, Math.ceil(Math.sqrt(items.length * width / height)));
  rows = Math.max(Math.ceil(height / pitch) + 5, Math.ceil(items.length / columns));
  // Shifted rows (or columns) alternate, so their count stays even across the wrap.
  if (rowShift && rows % 2) rows++;
  if (columnShift && columns % 2) columns++;
  anchorX = anchorY = undefined;
  wall.dataset.mode = mode;
  wall.style.setProperty('--columns',columns);
  wall.style.setProperty('--tile',tile + 'px');
  wall.style.setProperty('--gap',look.gap + 'px');
  wall.style.setProperty('--pitch',pitch + 'px');
  const count = columns * rows;
  if (rover >= items.length) rover = 0;
  cellItems = assignItems(count);
  // The repeats depend on the grid's shape, so a reused cell may need another
  // cover. A bigger tile may need the sharper picture.
  const sharp = needSharp();
  for (let i = 0; i < Math.min(cells.length,count); i++) {
    if (cells[i].item !== cellItems[i] || (cells[i].sharp !== undefined && cells[i].sharp !== sharp)) renewCell(i);
  }
  while (cells.length < count) {const cell = createCell(cells.length); cells.push(cell); wall.append(cell);}
  while (cells.length > count) cells.pop().remove();
  maxX = columns * pitch - 2 - width - 4;
  maxY = rows * pitch - 2 - height - 4;
  if (keep) {
    // Every item's first copy sits at the cell with its own index.
    const k = keep.item % items.length, row = Math.floor(k / columns), col = k % columns;
    cameraX = targetX = (col + keep.x + (row % 2) * rowShift) * pitch - width / 2;
    cameraY = targetY = (row + keep.y + (col % 2) * columnShift) * pitch - height / 2;
  } else {
    cameraX = targetX = (maxX + 4) / 2;
    cameraY = targetY = (maxY + 4) / 2;
  }
  // A finger already down, as when the landing page changes theme, keeps its drag and carries on from here.
  if (drag) {drag.cameraX = targetX + drag.lastX - drag.x; drag.cameraY = targetY + drag.lastY - drag.y;}
  paint();
  tintX = NaN; tintSoon();
  if (landing) wake();
}
function screenPosition(index) {
  return {x:positions[index].x + anchorX - cameraX, y:positions[index].y + anchorY - cameraY};
}
// Comic's doodle offsets go in a rule of their own. Set on #wall, they would restyle every cover.
const doodles = document.head.appendChild(Object.assign(document.createElement('style'),{textContent:'#wall:before{}'})).sheet.cssRules[0].style;
function paint() {
  // Move one layer each frame. Reposition wrapped tiles only when crossing a grid line.
  const nextX = Math.floor(cameraX / pitch) * pitch;
  const nextY = Math.floor(cameraY / pitch) * pitch;
  if (nextX !== anchorX || nextY !== anchorY) {
    anchorX = nextX;
    anchorY = nextY;
    const margin = tile * 1.5;
    // viewWidth and viewHeight, not innerWidth: reading that after each cover moves makes the browser lay out the page every time.
    for (let index = 0; index < cells.length; index++) {
      const row = Math.floor(index / columns), col = index % columns;
      const x = wrap((col + (row % 2) * rowShift) * pitch - anchorX + margin,columns * pitch) - margin;
      const y = wrap((row + (col % 2) * columnShift) * pitch - anchorY + margin,rows * pitch) - margin;
      positions[index] = {x,y};
      const cell = cells[index];
      const visible = x < viewWidth + 2 * pitch && y < viewHeight + 2 * pitch;
      if (visible || cell.inView !== false) cell.style.translate = visible ? x + 'px ' + y + 'px' : '-10000px -10000px';
      // A cover off screen (.off) holds its placeholder still; one coming on screen starts its wait again.
      // The wall layer moves up to a pitch left and up of these places, so this band holds every cover on screen.
      const near = x > -tile && y > -tile && x < viewWidth + pitch && y < viewHeight + pitch;
      if (near === cell.classList.contains('off')) { cell.classList.toggle('off',!near); if (near) cell.since = performance.now(); }
      cell.inView = visible;
    }
    positions.length = cells.length;
    // Comic doodle sheets repeat every 3, 5 and 7 pitches. The tiles above jump by
    // one pitch, so shift each sheet back to keep its doodles fixed on the wall.
    // Other themes have no doodles.
    if (window.wallThemeName === 'comic') for (const n of [3,5,7]) {
      doodles.setProperty('--snap-x' + n, wrap(-anchorX,n * pitch) + 'px');
      doodles.setProperty('--snap-y' + n, wrap(-anchorY,n * pitch) + 'px');
    }
  }
  wall.style.transform = 'translate3d(' + (anchorX - cameraX) + 'px,' + (anchorY - cameraY) + 'px,0)';
  // The WebGL sheet (sheet.js) draws hover itself. This per-tile version runs for
  // the DOM themes, and for sheet themes without WebGL2.
  if (!pointer || window.wallSheet?.on()) {
    if (active.length) clearHover();
    return;
  }
  // With reduced motion the hovered cover is only highlighted, never moved.
  const still = reducedMotion.matches;
  const hover = look.hover;
  const at = cellAt((pointer.x + cameraX) / pitch,(pointer.y + cameraY) / pitch);
  let row = wrap(at.row,rows), col = wrap(at.col,columns);
  // The gap after each cover belongs to no cover. Keep the hovered cover while the
  // pointer stays on its magnified area, so hover and click agree.
  const inGap = at.x * pitch > tile || at.y * pitch > tile;
  if (inGap) {
    const shown = hoverIndex >= 0 && screenPosition(hoverIndex);
    const half = tile * (still ? 1 : hover.scale) / 2;
    if (!shown || Math.abs(pointer.x - shown.x - tile / 2 - hoverShift.x) > half || Math.abs(pointer.y - shown.y - tile / 2 - hoverShift.y) > half) {
      if (active.length) clearHover();
      return;
    }
    row = Math.floor(hoverIndex / columns); col = hoverIndex % columns;
  }
  const index = row * columns + col;
  const changed = index !== hoverIndex;
  if (changed) {
    clearHover();
    // The neighbours make room once the pointer stays a moment. Moving 20 covers for each one
    // a quick sweep crosses cost a fifth of the frame rate.
    if (!still && hover.radius) roomTimer = setTimeout(() => { makeRoom = true; wake(); },70);
  }
  hoverIndex = index;
  const center = screenPosition(index);
  const centerX = center.x + tile / 2, centerY = center.y + tile / 2;
  const opening = makeRoom, radius = opening ? hover.radius : 0;
  makeRoom = false;
  for (let r = row - radius; r <= row + radius; r++) {
    for (let c = col - radius; c <= col + radius; c++) {
      const dx = (c - col + (wrap(r,2) - wrap(row,2)) * rowShift) * pitch, dy = (r - row + (wrap(c,2) - wrap(col,2)) * columnShift) * pitch;
      const strength = Math.max(0,1 - Math.hypot(dx,dy) / (pitch * (radius + .5)));
      const selected = r === row && c === col;
      if (!strength || (!changed && !opening && !selected)) continue;
      const scale = still ? 1 : selected ? hover.scale : 1 + strength * hover.spread;
      const cell = cells[wrap(r,rows) * columns + wrap(c,columns)];
      let shiftX = dx * strength * hover.push, shiftY = dy * strength * hover.push;
      if (selected && !still) {
        // Magnify around the tile's center, but keep the entire cover on screen.
        shiftX = clamp(centerX,tile * scale / 2 + 2,innerWidth - tile * scale / 2 - 2) - centerX;
        shiftY = clamp(centerY,tile * scale / 2 + 2,innerHeight - tile * scale / 2 - 2) - centerY;
        hoverShift = {x: shiftX, y: shiftY};
      }
      cell.style.setProperty('--scale',scale);
      cell.style.setProperty('--dx',shiftX + 'px');
      cell.style.setProperty('--dy',shiftY + 'px');
      cell.style.setProperty('--z',selected ? 100 : Math.round(strength * 40));
      if (selected) {
        cell.classList.add('active');
        if (changed) { wear(cell); if (!landing) tintSoon(); }
        const image = cell.querySelector('img');
        if (image?.dataset.full) {
          image.src = image.dataset.full;
          delete image.dataset.full;
        }
        // Liquid glass: the cover tilts away under the pointer and its sheen follows it.
        if (!still && window.wallThemeName === 'glass') {
          const tx = clamp((pointer.x - centerX - shiftX) / (tile * scale / 2),-1,1);
          const ty = clamp((pointer.y - centerY - shiftY) / (tile * scale / 2),-1,1);
          cell.style.setProperty('--tilt-x',tx * 7 + 'deg');
          cell.style.setProperty('--tilt-y',-ty * 7 + 'deg');
          cell.style.setProperty('--sheen-x',50 + tx * 50 + '%');
          cell.style.setProperty('--sheen-y',50 + ty * 50 + '%');
        }
        setCaption(index,scale,shiftX,shiftY);
      }
      if (changed || opening && !selected) active.push(cell);
    }
  }
}
function tick(time) {
  frame = 0;
  if (windowOpen()) { previousTime = 0; return; }   // closing either one wakes the loop again
  const elapsed = previousTime ? Math.min(120,time - previousTime) : 16.67;
  previousTime = time;
  let moving = false;
  // A cover focused from the keyboard holds the landing wall still, so it stays on screen.
  if (landing && !drag && !reducedMotion.matches && !document.activeElement?.matches('.cover:focus-visible')) {
    // The landing page's sample wall pans slowly on its own, turning gently.
    const t = time / 1000;
    const heading = .5 + .9 * Math.sin(t * .045) + .35 * Math.sin(t * .017 + 1);
    targetX += Math.cos(heading) * 30 * elapsed / 1000;
    targetY += Math.sin(heading) * 30 * elapsed / 1000;
    moving = true;
  } else if (pointer && !drag && !reducedMotion.matches) {
    // Cursor position steers a continuous camera velocity, not a finite offset.
    const direction = value => Math.sign(value) * Math.pow(Math.max(0,(Math.abs(value) - .16) / .84),2);
    const vx = direction(clamp(pointer.x / viewWidth * 2 - 1,-1,1));
    const vy = direction(clamp(pointer.y / viewHeight * 2 - 1,-1,1));
    const speed = 260 / Math.max(1,Math.hypot(vx,vy));
    targetX += vx * speed * elapsed / 1000;
    targetY += vy * speed * elapsed / 1000;
    moving = vx !== 0 || vy !== 0;
  }
  // The camera catches up with the target faster while it is being steered or
  // dragged (acceleration) than when it comes to rest (glide).
  const lag = moving || drag ? look.build : look.settle;
  if (fling) {
    // A flicked wall glides on and slows down.
    targetX += fling.vx * elapsed / 1000;
    targetY += fling.vy * elapsed / 1000;
    fling.vx *= Math.exp(-elapsed / look.fling); fling.vy *= Math.exp(-elapsed / look.fling);
    if (Math.hypot(fling.vx,fling.vy) < 5) fling = null;
    else moving = true;
  }
  const ease = reducedMotion.matches ? 1 : 1 - Math.exp(-elapsed / lag);
  cameraX += (targetX - cameraX) * ease;
  cameraY += (targetY - cameraY) * ease;
  if (Math.abs(targetX - cameraX) < .05) cameraX = targetX;
  if (Math.abs(targetY - cameraY) < .05) cameraY = targetY;
  paint();
  if (window.wallSheet?.on()) window.wallSheet.wake();
  if (moving || cameraX !== targetX || cameraY !== targetY) frame = requestAnimationFrame(tick);
  else { previousTime = 0; tintSoon(); }
}
function wake() {if (!frame) frame = requestAnimationFrame(tick);}
viewport.addEventListener('pointermove', event => {
  if (albumDialog.open) return;
  if (drag && event.pointerId === drag.id) {
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (Math.hypot(dx,dy) > 6 && !drag.moved) {
      drag.moved = true;
      viewport.setPointerCapture(event.pointerId);
      clearTimeout(drag.press); light(-1);
    }
    // The finger's smoothed speed, for the fling when it lifts.
    const dt = event.timeStamp - drag.t;
    if (dt > 0) {
      const k = Math.min(1,dt / 50);
      drag.vx += ((drag.lastX - event.clientX) / dt * 1000 - drag.vx) * k;
      drag.vy += ((drag.lastY - event.clientY) / dt * 1000 - drag.vy) * k;
    }
    drag.lastX = event.clientX; drag.lastY = event.clientY; drag.t = event.timeStamp;
    targetX = drag.cameraX - dx;
    targetY = drag.cameraY - dy;
    pointer = null;
    wake();
  } else if (event.pointerType === 'mouse' && finePointer.matches) {
    pointer = {x:event.clientX,y:event.clientY};
    wake();
  }
});
viewport.addEventListener('wheel',event => {
  if (albumDialog.open || event.ctrlKey) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
  const dx = (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
  const dy = (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * unit;
  targetX += dx; targetY += dy;
  pointer = null; fling = null;
  wake();
},{passive:false});
viewport.addEventListener('pointerdown', event => {
  // A press that closes an open panel or the theme list only closes it; it opens no album.
  const dismiss = !finder.hidden || dockPanels.some(panel => !panel.hidden) || !!document.querySelector('#theme-dots.open');
  suppressClick = dismiss; fling = tapped = null;
  if (event.pointerType === 'mouse') {
    // Hold the selected cover still between mouse-down and click.
    cancelAnimationFrame(frame); frame = 0; previousTime = 0;
    targetX = cameraX; targetY = cameraY; pointer = null;
    return;
  }
  const cell = window.wallSheet?.coverAt(event) || event.target.closest('.cover');
  // A finger that rests on a cover lights it, as a mouse would.
  drag = {id:event.pointerId,x:event.clientX,y:event.clientY,cameraX:targetX,cameraY:targetY,moved:false,cell,dismiss,
    lastX:event.clientX,lastY:event.clientY,t:event.timeStamp,vx:0,vy:0,press:setTimeout(() => light(cells.indexOf(cell)),90)};
});
viewport.addEventListener('pointerup', event => {
  if (!drag || drag.id !== event.pointerId) return;
  const finished = drag;
  suppressClick = finished.moved || finished.dismiss;
  if (!suppressClick) tapped = finished.cell;
  drag = null;
  clearTimeout(finished.press); light(-1);
  // A flick keeps the wall moving; a finger that stopped before lifting does not.
  if (finished.moved && !reducedMotion.matches && event.timeStamp - finished.t < 80) {
    fling = {vx:finished.vx,vy:finished.vy};
    wake();
  }
  if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
});
viewport.addEventListener('pointercancel', () => {if (drag) {clearTimeout(drag.press); light(-1);} drag = null; suppressClick = false;});
viewport.addEventListener('click', event => {
  if (suppressClick) {event.preventDefault(); suppressClick = false; return;}
  // A finger's tap opens the cover it went down on, from the browser's own click. Opened any sooner, the window
  // would be under the finger when that click lands, and it could press the Spotify link or close the window.
  const cell = tapped; tapped = null;
  if (cell) {event.stopPropagation(); event.preventDefault(); cell.click();}
},true);
// A second quick tap on the same spot does nothing. The first one may have opened or closed something there, so the
// second would press a button the visitor has not seen yet. A label's click repeats at once on its input, and that one counts.
// A switch hides nothing, so it can go on and off again at once.
let lastClick = {time: -Infinity};
document.addEventListener('click', event => {
  if (!event.isTrusted || !event.detail || event.target.type === 'checkbox') return;   // not trusted: a script; no detail: the keyboard
  const gap = event.timeStamp - lastClick.time;
  if (gap > 40 && gap < 500 && Math.hypot(event.clientX - lastClick.x,event.clientY - lastClick.y) < 30) {event.preventDefault(); event.stopPropagation(); return;}
  lastClick = {time:event.timeStamp,x:event.clientX,y:event.clientY};
},true);
// Arrow keys move focus between covers, over each item's first copy. Past an
// edge, focus wraps to the other side, as the wall does.
wall.addEventListener('keydown', event => {
  const cell = event.target.closest('.cover');
  const step = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-columns, ArrowDown:columns}[event.key];
  if (!cell || !step || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  const n = items.length, k = cells.indexOf(cell), col = k % columns;
  let next = k + step;
  // A repeat (focused by a click) moves to the cover beside it on screen.
  if (k >= n) next = Math.abs(step) === 1 ? k - col + wrap(col + step,columns) : wrap(Math.floor(k / columns) + Math.sign(step),rows) * columns + col;
  else if (next < 0 || next >= n) next = Math.abs(step) === 1 ? wrap(next,n) : step > 0 ? col : col + Math.floor((n - 1 - col) / columns) * columns;
  cells[next].focus();
});
if (landing) wall.addEventListener('focusout', wake);   // the landing wall pans again
viewport.addEventListener('pointerleave', () => {pointer = null; clearHover();});
document.addEventListener('mouseleave', () => {pointer = null; clearHover();});
window.addEventListener('blur', () => {pointer = null; clearHover();});
window.addEventListener('resize',layout);
reducedMotion.addEventListener('change',() => {pointer = null; clearHover(); wake(); if (settingsPanel) showSettings();});

// origin: the cover (or a rect) the window grows out of.
function openAlbum(album,origin) {
  closePanels();
  tintFrom(album);
  window.wallSheet?.relayout();
  const from = origin instanceof Element ? origin.getBoundingClientRect() : origin;
  cancelAnimationFrame(frame); frame = 0; previousTime = 0;
  targetX = cameraX; targetY = cameraY; fling = null;
  pointer = null; clearHover();
  const art = document.querySelector('#album-cover');
  art.hidden = !album.cover_url;
  if (album.cover_url) art.src = album.cover_url;
  else art.removeAttribute('src');
  art.alt = album.name + (album.kind === 'artist' && album.image_url ? ' artist profile picture' : ' cover');
  art.onerror = () => {art.hidden = true;};
  const title = document.querySelector('#album-title');
  title.textContent = album.name;
  // style.css shrinks a long title to fit its longest word on one line.
  title.style.setProperty('--longest', Math.max(4, ...album.name.split(' ').map(word => word.length)));
  title.style.setProperty('--length', Math.max(12, album.name.length));
  document.querySelector('#album-artist').textContent = album.artist;
  document.querySelector('#album-year').textContent = album.release_date.slice(0,4);
  document.querySelector('#album-link').href = album.spotify_url;
  document.querySelector('#album-link').textContent = (album.kind && byName(album) ? 'Find artist' : 'Open ' + (album.kind || (bySong(album) ? 'song' : 'album'))) + ' on Spotify';
  const tracks = [...new Map(album.tracks.map(track => [track.uri,track])).values()];
  document.querySelector('#track-count').textContent = tracks.length;
  document.querySelector('#liked-tracks').replaceChildren(...tracks.map((track,index) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    const number = document.createElement('span'); number.className = 'track-number'; number.textContent = String(index + 1).padStart(2,'0');
    const name = document.createElement('span'); name.className = 'track-name'; name.textContent = track.name;
    // A featured artist or a remaster note after the title is set smaller.
    const tail = /\s*(\((?:feat|ft|with)\.?[^)]*\)|\s-\s.*(?:Remaster|Version|Live|Edit).*)$/i.exec(track.name);
    if (tail?.index) {
      const extra = document.createElement('span'); extra.className = 'track-extra'; extra.textContent = tail[0];
      name.textContent = track.name.slice(0,tail.index);
      name.append(extra);
    }
    const icon = document.createElement('span'); icon.className = 'track-icon'; icon.textContent = '▶'; icon.setAttribute('aria-hidden','true');
    link.append(number,name,icon);
    link.href = 'https://open.spotify.com/track/' + track.uri.split(':').pop();
    link.target = '_blank'; link.rel = 'noopener';
    link.setAttribute('aria-label',track.name + ', open on Spotify');
    item.append(link); return item;
  }));
  openWindow(albumDialog,from);
  albumDialog.scrollTop = 0;
  albumDialog.querySelector('.album-layout').scrollTop = 0;
}
document.querySelector('#close-album').addEventListener('click',() => closeWindow(albumDialog));
document.querySelectorAll('#wall-switch [data-mode]').forEach(button => button.addEventListener('click',() => {
  previousTime = 0;   // layout() stops the loop and clears hover
  closeFinder();
  mode = button.dataset.mode;
  items = collections[mode];
  wall.replaceChildren(); cells.length = 0;
  document.querySelectorAll('#wall-switch [data-mode]').forEach(tab => tab.setAttribute('aria-pressed',String(tab === button)));
  moveIndicator(true);
  layout();
  if (!reducedMotion.matches) (document.body.classList.contains('sheet-on') ? document.querySelector('#sheet') : wall).animate({opacity:[0,1]},{duration:220});
}));
// The dock's highlight sits under the pressed tab. It slides only when the
// visitor switches tabs, so a theme change moves it at once.
const dock = document.querySelector('#wall-switch');
function moveIndicator(slide) {
  const tab = dock.querySelector('[data-mode][aria-pressed=true]');
  clearTimeout(moveIndicator.timer);
  dock.classList.toggle('sliding',!!slide && !reducedMotion.matches);
  if (slide) moveIndicator.timer = setTimeout(() => dock.classList.remove('sliding'),400);
  for (const [name,value] of [['x',tab.offsetLeft],['y',tab.offsetTop],['w',tab.offsetWidth],['h',tab.offsetHeight]]) dock.style.setProperty('--ind-' + name,value + 'px');
}
new ResizeObserver(() => moveIndicator()).observe(dock);

const finder = document.querySelector('#finder');
const findButton = document.querySelector('#find');
const query = document.querySelector('#query');
function closeFinder() {
  finder.hidden = true;
  findButton.setAttribute('aria-expanded','false');
}
// text split around the first match of needle, the match wrapped in <mark>.
function marked(text, needle) {
  const at = needle ? text.toLocaleLowerCase().indexOf(needle) : -1;
  if (at < 0) return [text];
  const mark = document.createElement('mark');
  mark.textContent = text.slice(at,at + needle.length);
  return [text.slice(0,at),mark,text.slice(at + needle.length)];
}
function showMatches() {
  const needle = query.value.trim().toLocaleLowerCase();
  const results = items.filter(item => (item.kind === 'artist' ? item.name : item.name+' '+item.artist).toLocaleLowerCase().includes(needle)).slice(0,40);
  const list = document.querySelector('#matches');
  list.replaceChildren();
  for (const item of results) {
    const row = document.createElement('button');
    const img = document.createElement('img');
    if (item.cover_url) img.src = picture(item.cover_url,false);
    img.alt = ''; img.loading = 'lazy';
    const label = document.createElement('span');
    label.append(...marked(item.name,needle));
    // "1 release on this wall" says nothing, so an artist shows a count only above one.
    if (item.kind !== 'artist' || item.releases > 1) {
      const subtitle = document.createElement('small');
      subtitle.append(...marked(item.artist,needle));
      label.append(subtitle);
    }
    row.append(img,label);
    row.onclick = () => {
      const from = img.getBoundingClientRect();
      closeFinder(); findButton.focus();
      openAlbum(item,from);
      // The window closes towards the middle; the wall stays where it is.
      albumDialog.origin = null;
    };
    list.append(row);
  }
  if (!results.length) {
    const empty = document.createElement('p'); empty.className = 'no-match';
    const term = document.createElement('i'); term.textContent = query.value.trim();
    empty.append('Nothing called "',term,'" here.');
    list.append(empty);
  }
  list.scrollTop = 0;
}
function openFinder() {
  closePanels();
  finder.hidden = false; findButton.setAttribute('aria-expanded','true');
  query.placeholder = mode === 'albums' ? 'Search albums or artists…' : 'Search artists…';
  query.setAttribute('aria-label', query.placeholder.replace('…',''));
  query.value=''; showMatches(); query.focus();
  if (!reducedMotion.matches) [...document.querySelectorAll('#matches button')].slice(0,8).forEach((row,i) => row.animate({opacity:[0,1],translate:['0 6px','0 0']},{duration:220,delay:i * 20,easing:'ease-out',fill:'backwards'}));
}
findButton.onclick = () => finder.hidden ? openFinder() : closeFinder();
query.oninput = showMatches;
// Up and down arrows move through the search results and the theme picker.
for (const list of [finder, document.querySelector('#theme-panel')]) list?.addEventListener('keydown', event => {
  const step = {ArrowDown: 1, ArrowUp: -1}[event.key];
  if (event.target.tagName === 'SELECT') return;   // a font list moves through its own options
  const stops = [...list.querySelectorAll('input,select,button')].filter(stop => !stop.disabled && stop.checkVisibility()), at = stops.indexOf(document.activeElement);
  if (!step || at < 0 || !stops[at + step]) return;
  event.preventDefault();
  stops[at + step].focus();
});
document.addEventListener('keydown',event=>{
  if (windowOpen()) return;
  if (event.key === '/' && finder.hidden) {event.preventDefault();openFinder();}
  if (event.key === 'Escape' && !finder.hidden) {closeFinder();findButton.focus();}
});
document.addEventListener('pointerdown',event=>{
  if (!finder.contains(event.target) && !findButton.contains(event.target)) closeFinder();
});

// ---------- Make your own: import a Spotify playlist CSV ----------
const makeDialog = document.querySelector('#make-dialog');
const storyDialog = document.querySelector('#story-dialog');   // wall page only
const windows = [albumDialog, makeDialog, storyDialog].filter(Boolean), windowOpen = () => windows.some(dialog => dialog.open);
const makeButton = document.querySelector('#make-own');
const guide = makeDialog.querySelector('#guide'), guideVideo = guide.firstElementChild;
const dropZone = document.querySelector('#drop-zone');
const fileInput = document.querySelector('#csv-file');
const makeStatus = document.querySelector('#make-status');
const sampleButton = document.querySelector('#show-sample');
const sampleLabel = sampleButton.textContent;
const toast = document.querySelector('#toast');
const STORAGE_KEY = 'thewall:collection';
let ownWall = null;
// A phone has nothing to drag a file from, so the import screen talks about tapping.
if (coarsePointer.matches) {
  makeDialog.querySelector('.make-steps li:last-child').textContent = 'Come back to this tab and choose the file below. It ends in .csv.';
  dropZone.querySelector('strong').textContent = 'Choose the file';
  dropZone.querySelector('span').textContent = 'Tap to pick it from Downloads';
}
// Adds one to a daily total, once a page load; nothing about the visitor is sent.
const counted = new Set();
function countStep(step) {
  if (counted.has(step)) return;
  counted.add(step);
  navigator.sendBeacon?.('/api/step/' + step);
}
// Instagram and similar apps open links in a browser of their own, where logging in to Spotify and saving
// a file can fail (Instagram on an iPhone shows the CSV as a page). There the import screen only shows the way to the phone's real browser, which opens on this screen.
const inApp = /(Instagram)|FBA[NV]|FB_IAB|Snapchat|musical_ly|BytedanceWebview/.exec(navigator.userAgent);
if (inApp) {
  const button = document.querySelector('#get-csv'), address = location.host + '/?make', apple = /iPhone|iPad|iPod/.test(navigator.userAgent);
  makeDialog.querySelector('.make-lede').textContent = (inApp[1] || 'This app') + " opened TheWall in its own browser, which " + (apple ? "opens your playlist file as a page of text instead of saving it. Switch to Safari" : "can't always save your playlist file. Switch to your normal browser") + ' first.';
  const steps = apple ? ['Tap the menu (three dots) at the top right.', 'Pick Open in external browser.', 'No such option? Copy the link and paste it in Safari.']
    : ['Tap the button below.', 'Nothing happened? Tap the menu (three dots) at the top right and pick Open in external browser.'];
  makeDialog.querySelector('.make-steps').replaceChildren(...steps.map(text => Object.assign(document.createElement('li'), {textContent: text})));
  dropZone.hidden = true;
  guide.remove();
  makeDialog.querySelector('.make-steps').after(button);   // the steps say "the button below"
  button.removeAttribute('target');
  button.textContent = apple ? 'Copy link' : 'Open in my browser';
  // Android hands an intent: link to the default browser.
  button.href = apple ? 'https://' + address : 'intent://' + address + '#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end';
  if (apple) button.addEventListener('click', event => {
    event.preventDefault();
    Promise.resolve().then(() => navigator.clipboard.writeText(button.href)).then(() => { button.textContent = 'Copied'; }, () => setStatus('Copy this: ' + button.href));
  });
}

// The recording of the steps. Nothing loads until the window opens. With reduced motion, or if the video can't start by itself (an iPhone
// in Low Power Mode), its still picture stays with a play button on it, and a tap plays it.
// Played from a blob, because Cloudflare's static files ignore the range requests an iPhone needs to play a video.
let guideFile;
async function playGuide(tapped) {
  if (!guide.isConnected || guide.hidden) return;
  guide.style.backgroundImage = 'url(exportify-guide.jpg)';
  if (reducedMotion.matches && !tapped) return guide.classList.add('still');
  guideFile ??= fetch('exportify-guide.mp4').then(response => response.ok ? response.blob() : Promise.reject());
  try { guideVideo.src ||= URL.createObjectURL(await guideFile); }
  catch { guideFile = null; return guide.classList.add('still'); }   // a tap or the next opening tries again
  if (makeDialog.open && !guide.hidden) guideVideo.play().catch(() => guide.classList.add('still'));
}
guideVideo.addEventListener('playing', () => { guide.classList.add('on'); guide.classList.remove('still'); });
guideVideo.addEventListener('pause', () => guide.classList.add('still'));
guide.addEventListener('click', () => { if (guideVideo.paused) playGuide(true); else guideVideo.pause(); });
makeDialog.addEventListener('close', () => guideVideo.pause());

function readSaved() {
  try { const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); return saved?.albums?.length ? saved : null; }
  catch { return null; }
}
function useWall(saved) {
  ownWall = saved;
  hideToast();   // it was about the wall before this one
  if (!landing) document.title = saved ? saved.name + ' · TheWall' : 'TheWall';
  const label = document.querySelector('#make-own-label');
  if (label) label.textContent = saved ? 'New wall' : 'Make your own';
  sampleButton.hidden = !saved || landing;
  showCollection(saved || window.ALBUM_COLLECTION);
  if (saved) lookUpPictures(saved);
  showShare();
  if (account) refreshAccount();   // moves "open now" in the list of walls
}
function saveWall(saved) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); return true; }
  catch { return false; }
}

// ---------- Artist photos, and covers a file didn't have, for an imported wall ----------
// A CSV has no artist pictures, and one from exportify.net has no covers either. Spotify's public oEmbed endpoint returns an
// artist's profile picture, or a song's cover, and allows requests from any site,
// so the browser looks them up after the wall appears. Results are saved with the wall, and an
// artist the endpoint answered for is never asked about again.
// Spotify allows roughly 190 quick lookups, then refuses for a minute or two.
// Its refusals usually carry no CORS headers, so the browser reports them as a
// TypeError, the same as a dropped connection. Three failures in a row therefore
// count as a refusal: the lookup pauses, longer each time, and carries on while
// the page stays open. A failure during a refusal is not held against the
// artist. An artist that fails 4 times otherwise is left for a week.
let photoRun = 0;
const PHOTO_WORKERS = 3, PHOTO_TRIES = 4, PHOTO_RETRY_MS = 7 * 24 * 3600 * 1000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fetchPicture(item) {
  const song = bySong(item);
  const response = await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent('https://open.spotify.com/' + (song ? 'track/' + item.id.slice(6) : 'artist/' + item.id)), {signal: AbortSignal.timeout(10000)});
  if (response.status === 429) throw Object.assign(new Error('rate limited'), {limited: true});
  if (!response.ok) return '';
  const url = new URL((await response.json()).thumbnail_url || 'about:blank');
  if (song) {
    const cover = /^\/image\/ab67616d[0-9a-f]{8}([0-9a-f]+)$/.exec(url.pathname);
    return cover ? 'https://i.scdn.co/image/ab67616d0000b273' + cover[1] : '';
  }
  // Accept artist pictures only. An album cover (ab67616d) is no better than the collage.
  if (url.protocol !== 'https:' || !/(^|\.)(scdn\.co|spotifycdn\.com)$/.test(url.hostname)) return '';
  if (!/^\/image\/[0-9a-f]+$/.test(url.pathname) || url.pathname.startsWith('/image/ab67616d')) return '';
  // Ask for the 640px version of a current artist image (ab676161 + size code + id); keep older formats as they are.
  const current = /^\/image\/ab676161[0-9a-f]{8}([0-9a-f]+)$/.exec(url.pathname);
  return current ? 'https://i.scdn.co/image/ab6761610000e5eb' + current[1] : 'https://i.scdn.co' + url.pathname;
}
function showArtistPhoto(id, url) {
  const item = collections.artists.find(artist => artist.id === id);
  if (!item) return;
  item.image_url = item.cover_url = url;
  window.wallSheet?.refresh(item);
  if (mode !== 'artists') return;
  // DOM wall: rebuild the covers that show this artist once the photo has
  // loaded, so they never stand empty while it downloads.
  const photo = new Image();
  photo.onload = () => {
    if (mode !== 'artists') return;
    cells.forEach((cell, index) => { if (cell.dataset.album === id) renewCell(index); });
  };
  photo.src = picture(url,needSharp());
}
// Puts a cover that just arrived on its album, and in the collages of its artists.
function showCover(id, url, artists) {
  const album = collections.albums.find(item => item.id === id), changed = new Set([id]);
  if (!album) return;
  album.cover_url = url;
  window.wallSheet?.refresh(album);
  for (const {id: name, album_ids} of artists) {
    const item = album_ids.includes(id) && collections.artists.find(artist => artist.id === name);
    if (!item || item.covers.length > 3 || item.covers.includes(url)) continue;
    item.covers.push(url);
    item.cover_url ||= url;
    changed.add(name);
    window.wallSheet?.refresh(item);
  }
  cells.forEach((cell, index) => { if (changed.has(cell.dataset.album)) renewCell(index); });
}
const lacksCover = album => bySong(album) && !album.cover_url && album.photo_checked !== true;
async function lookUpPictures(saved) {
  const run = ++photoRun;
  const live = () => run === photoRun && ownWall === saved;
  let changed = 0;
  const flush = () => { if (changed && live()) { saveWall(saved); changed = 0; } };
  const found = (item, url) => {
    item.photo_checked = true;
    if (url && item.tracks) { item.cover_url = url; showCover(item.id, url, saved.artists); }
    else if (url) { item.image_url = url; showArtistPhoto(item.id, url); }
    changed++;
  };
  // Artists in the sample wall already have photos, so those need no lookup.
  const known = new Map(window.ALBUM_COLLECTION.artists.filter(artist => artist.image_url).map(artist => [artist.id, artist.image_url]));
  for (const artist of saved.artists) if (!artist.image_url && known.has(artist.id)) found(artist, known.get(artist.id));
  flush();
  // photo_checked is true once Spotify answered, or the time of the last failed attempt.
  const due = item => !item.photo_checked || (item.photo_checked !== true && Date.now() - item.photo_checked > PHOTO_RETRY_MS);
  // Covers first, then artists. The albums with the most songs and the artists with the most releases lead.
  const covers = saved.albums.filter(album => lacksCover(album) && due(album)).sort((a, b) => b.tracks.length - a.tracks.length);
  const queue = [...covers, ...saved.artists.filter(artist => !artist.image_url && !byName(artist) && due(artist)).sort((a, b) => b.album_ids.length - a.album_ids.length)];
  const failures = new Map();
  let pausedUntil = 0, backoff = 60000, streak = 0;
  const worker = async () => {
    while (queue.length && live()) {
      if (Date.now() < pausedUntil) { await wait(pausedUntil - Date.now()); continue; }
      const item = queue.shift();
      try {
        const url = await fetchPicture(item);
        if (!live()) return;
        backoff = 60000; streak = 0;
        found(item, url);
        if (changed >= 20) flush();
      } catch (error) {
        if (!live()) return;
        if (error.limited || ++streak >= 3) {
          // Spotify is refusing for now. That says nothing about this picture, so it goes back in line without a try counted.
          streak = 0;
          queue.unshift(item);
          if (Date.now() >= pausedUntil) { flush(); pausedUntil = Date.now() + backoff; backoff = Math.min(backoff * 2, 600000); }
        } else {
          const tries = (failures.get(item.id) || 0) + 1;
          failures.set(item.id, tries);
          if (tries < PHOTO_TRIES) queue.push(item);
          else { item.photo_checked = Date.now(); changed++; }
          await wait(3000);
        }
      }
    }
  };
  await Promise.all(Array.from({length: PHOTO_WORKERS}, worker));
  flush();
  if (covers.length && live() && !landing) {
    if (saved.id) showToast('Your covers are in. Save your changes so your link has them too.');
    else askToSave('Your covers are in.');
  }
}
const count = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
// actions are [label, what it does] pairs. A toast with buttons stays until one is pressed.
function showToast(message, ...actions) {
  const buttons = actions.map(([textContent, onclick]) => Object.assign(document.createElement('button'), {type: 'button', textContent, onclick}));
  const row = document.createElement('span');
  row.append(...buttons);
  toast.querySelector('span').replaceChildren(message, ...(buttons.length ? [row] : []));
  toast.classList.toggle('ask', !!buttons.length);
  toast.hidden = false;
  clearTimeout(showToast.timer);
  if (!buttons.length) showToast.timer = setTimeout(hideToast, 6000);
}
function hideToast() { toast.hidden = true; }
function setStatus(message, isError) {
  makeStatus.textContent = message;
  makeStatus.classList.toggle('error', !!isError);
}
// origin: the button the window grows out of.
function openMake(origin) {
  countStep(inApp ? 'inapp' : 'opened');
  closePanels();
  sampleButton.textContent = sampleLabel;
  if (albumDialog.open) albumDialog.close();
  storyDialog?.close();
  closeFinder();
  pointer = null; clearHover();
  setStatus('');
  if (!makeDialog.open) openWindow(makeDialog,origin?.getBoundingClientRect());
  playGuide();
}
async function importFile(file) {
  if (!file) return;
  if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') {
    setStatus(/\.zip$/i.test(file.name) ? file.name + ' is a zip, which Export All makes. In Exportify, press Export next to one playlist instead.'
      : file.name + " isn't a CSV file. Pick the .csv file Exportify downloaded.", true);
    return;
  }
  setStatus('Reading ' + file.name + '…');
  let collection;
  try { collection = window.TheWallImport.buildCollection(await file.text()); }
  catch (error) { setStatus(error.message, true); return; }
  const name = file.name.replace(/\.csv$/i, '').replace(/_+/g, ' ').trim() || 'My wall';
  // The new wall opens in the theme on screen, on the landing page too.
  const saved = {name, savedAt: new Date().toISOString(), theme: window.wallThemeName, albums: collection.albums, artists: collection.artists};
  const unkept = await keepCurrent();
  if (unkept) { setStatus(unkept + " Your current wall's changes would be lost, so the new wall wasn't built.", true); return; }
  const kept = saveWall(saved);
  navigator.sendBeacon?.('/api/made');   // adds one to a daily total; nothing about the wall is sent
  // A guest's new wall is their own, on the wall page, and never touches the shared one.
  if ((landing || guest || sample) && kept) { location.href = 'wall.html#new'; return; }
  makeDialog.close();
  useWall(saved);
  showBuilt(saved, kept ? '' : " This browser won't keep it after a reload.");
}
// A wall still waiting for covers is asked about once they are in, so its link never shows blanks.
function showBuilt(saved, note = '') {
  const built = 'Built your wall: ' + count(saved.albums.length, 'album') + '.' + note;
  if (saved.albums.some(lacksCover)) showToast(built + ' Covers are coming in from Spotify. A big playlist takes a few minutes, so keep this page open.');
  else askToSave(built);
}
// Offers a new wall its link, once. Only the wall page can save.
function askToSave(message) {
  if (!saveButton?.isConnected) return showToast(message);
  showToast(message + ' Save it to get a link you can share.', ['Save and get a link', saveFromToast], ['Not now', hideToast]);
}
async function saveFromToast() {
  if (saveButton.disabled) return;
  const saved = ownWall;
  showToast('Saving your wall…');
  clearTimeout(showToast.timer);   // until the answer comes
  const error = await saveOwnWall();
  if (saved !== ownWall) return;
  if (error) return showToast(error, ['Try again', saveFromToast], ['Not now', hideToast]);
  showToast('Your wall is saved. If you change it later, save it again from the settings.', ['Copy link', () =>
    Promise.resolve().then(() => navigator.clipboard.writeText(shareLink())).then(() => showToast('Link copied.'), () => showToast('Your link: ' + shareLink(), ['Done', hideToast]))], ['Done', hideToast]);
}

// ---------- Save to a link (wall page) ----------
// Save sends the wall with its theme edits and settings to worker.js. The first save gets a
// short id and an edit key. This browser keeps the key, so later saves replace the same wall.
const saveButton = document.querySelector('#save-wall'), copyButton = document.querySelector('#copy-link'), shareNote = document.querySelector('#share-note');
const copyEdit = document.querySelector('#copy-edit'), editNote = document.querySelector('#edit-note');
const shareLink = () => location.origin + '/w/' + ownWall.id;
const editLink = () => shareLink() + '#key=' + editKeys[ownWall.id];
function showShare(error) {
  for (const part of document.querySelectorAll('.share')) part.hidden = !ownWall;   // the sample wall isn't the visitor's to save
  if (!saveButton || !ownWall) return;
  saveButton.textContent = ownWall.id ? 'Save changes' : 'Save and get a link';
  copyButton.hidden = editNote.hidden = copyEdit.hidden = !ownWall.id;
  copyButton.textContent = 'Copy link';
  copyEdit.textContent = 'Copy edit link';
  editNote.textContent = 'Keep the edit link private. It lets anyone change this wall, on any device.';
  if (error || !ownWall.id) { shareNote.textContent = error || 'Save this wall to get a link anyone can open.'; return; }
  const link = Object.assign(document.createElement('a'), {href: shareLink(), textContent: shareLink().replace(/^https?:\/\//, ''), target: '_blank'});
  shareNote.replaceChildren('Anyone with this link can look at your wall: ', link);
}
// What a save sends, and a short fingerprint of it. thewall:synced holds the fingerprint of the current wall
// as last saved or opened, so the page can tell whether it has changes the server doesn't have.
const wallText = (saved, own = settings) => JSON.stringify({...saved, settings: own});
const fingerprint = text => { let hash = 2166136261; for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619); return String(hash >>> 0); };
const markSynced = text => { try { localStorage.setItem('thewall:synced', fingerprint(text)); } catch {} };
// Sends a wall to its link, or to a new link if it has none. A wall without its key here is saved as its signed-in owner.
// Returns the error to show, or '', and the server's status.
async function pushWall(saved, own = settings) {
  const key = editKeys[saved.id];
  let status = 0;
  try {
    const body = wallText(saved, own);
    const response = await fetch(saved.id ? '/api/walls/' + saved.id : '/api/walls', {method: saved.id ? 'PUT' : 'POST', headers: key ? {authorization: 'Bearer ' + key} : {}, body});
    const reply = await response.json().catch(() => ({}));
    status = response.status;
    if (!response.ok) throw new Error(reply.error || "TheWall couldn't save your wall. Try again in a minute.");
    if (!saved.id) {
      saved.id = reply.id;
      editKeys[reply.id] = reply.key;
      try { localStorage.setItem('thewall:keys', JSON.stringify(editKeys)); } catch {}
      saveWall(saved);
    }
    markSynced(wallText(saved, own));
    if (account) refreshAccount();
    return {error: '', status};
  } catch (problem) { return {error: problem instanceof TypeError ? "Couldn't reach TheWall, so your wall isn't saved. Try again in a minute." : problem.message, status}; }
}
// Before another wall replaces the current one, a saved current wall's changes go to its link. Returns the error, or ''.
// A wall the server will never take (deleted elsewhere, not this browser's to change, too big) doesn't hold up the new one.
// The landing page and a guest page hold other settings than the current wall's, so those read the wall's from storage.
async function keepCurrent() {
  const current = ownWall || readSaved();
  let synced = null, own = settings;
  try { synced = localStorage.getItem('thewall:synced'); if (landing || guest || sample) own = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch {}
  if (!current?.id || fingerprint(wallText(current, own)) === synced) return '';
  const {error, status} = await pushWall(current, own);
  return status === 403 || status === 413 ? '' : error;
}
saveButton?.addEventListener('click', saveOwnWall);
async function saveOwnWall() {
  const saved = ownWall;
  saveButton.disabled = true;
  saveButton.textContent = 'Saving…';
  const {error} = await pushWall(saved);
  saveButton.disabled = false;
  if (saved !== ownWall) return error;
  showShare(error);
  if (error) return error;
  if (toast.classList.contains('ask')) hideToast();   // saved from the settings instead
  saveButton.textContent = 'Saved';
  setTimeout(() => { if (saveButton.textContent === 'Saved') saveButton.textContent = 'Save changes'; }, 3000);
  return '';
}
copyButton?.addEventListener('click', () => Promise.resolve().then(() => navigator.clipboard.writeText(shareLink())).then(
  () => { copyButton.textContent = 'Copied'; }, () => { copyButton.textContent = 'Select the link to copy it'; }));
// The edit link isn't on screen unless copying fails, so nobody reads the key over a shoulder.
copyEdit?.addEventListener('click', () => Promise.resolve().then(() => navigator.clipboard.writeText(editLink())).then(
  () => { copyEdit.textContent = 'Copied'; }, () => { copyEdit.textContent = 'Select the link to copy it'; editNote.textContent = editLink(); }));

// ---------- Share to a story (wall page) ----------
// story.js draws the wall as two 1080x1920 pictures and a video, in this browser. They are drawn when the window opens, since a
// phone only shows its share sheet straight after a press.
const storyNote = document.querySelector('#story-note'), storyPicks = document.querySelectorAll('#story-picks button'), copyStory = document.querySelector('#copy-story');
let storyRun = 0;
const canShareFile = file => coarsePointer.matches && !!navigator.canShare?.({files: [file]});
// Save as wallpaper is the same window with its own two pictures. An iPhone saves a picture to Photos from the share sheet; elsewhere a download does it.
const PAPERS = ['phone', 'laptop'], appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent), sharesPick = pick => canShareFile(pick.file) && (appleTouch || !PAPERS.includes(pick.value));
async function openStory(from, wallpaper = false) {
  const run = ++storyRun, albums = ownWall.albums;
  document.querySelector('#settings-button').focus();   // closing the window gives focus back to it, since the panel has gone
  closePanels();
  pointer = null; clearHover();
  storyNote.textContent = 'Drawing your wall…';
  copyStory.textContent = 'Copy link';
  storyDialog.classList.toggle('wallpaper', wallpaper);
  document.querySelector('#story-title').textContent = wallpaper ? 'Save as wallpaper' : 'Share to a story';
  const pictures = [...storyPicks].filter(pick => pick.value !== 'video' && PAPERS.includes(pick.value) === wallpaper), film = document.querySelector('#story-picks [value=video]');
  for (const pick of storyPicks) if (pick !== film) pick.hidden = !pictures.includes(pick);
  for (const pick of storyPicks) {
    const picture = pick.firstElementChild;
    URL.revokeObjectURL(picture.src);
    picture.removeAttribute('src');
    pick.disabled = true;
  }
  film.lastChild.data = 'Video';
  film.hidden = wallpaper || !window.VideoEncoder;
  openWindow(storyDialog, from);
  try {
    const {storyCard, storyVideo, canFilm, paperSize} = await import('./story.js');
    film.hidden = wallpaper || !await canFilm();
    if (wallpaper) for (const pick of pictures) pick.firstElementChild.style.aspectRatio = paperSize(pick.value).join('/');
    for (const pick of pictures) {
      const card = await storyCard(pick.value, albums), blob = await new Promise(done => card.toBlob(done, 'image/jpeg', .92));
      if (run !== storyRun) return;
      pick.file = new File([blob], wallpaper ? `my-wall-${pick.value}.jpg` : 'my-wall.jpg', {type: 'image/jpeg'});
      pick.querySelector('img').src = URL.createObjectURL(blob);
      pick.disabled = false;
    }
    storyNote.textContent = wallpaper ? 'Pick one to save it, then set it as your wallpaper from your photos or downloads.' : canShareFile(pictures[0].file) ? 'Tap one to share it.' : 'Pick one to download it.';
    if (film.hidden) return;
    const stopped = () => run !== storyRun || !storyDialog.open;
    try {
      const blob = await storyVideo(albums, share => {
        if (stopped()) throw new Error('Closed');
        film.lastChild.data = `Video ${Math.floor(share * 100)}%`;
      });
      if (stopped()) return;
      film.file = new File([blob], 'my-wall.mp4', {type: 'video/mp4'});
      film.firstElementChild.autoplay = !reducedMotion.matches;
      film.firstElementChild.src = URL.createObjectURL(blob) + (reducedMotion.matches ? '#t=8' : '');
      film.lastChild.data = 'Video';
      film.disabled = false;
    } catch {
      if (stopped()) return;
      film.hidden = true;
      storyNote.textContent += " The video didn't work in this browser.";
    }
  } catch {
    if (run === storyRun) storyNote.textContent = "Couldn't draw your wall. Check your connection, then try again.";
  }
}
document.querySelector('#share-story')?.addEventListener('click', event => openStory(event.currentTarget.getBoundingClientRect()));
document.querySelector('#wallpaper')?.addEventListener('click', event => openStory(event.currentTarget.getBoundingClientRect(), true));
document.querySelector('#close-story')?.addEventListener('click', () => closeWindow(storyDialog));
for (const pick of storyPicks) pick.addEventListener('click', async () => {
  if (sharesPick(pick)) try { return await navigator.share({files: [pick.file]}); } catch (error) { if (error.name === 'AbortError') return; }   // closed the share sheet
  Object.assign(document.createElement('a'), {href: pick.firstElementChild.src, download: pick.file.name}).click();
});
// A wall that isn't saved has no link of its own, so this copies the site's.
copyStory?.addEventListener('click', () => {
  const link = ownWall?.id ? shareLink() : location.origin;
  Promise.resolve().then(() => navigator.clipboard.writeText(link)).then(() => { copyStory.textContent = 'Copied'; }, () => { copyStory.textContent = link.replace(/^https?:\/\//, ''); });
});

// ---------- Sign in with Google (wall page, optional) ----------
// /api/me says who is signed in and lists their walls, and gives the account every wall this browser holds
// an edit key for (worker.js). Only a browser that pressed Sign in asks, so other visits cost the Worker nothing.
const signButton = document.querySelector('#sign-in'), accountNote = document.querySelector('#account-note');
const wallList = document.querySelector('#my-walls'), newWall = document.querySelector('#new-wall');
let account = null, askedToSignIn = false;
if (signButton) try { askedToSignIn = !!localStorage.getItem('thewall:signed-in'); } catch {}
const rememberSignIn = on => { try { on ? localStorage.setItem('thewall:signed-in', '1') : localStorage.removeItem('thewall:signed-in'); } catch {} };
function showAccount(name, error, walls = []) {
  account = name;
  if (!error) rememberSignIn(name);
  signButton.textContent = name ? 'Sign out' : 'Sign in with Google';
  accountNote.textContent = error || (name ? 'Signed in as ' + name + '. Walls you save join this account.' : 'Sign in to keep the walls you save in one account.');
  wallList.hidden = newWall.hidden = !name;
  if (!error) wallList.replaceChildren(...walls.map(wallRow));
}
// One of the account's walls: its name, size and last save, a link that opens it for editing, and Delete.
function wallRow(item) {
  const row = Object.assign(document.createElement('p'), {className: 'settings-note'}), open = item.id === ownWall?.id;
  const title = Object.assign(document.createElement(open ? 'b' : 'a'), {textContent: item.name || 'Untitled wall'});
  if (!open) title.href = '/w/' + item.id;
  const when = new Date(item.saved * 1000).toLocaleDateString(undefined, {day: 'numeric', month: 'short'});
  const about = Object.assign(document.createElement('span'), {textContent: count(item.albums || 0, 'album') + ', saved ' + when + (open ? ', open now' : '')});
  const remove = Object.assign(document.createElement('button'), {type: 'button', textContent: 'Delete'});
  remove.addEventListener('click', async () => {
    // The first press only asks; the second deletes the wall and its link.
    if (remove.textContent !== 'Press again to delete') { remove.textContent = 'Press again to delete'; return; }
    remove.disabled = true;
    if (!await fetch('/api/walls/' + item.id, {method: 'DELETE'}).then(response => response.ok, () => false)) {
      remove.disabled = false;
      remove.textContent = "Couldn't delete it. Try again";
      return;
    }
    if (readSaved()?.id === item.id) try { localStorage.removeItem(STORAGE_KEY); } catch {}
    if (open) location.href = 'wall.html';
    else row.remove();
  });
  row.append(title, about, remove);
  return row;
}
// Resolves to the account's walls, or [] when nobody is signed in.
const refreshAccount = () => fetch('/api/me', {method: 'POST', body: JSON.stringify(editKeys)}).then(response => response.json())
  .then(({name, walls}) => { showAccount(name, '', walls); return walls || []; }, () => []);
const myWalls = signButton && askedToSignIn ? refreshAccount() : Promise.resolve([]);
newWall?.addEventListener('click', () => openMake(newWall));
signButton?.addEventListener('click', async () => {
  signButton.disabled = true;
  try {
    if (!account) {
      // Google, then back to this page.
      const response = await fetch('/api/auth/sign-in/social', {method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({provider: 'google', callbackURL: location.pathname, errorCallbackURL: location.pathname})});
      const {url} = await response.json();
      if (!url) throw new Error();
      rememberSignIn(true);
      location.href = url;
      return;
    }
    if (!(await fetch('/api/auth/sign-out', {method: 'POST'})).ok) throw new Error();
    showAccount(null);
  } catch { showAccount(account, "Couldn't reach TheWall. Try again in a minute."); }
  signButton.disabled = false;
});
if (signButton) addEventListener('pageshow', () => { signButton.disabled = false; });   // back from Google's page

makeButton?.addEventListener('click', () => openMake(makeButton));
document.querySelector('#get-csv').addEventListener('click', () => {
  countStep(inApp ? 'switched' : 'exportify');
  // The recording makes way for the steps and the file box, for when the visitor comes back.
  guide.hidden = true;
  guideVideo.pause();
  dropZone.scrollIntoView({block: 'nearest'});
});
document.querySelector('#close-make').addEventListener('click', () => closeWindow(makeDialog));
for (const dialog of windows) {
  dialog.addEventListener('close', wake);
  // A press outside the window closes it; one on its own padding does not.
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeWindow(dialog);
  });
  // Escape plays the closing motion too, when the browser lets the window stay open for it.
  dialog.addEventListener('cancel', event => { if (event.cancelable) { event.preventDefault(); closeWindow(dialog); } });
}
fileInput.addEventListener('change', () => { importFile(fileInput.files[0]); fileInput.value = ''; });
sampleButton.addEventListener('click', () => {
  // The first press only asks; the second deletes the saved wall.
  if (sampleButton.textContent === sampleLabel) { sampleButton.textContent = 'Press again to delete your wall'; return; }
  photoRun++;
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
  makeDialog.close();
  useWall(null);
});
// A CSV can be dropped anywhere on the page; dragging one in opens the import screen.
const carriesFile = event => [...(event.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragover', event => {
  if (!carriesFile(event)) return;
  event.preventDefault();
  if (!makeDialog.open) openMake();
  dropZone.classList.add('over');
});
document.addEventListener('dragleave', event => { if (!event.relatedTarget) dropZone.classList.remove('over'); });
document.addEventListener('drop', event => {
  if (!carriesFile(event)) return;
  event.preventDefault();
  dropZone.classList.remove('over');
  importFile(event.dataTransfer.files[0]);
});

// ---------- Themes ----------
const THEME_KEY = 'thewall:theme';
function savedTheme() {
  try { return localStorage.getItem(THEME_KEY) || 'chrome'; } catch { return 'chrome'; }
}
document.addEventListener('themechange', () => {
  readLook();
  if (!items) return;
  clearHover();
  layout();
  moveIndicator();
});
// Wall page: the dock's theme and settings buttons each open a panel, one at a time.
const themePanel = document.querySelector('#theme-panel');
const dockPanels = [...document.querySelectorAll('#theme-panel,#settings-panel')];
for (const panel of dockPanels) panel.opener = document.querySelector('[aria-controls=' + panel.id + ']');
function closePanels(keep) {
  for (const panel of dockPanels) if (panel !== keep) { panel.hidden = true; panel.opener.setAttribute('aria-expanded','false'); }
}
function markTheme(container) {
  container?.querySelectorAll('[data-theme-pick]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.themePick === window.wallThemeName)));
}
function themeButtons(container, onPick) {
  for (const name of window.THEME_ORDER) {
    const theme = window.THEMES[name];
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.themePick = name;
    button.style.setProperty('--swatch-a', theme.swatch[0]);
    button.style.setProperty('--swatch-b', theme.swatch[1]);
    const dot = document.createElement('i'); dot.setAttribute('aria-hidden','true');
    const label = document.createElement('span'); label.textContent = theme.label;
    button.append(dot, label);
    button.addEventListener('click', () => onPick(name));
    container.append(button);
  }
  markTheme(container);
}
// The theme picker. The choice is saved with the wall.
let themeTransition = null;
if (themePanel) {
  themeButtons(themePanel.querySelector('.rows'), name => {
    const pick = () => { window.setWallTheme(name); markTheme(themePanel); };
    // The new theme spreads out in a circle from the row that was clicked.
    // A theme file imported in the editor spreads it from the Import button.
    if (document.startViewTransition && !reducedMotion.matches) {
      const row = themePanel.querySelector(themePanel.classList.contains('editing') ? '#import-edit' : '[data-theme-pick=' + name + ']').getBoundingClientRect();
      document.documentElement.style.setProperty('--vt-x', row.x + row.width / 2 + 'px');
      document.documentElement.style.setProperty('--vt-y', row.y + row.height / 2 + 'px');
      // A pick during a reveal skips that one, so only the newest reveal resets themeTransition.
      const reveal = themeTransition = document.startViewTransition(pick);
      reveal.ready.catch(() => {});
      reveal.finished.finally(() => { if (themeTransition === reveal) themeTransition = null; });
    } else pick();
    if (ownWall) { ownWall.theme = name; saveWall(ownWall); }
    try { localStorage.setItem(THEME_KEY, name); } catch {}
  });
}
for (const panel of dockPanels) panel.opener.addEventListener('click', () => {
  const opening = panel.hidden;
  closeFinder(); closePanels();
  panel.hidden = !opening;
  panel.opener.setAttribute('aria-expanded', String(opening));
  panel.classList.remove('editing');   // the theme picker opens on its list, not the editor
  if (opening) panel.querySelector('[aria-pressed=true],input:not(:disabled)')?.focus();
});
// During the theme reveal every press lands on <html>, so it would close the
// picker. Finish the reveal instead, and pass a press on a theme row through.
document.addEventListener('pointerdown', ({clientX: x, clientY: y, target}) => {
  if (themeTransition) {
    themeTransition.skipTransition();
    themeTransition.finished.finally(() => document.elementFromPoint(x, y)?.closest('#theme-panel button')?.click());
    return;
  }
  closePanels(dockPanels.find(panel => panel.contains(target) || panel.opener.contains(target)));
});
document.addEventListener('keydown', event => {
  if (windowOpen()) return;
  const open = dockPanels.find(panel => !panel.hidden);
  if (event.key !== 'Escape' || !open) return;
  // In the theme editor, Escape goes back to the theme list first.
  if (open.classList.contains('editing')) document.querySelector('#editor-back').click();
  else { closePanels(); open.opener.focus(); }
});

// ---------- Theme editor (wall page) ----------
// "Edit colours and fonts", the theme picker's last row, changes the current
// theme's background, panel, text and accent colours and its title and label
// fonts. Each theme keeps its own edits, in this browser and with the visitor's
// wall; the script at the top of wall.html applies them before the first paint
// (applyEdit) and themes.css passes them on. A theme file is one theme's edits
// as JSON, to keep or to give to someone else.
const EDITS_KEY = 'thewall:edits';
const FONTS = ['Archivo Black', 'Bangers', 'Cinzel', 'EB Garamond', 'Geist Mono', 'IBM Plex Mono', 'Instrument Serif', 'Inter', 'Libre Caslon Text', 'Monoton', 'Neonderthaw', 'Patrick Hand', 'Pixelify Sans', 'Roboto Flex', 'Silkscreen', 'Sofia Sans Extra Condensed', 'Space Grotesk', 'Space Mono', 'Tilt Neon', 'VT323'];   // the ones the pages load
const COLOURS = ['ground', 'panel', 'ink', 'accent'];
// Known keys with a #rrggbb (or #rrggbbaa) colour or a listed font; anything else is dropped.
function cleanEdit(edit) {
  const clean = {};
  for (const key of COLOURS) if (typeof edit?.[key] === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(edit[key])) clean[key] = edit[key].toLowerCase();
  for (const key of ['display', 'label']) if (FONTS.includes(edit?.[key])) clean[key] = edit[key];
  return Object.keys(clean).length ? clean : null;
}
const editor = document.querySelector('#theme-editor');
let edits = {}, themeOwn = {};
// A theme keeps only its valid edits, and no entry when none are left.
function setEdit(name, edit) {
  edits[name] = cleanEdit(edit);
  if (!edits[name]) delete edits[name];
}
function saveEdits() {
  try { localStorage.setItem(EDITS_KEY, JSON.stringify(edits)); } catch {}
  if (ownWall) { ownWall.edits = edits; saveWall(ownWall); }
}
// Any CSS colour as red, green, blue and alpha, 0 to 255. Material's palette computes to oklab().
const pixel = Object.assign(document.createElement('canvas'),{width:1,height:1}).getContext('2d',{willReadFrequently:true});
function rgba(colour) {
  pixel.clearRect(0,0,1,1); pixel.fillStyle = colour; pixel.fillRect(0,0,1,1);
  return [...pixel.getImageData(0,0,1,1).data];
}
const linear = c => (c /= 255) <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
function showEdit() {
  window.applyEdit(edits[window.wallThemeName]);
  window.wallSheet?.wake();
  document.querySelector('#reset-edit').disabled = document.querySelector('#export-edit').disabled = !edits[window.wallThemeName];
  // Text below 4.5:1 on the panels (a see-through panel counted over the background) gets a warning.
  const css = getComputedStyle(editor.probe);
  const [r, g, b, alpha] = rgba(css.backgroundColor), ground = rgba(css.borderTopColor);
  const light = rgb => rgb.reduce((sum, c, i) => sum + [.2126, .7152, .0722][i] * linear(c), 0);
  const [high, low] = [light(rgba(css.color).slice(0, 3)), light([r, g, b].map((c, i) => c + (ground[i] - c) * (1 - alpha / 255)))].sort((x, y) => y - x);
  document.querySelector('#contrast-note').hidden = (high + .05) / (low + .05) >= 4.5;
}
function showEditor() {
  const name = window.wallThemeName, edit = edits[name] || {};
  // The theme's own colours, read with the edits taken off for a moment.
  window.applyEdit(null);
  const css = getComputedStyle(document.body);
  themeOwn = {ground: css.getPropertyValue('--ground').trim(), panel: css.getPropertyValue('--panel').trim(), ink: css.getPropertyValue('--ink').trim(), accent: window.wallTheme.swatch[1]};
  for (const input of editor.querySelectorAll('[type=color]')) input.value = (edit[input.name] || themeOwn[input.name]).slice(0, 7);
  for (const select of editor.querySelectorAll('select')) select.value = edit[select.name] || '';
  document.querySelector('#editor-title').textContent = 'Customise ' + window.wallTheme.label;
  showEdit();
}
if (editor) {
  try {
    const stored = readSaved()?.edits || JSON.parse(localStorage.getItem(EDITS_KEY));
    for (const name of window.THEME_ORDER) setEdit(name, stored?.[name]);
  } catch {}
  for (const select of editor.querySelectorAll('select')) select.append(new Option("Theme's own", ''), ...FONTS.map(font => {
    const option = new Option(font);
    option.style.fontFamily = '"' + font + '"';
    return option;
  }));
  themePanel.querySelector('.rows').append(document.querySelector('#customise'), editor);   // after the theme rows
  editor.probe = Object.assign(document.createElement('i'), {hidden: true});   // for the contrast check
  editor.probe.style.cssText = 'color:var(--ink);background:var(--panel);border-color:var(--ground)';
  editor.append(editor.probe);
  document.addEventListener('themechange', () => {
    window.applyEdit(edits[window.wallThemeName]);
    if (themePanel.classList.contains('editing')) showEditor();
  });
  document.querySelector('#customise').addEventListener('click', () => {
    themePanel.classList.add('editing');
    document.querySelector('#import-note').hidden = true;
    showEditor();
    document.querySelector('#editor-back').focus();
  });
  document.querySelector('#editor-back').addEventListener('click', () => {
    themePanel.classList.remove('editing');
    document.querySelector('#customise').focus();
  });
  // Changes show at once and are saved when the colour picker closes or a font is picked.
  editor.addEventListener('input', ({target}) => {
    if (!target.name) return;
    const name = window.wallThemeName, edit = edits[name] || {}, own = themeOwn[target.name];
    // A panel colour keeps the theme's see-through (Liquid glass), and the theme's own value is no edit.
    const value = target.type !== 'color' ? target.value : target.value === own.slice(0, 7) ? '' : target.value + own.slice(7);
    if (value) edit[target.name] = value; else delete edit[target.name];
    setEdit(name, edit);
    showEdit();
  });
  editor.addEventListener('change', ({target}) => { if (target.name) saveEdits(); });
  document.querySelector('#reset-edit').addEventListener('click', ({currentTarget: reset}) => {
    if (reset.matches(':focus-visible')) editor.querySelector('input').focus();   // reset turns itself off
    delete edits[window.wallThemeName];
    saveEdits();
    showEditor();
  });
  document.querySelector('#export-edit').addEventListener('click', () => {
    const name = window.wallThemeName, link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify({theme: name, ...edits[name]}, null, 2)], {type: 'application/json'}));
    link.download = 'thewall-' + name + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  // Importing a theme file switches to its theme with its edits.
  const editFile = document.querySelector('#edit-file');
  document.querySelector('#import-edit').addEventListener('click', () => editFile.click());
  editFile.addEventListener('change', async () => {
    const file = editFile.files[0];
    editFile.value = '';
    let data = null;
    try { if (file.size < 10000) data = JSON.parse(await file.text()); } catch {}
    const name = data?.theme, note = document.querySelector('#import-note');
    note.hidden = false;
    if (!window.THEME_ORDER.includes(name)) { note.textContent = "This file isn't a theme file from TheWall."; return; }
    note.textContent = 'Loaded the theme file for ' + window.THEMES[name].label + '.';
    setEdit(name, data);
    saveEdits();
    if (name === window.wallThemeName) showEditor();
    else themePanel.querySelector('[data-theme-pick=' + name + ']').click();
  });
}

// ---------- Wall settings (wall page) ----------
// Each setting is kept as a change from the theme's default, so it carries over
// to other themes and "Reset all settings" only has to clear them. A setting
// back at its default is removed.
// density, accel and glide are powers of two. spacing below 1 closes the
// theme's gap down to its minGap, and above 1 it adds up to 30px, so it also shows in Chrome's 2px gap. magnify multiplies how much the
// theme's covers grow on hover. rowShift, columnShift and ripple add to the
// theme's own. albums and artists (false hides that view) and first (the view
// the wall opens on) are the same in every theme.
const SETTINGS_KEY = 'thewall:settings';
const settingsPanel = document.querySelector('#settings-panel');
let settings = {};
if (settingsPanel && !sample) try { const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY)); if (stored?.constructor === Object) settings = stored; } catch {}
const settingBase = name => ({rowShift: window.wallTheme.stagger || 0, spacing: 1, magnify: 1, ripple: window.wallTheme.hover.ripple || 0})[name] || 0;
// The theme with the settings applied. app.js and sheet.js read this, not the theme, for the values the settings change.
let look;
function readLook() {
  const theme = window.wallTheme;
  // The theme's value plus the stored change, kept to the slider's range and step.
  const value = name => {
    const raw = settingBase(name) + (+settings[name] || 0), slider = settingsPanel?.querySelector('[name=' + name + ']');
    if (!slider) return raw;
    slider.value = raw;
    return slider.valueAsNumber;
  };
  // A grid offsets rows or columns, not both. Columns win, and the rows slider shows straight.
  const columns = value('columnShift'), rows = columns ? 0 : value('rowShift');
  if (columns && settingsPanel) settingsPanel.querySelector('[name=rowShift]').value = 0;
  const spacing = value('spacing'), least = theme.minGap || 0;
  const grow = (theme.hover.scale - 1) * value('magnify'), ripple = value('ripple');
  look = {
    density: theme.density * 2 ** -value('density'),   // the slider runs from small covers to big
    gap: Math.round(spacing < 1 ? least + (theme.gap - least) * spacing : theme.gap + 30 * (spacing - 1)),
    rowShift: rows, columnShift: columns,
    // Time constants in ms (see tick).
    build: 115 / 2 ** value('accel'), settle: 115 * 2 ** value('glide'), fling: 325 * 2 ** value('glide'),
    magnify: value('magnify'), ripple,
    // Neighbours take a share of the hovered cover's growth.
    hover: {scale: 1 + grow, radius: grow && ripple ? 2 : 0, spread: .7 * grow * ripple, push: .33 * grow * ripple},
  };
  if (settingsPanel) showSettings();
}
// A wall with no artists (a CSV without artist URIs) has no Artists view. The
// owner can hide either view, but not both.
function viewOn(name) {
  const artists = collections.artists.length > 0 && settings.artists !== false;
  return name === 'artists' ? artists : settings.albums !== false || !artists;
}
function showSettings() {
  const box = name => settingsPanel.querySelector('[name=' + name + ']');
  for (const slider of settingsPanel.querySelectorAll('[type=range]')) {
    const range = slider.max - slider.min, share = (slider.valueAsNumber - slider.min) / range, base = settingBase(slider.name);
    slider.style.setProperty('--pct', share * 100 + '%');
    slider.style.setProperty('--default', (base - slider.min) / range);   // style.css marks the theme's default on the track
    const [low, high] = slider.parentElement.querySelectorAll('small');
    slider.setAttribute('aria-valuetext', slider.valueAsNumber === base ? 'Theme default' : (share < .5 ? low : high).textContent + ', ' + Math.round(share * 100) + '%');
  }
  // A theme whose covers do not grow on hover has nothing to zoom or ripple. Without
  // a mouse, the DOM wall has no hover at all; the sheet still bends under a dragging finger,
  // unless its covers do not grow either.
  const hover = finePointer.matches || window.wallTheme.renderer === 'sheet', grows = window.wallTheme.hover.scale > 1;
  settingsPanel.querySelector('.hover-group').hidden = !hover || !grows && !finePointer.matches;
  settingsPanel.querySelectorAll('.hover-setting').forEach(row => { row.hidden = !hover || !grows; });
  settingsPanel.querySelector('#zoom-note').hidden = !finePointer.matches || grows;
  // With reduced motion the camera jumps and covers never grow (see tick and paint).
  const still = reducedMotion.matches;
  settingsPanel.querySelector('#motion-note').hidden = !still;
  for (const name of ['accel','glide','magnify']) box(name).disabled = still;
  // Ripple works through Zoom, except on the WebGL sheet, where it also bends the wall.
  const ripple = box('ripple');
  ripple.disabled = still || !look.magnify && window.wallTheme.renderer !== 'sheet';
  settingsPanel.querySelector('#ripple-note').hidden = !ripple.disabled || still || !hover;
  document.querySelector('#reset-settings').disabled = !Object.keys(settings).length;
  if (!collections) return;
  // A wall without artists has only one view, so there is nothing to choose.
  settingsPanel.querySelectorAll('.choice').forEach(row => { row.hidden = !collections.artists.length; });
  box('albums').checked = viewOn('albums');
  box('artists').checked = viewOn('artists');
  box('artists').disabled = !collections.artists.length || !viewOn('albums');
  box('albums').disabled = !viewOn('artists');
  for (const name of ['albums','artists']) box(name).title = box(name).disabled ? 'One view always stays on' : '';
  const first = settings.first === 'artists' && viewOn('artists') || !viewOn('albums') ? 'artists' : 'albums';
  for (const radio of settingsPanel.querySelectorAll('[name=first]')) {
    radio.checked = radio.value === first;
    radio.disabled = !viewOn(radio.value);
  }
}
// Changes show on the next frame. Only density, spacing and offsets rebuild the grid, as a resize does.
let settingsFrame = 0;
function applySettings() {
  if (!guest && !sample) try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}   // a guest's changes last until they leave
  if (settingsFrame) return;
  settingsFrame = requestAnimationFrame(() => {
    settingsFrame = 0;
    const gridKey = () => [look.density,look.gap,look.rowShift,look.columnShift].join(), grid = gridKey();
    readLook();
    if (grid !== gridKey()) layout();
    else clearHover();
    window.wallSheet?.wake();
  });
}
// The dock shows the views that are on, and the wall moves off one just hidden.
function showViews(view) {
  if (!viewOn(mode)) view = mode === 'albums' ? 'artists' : 'albums';
  dock.querySelectorAll('[data-mode]').forEach(tab => { tab.hidden = !viewOn(tab.dataset.mode); });
  if (view && view !== mode) dock.querySelector('[data-mode=' + view + ']').click();
  else moveIndicator();
}
settingsPanel?.addEventListener('input', ({target: control}) => {
  const keep = (value, plain) => { if (value === plain) delete settings[control.name]; else settings[control.name] = value; };
  if (control.type === 'range') {
    keep(control.valueAsNumber - settingBase(control.name), 0);
    if (control.name === 'rowShift' && control.valueAsNumber) delete settings.columnShift;
  } else if (control.type === 'radio') {
    keep(control.value, 'albums');
    showViews(control.value);
  } else {
    keep(control.checked, true);
    showViews();
    showSettings();   // the view that is left locks now, not a frame later
  }
  applySettings();
});
// A finger that scrolls the panel can start on a slider. The browser then
// cancels the press, and the slider goes back to where it was.
settingsPanel?.addEventListener('pointerdown', ({target}) => { if (target.type === 'range') target.held = target.value; });
settingsPanel?.addEventListener('pointercancel', ({target}) => {
  if (target.type !== 'range' || target.held === undefined || target.value === target.held) return;
  target.value = target.held;
  target.dispatchEvent(new Event('input', {bubbles: true}));
});
document.querySelector('#reset-settings')?.addEventListener('click', ({currentTarget: reset}) => {
  // Reset turns itself off, so keyboard focus moves to the first control.
  if (reset.matches(':focus-visible')) settingsPanel.querySelector('input:not(:disabled)').focus();
  settings = {};
  showViews();
  applySettings();
});

// ---------- Landing page: cycle the themes behind the headline ----------
const CYCLE_MS = 4000;
let cycleTimer = 0, pinned = false;
function cycleTheme(name) {
  // Swap in place; the wall keeps panning underneath.
  window.setWallTheme(name);
  const dots = document.querySelector('#theme-dots');
  markTheme(dots);
  openDots(dots.classList.contains('open'));
}
// Closed, the theme list shows only the current theme; pressing it opens the list.
function openDots(open) {
  const dots = document.querySelector('#theme-dots');
  dots.classList.toggle('open', open);
  for (const button of dots.querySelectorAll('button')) {
    if (button.getAttribute('aria-pressed') === 'true') button.setAttribute('aria-expanded', open);
    else button.removeAttribute('aria-expanded');
  }
}
// The current theme's name fills with a bar until the next theme comes round.
function cycleBar(button, ms) {
  const dots = document.querySelector('#theme-dots');
  dots.getAnimations({subtree:true}).filter(a => a.effect.pseudoElement === '::after').forEach(a => a.cancel());
  if (ms) button?.animate({transform:['scaleX(0)','scaleX(1)']},{duration:ms,pseudoElement:'::after'});
}
function scheduleCycle() {
  clearTimeout(cycleTimer);
  if (reducedMotion.matches || pinned) return;   // the still version keeps one theme
  cycleBar(document.querySelector('#theme-dots [aria-pressed=true]'),CYCLE_MS);
  cycleTimer = setTimeout(() => {
    if (!document.hidden && !windowOpen() && !reducedMotion.matches && !document.querySelector('#theme-dots.open')) {
      const order = window.THEME_ORDER;
      cycleTheme(order[(order.indexOf(window.wallThemeName) + 1) % order.length]);
    }
    scheduleCycle();
  }, CYCLE_MS);
}
// The theme dropdown on the landing page and on the sample wall.
function themeDots(onPick) {
  const dots = document.querySelector('#theme-dots');
  themeButtons(dots, name => {
    if (!dots.classList.contains('open')) { openDots(true); return; }
    cycleTheme(name); onPick(name); openDots(false);
  });
  openDots(false);
  document.addEventListener('pointerdown', ({target}) => { if (!dots.contains(target)) openDots(false); });
  dots.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !dots.classList.contains('open')) return;
    openDots(false); dots.querySelector('[aria-pressed=true]').focus();
  });
}
if (landing) {
  // Picking a theme stops the cycle so the visitor can look at it. It is saved,
  // so a wall built from here opens in it.
  themeDots(name => {
    pinned = true; clearTimeout(cycleTimer);
    document.querySelector('#theme-dots').classList.add('pinned'); cycleBar();
    try { localStorage.setItem(THEME_KEY, name); } catch {}
  });
  document.querySelector('#hero-cta').addEventListener('click', event => openMake(event.currentTarget));
  const ownLink = document.querySelector('#hero-own');
  if (ownLink) ownLink.hidden = !readSaved();
  // After a window closes, the next theme waits a full interval.
  for (const dialog of windows) dialog.addEventListener('close', scheduleCycle);
  reducedMotion.addEventListener('change', scheduleCycle);
}

// ---------- Covers: each theme settles an arriving picture in its own way ----------
// A picture that comes after its placeholder has started moving (the .3s delay
// in themes.css) plays the theme's arrival over the placeholder. One that comes
// sooner (from the cache) or off screen just appears, and so does every picture
// on the WebGL sheet, which hides these covers and draws its own (sheet.js).
function arrive(cell, image) {
  const m = !reducedMotion.matches && !cell.classList.contains('off') && performance.now() - cell.since > 300 && !window.wallSheet?.on() && arrivalMotion(cell);
  if (!m) { cell.classList.remove('loading'); return; }
  cell.classList.add('arriving');
  image.animate(m.keyframes,{duration:m.duration,easing:m.easing}).finished.finally(() => cell.classList.remove('loading','arriving'));
}
// Comic: the part of a cover the pencil has shaded, above a zigzag across the diagonal x + y = s (in %).
function scribble(s) {
  const points = Array.from({length: 13}, (_,i) => {
    const t = i / 12, zig = i % 2 ? 5 : -5;
    return (s + 10 - (s + 20) * t + zig) + '% ' + (-10 + (s + 20) * t + zig) + '%';
  });
  return 'polygon(-10% -10%,' + points + ')';
}
// Pixel: big pixels resolve in four held frames (the mosaic filters in lettering.js), for covers and windows.
const MOSAIC = [...[24,12,6,3].map(n => ({filter:'url(#mosaic-' + n + ')',easing:'steps(1)'})),{filter:'none'}];
let smallCookie = '';   // Material's turning shape at the size of the placeholder (themes.css)
function arrivalMotion(cell) {
  switch (window.wallThemeName) {
    case 'comic': {
      // Scribbled in: the pencil shades the panel corner to corner in held frames, then it is inked.
      const pencil = 'grayscale(1) contrast(.6) brightness(1.3)';
      return {keyframes:[...[45,105,165,260].map(s => ({clipPath:scribble(s),filter:pencil,easing:'steps(1)'})),{clipPath:scribble(260),filter:'none'}],duration:680};
    }
    case 'neon': {
      // The picture flickers on like a tube catching: one soft dip, never a full flash.
      const flick = (b, offset) => ({filter:'saturate(1.15) brightness(' + b + ')',offset,easing:'steps(1)'});
      return {keyframes:[flick(.15,0),flick(.85,.2),flick(.45,.32),flick(1,.55)],duration:700};
    }
    case 'riso':
      // Printed: the ink takes, its orange and blue plates sliding into register.
      return {keyframes:[{opacity:0,boxShadow:'9px 7px 0 #ff5e3a,-7px -6px 0 #2b4bffb3',offset:0},{opacity:1,offset:.3}],duration:640,easing:'cubic-bezier(.2,.7,.2,1)'};
    case 'glass':
      // The frost clears: the picture comes into focus out of a bright blur.
      return {keyframes:[{filter:'blur(10px) saturate(1.6)',opacity:0,transform:'scale(1.1)',offset:0},{opacity:1,offset:.35}],duration:680,easing:'cubic-bezier(.3,.7,.3,1)'};
    case 'material':
      // The picture grows out of the turning shape (themes.css) and morphs into its card.
      smallCookie ||= getComputedStyle(cell).getPropertyValue('--cookie').replace(/[\d.]+%/g, v => 50 + (parseFloat(v) - 50) * .4 + '%');
      return {keyframes:[{clipPath:smallCookie,offset:0}],duration:560,easing:'cubic-bezier(.05,.7,.1,1)'};
    case 'gallery':
      // The dust sheet lifts: the picture shows from the bottom of its mat up.
      return {keyframes:[{clipPath:'inset(100% -4px -4px)'},{clipPath:'inset(-4px)'}],duration:900,easing:'cubic-bezier(.45,0,.2,1)'};
    case 'pixel':
      return {keyframes:MOSAIC,duration:400};
    case 'vinyl':
      // The sleeve slides down into its bag.
      return {keyframes:[{translate:'0 -24%',opacity:0,offset:0},{opacity:1,offset:.25}],duration:560,easing:'cubic-bezier(.2,.7,.2,1)'};
    default:
      return {keyframes:[{opacity:0,offset:0}],duration:260,easing:'ease-out'};   // ends at the theme's own opacity
  }
}

// ---------- Windows: each theme opens and closes them in its own way ----------
// from: the rect the window grows out of, or none for the middle of the screen.
function windowMotion(dialog, from) {
  const to = dialog.getBoundingClientRect();
  const x = from ? from.x + from.width / 2 - to.x - to.width / 2 : 0;
  const y = from ? from.y + from.height / 2 - to.y - to.height / 2 : 0;
  const zoom = {transform:'translate(' + x + 'px,' + y + 'px) scale(.18)',opacity:.25};
  switch (window.wallThemeName) {
    case 'comic': {
      // Stop motion: three held frames, each a third closer to the middle.
      const still = (k, scale, turn) => ({transform:'translate(' + x * k + 'px,' + y * k + 'px) scale(' + scale + ') rotate(' + turn + 'deg)',easing:'steps(1)'});
      return {keyframes:[still(2 / 3,.86,-4),still(1 / 3,1.03,1.5),{transform:'none',offset:2 / 3},{transform:'none'}],duration:375};
    }
    case 'neon':
      // No zoom: the window flickers on like a tube, then its glow warms up.
      return {keyframes:[{opacity:0,boxShadow:'none'},{opacity:.85,offset:.16},{opacity:.35,offset:.3},{opacity:1,boxShadow:'none',offset:.55},{opacity:1,boxShadow:getComputedStyle(dialog).boxShadow}],duration:440,
        close:{keyframes:[{opacity:1},{opacity:.4,offset:.25},{opacity:.9,offset:.45},{opacity:0}],duration:180}};
    case 'riso':
      // Pasted down, then the orange plate slides out of register.
      return {keyframes:[{transform:'translateY(14px) rotate(-1.5deg)',boxShadow:'none',easing:'ease-out'},{transform:'none',boxShadow:'none',offset:.57},{transform:'none',boxShadow:getComputedStyle(dialog).boxShadow}],duration:460};
    case 'glass': {
      // The window leaves the cover as a round drop, stretches as it travels, lands with a squash and settles.
      const r = from || {width:to.width * .1,height:to.width * .1}, sx = r.width / to.width, sy = r.height / to.height;
      const at = (offset, k, scaleX, scaleY, easing, more) => ({offset,transform:'translate(' + x * k + 'px,' + y * k + 'px) scale(' + scaleX + ',' + scaleY + ')',easing,...more});
      return {keyframes:[at(0,1,sx,sy,'cubic-bezier(.4,0,.6,1)',{borderRadius:'50%'}),at(.32,.45,.42,.62,'cubic-bezier(.3,0,.4,1)',{borderRadius:'42%'}),
        at(.6,0,1.04,.96,'ease-in-out',{borderRadius:'24px'}),at(.78,0,.99,1.01,'ease-in-out'),{transform:'none'}],duration:720,
        content:{keyframes:{opacity:[0,1],translate:['0 10px','0 0']},delay:300,duration:380,easing:'cubic-bezier(.3,1.25,.5,1)'},
        close:{keyframes:[{transform:'none',easing:'ease-in'},at(.55,.5,.5,.7,'ease-in',{borderRadius:'44%',opacity:1}),at(1,1,sx,sy,'linear',{borderRadius:'50%',opacity:0})],duration:380,content:{opacity:[1,0]}}};
    }
    case 'material': {
      // Container transform: the window opens out of the cover's rectangle.
      const r = from || {x:to.x + to.width * .4,y:to.y + to.height * .4,width:to.width * .2,height:to.height * .2};
      const side = (value, size) => clamp(value,0,size) + 'px';
      const inset = 'inset(' + [side(r.y - to.y,to.height),side(to.right - r.x - r.width,to.width),side(to.bottom - r.y - r.height,to.height),side(r.x - to.x,to.width)].join(' ') + ' round 16px)';
      return {keyframes:[{clipPath:inset},{clipPath:'inset(0 round 28px)'}],duration:450,easing:'cubic-bezier(.05,.7,.1,1)',
        content:{keyframes:{opacity:[0,1]},delay:100,duration:200}};
    }
    case 'terminal':
      // Drawn top to bottom, the rows printed one by one; it closes like a CRT switching off.
      return {keyframes:[{clipPath:'inset(0 0 100% 0)'},{clipPath:'inset(0)'}],duration:220,easing:'steps(10)',rows:dialog.querySelectorAll('#liked-tracks li,.make-steps li'),
        close:{keyframes:[{transform:'none',filter:'none'},{transform:'scale(1,.01)',filter:'brightness(3)',offset:.6},{transform:'scale(0,.01)',filter:'brightness(3)'}],duration:200}};
    case 'gallery':
      // Hung on the wall: it lowers into place from just above and settles on its wire.
      return {keyframes:[{transform:'translateY(-28px) rotate(-1.2deg)',opacity:0},{transform:'translateY(3px) rotate(.35deg)',opacity:1,offset:.62},{transform:'none',opacity:1}],duration:640,easing:'cubic-bezier(.3,.6,.35,1)'};
    case 'pixel':
      return {keyframes:MOSAIC,duration:320};   // like a 16-bit mosaic fade
    case 'vinyl': {
      // A gatefold sleeve: the window swings open on its left spine, then lies flat.
      const fold = (turn, opacity, offset) => ({transformOrigin:'0 50%',transform:'perspective(1600px) rotateY(' + turn + 'deg)',opacity,offset});
      return {keyframes:[fold(70,0,0),fold(18,1,.45),fold(0,1,1)],duration:560,easing:'cubic-bezier(.25,.7,.3,1)'};
    }
    default:
      return {keyframes:[zoom,{transform:'none',opacity:1}],duration:320,easing:'cubic-bezier(.18,.78,.18,1)'};
  }
}
function openWindow(dialog, from) {
  dialog.closing = null;
  dialog.motions?.forEach(a => a.cancel());
  dialog.showModal();
  dialog.origin = from;
  if (reducedMotion.matches) return;
  const m = windowMotion(dialog,from);
  dialog.motions = [dialog.animate(m.keyframes,{duration:m.duration,easing:m.easing}),dialog.animate({opacity:[0,1]},{duration:250,pseudoElement:'::backdrop'})];
  if (m.content) for (const part of dialog.children) if (!part.matches('button,canvas')) part.animate(m.content.keyframes,{...m.content,fill:'backwards'});
  [...m.rows || []].slice(0,24).forEach((row,i) => row.animate({opacity:[0,1]},{delay:m.duration + i * 35,duration:1,fill:'backwards'}));
}
// The opening motion played backwards and faster, unless the theme has its own.
async function closeWindow(dialog) {
  if (!dialog.open || dialog.closing) return;
  if (reducedMotion.matches) { dialog.close(); return; }
  const m = windowMotion(dialog,dialog.origin);
  const close = m.close || {keyframes:m.keyframes,duration:m.duration * .6,easing:m.easing,direction:'reverse'};
  const token = dialog.closing = {};
  dialog.motions?.forEach(a => a.cancel());
  dialog.motions = [dialog.animate(close.keyframes,{duration:close.duration,easing:close.easing,direction:close.direction,fill:'forwards'}),
    dialog.animate({opacity:[1,0]},{duration:close.duration,pseudoElement:'::backdrop',fill:'forwards'}),
    ...close.content ? [...dialog.children].map(part => part.animate(close.content,{duration:close.duration * .4,fill:'forwards'})) : []];
  await Promise.all(dialog.motions.map(a => a.finished)).catch(() => {});
  if (dialog.closing !== token) return;
  dialog.closing = null;
  dialog.close();
  dialog.motions.forEach(a => a.cancel());
}

// Material: a ripple spreads from where a button is pressed.
const RIPPLE_HOSTS = '#wall-switch button,#hero-cta,#get-csv,#make-own,#album-link,#reset-settings,#save-wall,#copy-link,#copy-edit,#share-story,#wallpaper,#copy-story,#sign-in,#new-wall,#reset-edit,[data-theme-pick],#matches button,#liked-tracks a';
document.addEventListener('pointerdown', event => {
  const host = window.wallThemeName === 'material' && !reducedMotion.matches && event.target.closest?.(RIPPLE_HOSTS);
  if (!host) return;
  const box = host.getBoundingClientRect(), size = 2 * Math.hypot(box.width,box.height);
  const ripple = document.createElement('span');
  ripple.className = 'ripple';
  Object.assign(ripple.style,{width:size + 'px',height:size + 'px',left:event.clientX - box.left - size / 2 + 'px',top:event.clientY - box.top - size / 2 + 'px'});
  host.append(ripple);
  ripple.animate({scale:[0,1],opacity:[.12,0]},{duration:450,easing:'cubic-bezier(.2,0,0,1)'}).finished.then(() => ripple.remove());
});

// ---------- Material You: the Material theme takes its palette from a cover ----------
// On a wall that is the cover the pointer rests on. With no pointer (a phone, the keyboard, the wheel) it is the
// cover in the middle once the wall stops, and on the landing page the one in the middle every 4 s. Opening an
// album takes its cover at once. themes.css builds the colours from the seed on the .tint parts.
let seed = null, tintSrc = '', tintTimer = 0, tintX = NaN, tintY = NaN;
const seeds = new Map();
// The most colourful hue in some pixels (RGBA bytes): a direction in OKLab, .35 to 1.15 long by how vivid it is.
// Too little colour gives a pale blue, so a grey or black cover makes a quiet page.
function seedFrom(data) {
  const bins = Array.from({length:36},() => ({pixels:0,weight:0,a:0,b:0}));
  for (let i = 0; i < data.length; i += 4) {
    const red = linear(data[i]), green = linear(data[i + 1]), blue = linear(data[i + 2]);
    const l = Math.cbrt(.4122214708 * red + .5363325363 * green + .0514459929 * blue);
    const m = Math.cbrt(.2119034982 * red + .6806995451 * green + .1073969566 * blue);
    const s = Math.cbrt(.0883024619 * red + .2817188376 * green + .6299787005 * blue);
    const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, b = .0259040371 * l + .7827717662 * m - .808675766 * s;
    const weight = a * a + b * b;
    if (.2104542553 * l + .793617785 * m - .0040720468 * s < .25 || weight < .0004) continue;   // near black or grey
    const bin = bins[Math.floor((Math.atan2(b,a) / Math.PI + 1) * 18) % 36];
    bin.pixels++; bin.weight += weight; bin.a += a * weight; bin.b += b * weight;
  }
  const near = (k, key) => bins.at(k - 1)[key] + bins[k][key] + bins[(k + 1) % 36][key];
  let best = 0;
  for (let k = 1; k < 36; k++) if (near(k,'weight') > near(best,'weight')) best = k;
  if (near(best,'pixels') < data.length / 4 * .02) return [-.035,-.248];
  const a = near(best,'a') / near(best,'weight'), b = near(best,'b') / near(best,'weight'), chroma = Math.hypot(a,b);
  const length = clamp(chroma / .12,.35,1.15) / chroma;
  return [a * length,b * length];
}
// Resolves to the seed of a picture, or null when it can't be read. Only Spotify's image server is known to let a page read its pixels.
async function seedOf(src) {
  if (seeds.has(src)) return seeds.get(src);
  if (!src.startsWith('https://i.scdn.co/')) return null;
  const image = new Image();
  image.crossOrigin = 'anonymous'; image.src = src;
  try { await image.decode(); } catch { return null; }
  const pen = Object.assign(document.createElement('canvas'),{width:24,height:24}).getContext('2d',{willReadFrequently:true});
  pen.drawImage(image,0,0,24,24);
  seeds.set(src,seedFrom(pen.getImageData(0,0,24,24).data));
  return seeds.get(src);
}
function wear(part) {
  if (seed && part) ['--seed-a','--seed-b'].forEach((name,i) => part.style.setProperty(name,seed[i].toFixed(3)));
}
async function tintFrom(item) {
  if (window.wallThemeName !== 'material' || !item?.cover_url) return;
  tintX = cameraX; tintY = cameraY;
  const src = picture(item.cover_url,false);
  if (src === tintSrc) return;
  tintSrc = src;
  const found = await seedOf(src);
  if (src !== tintSrc) return;   // a newer cover, or another theme
  if (!found) { tintSrc = ''; return; }
  seed = found;
  const parts = document.querySelectorAll('.tint'), now = getComputedStyle(parts[0]);
  const from = {'--seed-a':now.getPropertyValue('--seed-a'),'--seed-b':now.getPropertyValue('--seed-b'),offset:0};
  parts.forEach(wear);
  wear(cells[hoverIndex]);
  // 30 steps a second. Repainting the ground on every frame took a slow sweep from 160 fps to 143.
  if (!reducedMotion.matches) for (const part of parts) if (part.checkVisibility()) part.animate([from],{duration:800,easing:'steps(24)'});
}
function tintSoon(ms = 250) {
  clearTimeout(tintTimer);
  if (window.wallThemeName === 'material') tintTimer = setTimeout(tintFromWall,ms);
}
function tintFromWall() {
  if (landing && !reducedMotion.matches) tintSoon(4000);
  if (windowOpen()) return;
  // Still under a finger, or panning too fast to rest on a cover: look again shortly.
  if (drag || Math.hypot(targetX - cameraX,targetY - cameraY) > 8) { tintSoon(); return; }
  if (pointer && !landing) { tintFrom(items[cellItems[hoverIndex]]); return; }
  if (Math.hypot(cameraX - tintX,cameraY - tintY) < tile / 2) return;   // the wall hasn't moved on since
  const at = cellAt((cameraX + viewWidth / 2) / pitch,(cameraY + viewHeight / 2) / pitch);
  tintFrom(items[cellItems[wrap(at.row,rows) * columns + wrap(at.col,columns)]]);
}
// Another theme drops the palette, so Material starts from its own blue next time.
document.addEventListener('themechange',() => {
  if (window.wallThemeName === 'material') return;
  clearTimeout(tintTimer);
  seed = null; tintSrc = '';
  for (const part of document.querySelectorAll('.tint,.cover[style*="--seed"]')) for (const name of ['--seed-a','--seed-b']) part.style.removeProperty(name);
});

// ---------- Start ----------
if (landing) {
  window.setWallTheme('chrome');
  useWall(null);
  layout();
  // The headline and buttons show from the first paint. The wall fades in behind them once most
  // covers on screen have loaded (3 s at most), and the cycle starts. Then the other themes'
  // fonts load, out of the covers' way, so later switches don't swap fonts on screen.
  const begun = performance.now();
  const loaded = () => {
    if (window.wallSheet?.on()) return window.wallSheet.loaded();
    const covers = wall.querySelectorAll('.cover:not(.off)');
    return covers.length && wall.querySelectorAll('.cover:not(.off,.loading)').length / covers.length;
  };
  (function wait() {
    if (loaded() < .8 && performance.now() - begun < 3000) { setTimeout(wait, 100); return; }
    delete document.body.dataset.waking;
    if (!reducedMotion.matches) for (const part of document.querySelectorAll('#viewport,#theme-dots,#wall-switch')) part.animate({opacity:[0,1]},{duration:700,easing:'ease-out'});
    scheduleCycle();
    for (const face of document.fonts) if (face.unicodeRange.includes('U+0000-00FF')) face.load().catch(() => {});
  })();
  // "Make your own wall" pressed before this script loaded (index.html) comes here, and so does the link out of an app's browser (?make).
  if (location.hash === '#make' || /^\?make\b/.test(location.search)) {
    history.replaceState(null, '', location.pathname);
    openMake(document.querySelector('#hero-cta'));
  }
} else if (guest) {
  // The shared wall arrives after the page. Until then the page shows the loading ring, as the landing page does.
  document.body.dataset.waking = '';
  const missing = () => {
    delete document.body.dataset.waking;
    viewport.style.display = dock.style.display = 'none';
    toast.classList.add('missing');
    showToast("This wall isn't here. The link may be wrong, or the wall was deleted.");
    clearTimeout(showToast.timer);   // it stays
  };
  const read = key => fetch('/api/walls/' + encodeURIComponent(guest), key ? {headers: {authorization: 'Bearer ' + key}} : {});
  const heldKey = linkKey || editKeys[guest];
  let notice = '', keyFits = !!heldKey;
  const answer = read(heldKey).then(response => {
    if (response.status !== 403) return response;
    keyFits = false;
    if (linkKey) notice = "This edit link doesn't fit this wall, so it opened look-only.";
    return read();
  });
  Promise.all([answer, myWalls]).then(async ([response, walls]) => {
    const shared = response.ok ? await response.json() : null;
    if (!shared?.albums?.length) return missing();
    if (keyFits || walls.some(item => item.id === guest)) {
      // This browser may edit the wall, so it becomes the current wall. The current one must not lose anything first:
      // a wall never saved to a link stays, and this one opens look-only. A saved one's changes go to its link.
      const current = readSaved();
      if (current && !current.id) notice = "This browser has a wall that isn't saved to a link. Save it, then open this link again.";
      else if (await keepCurrent()) notice = "Your other wall's changes couldn't be saved, so this wall opened look-only. Try again in a minute.";
      else {
        const {settings: ownerSettings, ...wall} = shared, ownSettings = ownerSettings?.constructor === Object ? ownerSettings : {}, copy = {...wall, id: guest};
        if (keyFits) editKeys[guest] = heldKey;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));   // first, since it is the write most likely to fail
          localStorage.setItem('thewall:keys', JSON.stringify(editKeys));
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(ownSettings));
          markSynced(wallText(copy, ownSettings));
          return location.reload();
        } catch { notice = "This browser can't keep the wall, so it opened look-only."; }
      }
    }
    // The owner's theme, theme edits and settings.
    settings = shared.settings?.constructor === Object ? shared.settings : {};
    if (settings.first === 'artists') mode = 'artists';
    for (const name of window.THEME_ORDER) setEdit(name, shared.edits?.[name]);
    window.applyEdit(edits[shared.theme]);
    window.setWallTheme(shared.theme);
    if (shared.name) document.title = shared.name + ' · TheWall';
    showCollection(shared);
    layout();
    delete document.body.dataset.waking;
    if (notice) showToast(notice);
  }).catch(missing);
} else if (sample) {
  // Only the dock, the landing page's theme dropdown in the same corner, and Home in the other.
  window.setWallTheme(new URLSearchParams(location.search).get('sample'));
  const dots = document.createElement('nav'), home = document.querySelector('#home');
  dots.id = 'theme-dots'; dots.className = 'tint'; dots.setAttribute('aria-label', 'Themes');
  home.before(dots);
  home.textContent = 'Home';
  themeDots(name => history.replaceState(null, '', '?sample=' + name));
  // Colours and fonts are for a wall of your own, so the palette button leads to making one.
  const palette = document.querySelector('#theme-button');
  palette.title = 'Edit colours and fonts';
  palette.removeAttribute('aria-expanded');
  for (const [name, value] of [['aria-label', palette.title], ['aria-haspopup', 'dialog'], ['aria-controls', 'make-dialog']]) palette.setAttribute(name, value);
  palette.addEventListener('click', () => openMake(palette));
  makeDialog.querySelector('.make-lede').prepend(Object.assign(document.createElement('span'), {textContent: 'Make your own wall to change its colours and fonts.'}), ' ');
  useWall(null);
  layout();
} else {
  const saved = readSaved();
  if (settings.first === 'artists') mode = 'artists';
  window.setWallTheme(saved?.theme || savedTheme());
  markTheme(themePanel);
  useWall(saved);
  layout();
  // Another tab imported or deleted a wall: show that one instead of saving over it.
  addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY) return;
    const stored = readSaved();
    if (stored?.savedAt !== ownWall?.savedAt) useWall(stored);
  });
  if (saved && location.hash === '#new') {
    history.replaceState(null, '', location.pathname);
    showBuilt(saved);
  }
}
