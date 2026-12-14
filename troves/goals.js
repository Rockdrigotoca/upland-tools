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

// ---- the leaner mix ----
// planOne picks each two-version recipe on its own, so ingredients shared further down are not weighed together. This starts from its
// plan and keeps moving crafts from one version to the other while that leaves less to hunt. Seeded, so the same file gives the same plan.
const MOVES = 250000, STEPS = [-64, -16, -4, -2, -1, 1, 2, 4, 16, 64];
function lean(ctx, name, stock, cost){
  const base = planOne(ctx, name, stock), plain = {missing:base.missing, miss:base.miss, crafts:base.crafts, after:materialise(base.stock)};
  if(!base.missing) return plain;
  const usable = x => (ctx.vers.get(x) || []).filter(v => v.at.length), order = [], state = new Map();
  const visit = x => {
    if(state.get(x) === 2) return true;
    if(state.get(x) === 1) return false;
    state.set(x, 1);
    for(const v of usable(x)) for(const [y] of v.ing) if(!visit(y)) return false;
    state.set(x, 2); order.push(x); return true;
  };
  if(!visit(name)) return plain;
  order.reverse();   // what is made comes before what goes into it
  const id = new Map(order.map((x, i) => [x, i])), vers = order.map(usable), ing = vers.map(vs => vs.map(v => v.ing.map(([y, q]) => [id.get(y), q])));
  const held = order.map((x, i) => i ? stock.get(x) || 0 : 0), price = order.map(cost), demand = new Float64Array(order.length);
  // split[i][k]: how many of item i are made with version k (the last version takes the rest)
  const split = vers.map(vs => vs.slice(0, -1).map(() => 0));
  for(const [x, v] of base.crafts){ const i = id.get(x); if(i != null){ const k = vers[i].indexOf(v); if(k >= 0 && k < split[i].length) split[i][k]++; } }
  const run = out => {
    let sum = 0; demand.fill(0); demand[0] = 1;
    for(let i = 0; i < order.length; i++){
      let need = demand[i] - held[i];
      if(need <= 0) continue;
      const vs = ing[i];
      if(!vs.length){ sum += need * price[i]; if(out) out.miss.set(order[i], need); continue; }
      for(let k = 0; k < vs.length; k++){
        const n = k < vs.length - 1 ? Math.min(need, split[i][k]) : need;
        if(!n) continue;
        need -= n;
        for(const [j, q] of vs[k]) demand[j] += q * n;
        if(out) out.made[i].push([vers[i][k], n]);
      }
    }
    return sum;
  };
  const multi = order.map((x, i) => i).filter(i => split[i].length);
  if(!multi.length) return plain;
  let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, pick = n => Math.floor(rnd() * n);
  let cur = run(), best = cur, kept = split.map(a => a.slice());
  for(let m = 0; m < MOVES; m++){
    const temp = Math.max(0.3, 4 * (1 - m / MOVES)), undo = [];
    for(let c = [1, 1, 2, 3][pick(4)]; c; c--){
      const i = multi[pick(multi.length)], k = pick(split[i].length); undo.push([i, k, split[i][k]]);
      split[i][k] = rnd() < 0.95 ? Math.max(0, split[i][k] + STEPS[pick(STEPS.length)]) : (rnd() < 0.5 ? 0 : 5000);
    }
    const val = run();
    if(val <= cur || rnd() < Math.exp((cur - val) / temp)){ cur = val; if(val < best - 1e-9){ best = val; kept = split.map(a => a.slice()); } }
    else for(let u = undo.length - 1; u >= 0; u--) split[undo[u][0]][undo[u][1]] = undo[u][2];
  }
  kept.forEach((a, i) => { split[i] = a; });
  const out = {miss:new Map(), made:order.map(() => [])}; run(out);
  // craft children first, spending the stock; what is short is what has to be hunted
  const after = new Map(stock), miss = new Map(), crafts = [];
  for(let i = order.length - 1; i >= 0; i--) for(const [v, n] of out.made[i]) for(let c = 0; c < n; c++){
    for(const [y, q] of v.ing){ const h = after.get(y) || 0; if(h < q){ miss.set(y, (miss.get(y) || 0) + q - h); after.set(y, 0); } else after.set(y, h - q); }
    after.set(order[i], (after.get(order[i]) || 0) + 1); crafts.push([order[i], v]);
  }
  after.set(name, Math.max(0, (after.get(name) || 0) - 1));
  let missing = 0, now = 0, was = 0;
  for(const [x, n] of miss){ missing += n; now += n * cost(x); }
  for(const [x, n] of base.miss) was += n * cost(x);
  return now < was - 1e-9 ? {missing, miss, crafts, after} : plain;
}

// ---- her goals: the last troves she is after, one after the other ----
// Unlike shopping() and rankTroves(), each goal here is measured on the stock the goals before it leave, so no ingredient counts twice.
// A goal keeps the recipes it was first planned with, so that finding what it lists always brings it closer (a plan made afresh each
// time may change recipes and ask for something else). It changes them only for a plan that needs clearly less.
// `saved` is what the last call returned from goalMemory(): the order, and each goal's recipes.
const recipesOf = crafts => {
  const out = {};
  for (const [item, v] of crafts) { const l = out[item] || (out[item] = []), e = l.find(x => JSON.stringify(x[0]) === JSON.stringify(v.ing)); if (e) e[1]++; else l.push([v.ing, 1]); }
  return out;
};
const goalMemory = list => ({order: list.map(g => g.name), plans: Object.fromEntries(list.map(g => [g.name, g.plan]))});
// The saved recipes on today's stock: parents first, what she holds is used, the rest is crafted as before. null when they no longer apply.
function follow(ctx, saved, name, stock) {
  const order = [], state = new Map();
  const visit = x => {
    if (state.get(x) === 2) return true;
    if (state.get(x) === 1) return false;
    state.set(x, 1);
    for (const [ing] of saved[x] || []) for (const [y] of ing) if (!visit(y)) return false;
    state.set(x, 2); order.push(x); return true;
  };
  if (!saved[name] || !visit(name)) return null;
  const demand = new Map([[name, 1]]), after = new Map(stock), miss = new Map(), made = new Map();
  for (const x of order.slice().reverse()) {
    const d = demand.get(x) || 0, have = x === name ? 0 : Math.min(after.get(x) || 0, d);
    after.set(x, (after.get(x) || 0) - have);
    let need = d - have;
    if (!need) continue;
    const vs = ctx.vers.get(x) || [];
    if (!saved[x]) { if (vs.some(v => v.at.length)) return null; miss.set(x, need); continue; }
    const uses = [];
    for (let k = 0; need && k < saved[x].length; k++) {
      const [ing, n] = saved[x][k], v = vs.find(w => w.at.length && JSON.stringify(w.ing) === JSON.stringify(ing));
      if (!v) return null;
      const m = k === saved[x].length - 1 ? need : Math.min(n, need);
      need -= m; uses.push([v, m]);
      for (const [y, q] of v.ing) demand.set(y, (demand.get(y) || 0) + q * m);
    }
    made.set(x, uses);
  }
  const crafts = [];
  for (const x of order) for (const [v, m] of made.get(x) || []) for (let k = 0; k < m; k++) crafts.push([x, v]);
  return {name, miss, missing: sum(miss), crafts, after};
}
// Returns [{name, ready, missing, have, need, pct, miss: [[item, n]], crafts, before, plan}], easiest first the first time and in the
// same order after that. `need` is what the plan takes (units out of her stock plus units still to hunt), `have` the part she holds.
function goals(ctx, file, k = 4, saved = null, cost = () => 1) {
  const stock = stockOf(file);
  let names = candidates(ctx, file);
  if (names.length > 8) {
    const kept = (saved && saved.order || []).filter(n => names.includes(n));
    names = [...kept, ...rankTroves(ctx, file, ctx.rates, stock).map(r => r.name).filter(n => !kept.includes(n))].slice(0, k);
  }
  const before = (saved && saved.order || []).filter(n => names.includes(n));
  const rest = names.filter(n => !before.includes(n)).map(n => { const r = planOne(ctx, n, stock); return {n, e: effortOf(r.miss, ctx.rates), m: r.missing}; })
    .sort((a, b) => a.e - b.e || a.m - b.m || a.n.localeCompare(b.n)).map(x => x.n);
  let cur = stock;
  return [...before, ...rest].slice(0, k).map(name => {
    let r = lean(ctx, name, cur, cost), after = r.after;
    const old = saved && saved.plans && saved.plans[name] && follow(ctx, saved.plans[name], name, cur);
    if (old) { const now = effortOf(r.miss, ctx.rates), was = effortOf(old.miss, ctx.rates); if (!(now < was - Math.max(50, was / 20))) { r = old; after = old.after; } }
    let have = 0; for (const [x, v] of cur) have += Math.max(0, v - (after.get(x) || 0));
    const at = cur; cur = after;
    const need = have + r.missing;
    return {name, ready: !r.missing, missing: r.missing, have, need, pct: r.missing ? Math.min(99, Math.floor(100 * have / need)) : 100,
      miss: [...r.miss].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), crafts: r.crafts, before: at, plan: recipesOf(r.crafts)};
  });
}

function materialise(st) { const m = new Map(st.base); for (const [k, v] of st.d) m.set(k, v); return m; }
function craftRoute(ctx, file, ready, stock = stockOf(file), {own = null, maxStops = 40, revisit = false} = {}) {
  const city = ctx.city; if (!city || !ready.crafts.length) return {stops: [], fee: 0, unsolved: []};
  const kindIdx = new Map(city.kinds.map((k, i) => [k, i]));
  const todo = ready.crafts.map(([item, v, forT], idx) => ({idx, item, v, forT, kinds: new Set(v.at.map(k => kindIdx.get(k)).filter(i => i != null))}));
  const av = new Map(stock), stops = [], used = new Set();
  const can = c => c.v.ing.every(([x, q]) => (av.get(x) || 0) >= q);
  const feeOf = p => own && own.has(p[0]) ? 0 : (p[4] == null ? DEFAULT_FEE : p[4]);
  // a visit to a property with these kinds, done in rounds: a round uses what she held when it began (so its crafts can be done in any order,
  // and the same recipe sits together); what a round makes is there for the next round
  const simulate = (open, ks) => {
    let hit = false;
    for (const c of open) { for (const k of c.kinds) if (ks.has(k)) { hit = true; break; } if (hit) break; }
    if (!hit) return {done: []};
    const a2 = new Map(), get = x => a2.has(x) ? a2.get(x) : (av.get(x) || 0), done = [], inDone = new Set(), roundOf = new Map(), mine = open.filter(c => [...c.kinds].some(k => ks.has(k)));
    let progress = true, rn = 0;
    while (progress) {
      progress = false; const used = new Map(), made = [];
      for (const c of mine) {
        if (inDone.has(c)) continue;
        if (!c.v.ing.every(([x, q]) => get(x) - (used.get(x) || 0) >= q)) continue;
        for (const [x, q] of c.v.ing) used.set(x, (used.get(x) || 0) + q);
        made.push(c); inDone.add(c); progress = true;
      }
      for (const [x, q] of used) a2.set(x, get(x) - q);
      for (const c of made) { a2.set(c.item, get(c.item) + 1); roundOf.set(c, rn); }
      rn++;
      const key = c => c.item + '|' + JSON.stringify(c.v.ing); made.sort((x, y) => key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : x.idx - y.idx);
      done.push(...made);
    }
    const kindsUsed = new Set(); for (const c of done) for (const k of c.kinds) if (ks.has(k)) kindsUsed.add(k);
    return {done, a2, roundOf, kindsUsed};
  };
  const props = city.props;
  while (todo.some(c => !c.done) && stops.length < maxStops) {
    // simulate a visit to each property: how many crafts would it do now (in plan order, ingredients made on the way count)
    let best = null;
    const open = todo.filter(c => !c.done);
    const sims = new Map();   // properties with the same set of structure kinds do the same crafts: simulated once per set (a big recipe tree has hundreds of crafts and thousands of properties)
    for (const p of props) {
      if (used.has(p[0])) continue;
      const sig = p[6].join(','); let sim = sims.get(sig);
      if (!sim) { sim = simulate(open, new Set(p[6])); sims.set(sig, sim); }
      if (!sim.done.length) continue;
      const {done, a2, roundOf, kindsUsed} = sim;
      const noise = p[6].length - kindsUsed.size, pen = (kindsUsed.size < 2 ? 4 : 1) * noise;
      const score = done.length / (20 + feeOf(p) + pen);
      if (!best || score > best.score) best = {score, p, done, a2, roundOf};
    }
    if (!best) { if (revisit && used.size) { used.clear(); continue; } break; }   // revisit: go back to a property (the only one of its kind) once what it needed has been made elsewhere
    used.add(best.p[0]);
    for (const [x, v] of best.a2) av.set(x, v);
    best.done.forEach(c => { c.done = true; });
    // which structure of this property does each craft: the kinds that cover most of the crafts, so a stop asks for as few structures as possible
    const ks = new Set(best.p[6]), opts = new Map(best.done.map(c => [c, [...c.kinds].filter(k => ks.has(k))]));
    const chosen = [], left = new Set(best.done);
    while (left.size) {
      const cnt = new Map(); for (const c of left) for (const k of opts.get(c)) cnt.set(k, (cnt.get(k) || 0) + 1);
      const top = [...cnt].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0]; chosen.push(top);
      for (const c of [...left]) if (opts.get(c).includes(top)) { c.kind = top; left.delete(c); }
    }
    // a round's crafts are independent of each other, so inside a round the crafts of one structure sit together
    const rank = c => chosen.indexOf(c.kind), key = c => c.item + '|' + JSON.stringify(c.v.ing);
    best.done.sort((x, y) => best.roundOf.get(x) - best.roundOf.get(y) || rank(x) - rank(y) || (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : x.idx - y.idx));
    const seq = [];   // the crafts in the order to do them, the same recipe at the same structure in a row as one line
    for (const c of best.done) { const last = seq[seq.length - 1], k = JSON.stringify(c.v.ing); if (last && last.item === c.item && last.k === k && last.kind === c.kind) last.n++; else seq.push({item: c.item, ing: c.v.ing, n: 1, k, kind: c.kind}); }
    const steps = [];   // the same lines grouped by the structure they are done at
    for (const l of seq) { const last = steps[steps.length - 1], line = {item: l.item, ing: l.ing, n: l.n}; if (last && last.kind === city.kinds[l.kind]) last.crafts.push(line); else steps.push({kind: city.kinds[l.kind], crafts: [line]}); }
    stops.push({
      pid: best.p[0], addr: best.p[1], lat: best.p[2], lng: best.p[3], fee: feeOf(best.p), free: !!(own && own.has(best.p[0])),
      hood: city.hoods[best.p[5]] || '', at: [...new Set(steps.map(x => x.kind))],
      crafts: seq.map(({item, ing, n}) => ({item, ing, n})), steps,
      unlocks: ready.chosen.filter(t => best.done.some(c => c.item === t && c.forT === t)),
    });
  }
  const unsolved = todo.filter(c => !c.done).map(c => c.item);
  const seen = new Set(); stops.forEach(s => { s.unlocks = s.unlocks.filter(t => !seen.has(t) && seen.add(t)); });
  return {stops, fee: stops.reduce((a, s) => a + s.fee, 0), unsolved};
}


// ---- extras (the page only): seasonal amounts you want to hold, and troves not banked yet that you tick ----
// Each copy is planned on the stock the copies before it leave. What can be made today goes first and gets a craft route;
// what cannot is added up as the hunt list.
function extrasContext(craft, city, recipes, places){
  const ctx = makeCtx(craft, city);
  for(const [name, kinds] of Object.entries(places)){
    const ings = recipes.filter(r => r[0] === name).map(r => r[1]); if(!ings.length) continue;
    const at = (kinds || []).filter(k => ctx.kinds.has(k));
    ctx.vers.set(name, ings.map(ing => ({ing, at:at.length ? at : ['?']})));   // '?' = no known place here: planned, never routed
  }
  return ctx;
}
// one more copy of `name` on this stock (the copies already held do not count)
function oneCopy(ctx, name, stock, cost, weigh){
  const s = new Map(stock); s.set(name, 0);
  const r = weigh ? lean(ctx, name, s, cost) : planOne(ctx, name, s);
  const after = weigh ? new Map(r.after) : materialise(r.stock);
  after.set(name, stock.get(name) || 0);
  return {miss:r.miss, missing:r.missing, crafts:r.crafts, after};
}
function addMiss(into, miss){ for(const [x, n] of miss) into.set(x, (into.get(x) || 0) + n); }
const huntList = (ctx, miss) => [...miss].map(([x, n]) => [x, n, ctx.rates && ctx.rates.get(x) > 0 ? 0 : 1, n * sendsFor(ctx.rates, x)]).sort((a, b) => b[3] - a[3] || b[1] - a[1]).map(h => h.slice(0, 3));
const craftList = crafts => { const n = new Map(); for(const [x] of crafts) n.set(x, (n.get(x) || 0) + 1); return [...n]; };

// req: {places:{seasonal name: [structure kinds]}, targets:{seasonal name: how many you want to hold}, picks:[trove names]}
function extras(items, recipes, craft, city, route, own, req){
  const ctx = useRoute(extrasContext(craft, city, recipes, req.places), route), cost = x => sendsFor(ctx.rates, x);
  const stock = new Map(items.map(i => [i[0], i[2]])), file = {items:Object.fromEntries(items.map(i => [i[0], [i[2], i[3], (i[4] || []).length || 1]]))};
  const routeFor = (crafts, names) => crafts.length ? craftRoute(ctx, file, {chosen:names, crafts}, stock, {own:own && new Set(own), maxStops:60, revisit:true}) : null;

  // seasonal: first what can be made today, the item with the tightest ingredients first, then what is still to hunt
  const wants = Object.entries(req.targets).filter(([n]) => ctx.vers.has(n)).map(([name, target]) => ({name, target, held:stock.get(name) || 0, short:Math.max(0, target - (stock.get(name) || 0)), now:0}));
  // share what is scarce: each turn goes to the item that is furthest from its amount, one copy at a time, until none can be made
  let cur = stock; const nowCrafts = [], stuck = new Set();
  for(;;){
    const w = wants.filter(w => w.now < w.short && !stuck.has(w.name)).sort((a, b) => (b.short - b.now) / b.short - (a.short - a.now) / a.short || b.short - a.short)[0];
    if(!w) break;
    const r = oneCopy(ctx, w.name, cur, cost);
    if(r.missing){ stuck.add(w.name); continue; }
    cur = r.after; w.now++; nowCrafts.push(...r.crafts.map(([i, v]) => [i, v, w.name]));
  }
  const left = [];   // what is left of the ingredients after crafting today
  for(const [x, v] of stock){ const a = cur.get(x) || 0; if(a < v && !req.targets[x]) left.push([x, v, a]); }
  const rest = new Map(), restCrafts = [];
  for(const w of wants) for(let i = w.now; i < w.short; i++){ const r = oneCopy(ctx, w.name, cur, cost, i === w.now); cur = r.after; addMiss(rest, r.miss); restCrafts.push(...r.crafts); }
  const season = {wants, left, hunt:huntList(ctx, rest), later:craftList(restCrafts), route:routeFor(nowCrafts, wants.map(w => w.name))};

  // troves not banked yet (never found, or found and never banked), with a known recipe
  const names = [...ctx.vers.keys()].filter(n => !ctx.noSite.has(n) && !(n in req.places) && ctx.vers.get(n).some(v => v.at.length))
    .filter(n => { const it = file.items[n]; return !it || it[1] === 0; });
  const list = names.map(name => { const r = oneCopy(ctx, name, stock, cost); return {name, missing:r.missing}; }).sort((a, b) => a.missing - b.missing || a.name.localeCompare(b.name));
  let s = stock; const ready = [], waiting = [], crafts = [];
  for(const name of (req.picks || []).filter(n => names.includes(n))){
    const r = oneCopy(ctx, name, s, cost, true);
    if(r.missing){ waiting.push(name); continue; }
    s = r.after; ready.push(name); crafts.push(...r.crafts.map(([i, v]) => [i, v, name]));
  }
  const miss = new Map();
  for(const name of waiting){ const r = oneCopy(ctx, name, s, cost, true); s = r.after; addMiss(miss, r.miss); }
  return {season, troves:{list, ready, waiting, hunt:huntList(ctx, miss), route:routeFor(crafts, ready)}};
}

self.TroveGoals = {
  extras,
  // items: [[name, category, quantity, banked level, banking levels]] (the page's inventory; every row is a trove that was found).
  // own: ids of the player's properties (free stops); saved: the memory returned by the last call for this player and city;
  // target: the trove they are after, counted first against all their stock. A goal that is ready also gets its craft route.
  compute(items, craft, city, route, own = null, saved = null, target = null, k = 4){
    const file = {items:Object.fromEntries(items.map(i => [i[0], [i[2], i[3], (i[4] || []).length || 1]]))};
    const ctx = useRoute(makeCtx(craft, city), route), options = candidates(ctx, file).sort();
    if(target && options.includes(target)) saved = {order:[target, ...((saved && saved.order) || []).filter(n => n !== target)], plans:(saved && saved.plans) || {}};
    const list = goals(ctx, file, k, saved, x => sendsFor(ctx.rates, x)), memory = goalMemory(list);
    for(const g of list){
      if(g.ready) g.route = craftRoute(ctx, file, {chosen:[g.name], crafts:g.crafts.map(([i, v]) => [i, v, g.name])}, g.before, {own:own && new Set(own)});
      // what has to be hunted, hardest first: [item, how many, 1 when the city's hunting places do not give it]
      g.hunt = g.miss.map(([x, n]) => [x, n, ctx.rates && ctx.rates.get(x) > 0 ? 0 : 1, n * sendsFor(ctx.rates, x)]).sort((a, b) => b[3] - a[3] || b[1] - a[1]).map(h => h.slice(0, 3));
      delete g.crafts; delete g.before; delete g.plan;
    }
    return {list, memory, options};
  }
};
})();
