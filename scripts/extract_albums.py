import csv
import json
from collections import Counter, defaultdict
from pathlib import Path


def extract(source, destination):
    with source.open(encoding='utf-8-sig', newline='') as handle:
        rows = list(csv.DictReader(handle))
    albums = {}
    missing = []
    for position, row in enumerate(rows, 1):
        uri = row['Album URI']
        if not uri:
            missing.append({'position': position, 'name': row['Track Name'], 'uri': row['Track URI']})
            continue
        album = albums.setdefault(uri, {
            'id': uri.rsplit(':', 1)[-1],
            'name': row['Album Name'],
            'artist': row['Album Artist Name(s)'],
            'artist_uris': row['Album Artist URI(s)'],
            'release_date': row['Album Release Date'],
            'cover_url': row['Album Image URL'],
            'spotify_url': 'https://open.spotify.com/album/' + uri.rsplit(':', 1)[-1],
            'tracks': [],
        })
        if not album['cover_url'] and row['Album Image URL']:
            album['cover_url'] = row['Album Image URL']
        album['tracks'].append({
            'name': row['Track Name'], 'uri': row['Track URI'],
            'artists': row['Artist Name(s)'], 'added_at': row['Added At'],
        })
    ordered = sorted(albums.values(), key=lambda album: (album['artist'].casefold(), album['name'].casefold()))
    same_names = defaultdict(list)
    for album in ordered:
        album['playlist_entries'] = len(album['tracks'])
        album['unique_liked_tracks'] = len({track['uri'] for track in album['tracks']})
        same_names[(album['artist'].casefold(), album['name'].casefold())].append(album['id'])
    result = {
        'playlist': 'everything.',
        'playlist_url': 'https://open.spotify.com/playlist/6GTmr3fR7hCumSDXAPsG1J',
        'source_file': str(source),
        'source_tracks': len(rows),
        'release_count': len(ordered),
        'notes': 'Distinct Spotify releases, including singles, EPs and different editions. Release types are not supplied by the CSV. No editions have been merged.',
        'tracks_without_album': missing,
        'releases_without_cover': [album['id'] for album in ordered if not album['cover_url']],
        'same_artist_and_title_different_ids': [ids for ids in same_names.values() if len(ids) > 1],
        'albums': ordered,
    }
    assert sum(album['playlist_entries'] for album in ordered) + len(missing) == len(rows)
    assert len({album['id'] for album in ordered}) == len(ordered)
    destination.mkdir(exist_ok=True)
    target = destination / 'albums.json'
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    lines = [f"everything. | {len(ordered)} distinct Spotify releases from {len(rows)} playlist entries",
             'Includes singles, EPs and different editions; these have not been merged.', '']
    lines.extend(f"{album['artist']} - {album['name']} ({album['release_date']}) | {album['unique_liked_tracks']} unique liked tracks | {album['spotify_url']}" for album in ordered)
    (destination / 'album-list.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    saved = json.loads(target.read_text(encoding='utf-8'))
    assert saved['source_tracks'] == len(rows) and len(saved['albums']) == len(ordered)
    print(json.dumps({key: value for key, value in result.items() if key != 'albums'}, ensure_ascii=True, indent=2))


if __name__ == '__main__':
    extract(Path(r'C:\Users\desai\Downloads\everything_.csv'), Path('output'))
