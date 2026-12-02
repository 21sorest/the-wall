# TheWall

A wall of album covers built from a Spotify playlist. Move the pointer and the wall pans and bends around it. Click a cover to see the liked tracks from that album.

## Layout

- `site/` is the static site. Open `site/index.html` in a browser, or serve the folder with any static server (for example `npx serve site`).
  - `albums.js` holds the sample collection (`window.ALBUM_COLLECTION`).
  - `app.js` handles the grid, camera, panning, search, the album dialog, and the "Make your own" import screen. An imported wall is saved in the browser's localStorage and replaces the sample wall until the visitor goes back to it. After an import it looks up artist photos through Spotify's oEmbed endpoint and saves them with the wall.
  - `import.js` turns an Exportify CSV into the collection shape `app.js` draws. It groups tracks the same way `scripts/extract_albums.py` does.
  - `sheet.js` draws the wall as one WebGL2 mesh so all covers bend together.
  - `rings.js` draws the liquid-metal borders on the dock, search panel, and album window.
  - `style.css` is the chrome theme (called Mercury in the friend's version). It is the only theme for now. A theme switcher is planned in `TODO.md`.
  - Without WebGL2, the site shows a flat wall with per-cover hover instead of the bending sheet.
- `scripts/extract_albums.py` turns an Exportify CSV into `albums.json` grouped by album.
- `scripts/refresh_artist_images.py` fetches artist images for the Artists view and writes them into `site/albums.js`. `scripts/artist-images.json` caches past lookups so a rerun skips artists it already found.

See `TODO.md` for planned work.
