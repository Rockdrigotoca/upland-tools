// The swap engine: which collections two players can finish by lending each other properties, what the loan is worth,
// and how to split it. Pure maths, no page and no network, so the same code runs in the browser and in node
// (tools/build_swaps.js writes its answers to data/swaps/pairs.json for Sir Quailbert's /swap).
//
// Money model, per loan (yields per 30 days, scaled by the earning percentage):
//   pot    = the collection's one-time reward + the collection bonus the borrower earns during the loan
//   settle = the UPX the borrower types in Upland's send box so both end level
//   fee    = Upland takes r (5%) on each side of a transfer: the sender is charged settle x (1+r), the receiver gets settle x (1-r)
//   net    = pot - the bonus the lender loses - fees; each ends with net/2
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(); else root.SwapEngine = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  const RARITY = {1:'Standard', 2:'Limited', 3:'Exclusive', 4:'Rare', 5:'Ultra Rare'};
  // Upland's cooldown before a property can leave a collection, by rarity (days).
  const COOLDOWN = {1:0, 2:3, 3:7, 4:14, 5:14};
  const MONTH = 2160;   // yield_per_hour x 2160 = the monthly figure Upland shows
  const DEFAULTS = {days:0, fee:5, earnPct:14.7};

  // Countries for the "different countries" rule; US states fall back to "US".
  const COUNTRY = {Rome:'IT', Florence:'IT', Paris:'FR', 'Saint Denis':'FR', London:'GB', Slough:'GB', Berlin:'DE', Madrid:'ES', Porto:'PT', 'Rio de Janeiro':'BR', 'Sao Paulo':'BR',
    Tokyo:'JP', 'Hong Kong':'HK', Sydney:'AU', Bermuda:'BM', Amsterdam:'NL', Medellin:'CO', 'Buenos Aires':'AR', 'Mexico City':'MX', Toronto:'CA', Vancouver:'CA', Lisbon:'PT', Barcelona:'ES', Dublin:'IE'};
  const country = p => COUNTRY[p.cn] || (p.st && p.st.length === 2 ? 'US' : p.cn);
  function ruleOf(req){
    const r = (req || '').toLowerCase();
    if(/same street/.test(r)) return {k:'same', key:p => p.s};
    if(/same city/.test(r)) return {k:'same', key:p => p.c};
    if(/different countries/.test(r)) return {k:'diff', key:country};
    if(/different .*cit/.test(r)) return {k:'diff', key:p => p.c};
    return {k:'any'};
  }

  // Best set of available properties for a collection, or null if it can't be filled.
  function bestSet(c, elig, used){
    const pool = elig.filter(p => !used.has(p.id));
    if(pool.length < c.amount) return null;
    if(c.rule.k === 'any') return pool.slice(0, c.amount);
    if(c.rule.k === 'diff'){
      const seen = new Set(), out = [];
      for(const p of pool){ const k = c.rule.key(p); if(!seen.has(k)){ seen.add(k); out.push(p); if(out.length === c.amount) return out; } }
      return null;
    }
    let best = null, bestV = -1;
    const groups = new Map();
    for(const p of pool){ const k = c.rule.key(p); (groups.get(k) || groups.set(k, []).get(k)).push(p); }
    for(const g of groups.values()) if(g.length >= c.amount){ const s = g.slice(0, c.amount), v = s.reduce((a, p) => a + p.base, 0); if(v > bestV){ bestV = v; best = s; } }
    return best;
  }

  // Greedy: repeatedly take the collection whose best available set adds the most monthly yield.
  function arrange(D, only){
    const byColl = new Map();
    for(const p of D.props) for(const cid of p.m){ (byColl.get(cid) || byColl.set(cid, []).get(cid)).push(p); }
    for(const arr of byColl.values()) arr.sort((a, b) => b.base - a.base);
    const colls = D.colls.filter(c => byColl.has(c.id) && (!only || only.has(c.id)));
    const used = new Set(), picks = [];
    let open = colls.slice();
    while(open.length){
      let top = null;
      const next = [];
      for(const c of open){
        const s = bestSet(c, byColl.get(c.id), used);
        if(!s) continue;
        const g = s.reduce((a, p) => a + p.base, 0) * (c.yield_boost - 1);
        next.push(c);
        if(!top || g > top.gain) top = {c, set:s, gain:g};
      }
      if(!top || top.gain <= 0) break;
      picks.push(top);
      for(const p of top.set) used.add(p.id);
      open = next.filter(c => c !== top.c);
    }
    return {picks, used, byColl, colls};
  }

  // Pick a set for a collection from own properties first, then friends' spare ones.
  function mixedSet(c, own, spare){
    const pool = [...own, ...spare];
    if(pool.length < c.amount) return null;
    if(c.rule.k === 'any') return pool.slice(0, c.amount);
    if(c.rule.k === 'diff'){
      const seen = new Set(), out = [];
      for(const p of pool){ const k = c.rule.key(p); if(!seen.has(k)){ seen.add(k); out.push(p); if(out.length === c.amount) return out; } }
      return null;
    }
    let best = null, score = -1;
    const groups = new Map();
    for(const p of pool){ const k = c.rule.key(p); (groups.get(k) || groups.set(k, []).get(k)).push(p); }
    for(const g of groups.values()) if(g.length >= c.amount){
      const s = g.slice(0, c.amount), sc = s.filter(p => p.own).length * 1e9 + s.reduce((a, p) => a + p.base, 0);
      if(sc > score){ score = sc; best = s; }
    }
    return best;
  }

  // One loan's money. x = {c, set, borrowed, reward, gain}
  function terms(x, opt){
    opt = {...DEFAULTS, ...opt};
    const days = opt.days > 0 ? opt.days : (COOLDOWN[x.c.category] || 0);
    const f = days / 30, ep = opt.earnPct / 100, r = opt.fee / 100;
    const bonus = x.gain * f * ep;
    const base = x.borrowed.reduce((a, p) => a + p.base, 0) * f * ep;
    const broken = [...new Set(x.borrowed.map(p => p.holds).filter(Boolean))].reduce((a, h) => a + h.gain, 0) * f * ep;
    const pot = x.reward + bonus;
    const settle = (pot + 2 * base + broken) / 2, fee = 2 * r * settle, net = pot - broken - fee;
    return {days, bonus, base, broken, pot, settle, fee, net, half: net / 2, pays: settle * (1 + r), gets: settle * (1 - r)};
  }

  // Everything one member needs from a member list: their properties with monthly base, and the best arrangement.
  // raw = {user, props:[{id, ...propsJson entry}], colls (with rule), active:Set, collected:Set, total}
  function member(raw, colls){
    const me = {user:raw.user, props:raw.props, colls, total:raw.total, active:raw.active, collected:raw.collected};
    me.ar = arrange(me);
    me.ar.where = new Map(me.ar.picks.flatMap(x => x.set.map(p => [p.id, x])));   // property -> collection it holds up
    me.byColl = new Map();
    for(const p of me.props) for(const cid of p.m){ (me.byColl.get(cid) || me.byColl.set(cid, []).get(cid)).push(p); }
    return me;
  }

  // Collections B has never collected and could finish by borrowing up to 3 properties from the other members.
  // opt.burn: ids the lender calls fine to lend (they cost no collection bonus); opt.viewer: whose burn list that is.
  function borrowFor(B, members, colls, opt){
    opt = {...DEFAULTS, ...opt};
    const burn = opt.burn || new Set();
    const isBurner = (L, p) => L.user === opt.viewer && burn.has(p.id);
    const out = [];
    for(const c of colls){
      if(B.active.has(c.id) || B.collected.has(c.id)) continue;
      const own = (B.byColl.get(c.id) || []).slice().sort((a, b) => b.base - a.base).map(p => ({...p, owner:B.user, own:true}));
      if(own.length >= c.amount && bestSet(c, own, new Set())) continue;   // can do it alone
      const spare = members.filter(L => L !== B).flatMap(L => (L.byColl.get(c.id) || []).map(p => {
        const holds = isBurner(L, p) ? undefined : L.ar.where.get(p.id);
        return {...p, owner:L.user, own:false, holds, burner:!holds, cost:p.base + (holds ? holds.gain : 0)};
      })).sort((a, b) => a.cost - b.cost);
      const set = mixedSet(c, own, spare);
      if(!set) continue;
      const borrowed = set.filter(p => !p.own);
      if(!borrowed.length || borrowed.length > 3) continue;
      const x = {c, set, borrowed, borrower:B.user, reward:c.one_time_reward || 0, gain:set.reduce((a, p) => a + p.base, 0) * (c.yield_boost - 1)};
      x.tm = terms(x, opt);
      if(x.tm.pot - x.tm.broken <= 0) continue;   // not worth it even before tax
      out.push(x);
    }
    return out.sort((a, b) => b.tm.net - a.tm.net || a.borrowed.length - b.borrowed.length);
  }

  // Pair a's loans with b's. Tier 1: same rarity; tier 2: any rarity, closest value; the rest are one-sided.
  // Never uses the same property twice. skip: collection ids to leave out (the other player said "not now").
  // Works on candidates {c:{id,category}, tm:{net}, set:[{id, owner}]}, so it also runs on the trimmed data file.
  function pairUp(mine, theirs, a, b, skip){
    skip = skip || new Set();
    const ids = x => x.set.map(p => p.id);
    const used = new Set();
    const free = x => !ids(x).some(i => used.has(i));
    const pairs = [];
    let lm = mine.filter(x => !skip.has(x.c.id)), lt = theirs.filter(x => !skip.has(x.c.id));
    for(const same of [true, false]){
      for(;;){
        let best = null;
        for(const x of lm) for(const y of lt){
          if(same && x.c.category !== y.c.category) continue;
          if(!free(x) || !free(y)) continue;
          if(ids(x).some(i => ids(y).includes(i))) continue;
          const d = Math.abs(x.tm.net - y.tm.net);
          if(!best || d < best.d) best = {a:x, b:y, d};
        }
        if(!best) break;
        pairs.push({...best, tier: same ? 1 : 2}); ids(best.a).concat(ids(best.b)).forEach(i => used.add(i));
        lm = lm.filter(x => x !== best.a); lt = lt.filter(x => x !== best.b);
      }
    }
    return {pairs, soloA: lm.filter(free), soloB: lt.filter(free)};
  }

  // What changes hands for a pair: pay > 0 means a pays b. fee is a percent.
  function balance(pairA, pairB, fee){
    const r = (fee == null ? DEFAULTS.fee : fee) / 100;
    const pay = pairA.tm.settle - pairB.tm.settle;
    return {pay, payer: pay > 0 ? 'a' : 'b', type: Math.abs(pay), charged: Math.abs(pay) * (1 + r), receives: Math.abs(pay) * (1 - r),
      // to put exactly `receives` into the other player's hand: type receives / (1 - r), be charged that x (1 + r)
      toDeliver: amount => ({type: amount / (1 - r), charged: amount / (1 - r) * (1 + r)})};
  }

  return {RARITY, COOLDOWN, MONTH, DEFAULTS, ruleOf, bestSet, arrange, mixedSet, terms, member, borrowFor, pairUp, balance};
});
