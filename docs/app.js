{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = 6371000, rad = Math.PI / 180;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

let COURSES = {};
const DEFAULT_BAG = [
  ['Driver', 210], ['3 wood', 190], ['Hybrid', 170], ['5 iron', 160], ['6 iron', 150], ['7 iron', 140],
  ['8 iron', 130], ['9 iron', 118], ['PW', 105], ['GW', 90], ['SW', 75], ['LW', 55], ['Putter', 0],
].map(([name, carry]) => ({ id: name.toLowerCase().replace(/\s/g, ''), name, carry }));

const profile = () => Store.get('profile') || { units: 'm', handicap: null, bag: DEFAULT_BAG, teeByCourse: {} };
const setProfile = p => Store.put('profile', p);

// ---------- geometry ----------
const dist = (a, b) => {
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const fmt = m => { const u = profile().units; return m == null ? '–' : Math.round(u === 'yd' ? m * 1.09361 : m); };
const unit = () => profile().units === 'yd' ? 'yd' : 'm';

function frame(origin, toward, rotate = true) {
  const k = Math.cos(origin[0] * rad) * rad * R, kl = rad * R;
  const loc = p => [(p[1] - origin[1]) * k, (p[0] - origin[0]) * kl];
  const t = loc(toward), ang = rotate ? Math.atan2(t[0], t[1]) : 0, c = Math.cos(ang), s = Math.sin(ang);
  const fwd = p => { const [x, y] = loc(p); return [x * c - y * s, -(x * s + y * c)]; };
  const inv = (X, Y) => { const x = X * c - Y * s, y = -(X * s) - Y * c; return [origin[0] + y / kl, origin[1] + x / k]; };
  return { fwd, inv };
}
const pts = (poly, f) => poly.map(p => f(p).map(v => v.toFixed(1)).join(',')).join(' ');

// ---------- routing ----------
function go(h) { if (location.hash === h) render(); else location.hash = h; }
window.addEventListener('hashchange', render);

let gpsWatch = null, me = null, meAcc = null;
function startGPS() {
  try { const f = localStorage.getItem('caddie:fakegps'); if (f) { me = JSON.parse(f); meAcc = 4; return; } } catch {}
  if (gpsWatch != null || !navigator.geolocation) return;
  gpsWatch = navigator.geolocation.watchPosition(p => {
    me = [p.coords.latitude, p.coords.longitude]; meAcc = p.coords.accuracy; if (cur.hole) drawHole();
  }, e => { me = null; meAcc = e.message; if (cur.hole) drawHole(); }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
}

const cur = {};
function render() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  cur.hole = null;
  $('#back').hidden = !parts[0];
  if (parts[0] === 'play') return renderHole(parts[1], +parts[2] || 1);
  return renderHome();
}

// ---------- home ----------
function miniMap(c) {
  const all = c.holes.flatMap(h => h.line);
  const lat = all.reduce((s, p) => s + p[0], 0) / all.length, lon = all.reduce((s, p) => s + p[1], 0) / all.length;
  const { fwd } = frame([lat, lon], [lat + 1, lon], false);
  const xy = all.map(fwd), xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
  const pad = 40, x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad;
  const f = c.features;
  return `<svg viewBox="${x0} ${y0} ${w} ${h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    ${(f.course || []).map(p => `<polygon points="${pts(p, fwd)}" fill="#3b7d58"/>`).join('')}
    ${(f.fairway || []).map(p => `<polygon points="${pts(p, fwd)}" fill="var(--fair)"/>`).join('')}
    ${(f.water || []).map(p => `<polygon points="${pts(p, fwd)}" fill="var(--water)"/>`).join('')}
    ${c.holes.map(h => `<polyline points="${pts(h.line, fwd)}" fill="none" stroke="#fff8" stroke-width="5" stroke-dasharray="10 8"/>`).join('')}
    ${(f.green || []).map(p => `<polygon points="${pts(p, fwd)}" fill="var(--green)"/>`).join('')}
    ${(f.bunker || []).map(p => `<polygon points="${pts(p, fwd)}" fill="var(--sand)"/>`).join('')}
  </svg>`;
}

function roundSummary(r) {
  const c = COURSES[r.courseId]; if (!c) return null;
  const tee = c.tees.find(t => t.id === r.teeId) || c.tees[0];
  let strokes = 0, par = 0, n = 0;
  for (let i = 1; i <= 18; i++) { const s = r.holes?.[i]?.strokes; if (s) { strokes += s; par += tee.par[i - 1]; n++; } }
  return { c, tee, strokes, par, n };
}

function renderHome() {
  $('#title').textContent = 'Caddie';
  const p = profile();
  const rounds = Store.list('rounds/').sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  const active = rounds.find(r => !r.finishedAt);
  const recent = rounds.filter(r => r.finishedAt).slice(0, 25);
  $('#view').innerHTML = `
    <div class="hero"><h2>Break 90.</h2><p>Bogey golf is 90 on a par 72. Pick a course, play smart, and the numbers will show where the shots go.</p></div>
    ${active ? (() => { const s = roundSummary(active); return s ? `<div class="section" style="padding-top:0"><button class="btn full" data-go="#/play/${esc(active.id)}/${active.currentHole || 1}">Continue round · ${esc(s.c.short)} · thru ${s.n} · ${s.strokes ? (s.strokes - s.par >= 0 ? '+' : '') + (s.strokes - s.par) : 'E'}</button></div>` : ''; })() : ''}
    <div class="courses">${Object.values(COURSES).map(c => {
      const teeId = p.teeByCourse?.[c.id] || c.tees[Math.min(1, c.tees.length - 1)].id;
      const t = c.tees.find(x => x.id === teeId) || c.tees[0];
      const tot = t.m.reduce((a, b) => a + b, 0), par = t.par.reduce((a, b) => a + b, 0);
      return `<article class="course">${miniMap(c)}<div class="body">
        <h3>${esc(c.short)}</h3>
        <div class="meta">${esc(c.region)} · Par ${par} · ${fmt(tot)}${unit()} · CR ${t.cr} / Slope ${t.slope}</div>
        <div class="chips">${c.tees.map(x => `<button class="chip ${x.id === t.id ? 'on' : ''}" data-tee="${c.id}:${x.id}"><span class="dot" style="background:${x.color}"></span>${esc(x.name)}</button>`).join('')}</div>
        <div style="margin-top:10px"><button class="btn full" data-start="${c.id}:${t.id}">Start round</button></div>
      </div></article>`;
    }).join('')}</div>
    <div class="section"><h3>Recent rounds</h3>
      ${recent.length ? `<div class="list">${recent.map(r => { const s = roundSummary(r); if (!s) return ''; const d = s.strokes - s.par;
        return `<button class="row" data-card="${esc(r.id)}"><div class="grow"><b>${esc(s.c.short)}</b> <span class="muted" style="color:var(--mute)">· ${esc(s.tee.name)}</span><br><small style="color:var(--mute)">${esc(r.date || '')} · ${s.n} holes</small></div><div class="score">${s.strokes || '–'}</div><small style="color:var(--mute);width:2.5em;text-align:right">${d > 0 ? '+' : ''}${d}</small></button>`; }).join('')}</div>`
        : `<p class="muted">No finished rounds yet. Your scorecards will appear here.</p>`}
    </div>
    <p class="pad note muted" style="color:#9fbcae;margin-top:22px">Course data: golf.co.nz scorecards; hole maps © OpenStreetMap contributors (ODbL). Green positions are from satellite-traced maps, typically within 3–5 m.</p>`;
}

// ---------- hole ----------
function getRound(id) { return Store.get('rounds/' + id); }
function saveRound(r) { Store.put('rounds/' + r.id, r); }

function renderHole(roundId, n) {
  const r = getRound(roundId);
  if (!r) return go('#/');
  const c = COURSES[r.courseId], tee = c.tees.find(t => t.id === r.teeId) || c.tees[0];
  n = Math.min(18, Math.max(1, n));
  if (r.currentHole !== n) { r.currentHole = n; saveRound(r); }
  Object.assign(cur, { r, c, tee, n, hole: c.holes[n - 1], tap: null });
  $('#title').textContent = `${c.short} · ${tee.name}`;
  $('#view').innerHTML = `<section class="hole">
    <div class="hbar">
      <div class="num">${n}</div>
      <div class="info"><b>Par ${tee.par[n - 1]} · ${fmt(tee.m[n - 1])}${unit()}</b><span>Stroke index ${tee.si[n - 1]}</span></div>
      <div class="nav"><button id="prev" aria-label="Previous hole">‹</button><button id="next" aria-label="Next hole">›</button></div>
    </div>
    <div class="map" id="map"></div>
    <div class="panel" id="panel"></div>
  </section>`;
  $('#prev').onclick = () => go(`#/play/${r.id}/${n === 1 ? 18 : n - 1}`);
  $('#next').onclick = () => go(`#/play/${r.id}/${n === 18 ? 1 : n + 1}`);
  drawHole(); drawPanel(); startGPS();
}

function teePoint(hole, teeM) {
  const L = hole.line; let total = 0; const seg = [];
  for (let i = 0; i < L.length - 1; i++) { const d = dist(L[i], L[i + 1]); seg.push(d); total += d; }
  let skip = Math.min(total - 60, total - teeM);
  if (skip < 0) { const t = skip / seg[0]; return [L[0][0] + (L[1][0] - L[0][0]) * t, L[0][1] + (L[1][1] - L[0][1]) * t]; }
  for (let i = 0; i < seg.length; i++) {
    if (skip <= seg[i]) { const t = skip / seg[i]; return [L[i][0] + (L[i + 1][0] - L[i][0]) * t, L[i][1] + (L[i + 1][1] - L[i][1]) * t]; }
    skip -= seg[i];
  }
  return L[0];
}

function drawHole() {
  const { c, hole, tap } = cur; if (!hole) return;
  const map = $('#map'); if (!map) return;
  const g = hole.green, { fwd, inv } = frame(hole.tee, g.middle);
  const near = me && dist(me, g.middle) < 1200;
  const teeP = teePoint(hole, cur.tee.m[cur.n - 1]);
  const from = near ? me : teeP;
  const keyPts = [...hole.line, ...g.poly, teeP].map(fwd);
  const xs = keyPts.map(p => p[0]), ys = keyPts.map(p => p[1]);
  const len = Math.max(...ys.map(Math.abs)), half = Math.max(45, Math.max(...xs.map(Math.abs)) + 25);
  const W = map.clientWidth || 360, H = map.clientHeight || 500;
  let vh = len + 70, vw = 2 * half;
  if (vw / vh < W / H) vw = vh * W / H; else vh = vw * H / W;
  const y0 = (Math.min(...ys) + Math.max(...ys)) / 2 - vh / 2, x0 = -vw / 2;
  const f = c.features, P = (arr, fill, extra = '') => (arr || []).map(p => `<polygon points="${pts(p, fwd)}" fill="${fill}" ${extra}/>`).join('');
  const [fx, fy] = fwd(g.front), [mx, my] = fwd(g.middle), [bx, by] = fwd(g.back);
  const [ux, uy] = fwd(from);
  let tapSvg = '', tapHtml = '';
  if (tap) {
    const [tx, ty] = fwd(tap);
    tapSvg = `<line x1="${ux}" y1="${uy}" x2="${tx}" y2="${ty}" stroke="#fff" stroke-width="1.6"/><line x1="${tx}" y1="${ty}" x2="${mx}" y2="${my}" stroke="#fff" stroke-width="1.6" stroke-dasharray="4 3"/><circle cx="${tx}" cy="${ty}" r="5" fill="#fff" stroke="#000" stroke-width="1.5"/>`;
    const a = dist(from, tap), b = dist(tap, g.middle), club = suggest(a);
    tapHtml = `<div class="tapinfo">To here <b>${fmt(a)}</b> · then <b>${fmt(b)}</b> to pin${club ? ` · ${esc(club)}` : ''}</div>`;
  }
  map.innerHTML = `<svg id="svg" viewBox="${x0} ${y0} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet">
    ${P(f.course, '#3b7d58')}${P(f.fairway, 'var(--fair)')}${P(f.water, 'var(--water)')}
    ${P(f.tee, 'var(--tee)')}${P(f.green, 'var(--green)')}${P(f.bunker, 'var(--sand)')}
    <polyline points="${pts(hole.line, fwd)}" fill="none" stroke="#ffffffaa" stroke-width="1.4" stroke-dasharray="5 4"/>
    <line x1="${fx}" y1="${fy}" x2="${bx}" y2="${by}" stroke="#0d3b2c" stroke-width="1"/>
    <circle cx="${fx}" cy="${fy}" r="2.2" fill="#0d3b2c"/><circle cx="${bx}" cy="${by}" r="2.2" fill="#0d3b2c"/>
    <line x1="${mx}" y1="${my}" x2="${mx}" y2="${my - 14}" stroke="#fff" stroke-width="1.4"/><path d="M${mx} ${my - 14}l9 3-9 3z" fill="var(--hot)"/>
    ${near ? `<circle cx="${ux}" cy="${uy}" r="${Math.min(30, meAcc || 5)}" fill="#4aa3d633"/><circle cx="${ux}" cy="${uy}" r="5" fill="#2f8cff" stroke="#fff" stroke-width="2"/>` : ''}
    ${near ? '' : (() => { const [a, b] = fwd(teeP); return `<rect x="${a - 4}" y="${b - 3}" width="8" height="6" rx="1.5" fill="${cur.tee.color}" stroke="#000" stroke-width="1"/>`; })()}
    ${tapSvg}
  </svg>
  <div class="dist"><div><span>Back</span><b>${fmt(dist(from, g.back))}</b></div><div class="mid"><span>Middle</span><b>${fmt(dist(from, g.middle))}</b></div><div><span>Front</span><b>${fmt(dist(from, g.front))}</b></div></div>
  <div class="gps ${near ? 'ok' : 'off'}">${near ? `GPS ±${Math.round(meAcc)}m` : me ? 'Off course · from tee' : 'From tee'}</div>${tapHtml}`;
  const svg = $('#svg');
  svg.onclick = e => {
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    cur.tap = cur.tap && Math.hypot(...[0, 1].map(i => fwd(cur.tap)[i] - [q.x, q.y][i])) < 8 ? null : inv(q.x, q.y);
    drawHole();
  };
}

function suggest(m) {
  const bag = profile().bag.filter(b => b.carry > 0).sort((a, b) => a.carry - b.carry);
  const b = bag.find(x => x.carry >= m - 4);
  return b ? b.name : bag.length ? bag[bag.length - 1].name + '+' : '';
}

function drawPanel() {
  const { r, tee, n } = cur, h = r.holes[n] || {}, par = tee.par[n - 1];
  const s = roundSummary(r), d = s.strokes - s.par;
  let bogey = 0; for (let i = 1; i <= 18; i++) if (r.holes[i]?.strokes) bogey += tee.par[i - 1] + 1;
  const vs90 = s.strokes - bogey;
  $('#panel').innerHTML = `
    <div class="steppers">
      <div class="step"><label>Score</label><div><button data-d="strokes:-1" aria-label="Less">−</button><span class="v">${h.strokes ?? '–'}</span><button data-d="strokes:1" aria-label="More">+</button></div></div>
      <div class="step"><label>Putts</label><div><button data-d="putts:-1" aria-label="Less">−</button><span class="v">${h.putts ?? '–'}</span><button data-d="putts:1" aria-label="More">+</button></div></div>
    </div>
    <div class="toggles">${par > 3 ? ['left', 'hit', 'right'].map(v => `<button class="chip ${h.fairway === v ? 'on' : ''}" data-fw="${v}">${v === 'hit' ? 'FW hit' : v === 'left' ? '← Miss' : 'Miss →'}</button>`).join('') : ''}<button class="chip ${h.penalties ? 'on' : ''}" data-d="penalties:1">Pen ${h.penalties || 0}</button>${h.penalties ? `<button class="chip" data-d="penalties:-1" aria-label="Remove penalty">−</button>` : ''}</div>
    <div class="tot"><span>Thru ${s.n}: <b>${s.strokes || 0}</b> (${d > 0 ? '+' : ''}${s.n ? d : 'E'})</span><span>vs 90 pace: <b>${s.n ? (vs90 > 0 ? '+' : '') + vs90 : '–'}</b></span></div>
    <div class="toggles"><button class="btn ghost" id="cardBtn" style="flex:1;min-height:44px">Scorecard</button>${s.n >= 9 && !r.finishedAt ? `<button class="btn" id="finish" style="flex:1">Finish round</button>` : ''}</div>
    <p class="note">Tap the map to measure a layup. Distances are to the green's front, middle and back.${cur.hole.flags?.length ? ' ⚠ ' + esc(cur.hole.flags.join('; ')) : ''}</p>`;
}

document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const ds = t.dataset;
  if (ds.go) return go(ds.go);
  if (ds.tee) { const [cid, tid] = ds.tee.split(':'); const p = profile(); p.teeByCourse = { ...p.teeByCourse, [cid]: tid }; setProfile(p); return renderHome(); }
  if (ds.start) {
    const [courseId, teeId] = ds.start.split(':');
    const r = { id: uid(), courseId, teeId, date: today(), startedAt: new Date().toISOString(), finishedAt: null, currentHole: 1, holes: {}, shots: [] };
    saveRound(r); return go(`#/play/${r.id}/1`);
  }
  if (ds.card) return showCard(getRound(ds.card));
  if (ds.d && cur.r) {
    const [k, v] = ds.d.split(':'), h = cur.r.holes[cur.n] = { ...(cur.r.holes[cur.n] || {}) };
    if (k === 'strokes' && h.strokes == null) h.strokes = cur.tee.par[cur.n - 1];
    else if (k === 'putts' && h.putts == null) h.putts = 2;
    else h[k] = Math.max(0, (h[k] || 0) + +v);
    saveRound(cur.r); return drawPanel();
  }
  if (ds.fw && cur.r) { const h = cur.r.holes[cur.n] = { ...(cur.r.holes[cur.n] || {}) }; h.fairway = h.fairway === ds.fw ? null : ds.fw; saveRound(cur.r); return drawPanel(); }
  if (t.id === 'cardBtn') return showCard(cur.r);
  if (t.id === 'finish') { cur.r.finishedAt = new Date().toISOString(); saveRound(cur.r); return showCard(cur.r, true); }
  if (t.id === 'back') return go('#/');
  if (t.id === 'gear') return showSettings();
  if (t.classList.contains('close')) return closeSheet();
});

// ---------- sheets ----------
function sheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="s" role="dialog" aria-modal="true">${html}</div>`; s.hidden = false; }
function closeSheet() { $('#sheet').hidden = true; if (cur.r) drawPanel(); }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

function showCard(r, done) {
  const s = roundSummary(r); if (!s) return;
  const { tee } = s, H = r.holes;
  const cls = (st, p) => !st ? '' : st < p ? 'b' : st === p ? 'e' : st > p + 1 ? 'd' : '';
  const half = a => `<table class="card"><tr><th>Hole</th>${a.map(i => `<th>${i}</th>`).join('')}<th>Tot</th></tr>
    <tr><td>${unit()}</td>${a.map(i => `<td>${fmt(tee.m[i - 1])}</td>`).join('')}<td>${fmt(a.reduce((x, i) => x + tee.m[i - 1], 0))}</td></tr>
    <tr><td>Par</td>${a.map(i => `<td>${tee.par[i - 1]}</td>`).join('')}<td>${a.reduce((x, i) => x + tee.par[i - 1], 0)}</td></tr>
    <tr><td>SI</td>${a.map(i => `<td>${tee.si[i - 1]}</td>`).join('')}<td></td></tr>
    <tr><td><b>Score</b></td>${a.map(i => `<td class="${cls(H[i]?.strokes, tee.par[i - 1])}"><b>${H[i]?.strokes ?? ''}</b></td>`).join('')}<td><b>${a.reduce((x, i) => x + (H[i]?.strokes || 0), 0) || ''}</b></td></tr>
    <tr><td>Putts</td>${a.map(i => `<td>${H[i]?.putts ?? ''}</td>`).join('')}<td>${a.reduce((x, i) => x + (H[i]?.putts || 0), 0) || ''}</td></tr></table>`;
  const putts = Object.values(H).reduce((x, h) => x + (h.putts || 0), 0);
  const fwH = Object.entries(H).filter(([i, h]) => tee.par[i - 1] > 3 && h.fairway);
  sheet(`<button class="icon close" aria-label="Close">×</button><h2>${done ? 'Round saved' : 'Scorecard'}</h2>
    <p style="margin:-6px 0 12px;color:var(--mute)">${esc(s.c.short)} · ${esc(tee.name)} · ${esc(r.date)} · <b style="color:var(--ink)">${s.strokes} (${s.strokes - s.par > 0 ? '+' : ''}${s.strokes - s.par})</b> · ${putts} putts${fwH.length ? ` · ${fwH.filter(([, h]) => h.fairway === 'hit').length}/${fwH.length} fairways` : ''}</p>
    ${r.tangent?.sg ? `<p class="note" style="margin:-4px 0 12px">Strokes gained vs ${esc(r.tangent.benchmark || '20 handicap')} (Tangent): ${[['Drive', 'driving'], ['Approach', 'approach'], ['Short', 'short'], ['Putt', 'putting'], ['Total', 'total']].map(([l, k]) => `${l} <b style="color:${r.tangent.sg[k] >= 0 ? 'var(--fair)' : '#d33'}">${r.tangent.sg[k] > 0 ? '+' : ''}${r.tangent.sg[k].toFixed(1)}</b>`).join(' · ')}</p>` : ''}
    <div class="scroll">${half([1, 2, 3, 4, 5, 6, 7, 8, 9])}</div><div class="scroll" style="margin-top:10px">${half([10, 11, 12, 13, 14, 15, 16, 17, 18])}</div>
    <div class="toggles" style="margin-top:14px">${r.finishedAt ? `<button class="btn ghost" data-go="#/play/${esc(r.id)}/1" style="flex:1">Edit holes</button>` : ''}<button class="btn" data-go="#/" style="flex:1">Home</button></div>`);
  $('#sheet').querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', closeSheet));
}

function showSettings() {
  const p = profile();
  const syncHtml = !Store.configured
    ? `<p class="note">Cross-device sync isn't switched on yet; data is saved on this device.</p>`
    : Store.user
      ? `<p>Signed in as <b>${esc(Store.user.email)}</b> · ${esc(Store.status)}</p><button class="btn ghost" id="signout">Sign out</button> <button class="btn ghost" id="syncnow">Sync now</button>`
      : `<div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="email" placeholder="you@example.com"></div>
         <button class="btn" id="sendcode">Email me a sign-in code</button>
         <div id="codebox" hidden><div class="field" style="margin-top:10px"><label for="code">Code from email</label><input id="code" inputmode="numeric" autocomplete="one-time-code"></div><button class="btn" id="verify">Sign in</button></div>
         <p class="note" id="authmsg"></p>`;
  sheet(`<button class="icon close" aria-label="Close">×</button><h2>Settings</h2>
    <div class="grid2">
      <div class="field"><label for="units">Distances</label><select id="units"><option value="m">Metres</option><option value="yd">Yards</option></select></div>
      <div class="field"><label for="hcp">Handicap index</label><input id="hcp" type="number" step="0.1" inputmode="decimal" value="${p.handicap ?? ''}"></div>
    </div>
    <h3 style="margin:10px 0 8px">Your bag · carry (${unit()})</h3>
    <div class="bag">${p.bag.map((b, i) => `<input data-bn="${i}" value="${esc(b.name)}" aria-label="Club name"><input data-bc="${i}" type="number" inputmode="numeric" value="${b.carry ? fmt(b.carry) : ''}" aria-label="Carry">`).join('')}</div>
    <p class="note">Used for club suggestions. Step 2 will learn these from your logged shots.</p>
    <h3 style="margin:16px 0 8px">Sync</h3>${syncHtml}`);
  $('#units').value = p.units;
  const upd = () => {
    const q = profile();
    q.units = $('#units').value; q.handicap = $('#hcp').value === '' ? null : +$('#hcp').value;
    const k = p.units === 'yd' ? 1 / 1.09361 : 1;
    q.bag = q.bag.map((b, i) => ({ ...b, name: $(`[data-bn="${i}"]`).value || b.name, carry: Math.round((+$(`[data-bc="${i}"]`).value || 0) * k) }));
    setProfile(q);
  };
  $('#sheet').querySelectorAll('input,select').forEach(el => el.addEventListener('change', () => { upd(); if (el.id === 'units') showSettings(); }));
  const msg = t => { const m = $('#authmsg'); if (m) m.textContent = t; };
  $('#sendcode')?.addEventListener('click', async () => { try { await Store.signIn($('#em').value.trim()); $('#codebox').hidden = false; msg('Check your email for the code (or tap the link on this device).'); } catch (e) { msg(e.message); } });
  $('#verify')?.addEventListener('click', async () => { try { await Store.verify($('#em').value.trim(), $('#code').value.trim()); showSettings(); } catch (e) { msg(e.message); } });
  $('#signout')?.addEventListener('click', async () => { await Store.signOut(); showSettings(); });
  $('#syncnow')?.addEventListener('click', () => Store.sync());
}

// ---------- boot ----------
Store.on(() => { if (!$('#sheet').hidden) return; if (!cur.hole && !location.hash.includes('play')) renderHome(); });
window.addEventListener('resize', () => cur.hole && drawHole());
fetch('courses.json').then(r => r.json()).then(d => { COURSES = d; render(); Store.init(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
