# TheWall

A wall of album covers built from a Spotify playlist. Move the pointer and the wall pans and bends around it. Click a cover to see the liked tracks from that album.

## Layout

- `site/` is the static site. `index.html` is the landing page and `wall.html` shows a wall. Explore on the landing page opens `wall.html?sample=<theme>` in the landing page's current theme: the sample wall with only the dock, the landing page's theme dropdown and a Home button. Its palette button opens Make your own wall, since colours and fonts can only be edited on a wall of your own. It never reads or writes the visitor's own wall, theme, settings, edits or keys. Open `site/index.html` in a browser, or serve the folder with any static server (for example `npx serve site`).
  - `albums.js` holds the sample collection (`window.ALBUM_COLLECTION`).
  - `app.js` handles the grid, camera, panning, search, the album dialog, and the "Make your own" import screen. An imported wall is saved in the browser's localStorage and replaces the sample wall until the visitor goes back to it. After an import it looks up artist photos through Spotify's oEmbed endpoint and saves them with the wall.
  - `import.js` turns an Exportify CSV into the collection shape `app.js` draws. The sample in `albums.js` is built with it too (see below).
  - `sheet.js` draws the wall as one WebGL2 mesh so all covers bend together.
  - `sheet.js` also draws the Terminal theme, where every cover looks like worn VHS tape with a light green tint and the hovered one plays clean.
  - `story.js` draws a wall for a story in the wall's theme: two 1080x1920 pictures, Wall and Corner, and a 9-second MP4 that pans across the covers. The browser encodes the video itself (WebCodecs), so nothing is uploaded, and a browser that can't encode H.264 shows only the pictures. `app.js` loads it when someone presses Share to a story in the settings panel, only on their own wall. A phone opens its share sheet, and other browsers download the picture.
  - `rings.js` draws the liquid-metal borders on the dock, search panel, and album window in the Chrome theme.
  - `lettering.js` splits the landing headline into letters for each theme's animation, draws it as liquid metal in Chrome and as glass in Liquid glass, makes Comic's line filter and doodles and jigs the doodles on a timer, turns Liquid glass's wallpaper in a canvas, and moves its drop of glass. The drop follows the pointer, or a dragging finger, and bends the covers under it with an SVG filter on its backdrop. Only Chromium runs that filter, so other browsers get a clear drop with a rim and a highlight.
  - While covers wait for their pictures, each theme fills them with its own placeholder (`themes.css`) and settles each picture in as it arrives (`arrive` in `app.js`); `sheet.js` does the same in its shader for Chrome and Terminal. A cached picture shows at once.
  - Material takes its colours from a cover, as Material You does. On a wall that is the cover the pointer rests on, or the one in the middle once the wall stops when there is no pointer. On the landing page it is the middle one, every 4 seconds. `app.js` (`tintFrom`) reads the cover's strongest hue and sets it as `--seed-a` and `--seed-b` on the parts with the class `tint`, never on `body`, because that restyles every cover. `themes.css` builds the palette from them. Colours set in the theme editor win.
  - `themes.js` lists the themes: renderer, gaps, stagger, density and hover. `setWallTheme(name)` switches.
  - On a wall, the dock's settings panel sets which views show and which opens first, cover density, spacing, row or column offset, pan acceleration and glide, and hover magnify and ripple. `app.js` keeps each setting as a change from the theme's default in localStorage, so it carries across themes.
  - On a wall, "Edit colours and fonts" in the theme picker sets the current theme's background, panel, text and accent colours and its title and text fonts, and exports or imports them as a small JSON theme file. `app.js` keeps each theme's edits in localStorage and with the visitor's wall; the script at the top of `wall.html` puts them on `body` as CSS variables before the first paint, and the block at the end of `themes.css` passes them on to each theme (`sheet.js` reads the background and accent for Chrome and Terminal).
  - `style.css` is the layout and the Chrome theme (called Mercury in the friend's version). `themes.css` holds the other nine, including Gallery, Pixel and Vinyl (LPs on a record shop pegboard). Pixel is a 16-bit game menu whose windows open through a mosaic filter from `lettering.js`.
  - Phones, computers with 4 GB of memory or 4 processor threads at most, and browsers other than Chromium get lighter effects: `app.js` sets `data-lite` on the body, and the rules at the end of `themes.css` drop the blur behind panels, Neon's picture filter and its breathing glow. `lettering.js` holds Liquid glass's wallpaper still.
  - Without WebGL2, the site shows a flat wall with per-cover hover instead of the bending sheet.
- `scripts/refresh_artist_images.py` fetches artist images for the Artists view and writes them into `site/albums.js`. `scripts/artist-images.json` caches past lookups so a rerun skips artists it already found.
- `site/link-preview.jpg` (1200x630) is the picture chat apps show for a link to the site or to a saved wall, set by the `og:` tags in both pages.
- `site/privacy.html` is the privacy page that Google's sign-in setup links to. Update it when what the server stores changes.
- `wrangler.jsonc` serves `site/` as a Cloudflare Worker at https://wall.your-wall.workers.dev. Deploy with `npx --yes wrangler@4 deploy`.
- `worker.js` runs for any request no file in `site/` matches. It saves walls to the D1 database `wall` and serves them back (`/api/walls`), and serves `wall.html` for a share link `/w/<id>`. Save is at the top of the wall page's settings panel. A share link opens the wall look-only, in its owner's theme, unless this browser may edit it: it holds the wall's edit key (`thewall:keys` in localStorage), or the signed-in owner holds the wall. Then the wall becomes this browser's current wall and opens for editing. The current wall's unsaved changes go to its own link first, and a wall never saved to a link is never replaced this way. The edit link `/w/<id>#key=<key>` gives another browser that key and the wall.
- Sign-in is optional: Better Auth (`package.json`, run `npm install` before deploying) with Google, at `/api/auth/*`, its tables in D1. The button is at the end of the wall page's settings panel. On sign-in, `/api/me` makes the account the owner of every unowned wall whose edit key this browser holds, and walls saved while signed in start out owned. An owner can replace their walls without a key. `/api/me` also lists the account's walls, which the settings panel shows with links to open them, New wall and Delete. Only the signed-in owner can delete a wall (`DELETE /api/walls/<id>`). The Google client id and secret and `BETTER_AUTH_SECRET` are Wrangler secrets on the live Worker. Local runs read dummy values from a git-ignored `.dev.vars` with those three names.
- `migrations/` holds the D1 schema. Apply a new migration with `npx --yes wrangler@4 d1 migrations apply wall --local`, then with `--remote` before deploying.
- `tests/import.test.js` checks the CSV importer and `tests/api.test.js` and `tests/auth.test.js` check the wall API and sign-in through `wrangler dev` (`tests/dev-server.js`). The sign-in tests write users and sessions straight into the local D1 and never call Google. Run `node --test` from the repo root (Node 18 or newer; the API tests fetch Wrangler through npx).

## Rebuilding the sample wall

From the repo root, build `site/albums.js` from an Exportify CSV with `import.js`, then add the artist photos:

```sh
node -e "const {buildCollection}=require('./site/import.js');const fs=require('fs');fs.writeFileSync('site/albums.js','window.ALBUM_COLLECTION='+JSON.stringify(buildCollection(fs.readFileSync(process.argv[1],'utf8')))+';')" path/to/playlist.csv
python scripts/refresh_artist_images.py
```

See `TODO.md` for planned work.
