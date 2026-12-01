#!/usr/bin/env node
// Builds data/swaps/pairs.json for Sir Quailbert's /swap: for every ordered pair of group members, the collections
// the first could finish by borrowing from the second, with the loan maths. Reads data/collections/ (written by the collections job).
// Usage: node tools/build_swaps.js
const fs = require('fs'), path = require('path');
const E = require('../shared/swap-engine.js');
const root = path.join(__dirname, '..', 'data');
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const state = read('collections/state.json'), propsJson = read('collections/props.json');
const colls = read('collections/collections.json').rows.map(c => ({...c, rule: E.ruleOf(c.requirements)}));
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

const members = state.group.map(user => {
  const u = read(`collections/users/${user}.json`);
  const props = u.props.filter(id => propsJson[id]).map(id => ({id: String(id), ...propsJson[id], base: propsJson[id].y * E.MONTH}));
  return E.member({user, props, total: u.props.length, active: new Set(u.active), collected: new Set(u.collected)}, colls);
});
const collName = new Map(colls.map(c => [c.id, c.name]));
const usedProps = new Set(), cands = {};
for(const A of members) for(const B of members){
  if(A === B) continue;
  const list = E.borrowFor(A, [A, B], colls).map(x => {
    x.set.forEach(p => usedProps.add(p.id));
    return {c: x.c.id, set: x.set.map(p => [p.id, p.owner, p.holds ? p.holds.c.id : 0]),
      tm: Object.fromEntries(Object.entries(x.tm).map(([k, v]) => [k, round(v)]))};
  });
  if(list.length) cands[`${A.user}>${B.user}`] = list;
}
const out = {
  updatedAt: state.updatedAt, built: new Date().toISOString(), fee: E.DEFAULTS.fee, earnPct: E.DEFAULTS.earnPct,
  colls: Object.fromEntries(colls.map(c => [c.id, [c.name, c.category, c.amount, c.yield_boost, c.one_time_reward || 0, c.requirements || '']])),
  props: Object.fromEntries([...usedProps].map(id => [id, [propsJson[id].a, propsJson[id].cn || '']])),
  cands
};
fs.mkdirSync(path.join(root, 'swaps'), {recursive: true});
fs.writeFileSync(path.join(root, 'swaps', 'pairs.json'), JSON.stringify(out));
console.log('pairs with candidates:', Object.keys(cands).length, 'properties:', usedProps.size, 'bytes:', fs.statSync(path.join(root, 'swaps', 'pairs.json')).size);
