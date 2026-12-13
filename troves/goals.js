// The "goals" planner of the Troves page: a copy of the parts of Sir Quailbert's src/hunt/craftplan.js (and the few helpers it takes
// from logic.js), so the page and the bot's "My goals" say the same numbers. Change the bot first, then copy it here again.
(function(){
const M_LAT = 111320;
const S = {pid: 0, addr: 1, lat: 2, lng: 3, fee: 4, stand: 5, near: 6, troves: 7, reach: 8, rw: 9};
const metres = (a, b) => Math.hypot((b[S.lat] - a[S.lat]) * M_LAT, (b[S.lng] - a[S.lng]) * M_LAT * Math.cos(a[S.lat] * Math.PI / 180));
const within = (route, stop, m = 80) => route.stops.filter(s => metres(stop, s) <= m);
const kindShares = (route, need) => (route.kinds || []).map(l => l.length ? l.reduce((a, t) => a + weightOf(need, t), 0) / l.length : 0);
const weightOf = (need, t) => (need instanceof Map ? need.get(t) || 0 : need.has(t) ? 1 : 0);   // a Map gives how much each trove is wanted, a Set is yes or no
const chanceOf = (stop, i) => { const w = stop[S.rw]; return w ? w[i] / 100 : 1; };
function expectedFinds(stop, shares) { let e = 0; const r = stop[S.reach] || []; for (let i = 0; i < r.length; i++) e += (shares[r[i]] || 0) * chanceOf(stop, i); return e; }
function coveredBy(route, stop) { return within(route, stop, 80).map(s => s[S.pid]); }
const DEPTH = 8, WORK = 60000, LOOK = 5000, DEFAULT_FEE = 40;
// ---- her stock ----
// a found trove is one she holds, or held once (a banked level or a count of 0 she has had)
const isFound = (file, name) => { const it = file.items[name]; return !!it && (it[0] > 0 || it[1] > 0 || it.length > 2 && it[2] > 0); };
const stockOf = file => new Map(Object.entries(file.items).map(([n, v]) => [n, v[0] || 0]));

// A stock that copies cheaply: a base map shared by all trials and the changes made on top.
class Stk {
  constructor(base, d) { this.base = base; this.d = d || new Map(); }
  get(x) { return this.d.has(x) ? this.d.get(x) : (this.base.get(x) || 0); }
  set(x, v) { this.d.set(x, v); }
  add(x, v) { this.d.set(x, this.get(x) + v); }
  clone() { return new Stk(this.base, new Map(this.d)); }
  take(from) { this.d = new Map(from.d); }
}

// ---- the context: which versions a city can craft ----
// craft: craft-data.json; city: craft/<id>.json; hasKind: a Set of the city's structure keys (or every key when null)
function makeCtx(craft, city) {
  const kinds = new Set(city ? city.kinds : []);
  const vers = new Map();   // trove -> [{ing: [[x, q]], at: [city kind keys]}]
  for (const [name, vs] of Object.entries(craft.troves)) vers.set(name, vs.map(v => ({ing: v.ing, at: v.at.filter(k => !city || kinds.has(k))})));
  return {craft, city, kinds, vers, noSite: new Set(craft.noSite || [])};
}

// The cheapest way to hold `n` of `item`: stock first, then crafting it at a structure the city has, taking the version that leaves the
// fewest ingredients missing, or with `w.rates` the one whose missing ingredients are the least hunting added up (planOne picks between the two). Returns {miss: Map, crafts: [[item, version]]}; crafts come children first, so they can be done in order.
// `st` (a Stk) is spent as it goes. `w` counts the work so a huge recipe tree cannot run away.
function plan(ctx, item, n, st, depth, path, w) {
  const miss = new Map(), crafts = [];
  const have = Math.min(st.get(item), n); st.add(item, -have);
  let need = n - have;
  while (need > 0) {
    const vs = ctx.vers.get(item);
    if (!vs || path.has(item) || depth <= 0 || w.n > WORK) { miss.set(item, (miss.get(item) || 0) + need); return {miss, crafts}; }
    let best = null;
    for (const v of vs) {
      if (!v.at.length || (item === 'Compass' && v.ing.some(([x]) => x === 'Binoculars'))) continue;
      w.n++;
      const s2 = st.clone(), m = new Map(), cr = [], next = new Set(path); next.add(item);
      for (const [x, q] of v.ing) {
        const r = plan(ctx, x, q, s2, depth - 1, next, w);
        for (const [k, c] of r.miss) m.set(k, (m.get(k) || 0) + c);
        cr.push(...r.crafts);
      }
      let mm = 0; for (const c of m.values()) mm += c;
      const ef = w.rates && w.rates.size ? effortOf(m, w.rates) : mm;
      // among versions that are the same hunting, the one that spends the least of what is scarce in her stock (spent / held)
      let sc = 0; for (const [x, nv] of s2.d) { const was = st.get(x); if (was > nv) sc += (was - nv) / (1 + was); }
      if (!best || ef < best.ef || (ef === best.ef && mm < best.mm) || (ef === best.ef && mm === best.mm && (sc < best.sc - 1e-9 || (Math.abs(sc - best.sc) <= 1e-9 && cr.length < best.cr.length)))) best = {ef, mm, sc, m, cr, s2, v};
    }
    if (!best) { miss.set(item, (miss.get(item) || 0) + need); return {miss, crafts}; }
    st.take(best.s2);
    for (const [k, c] of best.m) miss.set(k, (miss.get(k) || 0) + c);
    crafts.push(...best.cr, [item, best.v]);
    need--;
  }
  return {miss, crafts};
}
const sum = m => { let t = 0; for (const v of m.values()) t += v; return t; };

// What it would take to unlock one trove from this stock, alone.
function planOne(ctx, name, stock, work = 0) {
  const run = rates => {
    const st = stock instanceof Stk ? stock.clone() : new Stk(stock);
    const r = plan(ctx, name, 1, st, DEPTH, new Set(), {n: work ? WORK - work : 0, rates});   // `work`: a smaller budget for a first look (a huge recipe tree is then counted as far off)
    return {name, miss: r.miss, crafts: r.crafts, missing: sum(r.miss), stock: st};
  };
  const few = run(null);
  if (!few.missing || !ctx.yields || !ctx.rates) return few;
  // Two ways of choosing recipes, and neither is always the quicker hunt: the fewest units, or the least hunting added up (which keeps away
  // from very rare items). Items are hunted side by side, so what counts is the one that takes longest: keep the plan whose slowest is quicker.
  const easy = run(ctx.rates), a = slowest(ctx, few.miss), b = slowest(ctx, easy.miss);
  return b < a || (b === a && easy.missing < few.missing) ? easy : few;
}
// rounds of a route aimed at one item that the slowest missing item needs (ctx.yields: item -> finds in one such round)
const slowest = (ctx, miss) => { let s = 0; for (const [x, c] of miss) s = Math.max(s, c / Math.max(0.05, ctx.yields(x))); return s; };
// What one round of the 40 best stops for a single item would find of it (stops far enough apart not to cover each other).
const yieldCache = new Map();
function focusYield(route, name) {
  const key = route.city + ':' + route.updated + ':' + name;
  if (yieldCache.has(key)) return yieldCache.get(key);
  let e = 0;
  const t = route.troves.indexOf(name);
  if (t >= 0) {
    const shares = kindShares(route, new Map([[t, 1]]));
    const rows = route.stops.map(s => [expectedFinds(s, shares), s]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]), covered = new Set();
    let n = 0;
    for (const [v, s] of rows) {
      if (covered.has(s[S.pid])) continue;
      coveredBy(route, s).forEach(p => covered.add(p)); e += v;
      if (++n >= 40) break;
    }
  }
  if (yieldCache.size > 2000) yieldCache.clear();
  yieldCache.set(key, e); return e;
}
// give the context what it needs to weigh the hunt in this city; without a route the fewest units win
function useRoute(ctx, route) {
  if (route && route.stops && route.kinds) { ctx.rates = ratesOf(route); ctx.yields = name => focusYield(route, name); }
  return ctx;
}

// ---- how hard is each missing item to hunt: sends per find, from the city's hunting route ----
// route: the hunting route file ({troves, kinds, stops: [pid, addr, lat, lng, fee, stand, near, troves, reach, weights]}).
// A visit gives one find per structure in reach; so an item's rate is the sum over structures in reach of its share of that structure's list.
// The model overstates real finds (about twice), which does not matter for ranking. Returns Map(name -> finds per send).
const rateCache = new Map();
function ratesOf(route) {
  if (!route || !route.stops || !route.kinds) return new Map();
  const key = route.city + ':' + route.updated;
  if (rateCache.has(key)) return rateCache.get(key);
  const sums = new Float64Array(route.troves.length);
  for (const s of route.stops) {
    const r = s[8] || [], w = s[9];
    for (let i = 0; i < r.length; i++) {
      const list = route.kinds[r[i]]; if (!list || !list.length) continue;
      const c = (w ? w[i] / 100 : 1) / list.length;
      for (const t of list) sums[t] += c;
    }
  }
  const out = new Map(); route.troves.forEach((n, i) => out.set(n, sums[i] / Math.max(1, route.stops.length)));
  rateCache.set(key, out); if (rateCache.size > 6) rateCache.delete(rateCache.keys().next().value);
  return out;
}
const CAP = 3000;   // sends per find for an item the city's structures hardly give (or none): the cap keeps one such item from hiding all the others
const sendsFor = (rates, name) => { const r = rates && rates.get(name); return r > 0 ? Math.min(CAP, 1 / r) : (rates && rates.size ? CAP : 20); };
// the effort of a shortfall in expected sends: each missing unit costs its sends per find (the hunt for many items goes on at the same time,
// so the sum is a fair size of the hunt, not an exact number of visits)
const effortOf = (miss, rates) => { let e = 0; for (const [x, c] of miss) e += c * sendsFor(rates, x); return Math.round(e); };

// ---- the troves worth planning ----
function candidates(ctx, file) {
  return [...ctx.vers.keys()].filter(n => !ctx.noSite.has(n) && !isFound(file, n) && ctx.vers.get(n).some(v => v.at.length));
}

// Every locked trove, easiest first: [{name, missing, effort, crafts, miss}]. Alone, each against the whole stock.
function rankTroves(ctx, file, rates, stock = stockOf(file), skip = null) {
  const base = new Stk(stock), rows = [];
  for (const n of candidates(ctx, file)) {
    if (skip && skip.has(n)) continue;
    const r = planOne(ctx, n, base, LOOK);
    rows.push({name: n, missing: r.missing, effort: effortOf(r.miss, rates), crafts: r.crafts.length, miss: r.miss});
  }
  rows.sort((a, b) => a.effort - b.effort || a.missing - b.missing || a.crafts - b.crafts || a.name.localeCompare(b.name));
  return rows;
}

// ---- her goals: the last troves she is after, one after the other ----
// Unlike shopping() and rankTroves(), each goal here is measured on the stock the goals before it leave, so no ingredient counts twice.
// The order is easiest first (each alone, in hunting effort). Returns [{name, ready, missing, have, need, pct, miss: [[item, n]]}]:
// `need` is what the plan takes (units out of her stock plus units still to hunt), `have` the part she already holds.
function goals(ctx, file, k = 4) {
  const stock = stockOf(file);
  let names = candidates(ctx, file);
  if (names.length > 8) names = rankTroves(ctx, file, ctx.rates, stock).slice(0, k).map(r => r.name);
  const order = names.map(n => { const r = planOne(ctx, n, stock); return {n, e: effortOf(r.miss, ctx.rates), m: r.missing}; })
    .sort((a, b) => a.e - b.e || a.m - b.m || a.n.localeCompare(b.n)).slice(0, k).map(x => x.n);
  let cur = stock;
  return order.map(name => {
    const r = planOne(ctx, name, cur), after = materialise(r.stock);
    let have = 0; for (const [x, v] of cur) have += Math.max(0, v - (after.get(x) || 0));
    cur = after;
    const need = have + r.missing;
    return {name, ready: !r.missing, missing: r.missing, have, need, pct: r.missing ? Math.min(99, Math.floor(100 * have / need)) : 100, miss: [...r.miss].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))};
  });
}

function materialise(st) { const m = new Map(st.base); for (const [k, v] of st.d) m.set(k, v); return m; }
window.TroveGoals = {
  // items: [[name, category, quantity, banked level, banking levels]] (the page's inventory)
  compute(items, craft, city, route, k = 4){
    const file = {items:Object.fromEntries(items.map(i => [i[0], [i[2], i[3], (i[4] || []).length]]))};
    return goals(useRoute(makeCtx(craft, city), route), file, k);
  }
};
})();
