# TheWall

Your Spotify playlist as a wall of album covers you can move around in.

**[wall.your-wall.workers.dev](https://wall.your-wall.workers.dev)**

[![The landing page: "Your music, your wall." over a wall of album covers](docs/images/landing.webp)](https://wall.your-wall.workers.dev)

Move the pointer or drag and the wall pans under you. Open a cover to see which songs you liked from that album, and switch to Artists to see the same music by who made it.

## Themes

There are ten. Click one to open the sample wall in it.

<table>
  <tr>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=chrome"><img src="docs/images/chrome.webp" alt="The Chrome theme"></a><br>Chrome</td>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=comic"><img src="docs/images/comic.webp" alt="The Comic theme"></a><br>Comic</td>
  </tr>
  <tr>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=neon"><img src="docs/images/neon.webp" alt="The Neon theme"></a><br>Neon</td>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=riso"><img src="docs/images/riso.webp" alt="The Riso poster theme"></a><br>Riso poster</td>
  </tr>
  <tr>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=glass"><img src="docs/images/glass.webp" alt="The Liquid glass theme"></a><br>Liquid glass</td>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=material"><img src="docs/images/material.webp" alt="The Material theme"></a><br>Material</td>
  </tr>
  <tr>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=terminal"><img src="docs/images/terminal.webp" alt="The Terminal theme"></a><br>Terminal</td>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=gallery"><img src="docs/images/gallery.webp" alt="The Gallery theme"></a><br>Gallery</td>
  </tr>
  <tr>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=pixel"><img src="docs/images/pixel.webp" alt="The Pixel theme"></a><br>Pixel</td>
    <td align="center" width="50%"><a href="https://wall.your-wall.workers.dev/wall?sample=vinyl"><img src="docs/images/vinyl.webp" alt="The Vinyl theme"></a><br>Vinyl</td>
  </tr>
</table>

You can change a theme's colours and fonts on your own wall, and set the cover size, spacing, stagger and movement.

![An album window in the Vinyl theme, listing the liked songs from IGOR](docs/images/album.webp)

## Make your own

1. Open [the site](https://wall.your-wall.workers.dev) and press **Make your own wall**.
2. Export a playlist as a CSV with [Exportify](https://exportify.app/). "Liked" at the top of its list is your liked songs. The site links you there.
3. Drop the file on the page. Your browser builds the wall.

You don't need an account. Press Save to get a link that anyone can open, and sign in with Google if you want your walls on every device.

## Share to a story

Your wall also comes as two pictures and a 9-second video, sized for Instagram stories and drawn in your theme. Your browser makes them, so nothing is uploaded.

<p align="center">
  <img src="docs/images/story-wall.webp" width="30%" alt="Story picture: a wall of covers in the Neon theme">
  <img src="docs/images/story-corner.webp" width="30%" alt="Story picture: the corner of a room papered with covers in the Gallery theme">
  <img src="docs/images/story-video.webp" width="30%" alt="Story video: a pan across the wall in the Liquid glass theme">
</p>

## Run it

The site is plain HTML, CSS and JavaScript with no build step. To look around, serve the folder:

```sh
npx serve site
```

Saving, share links and sign-in need the Cloudflare Worker and its database:

```sh
npm install
npx wrangler@4 d1 migrations apply wall --local
npx wrangler@4 dev
```

Sign-in reads `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `BETTER_AUTH_SECRET` from a `.dev.vars` file.

Run the tests with `node --test`.

## How it's built

| Path | What it does |
|---|---|
| `site/index.html`, `site/wall.html` | The landing page and the wall page |
| `site/app.js` | The grid, panning, search, album window, settings and import |
| `site/import.js` | Turns an Exportify CSV into albums and artists |
| `site/sheet.js` | Draws the wall as one WebGL2 mesh, so the covers bend together |
| `site/rings.js`, `site/lettering.js` | Chrome's liquid metal borders and each theme's headline |
| `site/story.js` | Story pictures and the video, encoded with WebCodecs |
| `site/themes.js`, `site/themes.css`, `site/style.css` | The ten themes |
| `worker.js`, `migrations/` | Saved walls, share links and Google sign-in, on Cloudflare Workers and D1 |
| `scripts/` | Fetches artist photos for the sample wall |

The site runs smoothest in Chrome, Edge and other Chromium browsers. Phones, weaker computers, Firefox and Safari get lighter effects.

Album covers and artist photos belong to their owners and load from Spotify. This project isn't affiliated with Spotify.
