#!/usr/bin/env python3
"""Hunt files that do not step on each other: stops chosen as a COVER of structures, not as a list of good properties.

A structure that gave its troves stays empty for about an hour (shortest repeat gap in 35,000 observations: 1.0 h), and a visit
reaches every structure within ~80 m of where the avatar lands (weights: 1.0 to 60 m, .63 at 70, .46 at 80, .3 at 90, 0 at 100).
So two stops that share structures share the same finds. Here every structure carries a "used" share; each pick takes its
expected finds only from the unused part, and the used share goes up by the reach weight. The whole set (all files) is one
cover, so the files are disjoint and can be run in any order.

    python3 hunt_plan.py <city id> <tag> '<need json>' [files=3] [stops per file=60]
        env OUT=<folder> (default ~/Downloads), CAL=<factor> (model-to-real, default 1.0), MAXFEE=<n> (skip stands dearer than n)
        NEEDREL=1: stops are scored by need-weighted finds (share of what is still missing), default.

    python3 hunt_plan.py --check <city id> <session.json> '<need json>'   # model vs what a real session found, same overlap rules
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


def load(cid, need):
    places = json.load(open(D + 'troves/places.json'))
    fees = json.load(open(D + 'troves/fees.json'))['fees']
    cd = json.load(open(D + 'troves/places/%d.json' % cid))
    sn = [norm(x) for x in cd['structs']]
    try:
        own = json.load(open(D + 'helper/own/rockdrigo/%d.json' % cid))['stops']
    except Exception:
        own = {}
    try:
        si = json.load(open(D + 'troves/standins/%d.json' % cid))['props']
    except Exception:
        si = []
    hh = json.load(open(D + 'troves/rockdrigo/hunts.json'))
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
    # structure properties (the things that give finds)
    S = []
    for p in cd['props']:
        ks = [sn[k] for k in p[5] if sn[k] in kind]
        if not ks or cd['hoods'][p[4]] == 'HOWARD BEACH':
            continue
        y = {}
        for t in need:
            c = 1.0
            for k in ks:
                if t in kind[k]:
                    c *= 1 - prob(k, t, len(kind[k]))
            y[t] = 1 - c
        S.append({'pid': str(p[0]), 'addr': p[1], 'lat': p[2], 'lng': p[3], 'y': y, 'ks': ks, 'hood': cd['hoods'][p[4]]})
    # places a visit can be sent to: every structure property and every cheap stand-in, with its fee (own = free)
    stands = {}
    for p in cd['props']:
        stands[str(p[0])] = (p[1], p[2], p[3])
    for p in si:
        stands[str(p[0])] = (None, p[1], p[2])
    ownids = {str(v[0]): v[1] for v in own.values()}
    # data/troves/avoid.json: stands that cannot or should not be visited are replaced by the one to use instead
    for a in json.load(open(D + 'troves/avoid.json'))['avoid']:
        if a.get('city') == cid:
            stands.pop(a['pid'], None)
            u = a['use']
            stands[u['pid']] = (u['addr'], u['lat'], u['lng'])
            fees[u['pid']] = u['fee']
    # EXTRA='{"<pid>": ["address", lat, lng, fee]}': stands you know that the lists do not have (a cheaper house next to a cafe)
    for pid, (addr, la, ln, fee) in json.loads(os.environ.get('EXTRA') or '{}').items():
        stands[pid] = (addr, la, ln)
        fees[pid] = fee
    for pid in filter(None, os.environ.get('EXCLUDE_PIDS', '').split(',')):   # properties the player cannot find or visit
        stands.pop(pid, None)
    return S, stands, fees, ownids


def reach_lists(S, stands, fees, ownids, maxd=100.0):
    cell = 100.0 / M
    cl = lambda la, ln: (math.floor(la / cell), math.floor(ln / (cell / max(math.cos(math.radians(la)), .2))))
    grid = {}
    for i, o in enumerate(S):
        grid.setdefault(cl(o['lat'], o['lng']), []).append(i)
    cand = []
    for pid, (addr, la, ln) in stands.items():
        own = pid in ownids
        fee = 0 if own else fees.get(pid)
        if fee is None:
            continue
        cy, cx = cl(la, ln)
        nb = []
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for i in grid.get((cy + dy, cx + dx), []):
                    o = S[i]
                    d = math.hypot((o['lat'] - la) * M, (o['lng'] - ln) * M * math.cos(math.radians(la)))
                    w = rw(d) if d <= maxd else 0
                    if w > 0:
                        nb.append((i, w, d))
        if nb:
            cand.append({'pid': pid, 'addr': addr or ownids.get(pid), 'fee': fee, 'own': own, 'nb': nb, 'la': la, 'ln': ln})
    return cand


def plan(S, cand, need, cal, nstops, maxfee=None, wt=None):
    """Greedy cover. Returns picked stands with per-need expected finds (already x cal)."""
    cons = collections.defaultdict(float)
    left = dict(need)
    picked = []
    pool = [c for c in cand if maxfee is None or c['own'] or c['fee'] <= maxfee]

    def gain(c):
        g = collections.Counter()
        for i, w, _ in c['nb']:
            u = (1 - cons[i]) * w * cal
            for t, yv in S[i]['y'].items():
                g[t] += u * yv
        return g

    def val(g):
        return sum((wt[t] if wt else 1.0) * min(g[t], max(0.0, left[t])) / need[t] for t in need)
    while pool and len(picked) < nstops:
        best, bs, bg = None, 0, None
        for c in pool:
            g = gain(c)
            v = val(g)
            s = v / (1 + c['fee'] / 100.0)
            if s > bs:
                best, bs, bg = c, s, g
        if best is None or bs < 1e-5:
            break
        best['exp'] = bg
        best['val'] = val(bg)
        picked.append(best)
        for t in need:
            left[t] -= bg[t]
        for i, w, _ in best['nb']:
            cons[i] = 1 - (1 - cons[i]) * (1 - w)
        pool.remove(best)
    return picked, left


KEEP = {x for x in os.environ.get('KEEP', '').split(',') if x}   # KEEP='Sand': items that always count in full (a trove you want done first)


def focus(S, cand, need, cal, nstops, maxfee=None, rounds=4):
    """Weights per item. Files are re-run every hour, so what limits you is the item that takes the most rounds; the others
    arrive on the way. Items that will be complete before the slowest one get a small weight, the slow ones a full weight."""
    wt = {t: 1.0 for t in need}
    for _ in range(rounds):
        pk, left = plan(S, cand, need, cal, nstops, maxfee, wt)
        got = {t: max(need[t] - left[t], 1e-6) for t in need}
        R = max(need[t] / got[t] for t in need)
        wt = {t: (1.0 if need[t] / got[t] >= .6 * R or t in KEEP else .08) for t in need}
    return wt, R


def main():
    if sys.argv[1] == '--check':
        cid = int(sys.argv[2])
        need = json.loads(sys.argv[4])
        S, stands, fees, ownids = load(cid, need)
        cand = {c['pid']: c for c in reach_lists(S, stands, fees, ownids)}
        ses = json.load(open(sys.argv[3]))
        T0 = int(os.environ.get('T0', '0'))
        order = []
        for h in ses['hunts']:
            if h['t'] > T0 and h.get('prop') and h['prop'] not in order:
                order.append(h['prop'])
        act = collections.Counter()
        for h in ses['hunts']:
            if h['t'] > T0 and h.get('prop'):
                for tr in h['troves']:
                    if tr['name'] in need:
                        act[tr['name']] += tr['n']
        cons = collections.defaultdict(float)
        exp = collections.Counter()
        nin = 0
        for pid in order:
            c = cand.get(pid)
            if not c:
                continue
            nin += 1
            for i, w, _ in c['nb']:
                for t, yv in S[i]['y'].items():
                    exp[t] += (1 - cons[i]) * w * yv
            for i, w, _ in c['nb']:
                cons[i] = 1 - (1 - cons[i]) * (1 - w)
        print('stands in session', len(order), 'known', nin)
        for t in need:
            print('  %-14s actual %4d  model(with overlap) %6.1f  ratio %.2f' % (t, act[t], exp[t], act[t] / exp[t] if exp[t] else 0))
        return
    cid = int(sys.argv[1])
    tag = sys.argv[2]
    need = json.loads(sys.argv[3])
    nfiles = int(sys.argv[4]) if len(sys.argv) > 4 else 3
    per = int(sys.argv[5]) if len(sys.argv) > 5 else 60
    cal = float(os.environ.get('CAL', '1.0'))
    maxfee = float(os.environ['MAXFEE']) if os.environ.get('MAXFEE') else None
    S, stands, fees, ownids = load(cid, need)
    cand = reach_lists(S, stands, fees, ownids)
    wt, R = focus(S, cand, need, cal, nfiles * per, maxfee) if os.environ.get('FOCUS', '1') == '1' else (None, 0)
    if wt:
        print('slow items (weight 1):', [t for t in need if wt[t] >= 1], '| rounds of these files to finish them: about %.1f' % R)
    picked, left = plan(S, cand, need, cal, nfiles * per, maxfee, wt)
    out = os.environ.get('OUT') or os.path.expanduser('~/Downloads')
    print('stops', len(picked), 'fees', sum(c['fee'] for c in picked), 'free', sum(c['own'] for c in picked))
    for k in range(nfiles):
        ch = picked[k * per:(k + 1) * per]
        if not ch:
            break
        name = '%s_part%d_of_%d.csv' % (tag, k + 1, nfiles)
        with open(os.path.join(out, name), 'w', encoding='utf-8', newline='') as f:
            f.write('name,property_id,city_id,order\n')
            for i, c in enumerate(ch, 1):
                top = sorted(need, key=lambda t: -c['exp'][t] / need[t])[:3]
                hit = ' '.join('%s %.1f' % (t, c['exp'][t]) for t in top if c['exp'][t] > .05)
                lab = '%s (%s) [%s]' % (c['addr'] or c['pid'], 'own, free' if c['own'] else 'fee %s' % c['fee'], hit)
                f.write('"' + lab.replace('"', "'") + '",%s,%d,%d\n' % (c['pid'], cid, i))
        tot = collections.Counter()
        for c in ch:
            for t in need:
                tot[t] += c['exp'][t]
        print(name, 'fees', sum(c['fee'] for c in ch), 'expected', {t: round(tot[t], 1) for t in need})
    print('still missing after all files (model x CAL):', {t: round(max(0, left[t]), 1) for t in need})


if __name__ == '__main__':
    main()
