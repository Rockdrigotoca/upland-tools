// The two cards under My goals: seasonal amounts you want to hold, and troves not banked yet that you tick.
// The planning itself is TroveGoals.extras (goals.js), run in the goals worker. This file shares the page's globals.
const XT_KEY = 'rut:troves:xtargets', XP_KEY = 'rut:troves:xpicks', XW_KEY = 'rut:troves:xplaces', XO_KEY = 'rut:troves:xopen';
const XS = {
  en:{
    sH:'Seasonal extras', sN:'How many of each you want to hold. Change a number and the plan is worked out again.', have:'You hold', want:'I want', short:'Short', now:'Craft now', after:'You will hold',
    hunt:'Still to hunt', huntNone:'✓ Nothing left to hunt', later:'Crafted after that hunt', left:'Left after crafting today', nowhere:'not given by this city’s hunting places', done:'✓ You hold the amounts you want.',
    none:'Nothing can be crafted today.', noSeason:'This balance has no seasonal items.', where:'Where is {n} crafted?', whereN:'Pick the structure. It is remembered on this device.', choose:'choose…',
    tH:'Not banked yet', tN:'Tick the ones you want. Those you can make today get a craft route; the others are added up as a hunt list. They share your ingredients, in the order you tick them.',
    ready:'✓ all in stock', miss:'{n} to hunt', sel:'Selected', canNow:'✓ Craft today', wait:'Still to hunt for', all:'All banked: nothing on this list.', wait0:'Working it out…', err:'This could not be worked out.', clear:'Clear the ticks',
    note:'Ticks are kept on this device. After crafting, load a new balance.'
  },
  es:{
    sH:'Extras de temporada', sN:'Cuántos quieres tener de cada uno. Cambia un número y el plan se calcula de nuevo.', have:'Tienes', want:'Quiero', short:'Faltan', now:'Fabrica ya', after:'Tendrás',
    hunt:'Falta cazar', huntNone:'✓ No falta cazar nada', later:'Se fabrica después de esa cacería', left:'Te queda tras fabricar hoy', nowhere:'no sale en los sitios de caza de esta ciudad', done:'✓ Ya tienes las cantidades que quieres.',
    none:'Hoy no se puede fabricar nada.', noSeason:'Este balance no tiene artículos de temporada.', where:'¿Dónde se fabrica {n}?', whereN:'Elige la estructura. Se recuerda en este dispositivo.', choose:'elige…',
    tH:'Sin bancar todavía', tN:'Marca los que quieras. Los que puedes hacer hoy reciben ruta de fabricación; los demás se suman en una lista de caza. Comparten tus ingredientes, en el orden en que los marcas.',
    ready:'✓ tienes todo', miss:'{n} por cazar', sel:'Seleccionado', canNow:'✓ Fabrica hoy', wait:'Todavía falta cazar para', all:'Todo bancado: no hay nada en esta lista.', wait0:'Calculando…', err:'No se pudo calcular.', clear:'Quitar las marcas',
    note:'Las marcas se guardan en este dispositivo. Después de fabricar, carga un balance nuevo.'
  }
};
const xt = (k, v) => String((XS[Site.lang()] || XS.en)[k] || XS.en[k]).replace(/\{(\w+)\}/g, (_, n) => v[n]);
let XTARGET = store.get(XT_KEY, {}), XPICK = store.get(XP_KEY, {}), XPLACE = store.get(XW_KEY, {}), XOPEN = store.get(XO_KEY, {}), XRES = {key:null, res:null, busy:null}, XWORK = null, XBASE = null;

const xSeasonal = () => DATA.items.filter(i => i[1] === 'seasonal');
function xTargets(){
  const mine = XTARGET[SRC] || {}, out = {};
  for(const [name, , q, lvl, th] of xSeasonal()){
    const def = XBASE && XBASE.items[name];
    out[name] = mine[name] != null ? mine[name] : SRC === 'rock' && def && def.rock != null ? def.rock : Math.max(q, (th || [])[Math.min(lvl, 3)] || q);
  }
  return out;
}
const xPlaces = craft => Object.fromEntries(xSeasonal().map(([n]) => {
  const known = (XBASE && XBASE.items[n] && XBASE.items[n].kinds) || [...new Set(((craft && craft.troves[n]) || []).flatMap(v => v.at))];
  return [n, XPLACE[n] ? [XPLACE[n]] : known];
}));
const xKey = () => [SRC, goalCity(), DATA.date, DATA.items.map(i => i[2] + '.' + i[3]).join(), JSON.stringify([xTargets(), XPICK[SRC] || [], XPLACE])].join('|');
const xGet = u => fetch(u).then(x => x.ok ? x.json() : null).catch(() => null);
function ensureExtras(){
  if(!XBASE){ XBASE = {items:{}, loading:true}; xGet('../data/helper/seasonal-places.json').then(d => { XBASE = d || {items:{}}; draw(); }); }
  if(XBASE.loading) return;
  const key = xKey();
  if(XRES.key === key || XRES.busy === key) return;
  XRES.busy = key;
  const cid = goalCity(), items = DATA.items, recipes = DATA.recipes;
  const own = SRC === 'rock' && OWN ? OWN.filter(r => String(r[2]).toLowerCase() === cityName().toLowerCase()).map(r => String(r[0])) : null;
  Promise.all([GCRAFT || xGet('../data/helper/craft-data.json'), xGet(`../data/helper/craft/${cid}.json`), xGet(`../data/helper/routes/${cid}.json`)]).then(([craft, city, route]) => {
    if(XRES.busy !== key) return;
    GCRAFT = craft;
    const done = (res) => { if(XRES.busy !== key) return; XRES = {key, res, kinds:city ? city.kinds : [], places:craft ? xPlaces(craft) : {}, busy:null}; draw(); };
    if(!craft || !city) return done(null);
    if(!XWORK) XWORK = new Worker('goals-worker.js');
    XWORK.onmessage = e => { if(e.data.key === key) done(e.data.extras); };
    XWORK.onerror = () => done(null);
    XWORK.postMessage({key, items, recipes, craft, city, route, own, extras:{places:xPlaces(craft), targets:xTargets(), picks:XPICK[SRC] || []}});
  });
}
const xHunt = list => list.map(([n, q, nowhere]) => `<div class="row" style="justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid rgba(128,128,128,.3)"><span>${thumb(n)}${esc(n)}${nowhere ? ` <span class="small muted">${esc(xt('nowhere'))}</span>` : ''}</span><b>${n0(q)}</b></div>`).join('');
const xFold = (id, title, sum, body) => `<details class="card fold" data-xo="${id}" style="margin:8px 0"${XOPEN[id] ? ' open' : ''}><summary>${esc(title)} <span class="fc">${esc(sum)}</span></summary>${body}</details>`;
const xRoute = (id, route) => route && route.stops.length ? goalRoute({name:id + '|' + DATA.date, route}, true) : '';

function xSeasonCard(res){
  const s = res.season;
  if(!s.wants.length) return xFold('season', '🎄 ' + xt('sH'), '', `<p class="muted small">${esc(xt('noSeason'))}</p>`);
  const unknown = s.wants.filter(w => !(XRES.places[w.name] || []).some(k => XRES.kinds.includes(k)));
  // one block per item, not a table: it has to fit a phone with big letters
  const rows = s.wants.map(w => `<div style="padding:10px 0;border-bottom:1px solid rgba(128,128,128,.3)">
    <div class="row" style="justify-content:space-between;gap:10px;flex-wrap:wrap"><b>${thumb(w.name)}${esc(w.name)}</b><label class="row" style="gap:8px">${esc(xt('want'))} <input type="number" min="0" max="999" inputmode="numeric" data-xwant="${esc(w.name)}" value="${w.target}" style="width:5em;font-size:1rem"></label></div>
    <div class="small" style="margin-top:6px">${esc(xt('have'))} <b>${n0(w.held)}</b> · ${esc(xt('short'))} <b>${n0(w.short)}</b> · ${esc(xt('now'))} <b>${n0(w.now)}</b> · ${esc(xt('after'))} <b>${n0(w.held + w.now)}</b></div></div>`).join('');
  const short = s.wants.reduce((a, w) => a + w.short, 0), now = s.wants.reduce((a, w) => a + w.now, 0);
  return xFold('season', '🎄 ' + xt('sH'), short ? `${xt('now')}: ${now} / ${short}` : xt('done'), `
    <p class="small muted">${esc(xt('sN'))}</p>
    ${rows}
    ${unknown.map(w => `<p class="small"><label>${esc(xt('where', {n:w.name}))} <select data-xwhere="${esc(w.name)}"><option value="">${esc(xt('choose'))}</option>${XRES.kinds.map(k => `<option>${esc(k)}</option>`).join('')}</select></label> <span class="muted">${esc(xt('whereN'))}</span></p>`).join('')}
    ${short ? (now ? xRoute('extras-season', s.route) : `<p class="small muted">${esc(xt('none'))}</p>`) : ''}
    ${s.left.length && now ? `<details class="more"><summary>${esc(xt('left'))}</summary><div class="small">${s.left.map(([n, a, b]) => `<div>${esc(n)}: ${n0(a)} → <b>${n0(b)}</b></div>`).join('')}</div></details>` : ''}
    ${short ? `<p class="small" style="margin:10px 0 2px"><b>${esc(s.hunt.length ? xt('hunt') : xt('huntNone'))}</b></p>${xHunt(s.hunt)}` : ''}
    ${s.later.length ? `<p class="small muted">${esc(xt('later'))}: ${esc(s.later.map(([n, q]) => q + ' ' + n).join(', '))}</p>` : ''}`);
}
function xTroveCard(res){
  const T = res.troves, picks = XPICK[SRC] || [];
  if(!T.list.length) return xFold('troves', '🏦 ' + xt('tH'), '', `<p class="muted small">${esc(xt('all'))}</p>`);
  return xFold('troves', '🏦 ' + xt('tH'), String(T.list.length), `
    <p class="small muted">${esc(xt('tN'))}</p>
    ${T.list.map(x => `<label style="display:flex;gap:10px;align-items:center;justify-content:space-between;padding:7px 0;border-bottom:1px solid rgba(128,128,128,.3)"><span style="display:flex;gap:10px;align-items:center"><input type="checkbox" data-xpick="${esc(x.name)}"${picks.includes(x.name) ? ' checked' : ''} style="width:1.3em;height:1.3em"> <span>${thumb(x.name)}${esc(x.name)}</span></span><span class="small">${x.missing ? esc(xt('miss', {n:n0(x.missing)})) : `<b>${esc(xt('ready'))}</b>`}</span></label>`).join('')}
    ${picks.length ? `<p style="margin:8px 0"><button type="button" class="btn small" id="xclear">${esc(xt('clear'))}</button></p>` : ''}
    ${T.ready.length ? `<p class="small" style="margin:10px 0 0"><b>${esc(xt('canNow'))}:</b> ${esc(T.ready.join(', '))}</p>${xRoute('extras-troves', T.route)}` : ''}
    ${T.waiting.length ? `<p class="small" style="margin:10px 0 2px"><b>${esc(xt('wait'))}:</b> ${esc(T.waiting.join(', '))}</p>${xHunt(T.hunt)}` : ''}
    <p class="hint">${esc(xt('note'))}</p>`);
}
function extrasCards(){
  ensureExtras();
  if(XBASE.loading || XRES.key !== xKey()) return `<div class="card muted" style="margin:8px 0">${esc(xt('wait0'))}</div>`;
  if(!XRES.res) return `<div class="card status err" style="margin:8px 0">${esc(xt('err'))}</div>`;
  return xSeasonCard(XRES.res) + xTroveCard(XRES.res);
}
document.addEventListener('change', e => {
  const el = e.target;
  if(el.dataset.xwant != null){ const n = Math.max(0, Math.min(999, parseInt(el.value, 10) || 0)); (XTARGET[SRC] = XTARGET[SRC] || {})[el.dataset.xwant] = n; store.set(XT_KEY, XTARGET); draw(); }
  if(el.dataset.xwhere != null && el.value){ XPLACE[el.dataset.xwhere] = el.value; store.set(XW_KEY, XPLACE); draw(); }
  if(el.dataset.xpick != null){ const rest = (XPICK[SRC] || []).filter(n => n !== el.dataset.xpick); XPICK[SRC] = el.checked ? [...rest, el.dataset.xpick] : rest; store.set(XP_KEY, XPICK); draw(); }
});
document.addEventListener('click', e => { if(e.target.id === 'xclear'){ XPICK[SRC] = []; store.set(XP_KEY, XPICK); draw(); } });
document.addEventListener('toggle', e => { const d = e.target.closest && e.target.closest('[data-xo]'); if(d && e.target === d){ XOPEN[d.dataset.xo] = d.open; store.set(XO_KEY, XOPEN); } }, true);
