#!/usr/bin/env python3
"""Hunt files that stand on the cheapest property in reach, and walk from the player's own properties when one is close.

  standin_hunt.py targets <city id> '<need JSON>' [n=400] [out=data/troves/standins/<city>-targets.json]
      the n best stops (best first, each structure counted once) for a need: the properties around which cheap stand-ins are worth reading
  standin_hunt.py build <city id> <file tag> '<need JSON>' [stops=40] ['["20616 Chase", ...]']
      writes $OUT/<tag>.csv (default ~/Downloads); env OWN_MAX=200 (metres a player may walk from an own property), OWN_COST=3 (UPX-equivalent
      effort of one own stop: several sends until the avatar lands on the right side, then a walk), MAXFEE=n (leave stops dearer than n)

The model is the one of hunt_route_dep.py: an empirical share per structure kind (smoothed by the length of the kind's trove list), calibration
0.35 against the visits already made, reach weights 1.0 up to 60 m fading to 0 at 100 m (memory trove-reach-geometry), every structure counted once
per run. What is new:
  * stand-ins: properties without a structure (data/troves/standins/<city>.json, read by collect_standins.py with their visitor fee) are stops too, so a
    fee-5 house 40 m from a fee-50 shop stands in for it, and the walk covers what the house itself reaches (not what the shop reaches);
  * own properties (data/structures/players/<user>.json): free. The avatar lands about 20 m from the property in a random direction; send it again
    until it lands on the side of the stop, then walk it to the stop and hunt there. So an own property up to OWN_MAX metres from a hotspot counts as
    standing on the hotspot (full reach weights from the hotspot), at OWN_COST.
"""
import collections
import json
import math
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))) + '/'
D = ROOT + 'data/'
M = 111320.0
CAL, K = 0.35, 3.0


def norm(s):
    return re.sub(r' 1$', '', re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip())


def rw(d):
    if d <= 60:
        return 1.0
    if d >= 100:
        return 0.0
    pts = [(60, 1.0), (70, .63), (80, .46), (90, .3), (100, 0.0)]
    for (d0, w0), (d1, w1) in zip(pts, pts[1:]):
        if d <= d1:
            return w0 + (w1 - w0) * (d - d0) / (d1 - d0)


def dist(a, b):
    return math.hypot((a[0] - b[0]) * M, (a[1] - b[1]) * M * math.cos(math.radians(a[0])))


def bearing(a, b):
    """Compass direction from a to b, (lat, lng) pairs."""
    dy = (b[0] - a[0]) * M
    dx = (b[1] - a[1]) * M * math.cos(math.radians(a[0]))
    deg = (math.degrees(math.atan2(dx, dy)) + 360) % 360
    return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][int((deg + 22.5) // 45) % 8], round(deg)


class World:
    def __init__(self, cid, need, excl=()):
        self.cid, self.need = cid, need
        places = json.load(open(D + 'troves/places.json'))
        self.fees = json.load(open(D + 'troves/fees.json'))['fees']
        best = json.load(open(D + 'troves/reach-best.json'))['best80']
        stand = {a['pid']: a['use'] for a in json.load(open(D + 'troves/avoid.json'))['avoid']}
        cd = json.load(open(D + 'troves/places/%d.json' % cid))
        sn = [norm(x) for x in cd['structs']]
        hh = json.load(open(D + 'troves/rockdrigo/hunts.json'))
        ev = collections.defaultdict(list)
        for f in hh['finds']:
            ev[str(hh['props'][f[5]][0])].append((f[0], hh['troves'][f[3]], f[4]))
        vis = collections.defaultdict(list)
        for p, hs in ev.items():
            hs.sort()
            cur, last = None, 0
            for t, name, n in hs:
                if cur is None or t - last > 90:
                    cur = collections.Counter()
                    vis[p].append(cur)
                last = t
                cur[name] += n
        emp, evn = {}, {}
        for f in hh['finds']:
            if f[1] != 0:
                continue
            k = norm(hh['src'][f[2]][0])
            evn[k] = evn.get(k, 0) + 1
            e = emp.setdefault(k, {})
            tn = hh['troves'][f[3]]
            e[tn] = e.get(tn, 0) + 1
        kind = {}
        for r in places['troves']:
            for s in r[2]:
                kind.setdefault(norm(s), set()).add(r[0])

        def prob(k, t, ln):
            n = evn.get(k, 0)
            return (emp.get(k, {}).get(t, 0) + 4.0 / ln) / (n + 4.0)
        rows = [{'pid': str(p[0]), 'addr': p[1], 'lat': p[2], 'lng': p[3], 'ks': [sn[k] for k in p[5] if sn[k] in kind]} for p in cd['props']]
        rows = [x for x in rows if x['ks']]
        for i, x in enumerate(rows):
            x['i'] = i
            x['pr'] = {t: 1 - math.prod(1 - prob(k, t, len(kind[k])) for k in x['ks'] if t in kind[k]) for t in need}
            v = vis.get(x['pid'], [])
            obs = collections.Counter()
            for c in v:
                for t in need:
                    obs[t] += c.get(t, 0)
            prior = sum(x['pr'][t] / need[t] for t in need)
            seen = sum(obs[t] / need[t] for t in need)
            x['n'] = len(v)
            x['m'] = CAL if prior <= 0 else min(3.0, max(0.05, (seen + K * CAL * prior) / ((len(v) + K) * prior)))
        self.rows = rows
        self.cell = 100 / M
        self.grid = {}
        for x in rows:
            self.grid.setdefault(self.cl(x['lat'], x['lng']), []).append(x)
        self.stand_map = stand
        self.best = best
        self.cd = cd
        self.excl = [e.lower() for e in excl]

    def cl(self, la, ln):
        return (math.floor(la / self.cell), math.floor(ln / (self.cell / max(math.cos(math.radians(la)), .2))))

    def near(self, la, ln, radius=100.0):
        """[(structure property, reach weight, metres)] for a spot."""
        cy, cx = self.cl(la, ln)
        out = []
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for o in self.grid.get((cy + dy, cx + dx), []):
                    d = dist((la, ln), (o['lat'], o['lng']))
                    w = rw(d) if d < radius else 0
                    if w:
                        out.append((o, w, d))
        return out

    def gain_pool(self, nb, cons, left):
        return sum(w * (1 - cons[o['i']]) * o['m'] * sum(o['pr'][t] * max(0, left[t]) / self.need[t] for t in self.need) for o, w, _ in nb)


def cmd_targets(cid, need, n, out):
    w = World(cid, need)
    for x in w.rows:
        x['nb'] = w.near(x['lat'], x['lng'])
    left = dict(need)
    cons = collections.defaultdict(float)
    cand = list(w.rows)
    picked = []
    while cand and len(picked) < n:
        x = max(cand, key=lambda x: w.gain_pool(x['nb'], cons, left))
        if w.gain_pool(x['nb'], cons, left) <= 1e-6:
            break
        picked.append(x)
        for o, wt, _ in x['nb']:
            cons[o['i']] = 1 - (1 - cons[o['i']]) * (1 - wt)
        cand.remove(x)
    json.dump({'city': cid, 'need': need, 'pids': [x['pid'] for x in picked]}, open(out, 'w'))
    print(len(picked), 'targets ->', out)


def own_props(cid):
    """The player's own properties in the city: [(pid, address, (lat, lng))]. Read from data/structures/players/<user>.json."""
    user = os.environ.get('USER_NAME', 'rockdrigo')
    f = D + 'structures/players/%s.json' % user
    if not os.path.exists(f):
        return []
    cname = json.load(open(D + 'troves/places/%d.json' % cid))['name'].lower()
    return [(str(r[0]), r[1], (r[4], r[5])) for r in json.load(open(f))['rows'] if str(r[2]).lower() == cname and r[4]]


def cmd_build(cid, tag, need, nstops, excl):
    w = World(cid, need, excl)
    standins_f = D + 'troves/standins/%d.json' % cid
    stand_pts = json.load(open(standins_f))['props'] if os.path.exists(standins_f) else []
    own = own_props(cid)
    OWN_MAX = float(os.environ.get('OWN_MAX', '200'))
    OWN_COST = float(os.environ.get('OWN_COST', '3'))
    MAXFEE = float(os.environ.get('MAXFEE', '1e9'))
    fees = w.fees
    cand = []
    seen_loc = set()
    # paid stops: the structure properties themselves (cheapest of them or of their recorded stand-in) and the stand-ins
    for x in w.rows:
        if any(e in x['addr'].lower() for e in w.excl):
            continue
        b = [w.stand_map[x['pid']]['pid'], w.stand_map[x['pid']]['fee']] if x['pid'] in w.stand_map else w.best.get(x['pid'])
        pid, fee = (str(b[0]), b[1]) if b else (x['pid'], fees.get(x['pid']))
        if fee is None:
            fee = 50
        cand.append({'pid': pid, 'addr': x['addr'], 'fee': fee, 'own': False, 'loc': (x['lat'], x['lng']), 'key': pid, 'kind': 'structure'})
    for pid, la, ln in stand_pts:
        f = fees.get(pid)
        if f is not None:
            cand.append({'pid': pid, 'addr': None, 'fee': f, 'own': False, 'loc': (la, ln), 'key': pid, 'kind': 'standin'})
    # own properties: stand on each hotspot within OWN_MAX of an own property, for free
    for x in w.rows:
        for opid, oaddr, oloc in own:
            d = dist(oloc, (x['lat'], x['lng']))
            if d <= OWN_MAX:
                brg = bearing(oloc, (x['lat'], x['lng']))
                cand.append({'pid': opid, 'addr': oaddr, 'fee': OWN_COST, 'own': True, 'loc': (x['lat'], x['lng']), 'key': 'own:' + x['pid'], 'aim': (brg, round(d)), 'target': x['addr'], 'kind': 'own'})
    cand = [c for c in cand if c['own'] or c['fee'] <= MAXFEE]
    for c in cand:
        c['nb'] = w.near(*c['loc'])
    left = dict(need)
    cons = collections.defaultdict(float)
    got = collections.Counter()
    picked = []
    used_pid = set()
    while cand and len(picked) < nstops:
        c = max(cand, key=lambda c: w.gain_pool(c['nb'], cons, left) / (1 + c['fee'] / 100))
        g = w.gain_pool(c['nb'], cons, left)
        if g <= 1e-6:
            break
        picked.append(c)
        for o, wt, _ in c['nb']:
            f = 1 - cons[o['i']]
            for t in need:
                v = wt * f * o['m'] * o['pr'][t]
                got[t] += v
                left[t] -= v
            cons[o['i']] = 1 - f * (1 - wt)
        cand = [y for y in cand if y['key'] != c['key'] and not (not c['own'] and not y['own'] and y['pid'] == c['pid'])]
    return w, picked, got


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__)
        return
    if a[0] == 'targets':
        cid = int(a[1])
        need = json.loads(a[2])
        n = int(a[3]) if len(a) > 3 else 400
        out = a[4] if len(a) > 4 else D + 'troves/standins/%d-targets.json' % cid
        cmd_targets(cid, need, n, out)
    elif a[0] == 'build':
        cid, tag, need = int(a[1]), a[2], json.loads(a[3])
        nstops = int(a[4]) if len(a) > 4 else 40
        excl = json.loads(a[5]) if len(a) > 5 else []
        w, picked, got = cmd_build(cid, tag, need, nstops, excl)
        fees = sum(0 if c['own'] else c['fee'] for c in picked)
        print('stops', len(picked), '| fees', fees, '| own stops', sum(c['own'] for c in picked), '| stand-ins', sum(c['kind'] == 'standin' for c in picked))
        print('expected from one run of this file:', {t: round(got[t], 2) for t in need}, '| asked', need)
        # addresses of stand-ins that have none (only the picked ones are read)
        import urllib.request
        for c in picked:
            if not c['addr']:
                try:
                    r = json.load(urllib.request.urlopen(urllib.request.Request('https://api.prod.upland.me/api/properties/' + c['pid'], headers={'User-Agent': 'upland-tools'}), timeout=30))
                    c['addr'] = (r.get('full_address') or '?').title()
                except Exception:
                    c['addr'] = 'property ' + c['pid']
        out = os.path.join(os.environ.get('OUT') or os.path.expanduser('~/Downloads'), tag + '.csv')
        with open(out, 'w', encoding='utf-8', newline='') as f:
            f.write('name,property_id,city_id,order\n')
            for i, c in enumerate(picked, 1):
                tt = sorted(need, key=lambda t: -sum(wt * o['m'] * o['pr'][t] for o, wt, _ in c['nb']))[:3]
                tt = [t for t in tt if sum(wt * o['m'] * o['pr'][t] for o, wt, _ in c['nb']) > 0.004]
                if c['own']:
                    (cd_, deg), d = c['aim']
                    label = 'Own, free: %s -> aim %s (%s deg) %d m to %s [%s]' % (c['addr'], cd_, deg, d, c['target'], '/'.join(tt))
                else:
                    label = '%s (fee %s) [%s]' % (c['addr'], c['fee'], '/'.join(tt))
                f.write('"' + label.replace('"', "'") + '",%s,%d,%d\n' % (c['pid'], cid, i))
        print(out)


if __name__ == '__main__':
    main()
