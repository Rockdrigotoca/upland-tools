#!/usr/bin/env python3
"""Fill a craft-session page template with a planner's data: fill_page.py <data.json> <out.html> [template.html]

Replaces __DATA__ with the data and __STAMP__ with a fresh stamp. The page keeps its ticks in the browser under a key that carries the
stamp, so a new page always starts with nothing ticked (a page filled without a stamp shares its ticks with every other one).
"""
import json
import os
import sys
import time

here = os.path.dirname(os.path.abspath(__file__))
data, out = sys.argv[1], sys.argv[2]
tpl = sys.argv[3] if len(sys.argv) > 3 else os.path.join(here, 'page_template_city.html')
d = json.load(open(data))
# bank levels and item names for the "Make more?" card, from the balance the plan was made on
bal = json.load(open(os.path.join(os.path.dirname(os.path.dirname(here)), 'data/troves/rockdrigo/latest.json')))
d.setdefault('meta', {})['bank'] = {i[0]: [i[3], i[4][i[3]]] for i in bal['items'] if i[4] and i[3] < len(i[4])}
d['meta']['items'] = sorted({i[0] for i in bal['items']} | {r[0] for r in bal['recipes']})
stamp = time.strftime('%Y%m%d-%H%M%S') + '-' + ''.join(c for c in '-'.join(t['t'] for t in d.get('meta', {}).get('unlocked', [])) if c.isalnum() or c == '-')[:40]
stamp = os.environ.get('STAMP') or stamp   # STAMP=...: keep the ticks of a page already in use
import html as _h
html = open(tpl).read().replace('${CITY}', _h.escape(str(d['meta'].get('city', '')))).replace('__STAMP__', stamp).replace('__DATA__', json.dumps(d, ensure_ascii=False).replace('</', '<\\/'))
open(out, 'w').write(html)
print(out, len(html) // 1024, 'KB', 'stamp', stamp)
