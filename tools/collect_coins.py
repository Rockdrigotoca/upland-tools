#!/usr/bin/env python3
"""Who in Nomentano has a Rome Nomentano Coin? Data for Rockdrigo's Nomentano Coins page (coins/).

1. Reads the owner of every Nomentano property (data/structures/hoods.json).
2. Reads each owner's outdoor decor and keeps only the coins.
3. Reads the showroom that sells them, to see who has a reservation waiting.
4. Writes data/coins/nomentano.json, and data/coins/map.json with every lot's outline and buildings for the page's map.

All public data, about 1,900 requests. Anything that can't be read keeps its value from the last run.
"""
import argparse
import concurrent.futures as cf
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collect_map import key, note_footprints, outline              # noqa: E402
from collect_prices import DATA, HEADERS, iso, load, log, save   # noqa: E402
from collect_structures import Pacer                             # noqa: E402

API = 'https://api.prod.upland.me'
COIN = 'Rome Nomentano Coin'
SHOP = 8299          # Rockdrigo's outdoor decor showroom in Nomentano
OUT = os.path.join(DATA, 'coins', 'nomentano.json')
MAP = os.path.join(DATA, 'coins', 'map.json')


def fetch(path, pacer, body=None, attempts=5):
    """JSON from Upland (compressed: some players' decor lists are over 20 MB), or None if it can't be read."""
    headers = dict(HEADERS, **{'Accept-Encoding': 'gzip'})
    if body is not None:
        headers['Content-Type'] = 'application/json'
    for attempt in range(attempts):
        pacer.wait()
        try:
            with urllib.request.urlopen(urllib.request.Request(API + path, body, headers), timeout=120) as r:
                raw = r.read()
                if r.headers.get('Content-Encoding') == 'gzip':
                    raw = gzip.decompress(raw)
                return json.loads(raw)
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return None
            time.sleep(30 if e.code == 429 else 5 * (attempt + 1))
        except Exception as e:
            log(f'  retry {attempt + 1} for {path[-40:]}: {e}')
            time.sleep(5 * (attempt + 1))
    return None


def coins_of(decor):
    """[[nft id, serial, property id or None, listed for sale], ...] and the (issued, cap) seen on those coins."""
    coins, stat = [], None
    for x in decor:
        m = x.get('metadata') or {}
        if m.get('displayName') != COIN:
            continue
        stat = (x['stat']['issuedSupply'], x['stat']['maxSupply'])
        listed = (x.get('activeNftLock') or {}).get('reason') == 'nft_shop'
        coins.append([x['dgoodId'], x['serialNumber'], str((m.get('property') or {}).get('id') or '') or None, listed])
    return sorted(coins, key=lambda c: c[1]), stat


def build(props, coins, listings, supply, old):
    """props: {id: [owner, address]}, coins: {user: list}, listings: the showroom's items."""
    now = iso_now()
    players = {}
    for pid, (owner, address) in props.items():
        if owner:
            players.setdefault(owner, {'props': [], 'coins': []})['props'].append([pid, address])
    for user, p in players.items():
        p['props'].sort(key=lambda x: x[1] or '')
        p['coins'] = coins.get(user, [])
    before = old.get('reserved', {})
    reserved = {}
    for item in listings:
        who = (item.get('reservation') or {}).get('username')
        if who and item.get('tokenDisplayName') == COIN:
            r = reserved.setdefault(who, {'n': 0, 'since': before.get(who, {}).get('since') or item.get('listingApprovedAt', now)[:19]})
            r['n'] += 1
    return {'hood': 'nomentano', 'coin': COIN, 'shop': SHOP, 'updatedAt': now, 'supply': supply,
            'properties': len(props), 'players': players, 'reserved': reserved}


def map_row(record):
    """[property id, outline, [[lat, lng, turn, scale, structure key, 1 if built], ...]]"""
    buildings = [[round(b.get('lat') or 0, 7), round(b.get('lng') or 0, 7), round((b.get('rotate') or [0, 0, 0])[1], 4), b.get('scale') or 1,
                  key(b['buildingName']), 1 if b.get('constructionStatus') == 'completed' else 0]
                 for b in record.get('buildings') or [] if b.get('buildingName')]
    return [str(record['prop_id']), outline(record), buildings]


def save_map(records, ids):
    """records: {id: Upland record or None}. A lot that could not be read keeps its old outline."""
    old = load(MAP, {})
    before = {r[0]: r for r in old.get('rows', [])}
    prints = load(os.path.join(DATA, 'structures', 'footprints.json'), {}).get('structures', {})
    rows = []
    for pid in ids:
        r = records.get(pid)
        if r:
            note_footprints(r, prints)
            rows.append(map_row(r))
        elif pid in before:
            rows.append(before[pid])
    used = {b[4] for r in rows for b in r[2]}
    os.makedirs(os.path.dirname(MAP), exist_ok=True)
    save(MAP, {'footprints': {k: prints[k]['poly'] for k in sorted(used) if k in prints}, 'rows': rows})


def iso_now():
    from datetime import datetime, timezone
    return iso(datetime.now(timezone.utc)) + 'Z'


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--rate', type=float, default=2.0, help='requests per second, all workers together')
    ap.add_argument('--workers', type=int, default=3)
    args = ap.parse_args()
    pacer = Pacer(1 / args.rate)

    old = load(OUT, {})
    old_owner = {pid: [u, a] for u, p in old.get('players', {}).items() for pid, a in p['props']}
    ids = load(os.path.join(DATA, 'structures', 'hoods.json'), {})['hoods']['nomentano']['ids']

    records = {}

    def read_property(pid):
        r = records[pid] = fetch(f'/api/properties/{pid}', pacer)
        return [r.get('owner_username'), r.get('full_address')] if r else old_owner.get(pid, [None, None])

    with cf.ThreadPoolExecutor(args.workers) as ex:
        props = dict(zip(ids, ex.map(read_property, ids)))
    owners = sorted({o for o, _ in props.values() if o})
    log(f'{len(props)} properties, {len(owners)} owners')
    save_map(records, ids)
    if len(owners) < 50:
        raise SystemExit('Too few owners read; keeping the old file')

    coins, supply, failed = {}, old.get('supply', {'issued': 0, 'max': 0}), 0
    for i, user in enumerate(owners):
        decor = fetch(f'/nft/assets/v2/outdoor-decors/{urllib.parse.quote(user)}', pacer)
        if decor is None:
            failed += 1
            coins[user] = old.get('players', {}).get(user, {}).get('coins', [])
        else:
            coins[user], stat = coins_of(decor)
            if stat:
                supply = {'issued': stat[0], 'max': stat[1]}
        if i % 50 == 0:
            log(f'  decor {i} of {len(owners)}')

    listings = fetch(f'/metaventures/secondary-shop/{SHOP}/items', pacer, body=b'{"limit": 100}')   # without a limit Upland returns only 30
    out = build(props, coins, listings or [], supply, old)
    if listings is None:
        out['reserved'] = old.get('reserved', {})
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    save(OUT, out)
    log(f'done: {len(out["players"])} players, {sum(len(c) for c in coins.values())} coins held, {failed} decor lists kept from before')


if __name__ == '__main__':
    main()
