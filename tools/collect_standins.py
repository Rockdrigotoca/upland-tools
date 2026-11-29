#!/usr/bin/env python3
"""Cheap places to stand: every property (houses too) within reach of a structure, with its visitor fee.

The city scan (collect_world.py) keeps only properties that carry a service structure, so a plain, cheap house next to a cafe is
never a candidate. This lists ALL properties of one city from the map (one request per neighbourhood), keeps those within
--radius metres of a property in data/troves/places/<city>.json, reads their visitor fee (teleport_price, one request each,
resumable, about five a second) and writes data/troves/standins/<city id>.json: {"props": [[id, lat, lng], ...]} for the
properties that carry no service structure of their own. Fees go into data/troves/fees.json, like the others.

    python3 collect_standins.py --city 9            # list and count
    python3 collect_standins.py --city 9 --fees     # also read the fees (resumable, --max-minutes)
    python3 collect_standins.py --city 32 --targets data/troves/standins/32-targets.json --radius 80 --fees
        big cities: only the properties without a structure within --radius metres of the listed target properties (a JSON file with {"pids": [...]})
        and only the neighbourhoods that hold a target.
"""
import argparse
import concurrent.futures as cf
import json
import math
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collect_prices import load, log, save   # noqa: E402
from collect_structures import API, Pacer, get_json   # noqa: E402
from collect_world import hoods_of_city, polygons, inside   # noqa: E402

M = 111320.0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--city', required=True)
    ap.add_argument('--radius', type=float, default=100.0)
    ap.add_argument('--targets', help='JSON file {"pids": [...]}: only list properties near these structure properties')
    ap.add_argument('--fees', action='store_true')
    ap.add_argument('--rate', type=float, default=5.0)
    ap.add_argument('--max-minutes', type=float, default=60)
    args = ap.parse_args()
    cid = int(args.city)
    deadline = time.time() + args.max_minutes * 60
    out_f = f'troves/standins/{cid}.json'
    res = load(out_f, {})
    pacer = Pacer(1.0 / args.rate)
    targets = None
    if args.targets:
        targets = {str(x) for x in json.load(open(args.targets))['pids']}
    if not res.get('props') or (targets and res.get('targets') != len(targets)):
        places = load(f'troves/places/{cid}.json', {})
        have = {p[0] for p in places['props']}
        pts = [(p[2], p[3]) for p in places['props'] if targets is None or p[0] in targets]
        cell = 100.0 / M
        grid = {}
        for la, ln in pts:
            grid.setdefault((math.floor(la / cell), math.floor(ln / (cell / max(math.cos(math.radians(la)), .2)))), []).append((la, ln))
        def near(la, ln):
            cy, cx = math.floor(la / cell), math.floor(ln / (cell / max(math.cos(math.radians(la)), .2)))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    for a, b in grid.get((cy + dy, cx + dx), []):
                        if math.hypot((a - la) * M, (b - ln) * M * math.cos(math.radians(la))) <= args.radius:
                            return True
            return False
        hoods = sorted(hoods_of_city(cid), key=lambda h: h['id'])
        seen, keep = set(), []
        pad = 0.002
        for k, h in enumerate(hoods, 1):
            ps = polygons(h)
            xs = [p[0] for rings in ps for p in rings[0]]
            ys = [p[1] for rings in ps for p in rings[0]]
            if targets is not None and not any(min(ys) - pad <= la <= max(ys) + pad and min(xs) - pad <= ln <= max(xs) + pad for la, ln in pts):
                continue
            rows = get_json(f"{API}/map?north={max(ys)}&south={min(ys)}&east={max(xs)}&west={min(xs)}", pacer) or []
            for r in rows:
                pid = str(r['prop_id'])
                if pid in seen or pid in have:
                    continue
                la, ln = float(r['centerlat']), float(r['centerlng'])
                if inside(ln, la, ps) and near(la, ln):
                    seen.add(pid)
                    keep.append([pid, round(la, 6), round(ln, 6)])
            log(f'  neighbourhood {k} of {len(hoods)} ({h["name"]}): {len(keep)} properties near a structure so far')
        res = {'city_id': cid, 'at': int(time.time()), 'radius': args.radius, 'targets': len(targets) if targets else 0, 'props': keep}
        save(out_f, res)
    log(f'{len(res["props"])} properties without a structure within {res["radius"]} m of one')
    if not args.fees:
        return
    out = load('troves/fees.json', {'fees': {}})
    todo = [p[0] for p in res['props'] if p[0] not in out['fees']]
    log(f'{len(todo)} fees to read')

    def one(pid):
        if time.time() > deadline:
            return pid, None
        try:
            r = get_json(f'{API}/properties/{pid}', pacer)
        except Exception:
            return pid, None
        return pid, (r or {}).get('teleport_price')

    with cf.ThreadPoolExecutor(4) as ex:
        for n, (pid, fee) in enumerate(ex.map(one, todo), 1):
            if fee is not None:
                out['fees'][pid] = fee
            if n % 300 == 0:
                out['updatedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
                save('troves/fees.json', out)
                log(f'  {n} of {len(todo)}')
    out['updatedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    save('troves/fees.json', out)
    log(f'done: {sum(1 for p in res["props"] if p[0] in out["fees"])} of {len(res["props"])} have a fee')


if __name__ == '__main__':
    main()
