# TheWall

A wall of album covers built from a Spotify playlist. Move the pointer and the wall pans and bends around it. Click a cover to see the liked tracks from that album.

## Layout

- `site/` is the static site. Open `site/index.html` in a browser, or serve the folder with any static server (for example `npx serve site`).
  - `albums.js` holds the collection data (`window.ALBUM_COLLECTION`).
  - `app.js` handles the grid, camera, panning, search, and the album dialog.
  - `sheet.js` draws the wall as one WebGL2 mesh so all covers bend together.
  - `rings.js` draws the liquid-metal borders on the dock, search panel, and album window.
  - `style.css` is the chrome theme (called Mercury in the friend's version). It is the only theme for now. A theme switcher is planned in `TODO.md`.
  - Without WebGL2, the site shows a flat wall with per-cover hover instead of the bending sheet.
- `scripts/extract_albums.py` turns an Exportify CSV into `albums.json` grouped by album.
- `scripts/refresh_artist_images.py` fetches artist images for the Artists view and writes them into `site/albums.js`. `scripts/artist-images.json` caches past lookups so a rerun skips artists it already found.

See `TODO.md` for planned work.
