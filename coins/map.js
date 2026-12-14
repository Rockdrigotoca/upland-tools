// The Nomentano map: every lot from Upland's outlines, lit when it has its coin. It gets richer at 25, 50, 75 and 100 %.
(function(){
"use strict";
const {t, esc, store} = Site;
Site.register({
  en:{
    m_loading:'Drawing Nomentano…', m_none:'The map data is not there yet.', m_count:'{n} of {total} lots have their coin', m_next:'{n} lots to go to {goal}', m_coins:'{n} coins',
    m_done:'Nomentano is complete!', m_now:'Now', m_preview:'Preview', m_previewNote:'Preview: this is how it will look at {p}. Not real yet.',
    m_finish:'🏁 Declare it complete', m_finishAsk:'Show Nomentano as complete from now on? You can undo it.', m_unfinish:'Undo “complete”', m_finished:'You declared it complete on {date}.',
    m_save:'📷 Save as picture', m_copy:'Copy link #{n}', m_copied:'✓ Copied #{n}, copy again', m_toggle:'Tap a colour to show or hide it', m_reset:'Whole map', m_in:'Zoom in', m_out:'Zoom out', m_search:'Light up a player’s lots',
    m_lHas:'has its coin', m_lMine:'yours', m_lWait:'coin on the way', m_lNo:'no coin yet', m_lSkip:'not buying',
    m_hint:'Drag to move, pinch or scroll to zoom, tap a lot to see whose it is.', m_missing:'{n} of their lots still without a coin', m_allSet:'all their lots have a coin', m_place:'Open and place',
    m_picTitle:'Nomentano Coins', m_picPreview:'PREVIEW'
  },
  es:{
    m_loading:'Dibujando Nomentano…', m_none:'Todavía no están los datos del mapa.', m_count:'{n} de {total} lotes ya tienen su moneda', m_next:'faltan {n} lotes para {goal}', m_coins:'{n} monedas',
    m_done:'¡Nomentano está completo!', m_now:'Ahora', m_preview:'Vista previa', m_previewNote:'Vista previa: así se verá al {p}. Todavía no es real.',
    m_finish:'🏁 Declararlo completo', m_finishAsk:'¿Mostrar Nomentano como completo desde ahora? Se puede deshacer.', m_unfinish:'Deshacer “completo”', m_finished:'Lo declaraste completo el {date}.',
    m_save:'📷 Guardar como imagen', m_copy:'Copiar enlace #{n}', m_copied:'✓ Copiado #{n}, copiar otra vez', m_toggle:'Toca un color para mostrarlo u ocultarlo', m_reset:'Todo el mapa', m_in:'Acercar', m_out:'Alejar', m_search:'Iluminar los lotes de un jugador',
    m_lHas:'con su moneda', m_lMine:'tuyo', m_lWait:'moneda en camino', m_lNo:'sin moneda', m_lSkip:'no compra',
    m_hint:'Arrastra para mover, pellizca o gira la rueda para acercar, toca un lote para ver de quién es.', m_missing:'{n} de sus lotes siguen sin moneda', m_allSet:'todos sus lotes tienen moneda', m_place:'Abrir y poner',
    m_picTitle:'Monedas de Nomentano', m_picPreview:'VISTA PREVIA'
  }
});

const C = {
  lot:'#222a42', edge:'#3a4566', gold:'#ffd84d', goldEdge:'#fff2b0', soft:'#a8842c', mine:'#e05a00', mineEdge:'#ffffff',
  wait:'#c9a24a', skip:'#171c2b', cross:'#76809c', find:'#4de1ff', coin:'#8a6100'
};
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

let MAP = null, LOTS = [], BOUNDS = null, HULL = [], STATE = null, finishedOnSite = null;
const off = store.get('rut:coins:off', {});   // legend entries you have switched off
let preview = 0, query = '', picked = null, view = null, el = null, cv = null, base = null, party = 0, timer = null;

const local = () => store.get('rut:coins:finished', null);
const finished = () => local() || finishedOnSite;

async function fetchJson(url){ const r = await fetch(url, {cache:'no-cache'}); if(!r.ok) throw new Error(r.status); return r.json(); }

function prepare(data){
  const all = data.rows.flatMap(r => r[1]);
  const lng0 = all.reduce((a, p) => a + p[0], 0) / all.length, lat0 = all.reduce((a, p) => a + p[1], 0) / all.length;
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  const xy = (lng, lat) => [(lng - lng0) * kx, -(lat - lat0) * ky];   // metres, north up
  LOTS = data.rows.filter(r => r[1].length > 2).map(([id, ring, bs]) => {
    const pts = ring.map(p => xy(p[0], p[1]));
    const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    const buildings = bs.map(([lat, lng, turn, scale, k, built]) => {
      const f = data.footprints[k]; if(!f || !lat) return null;
      const [x, y] = xy(lng, lat), ca = Math.cos(turn), sa = Math.sin(turn), s = scale || 1;
      return {built, pts:f.map(([px, py]) => [x + (px * ca + py * sa) * s, y - (px * sa - py * ca) * s])};
    }).filter(Boolean);
    let h = 2166136261; for(const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);   // a fixed shuffle for the previews
    return {id, pts, c, r:Math.sqrt(area(pts) / Math.PI), buildings, rank:h >>> 0};
  });
  const xs = LOTS.flatMap(l => l.pts.map(p => p[0])), ys = LOTS.flatMap(l => l.pts.map(p => p[1]));
  BOUNDS = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  HULL = hull(LOTS.flatMap(l => l.pts));
  MAP = data;
}
const area = p => Math.abs(p.reduce((a, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return a + x * v - u * y; }, 0)) / 2;
function hull(points){
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => { const h = []; for(const q of list){ while(h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return [...half(p), ...half(p.reverse())];
}

// What is lit, and which look we are on: 0 night, 1 (25 %) border, 2 (50 %) buildings and twinkles, 3 (75 %) sunset, 4 finished.
function scene(){
  const total = LOTS.length, real = LOTS.filter(l => STATE.lit.has(l.id)).length;
  let lit = STATE.lit;
  if(preview){
    lit = new Set(STATE.lit);
    let n = real; const goal = Math.round(total * preview / 4);
    for(const l of [...LOTS].sort((a, b) => a.rank - b.rank)){ if(n >= goal) break; if(!lit.has(l.id)){ lit.add(l.id); n++; } }
  }
  const count = preview ? Math.round(total * preview / 4) : real;
  const level = preview || (finished() || real >= total ? 4 : Math.floor(real * 4 / total));
  return {total, real, count, level, lit};
}

const path = (g, pts) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); };

function stripes(g, colour){
  const tile = document.createElement('canvas'); tile.width = tile.height = 8;
  const c = tile.getContext('2d'); c.strokeStyle = colour; c.lineWidth = 3;
  for(const o of [-8, 0, 8]){ c.beginPath(); c.moveTo(o, 8); c.lineTo(o + 8, 0); c.stroke(); }
  return g.createPattern(tile, 'repeat');
}

function background(g, w, h, level){
  const sky = g.createLinearGradient(0, 0, 0, h);
  const stops = level >= 4 ? ['#3a2a05', '#1c1503'] : level === 3 ? ['#2a1650', '#8a2f66'] : ['#0b1020', '#111a30'];
  sky.addColorStop(0, stops[0]); sky.addColorStop(1, stops[1]);
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = sky; g.fillRect(0, 0, w, h);
}

// Draws the whole scene with the given view {k: pixels per metre, x, y: offset}.
function paint(g, w, h, v, s){
  background(g, w, h, s.level);
  g.setTransform(v.k, 0, 0, v.k, v.x, v.y);
  const px = n => n / v.k, hatch = stripes(g, C.wait);
  if(hatch.setTransform) hatch.setTransform(new DOMMatrix().scale(1 / v.k));
  if(s.level >= 1){
    path(g, HULL);
    g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,216,77,.25)'; g.lineWidth = px(16); g.stroke();
    g.strokeStyle = C.gold; g.lineWidth = px(4); g.stroke();
  }
  const q = query, found = l => q && STATE.info.get(l.id)?.u.includes(q);
  for(const l of LOTS){
    const lit = s.lit.has(l.id), mine = !off.mine && STATE.mine.has(l.id), has = lit && (mine || !off.has);
    const waiting = !lit && !off.wait && !preview && STATE.pending.has(l.id), skip = !lit && !off.skip && !preview && STATE.skip.has(l.id);
    if(off.none && !lit && !waiting && !skip && !mine) continue;
    g.globalAlpha = q && !found(l) ? .3 : 1;
    path(g, l.pts);
    g.fillStyle = has ? (mine ? C.mine : C.gold) : skip ? C.skip : s.level >= 4 ? C.soft : C.lot;
    if(has && s.level < 2){ g.shadowColor = mine ? C.mine : C.gold; g.shadowBlur = 14; }
    g.fill(); g.shadowBlur = 0;
    if(waiting){ g.fillStyle = hatch; g.fill(); }
    g.strokeStyle = has ? C.goldEdge : C.edge; g.lineWidth = px(1); g.stroke();
    if(skip){
      const r = l.r * .5; g.strokeStyle = C.cross; g.lineWidth = px(2); g.beginPath();
      g.moveTo(l.c[0] - r, l.c[1] - r); g.lineTo(l.c[0] + r, l.c[1] + r); g.moveTo(l.c[0] + r, l.c[1] - r); g.lineTo(l.c[0] - r, l.c[1] + r); g.stroke();
    }
  }
  g.globalAlpha = 1;
  if(s.level >= 2){   // buildings standing up: a shadow, then the roof a little higher
    const lift = 3;
    for(const l of LOTS) for(const b of l.buildings){
      g.fillStyle = 'rgba(0,0,0,.4)'; path(g, b.pts); g.fill();
      path(g, b.pts.map(([x, y]) => [x - lift * .4, y - lift]));
      g.fillStyle = b.built ? (s.level >= 4 ? '#fff0c2' : '#8d9ac4') : 'rgba(141,154,196,.35)'; g.fill();
      g.strokeStyle = '#1a2036'; g.lineWidth = px(.75); g.stroke();
    }
  }
  for(const l of LOTS){
    const has = s.lit.has(l.id) && (!off.has || (!off.mine && STATE.mine.has(l.id)));
    if(!off.mine && STATE.mine.has(l.id)){ path(g, l.pts); g.strokeStyle = C.mineEdge; g.lineWidth = px(2.5); g.stroke(); }
    if(found(l) || picked === l.id){ path(g, l.pts); g.strokeStyle = C.find; g.lineWidth = px(3.5); g.stroke(); }
    if(!has) continue;
    const r = Math.max(px(2.2), Math.min(l.r * .42, px(11)));
    g.globalAlpha = q && !found(l) ? .3 : 1;
    g.beginPath(); g.arc(l.c[0], l.c[1], r, 0, 7); g.fillStyle = '#ffe98a'; g.fill(); g.lineWidth = r * .28; g.strokeStyle = C.coin; g.stroke();
    if(r * v.k > 5){ g.beginPath(); g.arc(l.c[0], l.c[1], r * .45, 0, 7); g.lineWidth = r * .14; g.stroke(); }
    g.globalAlpha = 1;
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

function stamp(g, x, y, r){   // the big 100 % coin
  g.save();
  g.shadowColor = '#000'; g.shadowBlur = r * .3;
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = C.gold; g.fill(); g.shadowBlur = 0;
  g.lineWidth = r * .12; g.strokeStyle = C.coin; g.stroke();
  g.beginPath(); g.arc(x, y, r * .76, 0, 7); g.lineWidth = r * .04; g.stroke();
  g.fillStyle = '#4a3400'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `800 ${r * .5}px system-ui,sans-serif`; g.fillText('100%', x, y - r * .08);
  g.font = `700 ${r * .16}px system-ui,sans-serif`; g.fillText('NOMENTANO', x, y + r * .33);
  g.restore();
}

// The legend on the saved picture, in the empty corner under the title: only what the picture actually shows.
function pictureLegend(g, s, x, y){
  const has = id => !preview && [...STATE[id]].some(l => !s.lit.has(l));
  const rows = [
    !off.has && ['has', 'm_lHas'],
    !off.mine && ['mine', 'm_lMine'],
    !off.wait && has('pending') && ['wait', 'm_lWait'],
    !off.none && s.lit.size < s.total && ['none', 'm_lNo'],
    !off.skip && has('skip') && ['skip', 'm_lSkip']
  ].filter(Boolean);
  const size = 52;
  g.textBaseline = 'middle'; g.font = '600 40px system-ui,sans-serif';
  rows.forEach(([kind, label], i) => {
    const top = y + i * 78;
    g.beginPath(); g.rect(x, top, size, size);
    g.fillStyle = kind === 'has' ? C.gold : kind === 'mine' ? C.mine : kind === 'skip' ? C.skip : kind === 'none' && s.level >= 4 ? C.soft : C.lot;
    g.fill();
    if(kind === 'wait'){ g.fillStyle = stripes(g, C.wait); g.fill(); }
    g.lineWidth = kind === 'mine' ? 5 : 2; g.strokeStyle = kind === 'mine' ? C.mineEdge : kind === 'has' ? C.goldEdge : '#76809c'; g.stroke();
    const cx = x + size / 2, cy = top + size / 2;
    if(kind === 'has'){ g.beginPath(); g.arc(cx, cy, 15, 0, 7); g.lineWidth = 5; g.strokeStyle = C.coin; g.stroke(); }
    if(kind === 'skip'){ g.beginPath(); g.moveTo(cx - 13, cy - 13); g.lineTo(cx + 13, cy + 13); g.moveTo(cx + 13, cy - 13); g.lineTo(cx - 13, cy + 13); g.lineWidth = 5; g.strokeStyle = C.cross; g.stroke(); }
    g.fillStyle = '#e8ecf8'; g.fillText(t(label), x + size + 24, cy + 2);
  });
  g.textBaseline = 'alphabetic';
}

// ---- on screen
function fit(w, h, pad){
  const [x0, y0, x1, y1] = BOUNDS, k = Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0));
  return {k, x:w / 2 - k * (x0 + x1) / 2, y:h / 2 - k * (y0 + y1) / 2};
}
function size(){
  const box = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
  if(!box.width) return false;
  const w = Math.round(box.width * d), h = Math.round(box.height * d);
  if(cv.width !== w || cv.height !== h){ cv.width = w; cv.height = h; view = null; }
  return true;
}
let queued = false, current = null;
function redraw(){
  if(queued) return; queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if(!el?.isConnected || !STATE || !size()) return;
    view ||= fit(cv.width, cv.height, 16);
    current = scene();
    base ||= document.createElement('canvas');
    base.width = cv.width; base.height = cv.height;
    paint(base.getContext('2d'), base.width, base.height, view, current);
    frame();
    animate();
  });
}
// The still picture, plus what moves: twinkles from 50 %, confetti when it is finished.
function frame(){
  const g = cv.getContext('2d'), s = current, now = performance.now();
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(base, 0, 0);
  if(!still && s.level >= 2){
    const lit = LOTS.filter(l => s.lit.has(l.id));
    for(let i = 0; i < Math.min(lit.length, 6 * s.level); i++){
      const step = now / 900 + i * .37, l = lit[(Math.floor(step) * 7919 + i * 104729) % lit.length], a = Math.sin((step % 1) * Math.PI);
      const x = view.x + l.c[0] * view.k, y = view.y + l.c[1] * view.k, r = cv.width * .012 * a;
      g.strokeStyle = `rgba(255,255,255,${a})`; g.lineWidth = 2; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
    }
  }
  if(s.level >= 4) stamp(g, cv.width - cv.width * .14, cv.width * .14, cv.width * .11);
  if(party > now){
    const age = 1 - (party - now) / 6000;
    for(let i = 0; i < 220; i++){
      const x = ((i * 97.13) % 100) / 100 * cv.width + Math.sin(now / 300 + i) * 12;
      const y = (((i * 57.77) % 100) / 100 - 1 + age * 2.2) * cv.height;
      g.fillStyle = ['#ffd84d', '#ffffff', '#4de1ff', '#ff8ac0'][i % 4];
      g.save(); g.translate(x, y); g.rotate(now / 200 + i); g.fillRect(-5, -3, 10, 6); g.restore();
    }
  }
}
function animate(){
  clearInterval(timer); timer = null;
  if(still || !current || (current.level < 2 && party < performance.now())) return;
  timer = setInterval(() => {
    if(!el?.isConnected){ clearInterval(timer); return; }
    if(!document.hidden) frame();
  }, 60);
}

// ---- the parts around the canvas
function goals(total){
  return [[50], [100], [250], [Math.ceil(total * .25), '25%'], [Math.ceil(total * .5), '50%'], [Math.ceil(total * .75), '75%'], [total, '100%']].sort((a, b) => a[0] - b[0]);
}
function chrome(){
  if(!STATE || !LOTS.length) return;
  const s = scene(), num = v => Number(v).toLocaleString(Site.locale());
  const left = goals(s.total).filter(g => g[0] > s.count);
  const small = left[0], big = left.find(g => g[1]);
  const goal = g => g[1] || t('m_coins', {n:num(g[0])});
  el.querySelector('#m-count').innerHTML = (s.level >= 4 ? `<div class="m-done">${esc(t('m_done'))}</div>` : small ?
    `<div class="m-next">${esc(t('m_next', {n:num(small[0] - s.count), goal:goal(small)}))}</div>${big && big !== small ? `<div class="small muted">${esc(t('m_next', {n:num(big[0] - s.count), goal:big[1]}))}</div>` : ''}` : '')
    + `<div class="small muted">${esc(t('m_count', {n:num(s.count), total:num(s.total)}))}</div>`
    + (preview ? `<div class="m-warn">⚠ ${esc(t('m_previewNote', {p:preview * 25 + '%'}))}</div>` : '')
    + (!preview && local() ? `<div class="small muted">${esc(t('m_finished', {date:new Date(local()).toLocaleDateString(Site.locale())}))}</div>` : '');
  el.querySelectorAll('[data-pv]').forEach(b => b.classList.toggle('on', Number(b.dataset.pv) === preview));
  el.querySelector('#m-finish').textContent = t(local() ? 'm_unfinish' : 'm_finish');
  const info = picked && STATE.info.get(picked), box = el.querySelector('#m-info');
  if(!info){ box.innerHTML = `<span class="muted small">${esc(t('m_hint'))}</span>`; return; }
  const has = STATE.lit.has(picked), g = STATE.give.get(picked);
  const missing = [...STATE.info].filter(([id, i]) => i.u === info.u && !STATE.lit.has(id)).length;
  box.innerHTML = `<b>${esc(info.address)}</b> · ${esc(info.u)} · ${has ? '✓ ' + esc(t('m_lHas')) : '○ ' + esc(t('m_lNo'))}
    <div class="small muted">${esc(missing ? t('m_missing', {n:missing}) : t('m_allSet'))}</div>`
    + (g && !has ? `<button type="button" class="btn small${g.copied ? '' : ' primary'}" data-act="link" data-u="${esc(picked)}">${esc(t(g.copied ? 'm_copied' : 'm_copy', {n:g.coin[1]}))}</button>` : '');
}
const update = () => { chrome(); redraw(); };

function build(){
  el = document.createElement('section');
  const legend = [['#ffd84d', 'm_lHas', 'has'], [C.mine, 'm_lMine', 'mine'], ['wait', 'm_lWait', 'wait'], [C.lot, 'm_lNo', 'none'], ['skip', 'm_lSkip', 'skip']];
  el.innerHTML = `<div id="m-count" class="m-count"></div>
    <div class="tools-bar"><span class="seg">${[0, 1, 2, 3, 4].map(n => `<button type="button" data-pv="${n}">${n ? n * 25 + '%' : esc(t('m_now'))}</button>`).join('')}</span>
      <span class="small muted">${esc(t('m_preview'))}</span></div>
    <div class="tools-bar"><input type="search" id="m-q" placeholder="${esc(t('m_search'))}" value="${esc(query)}">
      <button type="button" class="btn small" data-z="1.5" aria-label="${esc(t('m_in'))}">＋</button><button type="button" class="btn small" data-z="0.67" aria-label="${esc(t('m_out'))}">－</button>
      <button type="button" class="btn small" data-z="0">${esc(t('m_reset'))}</button></div>
    <canvas class="m-canvas" role="img" aria-label="Nomentano"></canvas>
    <div class="keys" style="margin:8px 0">${legend.map(([c, k, id]) => `<button type="button" data-k="${id}" aria-pressed="${!off[id]}" title="${esc(t('m_toggle'))}"><em class="${c === 'wait' ? 'm-wait' : c === 'skip' ? 'm-skip' : ''}${k === 'm_lMine' ? ' m-mine' : ''}" style="${c.startsWith('#') ? 'background:' + c : ''}">${c === 'skip' ? '✕' : ''}</em>${esc(t(k))}</button>`).join('')}</div>
    <div id="m-info" class="card" style="margin:0 0 10px"></div>
    <div class="tools-bar"><button type="button" class="btn primary" id="m-pic">${esc(t('m_save'))}</button><button type="button" class="btn" id="m-finish"></button></div>`;
  cv = el.querySelector('canvas');

  el.addEventListener('click', e => {
    const pv = e.target.closest('[data-pv]'), z = e.target.closest('[data-z]');
    if(pv){ preview = Number(pv.dataset.pv); party = preview === 4 ? performance.now() + 6000 : 0; update(); }
    if(z){ const f = Number(z.dataset.z); if(!f) view = null; else zoom(f, cv.width / 2, cv.height / 2); redraw(); }
    const k = e.target.closest('[data-k]');
    if(k){ off[k.dataset.k] = !off[k.dataset.k]; k.setAttribute('aria-pressed', !off[k.dataset.k]); store.set('rut:coins:off', off); redraw(); }
    if(e.target.closest('#m-finish')){
      if(local()) store.set('rut:coins:finished', null);
      else if(confirm(t('m_finishAsk'))){ store.set('rut:coins:finished', new Date().toISOString()); preview = 0; party = performance.now() + 6000; }
      update();
    }
    if(e.target.closest('#m-pic')) save();
  });
  el.querySelector('#m-q').addEventListener('input', e => { query = e.target.value.trim().toLowerCase(); redraw(); });

  // Drag to move, two fingers or the wheel to zoom, a tap to pick a lot.
  const fingers = new Map(); let moved = 0;
  const at = e => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) * cv.width / b.width, (e.clientY - b.top) * cv.height / b.height]; };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); if(!fingers.size) moved = 0; fingers.set(e.pointerId, at(e)); });
  cv.addEventListener('pointermove', e => {
    const was = fingers.get(e.pointerId); if(!was || !view) return;
    const now = at(e), other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    moved += Math.hypot(now[0] - was[0], now[1] - was[1]);
    if(other){
      const d0 = Math.hypot(was[0] - other[0], was[1] - other[1]), d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
      if(d0 > 0) zoom(d1 / d0, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    } else { view.x += now[0] - was[0]; view.y += now[1] - was[1]; }
    fingers.set(e.pointerId, now); redraw();
  });
  cv.addEventListener('pointerup', e => {
    const [x, y] = at(e);
    if(fingers.size === 1 && moved < 10 && view){
      const p = [(x - view.x) / view.k, (y - view.y) / view.k];
      picked = LOTS.find(l => inside(p, l.pts))?.id || null; update();
    }
    fingers.delete(e.pointerId);
  });
  cv.addEventListener('pointercancel', e => fingers.delete(e.pointerId));
  cv.addEventListener('wheel', e => { e.preventDefault(); if(view){ zoom(Math.exp(-e.deltaY * .0015), ...at(e)); redraw(); } }, {passive:false});
  addEventListener('resize', redraw);
}
function zoom(f, x, y){
  const min = fit(cv.width, cv.height, 16).k * .8, k = Math.max(min, Math.min(min * 30, view.k * f)), g = k / view.k;
  view = {k, x:x - (x - view.x) * g, y:y - (y - view.y) * g};
}
function inside([x, y], pts){
  let c = false;
  for(let i = 0, j = pts.length - 1; i < pts.length; j = i++){
    const [a, b] = pts[i], [d, e] = pts[j];
    if((b > y) !== (e > y) && x < (d - a) * (y - b) / (e - b) + a) c = !c;
  }
  return c;
}

function save(){
  const W = 2000, top = 260, mapH = 2000, out = document.createElement('canvas'), s = scene();
  out.width = W; out.height = top + mapH;
  const map = document.createElement('canvas'); map.width = W; map.height = mapH;
  const keep = [query, picked]; query = ''; picked = null;
  paint(map.getContext('2d'), W, mapH, fit(W, mapH, 60), s);
  [query, picked] = keep;
  const g = out.getContext('2d'), num = v => Number(v).toLocaleString(Site.locale());
  g.fillStyle = '#0b1020'; g.fillRect(0, 0, W, out.height); g.drawImage(map, 0, top);
  g.fillStyle = '#fff'; g.font = '800 84px system-ui,sans-serif'; g.fillText((preview ? t('m_picPreview') + ' · ' : '') + t('m_picTitle'), 60, 110);
  g.fillStyle = C.gold; g.font = '700 56px system-ui,sans-serif';
  const pct = s.level >= 4 ? '100%' : (s.count * 100 / s.total).toLocaleString(Site.locale(), {maximumFractionDigits:1}) + '%';
  g.fillText(s.level >= 4 ? t('m_done') : `${pct} · ${t('m_count', {n:num(s.count), total:num(s.total)})}`, 60, 195);
  g.fillStyle = '#aab3d0'; g.font = '400 34px system-ui,sans-serif'; g.fillText(new Date().toLocaleDateString(Site.locale(), {dateStyle:'long'}), 60, 245);
  if(s.level >= 4) stamp(g, W - 190, 160, 130);
  pictureLegend(g, s, 60, 320);
  out.toBlob(blob => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `nomentano-coins-${preview ? 'preview-' + preview * 25 : new Date().toISOString().slice(0, 10)}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
}

let loading = null, shownIn = '';
window.CoinMap = {
  // Puts the map into `box` showing `state` {info: lot id -> {u, address}, lit, pending, skip, mine: sets of lot ids, spare: coin ids}.
  async show(box, state){
    STATE = state;
    const stamp_ = Site.lang() + Site.cunk();
    if(el && shownIn !== stamp_){ el = null; }   // rebuild the labels after a language change
    if(!MAP){
      box.innerHTML = `<div class="empty">${esc(t('m_loading'))}</div>`;
      try{
        loading ||= Promise.all([fetchJson('../data/coins/map.json'), fetchJson('../data/coins/finish.json').catch(() => ({}))]);
        const [data, fin] = await loading;
        if(!MAP){ prepare(data); finishedOnSite = fin.finished || null; }
      }catch{ loading = null; box.innerHTML = `<div class="empty">${esc(t('m_none'))}</div>`; return; }
      if(!box.isConnected) return;
    }
    if(!el){ build(); shownIn = stamp_; view = null; }
    if(el.parentNode !== box) box.replaceChildren(el);
    update();
  }
};
})();
