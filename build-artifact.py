#!/usr/bin/env python3
"""Build brolly-artifact.html: the single-file version for publishing as a Claude artifact.

Run:  python3 build-artifact.py

What it does:
  1. Fetches a fresh snapshot of the three data.gov.sg feeds (artifact sandboxes block live calls).
  2. Stitches index.html body + styles.css + app.js into one file, with the snapshot injected as
     window.BROLLY_SNAPSHOT (app.js already knows how to use it and labels it as a demo).
  3. Drops what artifacts cannot run: the service worker and the location button.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

# Aiyo, build script also must I write. Python some more. I only know how to carry umbrella leh, cannot lah!
# But okay okay, I try. If it spoil, don't scold me ah.

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = 'https://api-open.data.gov.sg/v2/real-time/api'


def fetch(name):
    """Get one feed. data.gov.sg rate-limit anonymous callers (code 24, wait 10 sec), so retry. Stingy sia."""
    for attempt in range(4):
        req = urllib.request.Request(f'{BASE}/{name}', headers={'User-Agent': 'brolly-sg-build'})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                body = json.load(r)
        except urllib.error.HTTPError as e:  # 429 comes with a JSON body too
            try:
                body = json.load(e)
            except Exception:
                body = {}
        except Exception as e:
            print(f'  {name}: {e}, retrying…')
            body = {}
        if body.get('code') == 0 and body.get('data'):
            # The snapshot time is the REAL fetch time, so the "demo snapshot from ..." label never lies.
            return body['data'], int(time.time() * 1000)
        print(f'  {name}: not ready (attempt {attempt + 1}), waiting 11 sec…')
        time.sleep(11)
    sys.exit(f'Cannot get {name} from data.gov.sg. Try again in a minute.')


def main():
    print('Fetching snapshot…')
    f, tf = fetch('two-hr-forecast'); time.sleep(3)
    p, tp = fetch('psi'); time.sleep(3)
    t, tt = fetch('air-temperature')

    # Keep only what app.js reads, so the artifact stays small.
    snap = {
        'two-hr-forecast': {'t': tf, 'data': {
            'area_metadata': f['area_metadata'],
            'items': [{'valid_period': f['items'][0]['valid_period'], 'forecasts': f['items'][0]['forecasts']}]}},
        'psi': {'t': tp, 'data': {
            'regionMetadata': p['regionMetadata'],
            'items': [{'readings': {k: v for k, v in p['items'][-1]['readings'].items()
                                    if k in ('psi_twenty_four_hourly', 'pm25_twenty_four_hourly')}}]}},
        'air-temperature': {'t': tt, 'data': {'stations': t['stations'], 'readings': [t['readings'][-1]]}},
    }

    def read(name):
        with open(os.path.join(HERE, name), encoding='utf-8') as fh:
            return fh.read()

    js = read('app.js')
    js, n = re.subn(r"\nif \('serviceWorker'.*\Z", "\n", js, flags=re.S)
    assert n == 1, 'service worker block not found in app.js, did someone change it?'

    body = re.search(r'<body>(.*)</body>', read('index.html'), re.S).group(1)
    body = re.sub(r'\s*<script src="app.js"></script>', '', body)
    body, n = re.subn(r'\s*<button type="button" id="geo".*?</button>', '', body, flags=re.S)
    assert n == 1, 'geo button not found in index.html'

    snap_js = json.dumps(snap, separators=(',', ':')).replace('<', '\\u003c')
    # <meta charset> first, so the emoji and degree signs survive even if someone opens the file straight from disk.
    out = f"""<meta charset="utf-8">
<title>Brolly SG</title>
<style>
{read('styles.css')}
</style>
{body}
<script>window.BROLLY_SNAPSHOT = {snap_js};</script>
<script>
{js}
</script>
"""
    path = os.path.join(HERE, 'brolly-artifact.html')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(out)
    print(f'Wrote {path} ({len(out):,} bytes)')


if __name__ == '__main__':
    main()
