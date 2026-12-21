#!/usr/bin/env python3
"""Seasonal hats and cookies for Sir Quailbert's /seasonal: data/helper/seasonal.json

  python3 tools/build_seasonal.py [out.json]

For each seasonal item (Elf Hat, Santa Hat, Gingerbread Uppie): its recipe and where it is crafted. For every ingredient and every
ingredient of those that can be crafted: either "raw" with the structures that drop it most often (find chance from the hunt records,
at least 50 finds per structure, balloons left out), or its recipes and the structure kinds that craft them (from craft-data.json).
'keys' are the structure kinds as the craft data names them (the bot adds the three items to its recipe list with them). Banking levels come from the latest balance. The bot copies this file to src/data/seasonal.json.
"""
import collections
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'data', 'helper', 'seasonal.json')
HATS = {
    'Elf Hat': {'ing': [['Wool', 5], ['Thread', 3], ['Sewing Kit', 1]], 'at': ['Haunted Ghost Tour House'], 'keys': ['haunted ghost tour house']},
    'Santa Hat': {'ing': [['Wool', 5], ['Cotton Boll', 2], ['Sewing Kit', 1]], 'at': ['Mainstreet Modular Apartments: Uppie Outfitters Edition'], 'keys': ['mainstreet modular apartments uppie outfitters edition']},
    'Gingerbread Uppie': {'ing': [['Flour', 3], ['Ginger', 2], ['Honey', 3], ['Sugar Cane', 1]], 'at': ['Bakery'], 'keys': ['bakery']},
}
# Ordinary troves that players ask /seasonal for too (not part of the event): both recipes are kept, and the card shows them as "or".
PLAIN = ['Snow Globe', 'Quilt']
MIN_FINDS = 50


def title(k):
    return ' '.join(w.capitalize() if w.islower() else w for w in k.split(' '))


def main():
    craft = json.load(open(os.path.join(ROOT, 'data', 'helper', 'craft-data.json')))['troves']
    h = json.load(open(os.path.join(ROOT, 'data', 'troves', 'rockdrigo', 'hunts.json')))
    tr, src = h['troves'], h['src']
    cnt, nb = collections.defaultdict(collections.Counter), collections.Counter()
    for f in h['finds']:
        s = src[f[2]]
        if s[1] == 'balloon':
            continue
        cnt[tr[f[3]]][s[0]] += f[4]
        nb[s[0]] += 1

    def sources(item):
        top = sorted(((q / nb[s], s, nb[s]) for s, q in cnt[item].items() if nb[s] >= MIN_FINDS), reverse=True)[:4]
        return [{'at': s, 'pct': round(r * 100), 'finds': n} for r, s, n in top]

    items = {}

    def describe(item, depth):
        if item in items:
            return
        vs = craft.get(item)
        if vs:
            items[item] = {'craft': [{'ing': v['ing'], 'at': [title(k) for k in v['at']]} for v in vs]}
            if depth < 2:
                for v in vs:
                    for g, _ in v['ing']:
                        describe(g, depth + 1)
        else:
            items[item] = {'raw': sources(item)}

    for hat in HATS.values():
        for g, _ in hat['ing']:
            describe(g, 1)
    for name in PLAIN:
        vs = [v for v in craft[name]]
        HATS[name] = {'ing': vs[0]['ing'], 'at': [title(k) for k in vs[0]['at']], 'keys': vs[0]['at'], 'plain': True,
                      'versions': [{'ing': v['ing'], 'at': [title(k) for k in v['at']], 'keys': v['at']} for v in vs]}
        for v in vs:
            for g, _ in v['ing']:
                describe(g, 1)
    bal = json.load(open(os.path.join(ROOT, 'data', 'troves', 'rockdrigo', 'latest.json')))
    levels = {i[0]: i[4] for i in bal['items'] if i[0] in HATS}
    out = {'format': 'upland-seasonal-v1', 'event': 'The Great Wonderland Trove Hunt', 'ends': '2027-01-15', 'hats': HATS, 'items': items,
           'levels': levels, 'names': ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'], 'rewards': [10000, 25000, 50000, 100000, 175000]}
    json.dump(out, open(OUT, 'w'), indent=1, ensure_ascii=False)
    print(OUT, len(items), 'items,', os.path.getsize(OUT) // 1024, 'KB')


if __name__ == '__main__':
    main()
