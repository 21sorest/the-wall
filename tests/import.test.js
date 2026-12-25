const test = require('node:test');
const assert = require('node:assert');
const {buildCollection} = require('../site/import.js');

const header = 'Track URI,Track Name,Album URI,Album Name,Album Artist URI(s),Album Artist Name(s),Album Release Date,Album Image URL';
const row = (track, name, album) =>
  `spotify:track:${track},"${name}",spotify:album:${album},Big Album,"spotify:artist:a1,spotify:artist:a2","Tyler\\, The Creator, Kali",2020,https://i.scdn.co/image/x`;

test('merges same-name albums and splits escaped artist names', () => {
  // A BOM, CRLF line ends, a quoted newline, and one album under two URIs.
  const csv = '﻿' + [header, row('t1', 'Line one\nline two', 'b1'), row('t2', 'Two', 'b2'), ',Local file,,,,,,'].join('\r\n');
  const {albums, artists} = buildCollection(csv);
  assert.strictEqual(albums.length, 1);
  assert.strictEqual(albums[0].id, 'b1');
  assert.deepStrictEqual(albums[0].tracks, [{name: 'Line one\nline two', uri: 'spotify:track:t1'}, {name: 'Two', uri: 'spotify:track:t2'}]);
  assert.deepStrictEqual(artists.map(artist => [artist.id, artist.name]), [['a1', 'Tyler, The Creator'], ['a2', 'Kali']]);
  assert.deepStrictEqual(artists[0].album_ids, ['b1']);
});

test('names a missing column', () => {
  const csv = header.replace('Album URI,', '') + '\n' + 'spotify:track:t1,One,Big Album,a,b,2020,c';
  assert.throws(() => buildCollection(csv), {message: 'This CSV is missing columns TheWall needs: Album URI.'});
});

test('builds albums from an exportify.net file, which has no album ids or covers', () => {
  const csv = ['Track URI,ISRC,Track Name,Album Name,Artist Name(s),Release Date',
    'spotify:track:t1,X,One,"Big Album","Tyler, The Creator;Kali",2020-01-02',
    'spotify:track:t2,X,Two,"Big Album","Tyler, The Creator",2020-01-02',
    'spotify:track:t3,X,Three,"Big Album","Someone",2011',
    'spotify:track:t4,X,Four,"Film","A",2012', 'spotify:track:t5,X,Five,"Film","B",2012',
    'spotify:local:x,,Local,"","",'].join('\n');
  const {albums, artists} = buildCollection(csv);
  assert.deepStrictEqual(albums.map(a => [a.id, a.artist, a.release_date, a.cover_url, a.tracks.length]), [
    ['track-t3', 'Someone', '2011', '', 1], ['track-t1', 'Tyler\\, The Creator', '2020-01-02', '', 2], ['track-t4', 'Various Artists', '2012', '', 2]]);
  assert.deepStrictEqual(artists.map(a => [a.id, a.name]), [
    ['name-Someone', 'Someone'], ['name-Tyler%2C%20The%20Creator', 'Tyler, The Creator'], ['name-Various%20Artists', 'Various Artists']]);
});
