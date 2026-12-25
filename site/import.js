'use strict';
// Turns a Spotify playlist CSV (from exportify.app, or exportify.net) into the collection shape
// app.js draws: {albums, artists}. The sample in albums.js is built with it too (README).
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

  // exportify.net, another site, writes fewer columns: no album id, no album artist and no cover, and artists joined with ";".
  // This adds them. Songs with the same album name and release date are one album, by the artists all its songs share. Its id
  // is its first song's, marked "track-", and app.js asks Spotify for the cover of that song. Artists go by name, marked "name-".
  const NET = ['Track URI', 'Track Name', 'Album Name', 'Artist Name(s)', 'Release Date'];
  function fillFromNet(column, rows) {
    const get = (row, name) => (row[column[name]] ?? '').trim(), groups = new Map();
    for (const row of rows) {
      if (!get(row, 'Track URI').startsWith('spotify:track:')) continue;   // local files and podcast episodes
      const key = get(row, 'Album Name').toLowerCase() + '|' + get(row, 'Release Date');
      groups.set(key, [...groups.get(key) || [], row]);
    }
    const added = ['Album URI', 'Album Artist Name(s)', 'Album Artist URI(s)', 'Album Release Date', 'Album Image URL'], start = Math.max(...Object.values(column)) + 1;
    for (const group of groups.values()) {
      const credits = group.map(row => get(row, 'Artist Name(s)').split(';').map(name => name.trim()).filter(Boolean));
      let names = credits[0].filter(name => credits.every(credit => credit.includes(name)));
      if (!names.length) names = ['Various Artists'];
      const values = ['track-' + lastPart(get(group[0], 'Track URI')), names.map(name => name.replaceAll(',', '\\,')).join(', '),
        names.map(name => 'name-' + encodeURIComponent(name)).join(','), get(group[0], 'Release Date'), ''];
      for (const row of group) values.forEach((value, index) => { row[start + index] = value; });
    }
    added.forEach((name, index) => { column[name] = start + index; });
  }

  function buildCollection(text) {
    const [header, ...rows] = parseCSV(text);
    if (!header) throw new Error('This file is empty.');
    const column = Object.fromEntries(header.map((name, index) => [name.trim(), index]));
    if (NET.every(name => name in column) && !('Album URI' in column)) fillFromNet(column, rows);
    const missing = REQUIRED.filter(name => !(name in column));
    if (missing.length) {
      throw new Error(missing.length === REQUIRED.length
        ? "This doesn't look like a Spotify playlist export. Export a playlist from Exportify and pick that CSV here."
        : 'This CSV is missing columns TheWall needs: ' + missing.join(', ') + '.');
    }
    const get = (row, name) => (name in column ? row[column[name]] ?? '' : '').trim();

    // Spotify sometimes lists one album under several URIs (a reissue, a single
    // released early). Albums with the same name and artist are one album here,
    // under the first URI; differently named editions stay apart.
    const albums = new Map();
    for (const row of rows) {
      const uri = get(row, 'Album URI');
      if (!uri) continue;   // local files and podcast episodes have no album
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
      album.tracks.push({name: get(row, 'Track Name'), uri: get(row, 'Track URI')});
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
      const names = splitNames(album.artist);
      splitURIs(album.artist_uris).forEach((uri, index) => {
        const id = lastPart(uri);
        if (!artists.has(id)) artists.set(id, {id, name: names[index] || names[0] || 'Unknown artist', album_ids: [], image_url: ''});
        const artist = artists.get(id);
        if (!artist.album_ids.includes(album.id)) artist.album_ids.push(album.id);
      });
      delete album.artist_uris;
    }
    return {albums: ordered, artists: [...artists.values()]};
  }

  const api = {parseCSV, buildCollection};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.TheWallImport = api;
})();
