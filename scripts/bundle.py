"""Bundle site/ into self-contained pages for hosts that take only HTML (Postplan).

Every local <script src> and <link rel=stylesheet> is inlined, the favicon is
dropped, and remote fonts stay as links. Writes output/postplan/index.html and wall.html.
Usage: python scripts/bundle.py
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE, OUT = ROOT / 'site', ROOT / 'output' / 'postplan'


def bundle(page):
    html = (SITE / page).read_text(encoding='utf-8')

    def script(m):
        code = (SITE / m.group(1)).read_text(encoding='utf-8')
        return '<script>' + code.replace('</script', '<\\/script') + '</script>'

    def style(m):
        return '<style>' + (SITE / m.group(1)).read_text(encoding='utf-8') + '</style>'

    html, scripts = re.subn(r'<script src="(?!https?:)([^"]+)"></script>', script, html)
    # Postplan only accepts https links for icons, and the favicon is a data: URI.
    html = re.sub(r'<link rel="icon"[^>]*>', '', html)
    html, styles = re.subn(r'<link rel="stylesheet" href="(?!https?:)([^"]+)">', style, html)
    assert scripts and styles, f'{page}: nothing inlined, check the tag format'
    assert not re.search(r'(src|href)="(?!https?:|data:|#|index\.html|wall\.html)[^"]+\.(js|css)"', html), f'{page}: a local file was left as a link'
    return html


OUT.mkdir(parents=True, exist_ok=True)
for page in ('index.html', 'wall.html'):
    (OUT / page).write_text(bundle(page), encoding='utf-8')
    print(page, round((OUT / page).stat().st_size / 1024), 'KB')
