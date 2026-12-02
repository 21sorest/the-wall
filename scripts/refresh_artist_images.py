"""Read profile-image metadata from each artist's public Spotify page."""
import concurrent.futures
import json
import threading
import urllib.error
import urllib.request
from urllib.parse import urlparse
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).parent
DATA = ROOT.parent / 'site/albums.js'
CACHE = ROOT / 'artist-images.json'


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'meta':
            self.values[attrs.get('property', attrs.get('name', ''))] = attrs.get('content', '')


def main():
    data = json.loads(DATA.read_text(encoding='utf-8')[len('window.ALBUM_COLLECTION='):-1])
    cache = json.loads(CACHE.read_text(encoding='utf-8')) if CACHE.exists() else {}
    limited = threading.Event()

    def fetch(artist):
        identifier = artist['id']
        if cache.get(identifier, {}).get('image_url'):
            return identifier, cache[identifier]
        if limited.is_set():
            return identifier, {'error': 'Rate limited; left for a later refresh'}
        source = 'https://open.spotify.com/artist/' + identifier
        try:
            with urllib.request.urlopen(source, timeout=25) as response:
                parser = Metadata()
                parser.feed(response.read().decode('utf-8'))
            image = parser.values.get('og:image', '')
            canonical = parser.values.get('og:url', '')
            if not canonical.rstrip('/').endswith('/artist/' + identifier):
                raise ValueError('Artist page identity did not match')
            image_url = urlparse(image)
            spotify_host = image_url.hostname == 'i.scdn.co' or (image_url.hostname or '').endswith('.spotifycdn.com')
            if image_url.scheme != 'https' or not spotify_host or not image_url.path.startswith('/image/') or '/image/ab67616d' in image_url.path:
                raise ValueError('No Spotify artist profile image available')
            return identifier, {'image_url': image, 'source_url': source, 'name': parser.values.get('og:title', artist['name'])}
        except urllib.error.HTTPError as error:
            if error.code == 429:
                limited.set()
            return identifier, {'source_url': source, 'error': str(error)}
        except Exception as error:
            return identifier, {'source_url': source, 'error': str(error)}

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(fetch, artist) for artist in data['artists']]
        for count, future in enumerate(concurrent.futures.as_completed(futures), 1):
            identifier, result = future.result()
            cache[identifier] = result
            if count % 40 == 0:
                CACHE.write_text(json.dumps(cache, indent=2, ensure_ascii=False), encoding='utf-8')
                print(f'{count}/{len(futures)} checked; {sum(bool(item.get("image_url")) for item in cache.values())} profile pictures', flush=True)
    CACHE.write_text(json.dumps(cache, indent=2, ensure_ascii=False), encoding='utf-8')
    for artist in data['artists']:
        artist['image_url'] = cache.get(artist['id'], {}).get('image_url', '')
    assert len({artist['id'] for artist in data['artists']}) == len(data['artists'])
    DATA.write_text('window.ALBUM_COLLECTION=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';', encoding='utf-8')
    count = sum(bool(artist['image_url']) for artist in data['artists'])
    print(f'Complete: {count}/{len(data["artists"])} artist pictures; {len(data["artists"]) - count} fallbacks', flush=True)


if __name__ == '__main__':
    main()
