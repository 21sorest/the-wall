'use strict';
// Turns a Spotify playlist CSV (an Exportify export) into the collection shape
// app.js draws: {albums, artists}. Grouping matches scripts/extract_albums.py.
(() => {
  // RFC 4180 CSV: quoted fields may hold commas, quotes ("") and newlines.
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    return rows;
  }

  const REQUIRED = ['Track URI', 'Track Name', 'Album URI', 'Album Name', 'Album Artist Name(s)', 'Album Artist URI(s)', 'Album Image URL'];
  const lastPart = uri => uri.slice(uri.lastIndexOf(':') + 1);
  // Exportify joins several artists with ", " and escapes a comma inside a name as "\,".
  const splitNames = value => value ? value.split(/(?<!\\),\s*/).map(name => name.replaceAll('\\,', ',')) : [];
  const splitURIs = value => value ? value.split(',').map(uri => uri.trim()).filter(Boolean) : [];

  function buildCollection(text) {
    const [header, ...rows] = parseCSV(text);
    if (!header) throw new Error('This file is empty.');
    const column = Object.fromEntries(header.map((name, index) => [name.trim(), index]));
    const missing = REQUIRED.filter(name => !(name in column));
    if (missing.length) {
      throw new Error(missing.length === REQUIRED.length
        ? "This doesn't look like a Spotify playlist export. Export a playlist from Exportify and drop that CSV here."
        : 'This CSV is missing columns TheWall needs: ' + missing.join(', ') + '.');
    }
    const get = (row, name) => (name in column ? row[column[name]] ?? '' : '').trim();

    // Spotify sometimes lists one album under several URIs (a reissue, a single
    // released early). Albums with the same name and artist are one album here,
    // under the first URI; differently named editions stay apart.
    const albums = new Map();
    let skipped = 0;
    for (const row of rows) {
      const uri = get(row, 'Album URI');
      if (!uri) { skipped++; continue; }   // local files and podcast episodes have no album
      const key = get(row, 'Album Name').toLowerCase() + '|' + get(row, 'Album Artist Name(s)').toLowerCase();
      let album = albums.get(key);
      if (!album) {
        const id = lastPart(uri);
        album = {
          id, name: get(row, 'Album Name'), artist: get(row, 'Album Artist Name(s)'),
          artist_uris: get(row, 'Album Artist URI(s)'), release_date: get(row, 'Album Release Date'),
          cover_url: get(row, 'Album Image URL'), spotify_url: 'https://open.spotify.com/album/' + id, tracks: [],
        };
        albums.set(key, album);
      }
      if (!album.cover_url) album.cover_url = get(row, 'Album Image URL');
      album.tracks.push({name: get(row, 'Track Name'), uri: get(row, 'Track URI'), artists: get(row, 'Artist Name(s)')});
    }
    if (!albums.size) throw new Error('No albums found in this file. Check that it is a playlist export with tracks in it.');

    const ordered = [...albums.values()].sort((a, b) => {
      const x = a.artist.toLowerCase(), y = b.artist.toLowerCase();
      if (x !== y) return x < y ? -1 : 1;
      const p = a.name.toLowerCase(), q = b.name.toLowerCase();
      return p < q ? -1 : p > q ? 1 : 0;
    });
    const artists = new Map();
    for (const album of ordered) {
      album.playlist_entries = album.tracks.length;
      album.unique_liked_tracks = new Set(album.tracks.map(track => track.uri)).size;
      const names = splitNames(album.artist);
      splitURIs(album.artist_uris).forEach((uri, index) => {
        const id = lastPart(uri);
        if (!artists.has(id)) artists.set(id, {id, name: names[index] || names[0] || 'Unknown artist', album_ids: [], image_url: ''});
        const artist = artists.get(id);
        if (!artist.album_ids.includes(album.id)) artist.album_ids.push(album.id);
      });
      delete album.artist_uris;
    }
    return {
      albums: ordered,
      artists: [...artists.values()],
      source_tracks: rows.length,
      tracks_without_album: skipped,
    };
  }

  const api = {parseCSV, buildCollection};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.TheWallImport = api;
})();
