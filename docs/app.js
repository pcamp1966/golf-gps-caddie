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
// Profile fields carry their own edit times so two devices merge field by field instead of
// one whole profile overwriting the other. A default (never edited) bag always loses.
const PROFILE_FIELDS = ['units', 'handicap', 'bag'];
const isDefaultBag = bag => JSON.stringify(bag) === JSON.stringify(DEFAULT_BAG);
Store.merge('profile', (local, remote) => {
  const out = { ...remote, _t: { ...(remote._t || {}) } };
  for (const f of PROFILE_FIELDS) {
    let tl = local._t?.[f] || 0, tr = remote._t?.[f] || 0;
    if (f === 'bag') { if (!local.bag || isDefaultBag(local.bag)) tl = -1; if (!remote.bag || isDefaultBag(remote.bag)) tr = -1; }
    if (f === 'handicap') { if (local.handicap == null) tl = -1; if (remote.handicap == null) tr = -1; }
    if (tl > tr) { out[f] = local[f]; out._t[f] = local._t?.[f] || 1; }
  }
  return out;
});
// Course and tee picks are per device and stay out of the synced profile.
const picks = () => { try { const v = JSON.parse(localStorage.getItem('caddie:picks') || 'null'); if (v) return v; } catch {} const p = profile(); return { course: p.lastCourse, tee: p.teeByCourse || {} }; };
const setPicks = v => localStorage.setItem('caddie:picks', JSON.stringify({ ...picks(), ...v }));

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
// An open sheet owns the newest history entry, so leaving from it replaces that entry. Moving between holes replaces too:
// the phone's back gesture then leaves the round in one step instead of walking back through every hole.
function go(h) {
  const wasSheet = sheetUp; if (wasSheet) hideSheet();
  if (location.hash === h) { if (wasSheet) history.back(); return render(); }
  const hole = /^#\/play\//;
  if (wasSheet || (hole.test(h) && hole.test(location.hash))) location.replace(h); else location.hash = h;
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

let gpsWatch = null, me = null, meAcc = null, meT = 0, gpsDenied = false, gpsStart = 0;
const STALE_S = 30;
const gpsAge = () => (Date.now() - meT) / 1000;
const gpsFresh = () => !!me && gpsAge() < STALE_S * 2;
function startGPS() {
  try { const f = localStorage.getItem('caddie:fakegps'); if (f) { me = JSON.parse(f); meAcc = 4; meT = Infinity; return; } } catch {}
  if (gpsWatch != null || !navigator.geolocation) return;
  gpsStart = Date.now();
  gpsWatch = navigator.geolocation.watchPosition(p => {
    me = [p.coords.latitude, p.coords.longitude]; meAcc = p.coords.accuracy; meT = Date.now(); gpsDenied = false;
    autoTrack(me, meAcc, p.timestamp || Date.now()); if (cur.hole) drawHole();
  }, e => {
    // A dropped signal keeps the last position. Falling back to the tee would show a wrong distance.
    if (e.code === 1) { gpsDenied = true; me = null; stopGPS(); }
    if (cur.hole) drawHole();
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
}
function stopGPS() { if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; }
function restartGPS() { stopGPS(); startGPS(); }
// Phones often stop sending positions after a lock or a call, so ask again whenever they go quiet.
setInterval(() => {
  if (!cur.hole || document.hidden || gpsDenied || meT === Infinity || gpsAge() < STALE_S) return;
  if (Date.now() - gpsStart > STALE_S * 1000) restartGPS();
  drawHole();
}, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && cur.hole && !gpsDenied) restartGPS(); });
function gpsLabel(near) {
  if (gpsDenied) return ['off', 'Location is off · from tee · tap to retry'];
  if (!me) return ['off', 'Finding GPS · from tee'];
  if (!near) return ['off', 'Off course · from tee'];
  const s = gpsAge();
  if (s >= STALE_S) return ['old', `Position ${s < 90 ? Math.round(s) + ' s' : Math.round(s / 60) + ' min'} old · tap to refresh`];
  return ['ok', `GPS ±${Math.round(meAcc)}m`];
}

// ---------- automatic shot detection ----------
// A shot = standing still at a spot for a while (addressing the ball), then walking off.
// Runs only while the hole view is open with GPS on the course (web apps stop when the phone locks).
const autoOn = () => localStorage.getItem('caddie:auto') !== 'off';
const awakeOn = () => localStorage.getItem('caddie:awake') !== 'off';
const STOP_R = 10, LEAVE_R = 22, STOP_S = 15;
let stopSt = null;
let here = null;   // where the player is now, and since when: tells walking from standing at the next ball
const settled = () => !here || (here.t - here.t0) / 1000 >= 8;
const greened = new Set(), stay = new Set();   // holes whose green was reached; holes the player went back to
const holeKey = (r, n) => r.id + ':' + n;
function inPoly(p, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((xi > p[1]) !== (xj > p[1]) && p[0] < (yj - yi) * (p[1] - xi) / (xj - xi) + yi) ins = !ins;
  }
  return ins;
}
const onGreen = (p, hole) => inPoly(p, hole.green.poly) || dist(p, hole.green.middle) < 12;
function nearLine(p, hole) {
  let best = Infinity;
  const L = hole.line, { fwd } = frame(L[0], L[L.length - 1], false), q = fwd(p);
  for (let i = 0; i < L.length - 1; i++) {
    const a = fwd(L[i]), b = fwd(L[i + 1]), dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy));
  }
  return best;
}
function autoTrack(p, acc, t) {
  if (!autoOn() || !cur.hole || !cur.r || cur.r.finishedAt || !(acc <= 25)) return;
  if (dist(p, cur.hole.green.middle) > 1200) return;
  const { r, c, n, hole } = cur;
  // Reaching the green closes off the last shot's distance.
  if (onGreen(p, hole)) {
    greened.add(holeKey(r, n));
    const hs = holeShots(r, n), last = hs[hs.length - 1];
    if (last && last.endLat == null) { endShot(last, hole.green.middle, true); saveRound(r); drawPanel(); }
  }
  if (!here || dist(p, here.c) > 6) here = { c: p, t0: t, t }; else here.t = t;
  if (!stopSt) { stopSt = { c: p, t0: t, t, k: 1 }; return; }
  const d = dist(p, stopSt.c);
  if (d <= STOP_R) {
    stopSt.k++; stopSt.c = [stopSt.c[0] + (p[0] - stopSt.c[0]) / stopSt.k, stopSt.c[1] + (p[1] - stopSt.c[1]) / stopSt.k]; stopSt.t = t;
    // Standing on the next tee: move on if this hole's green was reached, otherwise only offer it (tees often sit beside another fairway).
    if (n < 18 && !stopSt.adv && !sheetUp && !stay.has(holeKey(r, n)) && (t - stopSt.t0) / 1000 >= 8) {
      const nt = teePoint(c.holes[n], cur.tee.m[n]);
      if (dist(stopSt.c, nt) < 30 && dist(stopSt.c, hole.green.middle) > 50) {
        stopSt.adv = true;
        const next = () => go(`#/play/${r.id}/${n + 1}`);
        if (greened.has(holeKey(r, n)) || r.holes[n]?.putts != null) { next(); toast(`Hole ${n + 1}`, `Back to ${n}`, () => { stay.add(holeKey(r, n)); go(`#/play/${r.id}/${n}`); }); }
        else toast(`On the ${n + 1} tee?`, `Go to ${n + 1}`, next);
      }
    }
    return;
  }
  // Not stopped long enough yet: still walking, so re-anchor here. Once stopped, only a clear move ends it (GPS jitters).
  if ((stopSt.t - stopSt.t0) / 1000 < STOP_S) { stopSt = { c: p, t0: t, t, k: 1 }; return; }
  if (d < LEAVE_R) return;
  const st = stopSt; stopSt = { c: p, t0: t, t, k: 1 };
  if ((st.t - st.t0) / 1000 >= STOP_S) autoShot(st.c);
}
const holeShots = (r, n) => (r.shots || []).filter(x => x.hole === n && x.source === 'caddie').sort((a, b) => a.n - b.n);
// Detected shots stay out of the score (ok: false) until the player counts them.
const counted = hs => hs.filter(x => x.ok !== false);
function raiseScore(r, n) {
  const h = r.holes[n] = { ...(r.holes[n] || {}) }, min = counted(holeShots(r, n)).length + (h.putts || 0);
  if ((h.strokes || 0) < min) h.strokes = min;
}
function removeShot(r, n, k) {
  const hs = holeShots(r, n), i = hs.findIndex(y => y.n === k); if (i < 0) return;
  const x = hs[i], prev = hs[i - 1], next = hs[i + 1], h = r.holes[n], was = counted(hs).length;
  r.shots = r.shots.filter(y => y !== x);
  if (prev) {
    if (next) endShot(prev, [next.lat, next.lon]);
    else if (x.endLat != null) endShot(prev, [x.endLat, x.endLon], x.endLie === 'Green');
    else { delete prev.endLat; delete prev.endLon; delete prev.yards; delete prev.endLie; }
  }
  hs.slice(i + 1).forEach(y => y.n--);
  // Only take the stroke back if the score came from the shots. A higher score was entered by hand.
  if (x.ok !== false && h?.strokes && h.strokes <= was + (h.putts || 0)) h.strokes = h.strokes - 1 || null;
  saveRound(r);
}
function endShot(x, p, green) {
  x.endLat = +p[0].toFixed(6); x.endLon = +p[1].toFixed(6);
  x.yards = Math.round(dist([x.lat, x.lon], p) * 1.09361);
  if (green) x.endLie = 'Green';
  if (x.auto && !x.clubSet) {
    // Re-guess from how far it actually went, wind adjusted.
    const a = [x.lat, x.lon], m = playsLike(dist(a, p), windRel(x.wind, a, p));
    const b = profile().bag.find(b => b.id === nearestClub(m, x.n > 1 || !(cur.tee?.par[x.hole - 1] > 3)));
    if (b) { x.club = b.id; x.clubName = b.name; }
  }
}
function nearestClub(m, offTee) {
  const bag = profile().bag.filter(b => b.id !== 'putter' && !(offTee && b.id === 'driver') && carryOf(b) > 0);
  let best = null, bd = Infinity;
  for (const b of bag) { const d = Math.abs(carryOf(b) - m); if (d < bd) { bd = d; best = b.id; } }
  return best;
}
function autoShot(p) {
  const { r, n, hole, c } = cur;
  if (onGreen(p, hole) || nearLine(p, hole) > 70) return;
  const hs = holeShots(r, n), last = hs[hs.length - 1];
  if (hs.some(x => dist([x.lat, x.lon], p) < 15)) return;
  const nearTee = dist(p, cur.teeP || hole.tee) < 35;
  // Waiting on the tee then hitting: keep one tee shot, at the latest spot.
  if (nearTee && last && last.n === 1 && last.auto && hs.length === 1) { last.lat = +p[0].toFixed(6); last.lon = +p[1].toFixed(6); saveRound(r); return; }
  if (!hs.length && !nearTee && dist(p, hole.green.middle) > dist(cur.teeP || hole.tee, hole.green.middle) - 20) return;
  if (last && last.endLat == null) endShot(last, p);
  const w = getWind(c), offTee = hs.length > 0 || !nearTee;
  const pre = cur.club || cur.sugg || nearestClub(playsLike(dist(p, hole.green.middle), windRel(w, p, hole.green.middle)), offTee);
  const club = profile().bag.find(b => b.id === pre);
  r.shots = r.shots || [];
  r.shots.push({ source: 'caddie', auto: true, ok: false, clubSet: !!cur.club, hole: n, n: hs.length + 1, club: club?.id || null, clubName: club?.name || '?', lat: +p[0].toFixed(6), lon: +p[1].toFixed(6),
    at: new Date().toISOString(), gps: true, lie: hs.length ? null : 'Tee', toPinYd: Math.round(dist(p, hole.green.middle) * 1.09361),
    wind: w ? { kmh: w.kmh, dir: w.dir, gust: w.gust } : null, penalties: 0, putt: null });
  cur.club = null;
  saveRound(r); drawPanel();
  toast(`Shot ${hs.length + 1} spotted · ${club?.name || 'club?'}`);
}
function toast(t, label, fn) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = t; el.classList.toggle('act', !!fn);
  if (fn) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { el.classList.remove('on'); fn(); }; el.append(b); }
  // On a hole it sits at the bottom of the map, clear of the distances.
  const m = $('#map'); el.style.top = m ? m.getBoundingClientRect().bottom - (fn ? 66 : 54) + 'px' : '';
  el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), fn ? 12000 : 3500);
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && awakeOn() && 'wakeLock' in navigator && !document.hidden) { if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(!!cur.hole && !cur.r?.finishedAt); });

const cur = {};
function render() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  cur.hole = null;
  const tab = parts[0] === 'play' ? 'hole' : ['rounds', 'round'].includes(parts[0]) ? 'rounds' : parts[0] === 'insights' ? 'insights' : 'play';
  document.body.className = tab === 'hole' ? 'on-hole' : 'light';
  $('#back').hidden = !['play', 'round'].includes(parts[0]);
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  if (parts[0] !== 'play') keepAwake(false);
  if (parts[0] === 'play') return renderHole(parts[1], +parts[2] || 1);
  if (parts[0] === 'rounds') return renderRounds();
  if (parts[0] === 'round') return renderRound(parts[1]);
  if (parts[0] === 'insights') return renderInsights();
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

const openRounds = () => Store.list('rounds/').filter(r => !r.finishedAt && r.source !== 'tangent')
  .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
function continueBtn(r) {
  const s = roundSummary(r);
  return s ? `<button class="banner" data-go="#/play/${esc(r.id)}/${r.currentHole || 1}"><b>Continue round</b> ${esc(s.c.short)} · thru ${s.n} · ${s.strokes ? (s.strokes - s.par >= 0 ? '+' : '') + (s.strokes - s.par) : 'E'}<span>›</span></button>` : '';
}
// Rounds that exist only on this device. Quiet while a sync is running or signed in and up to date.
function syncNote() {
  const n = Store.configured ? Store.unsent('rounds/') : 0, st = Store.status;
  if (!n || (Store.user && st !== 'sync-error')) return '';
  const what = `${n} round${n === 1 ? ' is' : 's are'} only on this device.`;
  return `<button class="syncnote" data-act="settings">${what} ${Store.user ? 'The last sync failed. Tap to check.' : 'Tap to sign in and sync.'}</button>`;
}

function renderHome() {
  $('#title').textContent = 'Caddie';
  const p = profile();
  const ids = Object.keys(COURSES);
  const pk = picks(), cid = COURSES[pk.course] ? pk.course : ids[0], c = COURSES[cid];
  const teeId = pk.tee?.[cid] || c.tees[Math.min(1, c.tees.length - 1)].id;
  const t = c.tees.find(x => x.id === teeId) || c.tees[0];
  const tot = t.m.reduce((a, b) => a + b, 0), par = t.par.reduce((a, b) => a + b, 0);
  const active = openRounds();
  const mine = allRounds().filter(x => x.s.complete && x.r.courseId === cid);
  const best = mine.length ? Math.min(...mine.filter(x => x.s.n === 18).map(x => x.s.gross)) : null;
  const avg = mine.length ? mine.reduce((a, x) => a + x.s.gross, 0) / mine.reduce((a, x) => a + x.s.n, 0) * 18 : null;
  const holeRow = (lbl, f, tot) => `<tr><td>${lbl}</td>${[0, 9].map(o => [...Array(9)].map((_, i) => `<td>${f(o + i)}</td>`).join('') + `<td class="sub">${tot ? tot(o) : ''}</td>`).join('')}<td class="sub">${tot ? tot(0) + tot(9) : ''}</td></tr>`;
  const sum = (arr, o) => arr.slice(o, o + 9).reduce((a, b) => a + b, 0);
  $('#view').innerHTML = `<div class="page">
    ${active.slice(0, 1).map(continueBtn).join('')}${syncNote()}
    <div class="phead"><h2>Play</h2><p class="lead">Pick a course and tee, then start your round.</p></div>
    <div class="picker">
      <div class="field"><label for="pcourse">Course</label><select id="pcourse">${ids.map(id => `<option value="${id}" ${id === cid ? 'selected' : ''}>${esc(COURSES[id].short)} · ${esc(COURSES[id].region)}</option>`).join('')}</select></div>
      <div class="field"><label for="ptee">Tee</label><select id="ptee">${c.tees.map(x => `<option value="${x.id}" ${x.id === t.id ? 'selected' : ''}>${esc(x.name)} · ${fmt(x.m.reduce((a, b) => a + b, 0))}${unit()}</option>`).join('')}</select></div>
      <button class="btn big" data-start="${c.id}:${t.id}">Start round</button>
    </div>
    <div class="cgrid">
      <article class="lcard cmap">${miniMap(c)}</article>
      <article class="lcard">
        <h3>${esc(c.name || c.short)}</h3>
        <div class="meta"><span class="dot" style="background:${t.color}"></span>${esc(t.name)} tees · ${esc(c.region)}</div>
        <div class="kv">
          <div><span>Par</span><b>${par}</b></div><div><span>Length</span><b>${fmt(tot)}${unit()}</b></div>
          <div><span>Rating</span><b>${t.cr ?? '–'}</b></div><div><span>Slope</span><b>${t.slope ?? '–'}</b></div>
          <div><span>Your avg</span><b>${avg ? avg.toFixed(0) : '–'}</b></div><div><span>Your best 18</span><b>${isFinite(best) && best ? best : '–'}</b></div>
        </div>
        ${mine.length ? `<a class="link" href="#/rounds" data-course="${cid}">${mine.length} round${mine.length > 1 ? 's' : ''} here · see history ›</a>` : ''}
      </article>
    </div>
    <div class="lcard scroll"><table class="card holes">
      <tr><th>Hole</th>${[0, 9].map(o => [...Array(9)].map((_, i) => `<th>${o + i + 1}</th>`).join('') + `<th class="sub">${o ? 'In' : 'Out'}</th>`).join('')}<th class="sub">Tot</th></tr>
      ${holeRow(unit(), i => fmt(t.m[i]), o => fmt(sum(t.m, o)))}
      ${holeRow('Par', i => t.par[i], o => sum(t.par, o))}
      ${holeRow('SI', i => t.si[i])}
    </table></div>
    <p class="note">Course data: golf.co.nz scorecards; hole maps © OpenStreetMap contributors (ODbL). Green positions are from satellite-traced maps, typically within 3–5 m.</p>
  </div>`;
  $('#pcourse').onchange = e => { setPicks({ course: e.target.value }); renderHome(); };
  $('#ptee').onchange = e => { setPicks({ tee: { ...picks().tee, [cid]: e.target.value } }); renderHome(); };
  $('#view').querySelector('[data-course]')?.addEventListener('click', e => { setFilter({ course: e.currentTarget.dataset.course }); });
}

// ---------- stats ----------
const YD = 1 / 1.09361;
const CATS = [['drive', 'Driving', 'driving'], ['appr', 'Approach', 'approach'], ['short', 'Short game', 'short'], ['putt', 'Putting', 'putting']];
const sgn = (v, d = 1) => { if (v == null || isNaN(v)) return '–'; const t = Math.abs(v).toFixed(d); return (+t === 0 ? '' : v > 0 ? '+' : '−') + t; };
const pn = v => v == null || isNaN(v) ? '' : v >= 0 ? 'pos' : 'neg';
const fmtDate = d => d ? new Date(d + 'T12:00').toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

// Rounds tracked in the app get strokes gained worked out from their shots each time they are shown.
function withSG(r) {
  const c = COURSES[r.courseId]; if (!c || r.sgN != null || r.sgRebased) return r;
  const tee = c.tees.find(t => t.id === r.teeId) || c.tees[0];
  if (r.source === 'tangent' || r.tangent) return SG.rebase(r, tee);
  return SG.enrich(r, c, tee, { dist, inPoly, nearLine, teePoint });
}

function roundStats(r) {
  r = withSG(r);
  const c = COURSES[r.courseId]; if (!c) return null;
  const tee = c.tees.find(t => t.id === r.teeId) || c.tees[0], H = r.holes || {};
  const o = { c, tee, n: 0, gross: 0, par: 0, putts: 0, puttHoles: 0, three: 0, fw: 0, fwOf: 0, miss: { left: 0, right: 0 }, gir: 0, pens: 0,
    out: null, in: null, byPar: { 3: [0, 0], 4: [0, 0], 5: [0, 0] }, dist: [0, 0, 0, 0, 0], overDbl: 0 };
  for (let i = 1; i <= 18; i++) {
    const h = H[i]; if (!h?.strokes) continue;
    const p = tee.par[i - 1]; o.n++; o.gross += h.strokes; o.par += p;
    if (i <= 9) o.out = (o.out || 0) + h.strokes; else o.in = (o.in || 0) + h.strokes;
    if (h.putts != null) { o.putts += h.putts; o.puttHoles++; if (h.putts >= 3) o.three++; }
    if (p > 3 && h.fairway) { o.fwOf++; if (h.fairway === 'hit') o.fw++; else if (o.miss[h.fairway] != null) o.miss[h.fairway]++; }
    if (h.gir ?? (h.putts != null && h.strokes - h.putts <= p - 2)) o.gir++;
    o.pens += h.penalties || 0;
    if (o.byPar[p]) { o.byPar[p][0] += h.strokes - p; o.byPar[p][1]++; }
    const d = h.strokes - p; o.dist[d < 0 ? 0 : d === 0 ? 1 : d === 1 ? 2 : d === 2 ? 3 : 4]++;
    if (d >= 2) o.overDbl += d - 1;
  }
  o.toPar = o.gross - o.par;
  o.complete = o.n === 18 || o.n === 9;
  // Needs at least half the holes, or the split says more about what was logged than how you played.
  const sg = r.tangent?.sg || (r.sgN >= o.n / 2 ? r.sgVs20 : null);
  o.sgN = r.tangent?.sg ? o.n : r.sgN || 0;
  o.sg = sg ? { drive: sg.driving, appr: sg.approach, short: sg.short, putt: sg.putting, total: sg.total } : null;
  const hi = profile().handicap;
  const ch = r.tangent?.courseHandicap ?? (hi != null && tee.slope ? Math.round((hi * tee.slope / 113 + tee.cr - tee.par.reduce((a, b) => a + b, 0)) * o.n / 18) : null);
  o.net = ch != null ? o.gross - ch : null;
  return o;
}

function allRounds() {
  return Store.list('rounds/').filter(r => r.finishedAt || r.source === 'tangent')
    .map(withSG).map(r => ({ r, s: roundStats(r) })).filter(x => x.s && x.s.n)
    .sort((a, b) => (b.r.date || '').localeCompare(a.r.date || '') || (b.r.startedAt || '').localeCompare(a.r.startedAt || ''));
}

const getFilter = () => { try { return { n: 20, course: '', ...JSON.parse(localStorage.getItem('caddie:filter') || '{}') }; } catch { return { n: 20, course: '' }; } };
const setFilter = f => localStorage.setItem('caddie:filter', JSON.stringify({ ...getFilter(), ...f }));

function filtered() {
  const f = getFilter(), all = allRounds().filter(x => !f.course || x.r.courseId === f.course);
  const done = all.filter(x => x.s.complete), sel = f.n === 'all' ? done : done.slice(0, f.n);
  const oldest = sel.length ? sel[sel.length - 1].r.date || '' : '';
  const list = all.filter(x => sel.includes(x) || (!x.s.complete && (f.n === 'all' || (x.r.date || '') >= oldest)));
  return { f, sel, list };
}

function aggregate(sel) {
  const A = { rounds: sel.length, holes: 0 }; if (!sel.length) return A;
  const sum = k => sel.reduce((a, x) => a + (typeof k === 'function' ? k(x) : x.s[k]), 0);
  A.holes = sum('n'); const per = v => v / A.holes * 18;
  A.score = per(sum('gross')); A.toPar = per(sum('toPar'));
  A.putts = sum('putts') / Math.max(1, sum('puttHoles')) * 18; A.three = sum('three') / Math.max(1, sum('puttHoles')) * 18;
  A.fw = sum('fwOf') ? sum('fw') / sum('fwOf') * 100 : null; A.missL = sum(x => x.s.miss.left); A.missR = sum(x => x.s.miss.right);
  A.gir = sum('gir') / A.holes * 100; A.pens = per(sum('pens')); A.overDbl = per(sum('overDbl'));
  A.dist = [0, 1, 2, 3, 4].map(i => per(sum(x => x.s.dist[i])));
  A.byPar = [3, 4, 5].map(p => { const n = sum(x => x.s.byPar[p][1]); return [p, n ? sum(x => x.s.byPar[p][0]) / n : null, n]; });
  const sgR = sel.filter(x => x.s.sg), sgH = sgR.reduce((a, x) => a + x.s.sgN, 0);
  A.sgRounds = sgR.length;
  if (sgH) { A.sg = {}; for (const k of ['drive', 'appr', 'short', 'putt', 'total']) A.sg[k] = sgR.reduce((a, x) => a + (x.s.sg[k] || 0), 0) / sgH * 18; }
  // putting by first-putt band, approach by distance (Tangent shot data)
  const bands = {}, appr = {};
  for (const { r } of sel) {
    const byHole = {};
    for (const sh of r.shots || []) (byHole[sh.hole] = byHole[sh.hole] || []).push(sh);
    for (const [h, shots] of Object.entries(byHole)) {
      shots.sort((a, b) => a.n - b.n);
      const putts = shots.filter(x => x.putt || x.club === 'Pu');
      if (putts.length && putts[0].putt) { const b = bands[putts[0].putt] = bands[putts[0].putt] || [0, 0, 0, 0]; b[0]++; b[1] += putts.length; if (putts.length >= 3) b[2]++; if (putts.length === 1) b[3]++; }
      const par = COURSES[r.courseId]?.tees.find(t => t.id === r.teeId)?.par[h - 1];
      for (const x of shots) {
        if (x.putt || x.lie === 'Green' || x.toPinYd == null || x.sg == null) continue;
        if (x.lie === 'Tee' && par > 3) continue;
        const m = x.toPinYd * YD; if (m < 45) continue;
        const k = m < 90 ? 0 : m < 135 ? 1 : m < 180 ? 2 : 3;
        const a = appr[k] = appr[k] || [0, 0, 0]; a[0]++; a[1] += x.sg; if (x.endLie === 'Green') a[2]++;
      }
    }
  }
  A.bands = bands; A.appr = appr;
  return A;
}

const filterBar = (f, showCourse = true) => `<div class="filters">
  ${showCourse ? `<select id="fcourse" aria-label="Course"><option value="">All courses</option>${Object.values(COURSES).map(c => `<option value="${c.id}" ${f.course === c.id ? 'selected' : ''}>${esc(c.short)}</option>`).join('')}</select>` : ''}
  <div class="seg" role="group" aria-label="Rounds">${[1, 5, 10, 20, 'all'].map(n => `<button data-n="${n}" class="${f.n === n ? 'on' : ''}">${n === 'all' ? 'All' : n}</button>`).join('')}<small>rounds</small></div></div>`;
function wireFilters(re) {
  $('#fcourse')?.addEventListener('change', e => { setFilter({ course: e.target.value }); re(); });
  document.querySelectorAll('[data-n]').forEach(b => b.addEventListener('click', () => { setFilter({ n: b.dataset.n === 'all' ? 'all' : +b.dataset.n }); re(); }));
}
const tile = (l, v, sub, cls = '') => `<div class="tile"><div class="l">${l}</div><div class="v ${cls}">${v}</div><div class="s">${sub}</div></div>`;
const sgBar = v => { const w = Math.min(Math.abs(v || 0) / 6, 1) * 50; return `<div class="bar"><span class="${pn(v)}" style="${v >= 0 ? 'left' : 'right'}:50%;width:${w}%"></span></div>`; };
const empty = msg => `<div class="lcard emptyc"><p>${msg}</p><button class="btn" data-go="#/">Go to Play</button></div>`;

const sgGap = s => s.sgN ? `Strokes gained needs shots logged on half the holes (${s.sgN} of ${s.n} here)` : 'Strokes gained needs your shots and putts logged';
const sgFrom = s => s.sgN < s.n ? `vs 20 hcp · ${s.sgN} of ${s.n} holes` : 'vs 20 hcp';

// ---------- rounds ----------
function renderRounds() {
  $('#title').textContent = 'Caddie';
  const { f, sel, list } = filtered(), A = aggregate(sel);
  $('#view').innerHTML = `<div class="page wide">
    <div class="phead row2"><h2>Rounds</h2>${filterBar(f)}</div>
    ${syncNote()}${openRounds().filter(r => Object.values(r.holes || {}).some(h => h?.strokes)).slice(0, 3).map(continueBtn).join('')}
    ${A.rounds ? `<div class="tiles">
      ${tile('Avg score', A.score.toFixed(1), `per 18 · ${A.rounds} round${A.rounds > 1 ? 's' : ''}`)}
      ${tile('SG total', A.sg ? sgn(A.sg.total) : '–', 'per 18 vs 20 hcp', pn(A.sg?.total))}
      ${tile('Fairways', A.fw != null ? A.fw.toFixed(0) + '%' : '–', 'par 4s and 5s')}
      ${tile('GIR', A.gir.toFixed(0) + '%', `${(A.gir * .18).toFixed(1)} per 18`)}
      ${tile('Putts', A.putts.toFixed(1), 'per 18')}
      ${tile('3-putts', A.three.toFixed(1), 'per 18', A.three > 3 ? 'neg' : '')}
    </div>` : ''}
    ${list.length ? `<div class="rlist">${list.map(({ r, s }) => `<button class="rrow ${s.complete ? '' : 'inc'}" data-go="#/round/${esc(r.id)}">
      <div class="c"><b>${esc(s.c.short)}</b>${s.complete ? '' : '<span class="badge">Incomplete</span>'}
        <div>${fmtDate(r.date)} · <span class="dot" style="background:${s.tee.color}"></span>${esc(s.tee.name)} · ${s.complete ? `Out ${s.out ?? '—'} · In ${s.in ?? '—'}` : `${s.n} holes · not in averages`}</div></div>
      <div class="sgs">${s.sg ? CATS.map(([k, l]) => `<div class="k"><div class="l">${l === 'Short game' ? 'Short' : l === 'Approach' ? 'Appr' : l === 'Driving' ? 'Drive' : 'Putt'}</div><div class="v ${pn(s.sg[k])}">${sgn(s.sg[k])}</div>${sgBar(s.sg[k])}</div>`).join('')
        + `<div class="k sgt"><div class="l">SG total</div><div class="v ${pn(s.sg.total)}">${sgn(s.sg.total)}</div></div>` : `<div class="k nosg">${sgGap(s)}</div>`}</div>
      <div class="k gross"><div class="l">Gross</div><div class="v">${s.gross}<sup class="${s.toPar > 0 ? 'neg' : 'pos'}">${s.toPar > 0 ? '+' : ''}${s.toPar || 'E'}</sup></div></div>
      <div class="stats">
        <div class="k"><div class="l">Net</div><div class="v">${s.net ?? '–'}</div></div>
        <div class="k"><div class="l">Fairways</div><div class="v">${s.fw}<span class="of">/${s.fwOf}</span></div></div>
        <div class="k"><div class="l">GIR</div><div class="v">${s.gir}<span class="of">/${s.n}</span></div></div>
        <div class="k"><div class="l">Putts</div><div class="v">${s.puttHoles ? s.putts : '–'}</div></div>
        <div class="k"><div class="l">3-putts</div><div class="v ${s.three >= 3 ? 'neg' : s.three ? 'warn' : ''}">${s.puttHoles ? s.three : '–'}</div></div>
      </div><span class="chev" aria-hidden="true">›</span></button>`).join('')}</div>`
      : empty(f.course ? 'No finished rounds at this course yet.' : 'No finished rounds yet. Your scorecards will appear here.')}
  </div>`;
  wireFilters(renderRounds);
}

// ---------- round report ----------
// Tangent's per-shot and per-hole numbers use different benchmarks from its round totals.
// Adding this to a hole's category sum gives SG vs a 20 handicap, so the holes add up to the round.
const HOLE_SG_20 = 1.649;
const holeSG = h => h?.sgCat ? Object.values(h.sgCat).reduce((a, b) => a + b, 0) + HOLE_SG_20 : h?.sg ?? null;
const listHoles = a => { const u = [...new Set(a)]; return u.length === 1 ? `hole ${u[0]}` : `holes ${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Short putts missed and mishits (under half the club's normal distance, with room to hit it full).
function shotFacts(r) {
  const byHole = {}, shortMiss = [], mishits = [], scored = [];
  for (const x of r.shots || []) (byHole[x.hole] = byHole[x.hole] || []).push(x);
  for (const shots of Object.values(byHole)) {
    shots.sort((a, b) => a.n - b.n);
    shots.forEach((x, i) => {
      const nx = shots[i + 1];
      if (['Short', 'Tap In'].includes(x.putt) && nx) shortMiss.push(x);
      const id = clubId(x.club); if (x.putt || !id || id === 'putter' || x.lie === 'Green') return;
      const yd = x.source === 'caddie' ? x.yards : x.toPinYd == null ? null : x.endLie === 'Green' ? x.toPinYd : nx?.toPinYd != null ? x.toPinYd - nx.toPinYd : null;
      const m = yd == null ? null : yd * YD;
      if (x.sg != null) scored.push({ x, m });
      const b = profile().bag.find(y => y.id === id), full = b ? carryOf(b) : learned()[id]?.m;
      if (m == null || x.penalties || !full || full < 80 || (x.auto && !x.clubSet)) return;
      if ((x.sg == null || x.sg <= -.5) && m < full * .5 && x.toPinYd * YD > full * .9) mishits.push({ x, m: Math.max(0, m) });
    });
  }
  return { shortMiss, mishits, scored };
}

const DRILLS = {
  shortPutt: ['Short putts', 'Before each round, putt from 1 m all around a hole until you make 10 in a row. Pick a spot just in front of the ball and roll it over that.', n => `No more than ${Math.max(1, Math.round(n / 9))} missed short putt${n > 13 ? 's' : ''}`],
  lag: ['Lag putting', 'Hit 20 putts from 8 to 12 m, trying to finish every one inside a 1 m circle. Pace first, line second.', n => `No more than ${Math.max(1, Math.round(n / 9))} three-putt${n > 13 ? 's' : ''}`],
  mishit: ['Solid contact', 'Hit 20 balls at three-quarter pace, brushing the grass just after the ball. On the course, use the longest club you hit cleanly, not the longest in the bag.', () => 'No more than 1 mishit'],
  appr: ['Approach play', 'Aim at the middle of the green and take one more club than you think. Practise your 90–135 m shots.', n => `${Math.max(2, Math.round(n / 4.5))} greens in regulation`],
  short: ['Short game', 'Chip 20 balls to a landing spot just on the green with one club, letting them run out.', () => 'Every chip on the green first time'],
  drive: ['Tee shots', 'On tight holes, tee off with the club you hit straightest. Distance matters less than being in play.', () => 'Over half the fairways'],
  pens: ['Penalty shots', 'When there is trouble on one side, aim at the far side of the fairway and club down.', () => 'No penalties'],
  dbl: ['Avoiding doubles', 'When you are out of position, take the shot that gets you back in play, then play for bogey.', n => `No more than ${Math.max(1, Math.round(n / 9))} double${n > 13 ? 's' : ''}`],
};

function roundReport(r) {
  const s = roundStats(r); if (!s || !s.n) return null;
  const n = s.n, all = allRounds(), at = all.findIndex(x => x.r.id === r.id);
  const prior = (at < 0 ? all.filter(x => x.r.id !== r.id) : all.slice(at + 1)).filter(x => x.s.complete).slice(0, 10);
  const A = prior.length >= 3 ? aggregate(prior) : null, per = v => v == null ? null : v * n / 18;
  const F = shotFacts(r), H = r.holes || {}, par18 = s.tee.par.reduce((a, b) => a + b, 0);
  const holesWhere = f => Object.keys(H).map(Number).filter(i => H[i]?.strokes && f(H[i], s.tee.par[i - 1])).sort((a, b) => a - b);
  const pace = toPar => { const v = Math.round(par18 + toPar / n * 18); return `${v >= 80 && v < 90 ? 'an' : 'a'} ${v} pace`; };
  const threes = holesWhere(h => h.putts >= 3), dbls = holesWhere((h, p) => h.strokes >= p + 2), pars = holesWhere((h, p) => h.strokes <= p);
  const saved = threes.reduce((a, i) => a + H[i].putts - 2, 0), partial = s.puttHoles < n;
  const was = (k, v, d = 1) => A && v != null ? ` (usually ${k === 'sg' ? sgn(v, d) : v.toFixed(d)})` : '';
  const usual = A ? { toPar: per(A.toPar), putts: A.putts * n / 18, three: per(A.three), gir: A.gir / 100 * n, fw: A.fw, pens: per(A.pens), sg: A.sg ? Object.fromEntries(Object.entries(A.sg).map(([k, v]) => [k, v * (s.sgN || n) / 18])) : null } : null;
  const diff = usual ? s.toPar - usual.toPar : null, scale = n / 9;

  const title = diff == null ? 'Your round' : diff <= -scale ? 'Better than your usual' : diff >= scale ? 'Tougher than your usual' : 'Right around your usual';
  const lines = [n === 18 ? `You shot ${s.gross}${s.gross < 90 ? ', under 90' : `, ${plural(s.gross - 89, 'shot')} away from breaking 90`}.` : `${s.gross} for ${n} holes is ${pace(s.toPar)} over 18.`];
  if (diff != null && Math.abs(diff) >= .5) lines.push(`That is ${Math.abs(diff).toFixed(1)} shots ${diff < 0 ? 'better' : 'worse'} than your average over your last ${prior.length} rounds.`);
  if (saved) lines.push(`Two-putting the ${threes.length === 1 ? 'hole' : 'holes'} you three-putted makes it ${s.gross - saved}${n === 18 ? '' : `, ${pace(s.toPar - saved)}`}.`);

  const good = [], bad = [], cut = .4 * scale, g = s.sg, u = usual?.sg;
  const fwTxt = s.fwOf ? `${s.fw} of ${s.fwOf} fairways hit${A?.fw != null ? ` (usually ${A.fw.toFixed(0)}%)` : ''}.` : '';
  const girTxt = `${s.gir} of ${n} greens in regulation${was('n', usual?.gir)}.`;
  if (g) {
    if (g.drive > cut) good.push([g.drive, 'Driving', `Gained ${g.drive.toFixed(1)} shots${was('sg', u?.drive)}. ${fwTxt}`]);
    if (g.appr > cut) good.push([g.appr, 'Approach play', `Gained ${g.appr.toFixed(1)}${was('sg', u?.appr)}. ${girTxt}`]);
    if (g.short > cut) good.push([g.short, 'Short game', `Gained ${g.short.toFixed(1)} shots${was('sg', u?.short)}.`]);
    if (g.putt > cut) good.push([g.putt, 'Putting', `Gained ${g.putt.toFixed(1)} shots${was('sg', u?.putt)}. ${plural(s.putts, 'putt')}.`]);
    if (g.drive < -cut) bad.push([-g.drive, 'drive', 'Driving', `Lost ${(-g.drive).toFixed(1)} shots${was('sg', u?.drive)}. ${fwTxt}`]);
    if (g.appr < -cut) bad.push([-g.appr, 'appr', 'Approach play', `Lost ${(-g.appr).toFixed(1)} shots${was('sg', u?.appr)}. ${girTxt}`]);
    if (g.short < -cut) bad.push([-g.short, 'short', 'Short game', `Lost ${(-g.short).toFixed(1)} shots${was('sg', u?.short)}.`]);
  } else {
    if (s.fwOf >= 4 && s.fw / s.fwOf >= .6) good.push([1.5, 'Off the tee', fwTxt]);
    if (s.fwOf >= 4 && s.fw / s.fwOf < .35) bad.push([1, 'drive', 'Off the tee', `${fwTxt}${s.miss.left > s.miss.right * 1.5 ? ' Most misses went left.' : s.miss.right > s.miss.left * 1.5 ? ' Most misses went right.' : ''}`]);
    if (!partial && s.gir >= Math.max(2 * scale, (usual?.gir || 0) + .5 * scale)) good.push([1.6, 'Approach play', girTxt]);
    if (!partial && s.gir < .5 * scale) bad.push([1.2 * scale, 'appr', 'Approach play', girTxt]);
    if (!partial && !threes.length) good.push([1.4, 'Putting', `No three-putts, ${plural(s.putts, 'putt')}${was('n', usual?.putts)}.`]);
  }
  const puttCost = Math.max(g ? -g.putt : 0, saved);
  if (s.puttHoles && (threes.length || (g && g.putt < -cut)) && puttCost > cut) bad.push([puttCost, F.shortMiss.length >= 2 ? 'shortPutt' : 'lag', 'Putting',
    `${g && g.putt < 0 ? `Lost ${(-g.putt).toFixed(1)} shots${was('sg', u?.putt)}. ` : ''}${plural(s.putts, 'putt')}${threes.length ? ` with ${plural(threes.length, 'three-putt')} (${listHoles(threes)})` : ''}.${F.shortMiss.length ? ` ${plural(F.shortMiss.length, 'short putt')} missed (${listHoles(F.shortMiss.map(x => x.hole))}).` : ''}`]);
  if (F.mishits.length) bad.push([F.mishits.length * .9, 'mishit', F.mishits.length === 1 ? 'A mishit' : `${F.mishits.length} mishits`,
    `${F.mishits.slice(0, 4).map(({ x, m }) => `${x.clubName || clubName(x.club)} on ${x.hole} (${fmt(m)}${unit()})`).join(', ')}. ${F.mishits.length === 1 ? 'It went' : 'Each went'} less than half ${F.mishits.length === 1 ? 'its' : 'the'} normal distance, so roughly a shot ${F.mishits.length === 1 ? 'lost' : 'each'}.`]);
  if (s.pens) bad.push([s.pens * 1.2, 'pens', 'Penalties', `${plural(s.pens, 'penalty shot')} (${listHoles(holesWhere(h => h.penalties))}).`]);
  if (dbls.length) bad.push([s.overDbl * .35, 'dbl', 'Doubles or worse', `${dbls.length} (${listHoles(dbls)}). Bogeys there make it ${s.gross - s.overDbl}.`]);
  if (pars.length >= 2 * scale) good.push([.5, 'Scoring', `${pars.length} holes at par or better (${listHoles(pars)}).${holesWhere((h, p) => h.strokes > p + 2).length ? '' : ' Nothing worse than a double.'}`]);
  good.sort((a, b) => b[0] - a[0]); bad.sort((a, b) => b[0] - a[0]);

  // Doubles are usually the result of something else, so prefer working on the cause.
  const top = bad.find(x => x[1] !== 'dbl') || bad[0], drill = top ? DRILLS[top[1]] : null;
  let repeat = '';
  if (g) {
    const low = z => CATS.map(([k]) => k).sort((a, b) => z[a] - z[b])[0], k = low(g), last = prior.filter(x => x.s.sg).slice(0, 5), c = last.filter(x => low(x.s.sg) === k).length;
    const cat = { shortPutt: 'putt', lag: 'putt', appr: 'appr', short: 'short', drive: 'drive' }[top?.[1]];
    if (cat === k && c >= 3) repeat = `${CATS.find(x => x[0] === k)[1]} was also your weakest area in ${c} of your previous ${last.length} rounds.`;
  }
  const rank = [...F.scored].sort((a, b) => a.x.sg - b.x.sg);
  return { s, title, lines, good: good.slice(0, 3), bad: bad.slice(0, 3), focus: drill ? { name: drill[0], how: drill[1], goal: drill[2](n), repeat } : null, usual, priorN: prior.length,
    worst: rank.filter(z => z.x.sg <= -.5).slice(0, 3), best: rank.reverse().filter(z => z.x.sg >= .15).slice(0, 3) };
}

function reportHtml(r) {
  const R = roundReport(r); if (!R) return '';
  const { s, usual: u } = R, sg = s.sg, max = sg ? Math.max(3, ...CATS.flatMap(([k]) => [Math.abs(sg[k]), Math.abs(u?.sg?.[k] || 0)])) : 1;
  const pts3 = (a, c, i) => a.map(x => `<li class="${c}"><i aria-hidden="true">${i}</i><div><b>${x[x.length - 2]}</b><p>${esc(x[x.length - 1])}</p></div></li>`).join('');
  const shot = ({ x, m }) => `<li><span>Hole ${x.hole} · ${esc(x.clubName || clubName(x.club))}<small>${x.toPinYd != null ? `${fmt(x.toPinYd * YD)}${unit()} out` : ''}${m != null && x.endLie !== 'Green' ? `, went ${fmt(Math.max(0, m))}${unit()}` : x.endLie === 'Green' ? ', on the green' : ''}</small></span><b class="${pn(x.sg)}">${sgn(x.sg)}</b></li>`;
  const row = (l, v, w) => `<tr><td>${l}</td><td><b>${v}</b></td><td>${w ?? '–'}</td></tr>`;
  return `<section class="report" aria-label="Round report">
    <div class="lcard rhead"><small>Round report</small><h3>${R.title}</h3><p>${R.lines.map(esc).join(' ')}</p></div>
    <div class="rgrid"><div class="rcol">
      <div class="lcard o1"><h3>What went well</h3><ul class="pts">${pts3(R.good, 'g', '✓') || '<li><p>Nothing stood out this time.</p></li>'}</ul></div>
      ${R.focus ? `<div class="lcard focus o3"><small>Work on next</small><h3>${R.focus.name}</h3><p>${R.focus.how}</p>${R.focus.repeat ? `<p>${esc(R.focus.repeat)}</p>` : ''}<p class="goalp"><b>Goal next round:</b> ${R.focus.goal}</p></div>` : ''}
      ${R.best.length || R.worst.length ? `<div class="lcard moments o5"><h3>Shots that mattered</h3><p class="sub">Tee to green, each shot compared with a scratch golfer</p>
        ${R.best.length ? `<h4>Best</h4><ul>${R.best.map(shot).join('')}</ul>` : ''}${R.worst.length ? `<h4>Costliest</h4><ul>${R.worst.map(shot).join('')}</ul>` : ''}</div>` : ''}
    </div><div class="rcol">
      <div class="lcard o2"><h3>What cost you</h3><ul class="pts">${pts3(R.bad, 'x', '!') || '<li><p>No clear leaks. Nice round.</p></li>'}</ul></div>
      <div class="lcard o4"><h3>Compared with your usual</h3><p class="sub">${u ? `Average of your last ${R.priorN} rounds, over ${s.n} holes` : 'Shows once you have 3 earlier rounds'}</p>
        ${sg ? `<div class="sgc vs">${CATS.map(([k, l]) => { const v = sg[k], w = Math.abs(v) / max * 50, t = u?.sg?.[k]; return `<div class="sgr"><span>${l}</span><div class="track"><i class="${pn(v)}" style="${v >= 0 ? 'left' : 'right'}:50%;width:${w}%"></i>${t != null ? `<em style="left:${50 + t / max * 50}%" title="Usual ${sgn(t)}"></em>` : ''}</div><b class="${pn(v)}">${sgn(v)}</b></div>`; }).join('')}</div><p class="note">Strokes gained vs a 20 handicap${s.sgN < s.n ? `, from the ${s.sgN} of ${s.n} holes with shots logged` : ''}.${r.sgRebased ? ` On Tangent's current putting benchmark; Tangent first showed putting ${sgn(r.sgRebased.putting)}.` : ''}${u?.sg ? ' The dark line is your usual.' : ''}</p>` : ''}
        <table class="shots"><tr><th></th><th>This round</th><th>Usual</th></tr>
          ${row('To par', (s.toPar > 0 ? '+' : '') + s.toPar, u && (u.toPar > 0 ? '+' : '') + u.toPar.toFixed(1))}
          ${s.puttHoles ? row('Putts', s.putts, u?.putts.toFixed(1)) + row('3-putts', s.three, u?.three.toFixed(1)) : ''}
          ${s.puttHoles === s.n ? row('Greens hit', s.gir, u?.gir.toFixed(1)) : ''}
          ${s.fwOf ? row('Fairways', Math.round(s.fw / s.fwOf * 100) + '%', u?.fw != null ? u.fw.toFixed(0) + '%' : null) : ''}
        </table></div>
    </div></div></section>`;
}

// ---------- shot map ----------
const shotsOn = (r, n) => (r.shots || []).filter(x => x.hole === n && x.lat != null).sort((a, b) => a.n - b.n);
const isPutt = x => x.lie === 'Green' || clubId(x.club) === 'putter' && x.source === 'caddie';
const shotClub = x => (x.clubName || clubName(x.club)) + (x.auto && !x.clubSet ? '?' : '');
// One hole drawn tee at the bottom, W x H pixels, with a numbered marker where each shot was hit from.
// Putts have no positions, so they are only counted in the text.
function shotMap(c, tee, n, shots, h, W, H) {
  const hole = c.holes[n - 1], g = hole.green, { fwd } = frame(hole.tee, g.middle);
  const S = shots.map((x, i) => ({ x, k: i + 1 })).filter(s => !isPutt(s.x));
  if (!S.length) return '';
  const target = pinPoint(g, h?.pin || null);
  S.forEach((s, i) => {
    const x = s.x, nx = S[i + 1]?.x;
    s.a = [x.lat, x.lon];
    // The app closes the last shot off at the middle of the green, so that end is not where the ball finished.
    s.guess = x.endLat == null || (x.source === 'caddie' && x.endLie === 'Green' && !nx);
    s.b = x.endLat != null ? [x.endLat, x.endLon] : nx ? [nx.lat, nx.lon] : h?.putts != null ? target : null;
  });
  const key = [...S.flatMap(s => s.b ? [s.a, s.b] : [s.a]), ...hole.line, ...g.poly, teePoint(hole, tee.m[n - 1])].map(fwd);
  const xs = key.map(p => p[0]), ys = key.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min((W - 90) / (x1 - x0 || 1), (H - 60) / (y1 - y0 || 1), 4);
  const px = p => { const [x, y] = fwd(p); return [W / 2 + (x - (x0 + x1) / 2) * k, H / 2 + (y - (y0 + y1) / 2) * k]; };
  const f = c.features, P = (arr, fill) => (arr || []).map(poly => poly.map(px))
    .filter(q => q.some(p => p[0] > 0) && q.some(p => p[0] < W) && q.some(p => p[1] > 0) && q.some(p => p[1] < H))
    .map(q => `<polygon points="${q.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="${fill}"/>`).join('');
  const boxes = [], hits = b => boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  // Markers closer together than their own size (chips by the green) are spread out so every number can be read.
  const M = 11;
  S.forEach((s, i) => {
    s.p = px(s.a); s.q = s.b && px(s.b); s.m = [...s.p];
    for (let t = 0; t < 12; t++) {
      const o = S.slice(0, i).find(o => Math.hypot(o.m[0] - s.m[0], o.m[1] - s.m[1]) < 2 * M); if (!o) break;
      s.m[0] += s.m[0] >= o.m[0] ? 6 : -6;
    }
    boxes.push([s.m[0] - M, s.m[1] - M, s.m[0] + M, s.m[1] + M]);
  });
  const [tx, ty] = px(target); boxes.push([tx - 4, ty - 18, tx + 12, ty + 4]);
  const label = s => {
    if (!s.q) return '';
    const t = shotClub(s.x) + (s.x.yards ? ` ${fmt(s.x.yards * YD)}${unit()}` : ''), w = t.length * 8.4 + 6;
    for (const at of [.5, .35, .65, .2, .8]) for (const side of [1, -1, 2, -2]) {
      const x = s.p[0] + (s.q[0] - s.p[0]) * at, y = s.p[1] + (s.q[1] - s.p[1]) * at, gap = Math.abs(side) * 9, l = side > 0 ? x + gap : x - gap - w, b = [l, y - 10, l + w, y + 10];
      if (l < 2 || l + w > W - 2 || y < 12 || y > H - 12 || hits(b)) continue;
      boxes.push(b);
      return `<text x="${(side > 0 ? l : l + w).toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="${side > 0 ? 'start' : 'end'}">${esc(t)}</text>`;
    }
    return '';   // no room: the list under the map still has it
  };
  const labels = S.map(label).join(''), xy = p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  return `<svg class="shotmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hole ${n}: ${esc(S.map(s => `shot ${s.k} ${shotClub(s.x)}`).join(', '))}">
    ${P(f.course, '#3b7d58')}${P(f.fairway, 'var(--fair)')}${P(f.water, 'var(--water)')}${P(f.tee, 'var(--tee)')}${P(f.green, 'var(--green)')}${P(f.bunker, 'var(--sand)')}
    ${S.filter(s => s.q).map(s => `<path class="sl${s.guess ? ' g' : ''}" d="M${xy(s.p)}L${xy(s.q)}"/>`).join('')}
    <path d="M${tx} ${ty}v-16" stroke="#fff" stroke-width="2"/><path d="M${tx} ${ty - 16}l11 4-11 4z" fill="var(--hot)"/>
    ${S.map(s => `<g class="sm${s.x.ok === false ? ' u' : ''}"><circle cx="${s.m[0].toFixed(1)}" cy="${s.m[1].toFixed(1)}" r="${M}"/><text x="${s.m[0].toFixed(1)}" y="${(s.m[1] + 5).toFixed(1)}">${s.k}</text></g>`).join('')}
    ${labels}</svg>${S.some(s => s.q && s.guess) ? '<p class="note">Dashed line: exact finish not recorded, drawn to the middle of the green or your pin.</p>' : ''}`;
}
const mapHoles = r => { const o = []; for (let i = 1; i <= 18; i++) if (shotsOn(r, i).some(x => !isPutt(x))) o.push(i); return o; };
// Opened by the player only, never by finishing a hole.
function mapSheet(n) {
  const { r, c, tee } = cur, h = r.holes[n] || {}, all = shotsOn(r, n), shots = all.filter(x => !isPutt(x)), par = tee.par[n - 1];
  const holes = mapHoles(r), i = holes.indexOf(n), step = (m, l, t) => `<button class="icon" ${m ? `data-shotmap="${m}"` : 'disabled'} aria-label="${l}">${t}</button>`;
  sheet(`<button class="icon close" aria-label="Close">×</button><div class="mhead">${step(holes[i - 1], 'Earlier hole', '‹')}<h2>Hole ${n}</h2>${step(holes[i + 1], 'Later hole', '›')}</div>
    <p class="msum">Par ${par}${h.strokes ? ` · <b>Score ${h.strokes}</b>` : ''}${h.putts != null ? ` · ${plural(h.putts, 'putt')}` : ''}${h.penalties ? ` · ${plural(h.penalties, 'penalty stroke')}` : ''}</p>
    ${shotMap(c, tee, n, all, h, Math.min(innerWidth, 720) - 32, Math.round(Math.min(560, Math.max(300, innerHeight * .52))))}
    <ol class="mlist">${shots.map(x => `<li><i>${all.indexOf(x) + 1}</i><b>${esc(shotClub(x))}</b><span>${x.ok === false ? 'not counted yet' : x.yards ? fmt(x.yards * YD) + unit() : ''}</span></li>`).join('')}</ol>`);
}

// ---------- single round ----------
const CLUB = { Dr: 'Driver', Pu: 'Putter' };
const clubName = c => CLUB[c] || (c || '').replace(/^(\d)W$/, '$1 wood').replace(/^(\d)I$/, '$1 iron').replace(/^(\d)H$/, '$1 hybrid') || '–';
function renderRound(id) {
  const raw = getRound(id); if (!raw) return go('#/rounds');
  const r = withSG(raw), s = roundStats(r); if (!s) return go('#/rounds');
  const { tee } = s, H = r.holes || {};
  $('#title').textContent = s.c.short;
  // A sync redraws the page; holes already opened stay open.
  const open = $('#view').querySelector('.page')?.dataset.round === id ? [...document.querySelectorAll('details[data-hole][open]')].map(d => d.dataset.hole) : [];
  const has = a => a.some(i => H[i]?.strokes);
  const cls = (st, p) => !st ? '' : st < p ? 'b' : st === p ? 'e' : st > p + 1 ? 'd' : 'o';
  const half = a => `<table class="card">
    <tr><th>Hole</th>${a.map(i => `<th>${i}</th>`).join('')}<th class="sub">${a[0] === 1 ? 'Out' : 'In'}</th></tr>
    <tr><td>Par</td>${a.map(i => `<td>${tee.par[i - 1]}</td>`).join('')}<td class="sub">${a.reduce((x, i) => x + tee.par[i - 1], 0)}</td></tr>
    <tr><td><b>Score</b></td>${a.map(i => `<td><span class="sc ${cls(H[i]?.strokes, tee.par[i - 1])}">${H[i]?.strokes ?? ''}</span></td>`).join('')}<td class="sub"><b>${a.reduce((x, i) => x + (H[i]?.strokes || 0), 0) || ''}</b></td></tr>
    <tr><td>Putts</td>${a.map(i => `<td class="${H[i]?.putts >= 3 ? 'neg' : ''}">${H[i]?.putts ?? ''}</td>`).join('')}<td class="sub">${a.reduce((x, i) => x + (H[i]?.putts || 0), 0) || ''}</td></tr>
    <tr><td>FW / GIR</td>${a.map(i => { const h = H[i]; if (!h?.strokes) return '<td></td>'; const fw = h.fairway === 'hit' ? '●' : h.fairway === 'left' ? '←' : h.fairway === 'right' ? '→' : ''; return `<td class="fg">${fw}${h.gir ? '<i>G</i>' : ''}</td>`; }).join('')}<td class="sub"></td></tr>
    ${a.some(i => holeSG(H[i]) != null) ? `<tr><td>SG</td>${a.map(i => `<td class="${pn(holeSG(H[i]))}">${holeSG(H[i]) != null ? sgn(holeSG(H[i])) : ''}</td>`).join('')}<td class="sub ${pn(a.reduce((x, i) => x + (holeSG(H[i]) || 0), 0))}">${sgn(a.reduce((x, i) => x + (holeSG(H[i]) || 0), 0))}</td></tr>` : ''}
  </table>`;
  const byHole = {}; for (const sh of r.shots || []) (byHole[sh.hole] = byHole[sh.hole] || []).push(sh);
  const worst = Object.entries(H).filter(([, h]) => holeSG(h) != null).sort((a, b) => holeSG(a[1]) - holeSG(b[1])).slice(0, 3);
  $('#view').innerHTML = `<div class="page wide" data-round="${esc(id)}">
    <div class="phead"><h2>${esc(s.c.short)} <span class="lead">${fmtDate(r.date)} · ${esc(tee.name)} tees</span></h2></div>
    <div class="tiles">
      ${tile('Gross', `${s.gross} <small class="${s.toPar > 0 ? 'neg' : 'pos'}">${s.toPar > 0 ? '+' : ''}${s.toPar}</small>`, `${s.n} holes${s.net != null ? ` · net ${s.net}` : ''}`)}
      ${s.sg ? CATS.map(([k, l]) => tile('SG ' + l.toLowerCase(), sgn(s.sg[k]), sgFrom(s), pn(s.sg[k]))).join('') : ''}
      ${tile('Putts', s.puttHoles ? s.putts : '–', `${s.three} three-putt${s.three === 1 ? '' : 's'}`, s.three >= 3 ? 'neg' : '')}
    </div>
    ${r.finishedAt || r.source === 'tangent' ? reportHtml(r) : ''}
    <div class="lcard"><div class="scroll">${has([1, 2, 3, 4, 5, 6, 7, 8, 9]) ? half([1, 2, 3, 4, 5, 6, 7, 8, 9]) : ''}${has([10, 11, 12, 13, 14, 15, 16, 17, 18]) ? half([10, 11, 12, 13, 14, 15, 16, 17, 18]) : ''}</div>
      <p class="note">● fairway hit · ← → missed left / right · G green in regulation</p></div>
    ${worst.length ? `<div class="lcard"><h3>Costliest holes</h3><div class="costly">${worst.map(([n, h]) => { const cat = h.sgCat ? CATS.map(([, l, k]) => [l, h.sgCat[k]]).sort((a, b) => a[1] - b[1])[0] : null;
      return `<div><b>Hole ${n}</b><span>Par ${tee.par[n - 1]} · scored ${h.strokes}</span><span class="neg">${sgn(holeSG(h))}</span>${cat ? `<small>Mostly ${cat[0].toLowerCase()}</small>` : ''}</div>`; }).join('')}</div></div>` : ''}
    ${Object.keys(byHole).length ? `<div class="lcard"><h3>Shot by shot</h3><p class="sub">Tap a hole to see its shots on the map.${r.source === 'tangent' ? ' Positions are as Tangent recorded them, and some are its estimates.' : ''}</p>${Object.entries(byHole).sort((a, b) => a[0] - b[0]).map(([n, shots]) => `<details data-hole="${n}"${open.includes(n) ? ' open' : ''}><summary><b>Hole ${n}</b> · par ${tee.par[n - 1]} · ${H[n]?.strokes ?? '–'} strokes${holeSG(H[n]) != null ? ` · <span class="${pn(holeSG(H[n]))}">${sgn(holeSG(H[n]))}</span>` : ''}</summary>
      <div class="hmap"></div><div class="scroll"><table class="shots"><tr><th>#</th><th>Club</th><th>From</th><th>To pin</th><th>Distance</th><th>Result</th><th>Wind</th><th>SG</th></tr>
      ${shots.sort((a, b) => a.n - b.n).map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.clubName || clubName(x.club))}</td><td>${esc(x.lie || '')}</td><td>${x.toPinYd != null ? fmt(x.toPinYd * YD) + unit() : x.putt ? esc(x.putt) : ''}</td><td>${x.yards ? fmt(x.yards * YD) + unit() : ''}</td><td>${esc(x.endLie || '')}${x.penalties ? ' · penalty' : ''}</td><td>${x.wind ? `${x.wind.kmh} km/h ${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(x.wind.dir / 45) % 8]}` : ''}</td><td class="${pn(x.sg)}">${x.sg != null ? sgn(x.sg, 2) : ''}</td></tr>`).join('')}</table></div>${H[n]?.sgMissing ? `<p class="note">${plural(H[n].sgMissing, 'stroke')} not logged. Counted as ${H[n].sgMissing === 1 ? 'a chip' : 'chips'} by the green, so this hole's split is an estimate.</p>` : ''}</details>`).join('')}</div>` : ''}
    <div class="toggles"><button class="btn ghost" data-go="#/play/${esc(r.id)}/1">Edit holes</button><button class="btn ghost danger" id="delround">Delete round</button></div>
  </div>`;
  document.querySelectorAll('details[data-hole]').forEach(d => d.addEventListener('toggle', () => {
    const el = d.querySelector('.hmap'), n = +d.dataset.hole; if (!d.open || el.innerHTML) return;
    el.innerHTML = shotMap(s.c, tee, n, byHole[n].filter(x => x.lat != null), H[n], Math.min(el.clientWidth || 340, 720), 420);
  }));
  $('#delround').onclick = () => { if (confirm('Delete this round?')) { Store.remove('rounds/' + r.id); go('#/rounds'); } };
}

// ---------- insights ----------
function lineChart(sel) {
  const ch = [...sel].reverse(); if (ch.length < 2) return '<p class="muted">Play a couple more rounds to see a trend.</p>';
  const sc = ch.map(x => x.s.gross / x.s.n * 18), roll = sc.map((_, i) => { const a = sc.slice(Math.max(0, i - 4), i + 1); return a.reduce((p, q) => p + q, 0) / a.length; });
  const lo = Math.min(86, Math.floor(Math.min(...sc) / 5) * 5), hi = Math.max(...sc) + 3, W = 640, Hh = 210, px = 34, py = 12;
  const X = i => px + i * (W - px - 12) / (ch.length - 1), Y = v => py + (hi - v) / (hi - lo) * (Hh - py - 26);
  const ticks = []; for (let v = Math.ceil(lo / 5) * 5; v <= hi; v += 5) ticks.push(v);
  const every = Math.ceil(ch.length / 6);
  return `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img" aria-label="Score trend">
    ${ticks.map(v => `<line x1="${px}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="2" y="${Y(v) + 4}">${v}</text>`).join('')}
    <line x1="${px}" x2="${W}" y1="${Y(89)}" y2="${Y(89)}" class="goal"/><text x="${W - 4}" y="${Y(89) - 6}" text-anchor="end" class="goalt">Goal 89</text>
    ${sc.map((v, i) => `<circle cx="${X(i)}" cy="${Y(v)}" r="4.5" class="pt"><title>${fmtDate(ch[i].r.date)} · ${esc(ch[i].s.c.short)} · ${ch[i].s.gross}${ch[i].s.n === 9 ? ' (9)' : ''}</title></circle>`).join('')}
    <polyline points="${roll.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}" class="avgl"/>
    ${ch.map((x, i) => i % every ? '' : `<text x="${X(i)}" y="${Hh - 4}" text-anchor="middle">${new Date(x.r.date + 'T12:00').toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' })}</text>`).join('')}
  </svg><div class="legend"><span><i class="lp"></i>Round (9-hole rounds doubled)</span><span><i class="ll"></i>5-round average</span></div>`;
}
function sgChart(A) {
  const max = Math.max(3, ...CATS.map(([k]) => Math.abs(A.sg[k])));
  return `<div class="sgc">${CATS.map(([k, l]) => { const v = A.sg[k], w = Math.abs(v) / max * 50;
    return `<div class="sgr"><span>${l}</span><div class="track"><i class="${pn(v)}" style="${v >= 0 ? 'left' : 'right'}:50%;width:${w}%"></i></div><b class="${pn(v)}">${sgn(v)}</b></div>`; }).join('')}</div>`;
}
function miniBars(sel, k) {
  const ch = [...sel].reverse().filter(x => x.s.sg), w = 160, h = 46; if (!ch.length) return '';
  const bw = Math.min(10, (w - 4) / ch.length - 2);
  return `<svg viewBox="0 0 ${w} ${h}" class="mini"><line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" class="grid"/>${ch.map((x, i) => { const v = x.s.sg[k] / x.s.sgN * 18, bh = Math.min(Math.abs(v), 10) / 10 * (h / 2 - 2);
    return `<rect x="${2 + i * (w - 4) / ch.length}" y="${v >= 0 ? h / 2 - bh : h / 2}" width="${bw}" height="${Math.max(bh, .5)}" class="${pn(v)}"/>`; }).join('')}</svg>`;
}
function leaks(A) {
  const cat = { drive: '', appr: '', short: '', putt: '' }, b = A.bands, worstBand = Object.entries(b).filter(([, v]) => v[0] >= 3).sort((x, y) => y[1][2] / y[1][0] - x[1][2] / x[1][0])[0];
  const missSide = A.missL + A.missR >= 4 ? (A.missL > A.missR * 1.5 ? 'left' : A.missR > A.missL * 1.5 ? 'right' : null) : null;
  const apprW = Object.entries(A.appr).filter(([, v]) => v[0] >= 4).sort((x, y) => x[1][1] / x[1][0] - y[1][1] / y[1][0])[0];
  const APR = ['45–90 m', '90–135 m', '135–180 m', '180 m+'];
  cat.putt = `${A.three.toFixed(1)} three-putts and ${A.putts.toFixed(0)} putts per 18.${worstBand ? ` From ${worstBand[0].toLowerCase()} first putts you three-putt ${Math.round(worstBand[1][2] / worstBand[1][0] * 100)}% of the time.` : ''} Lag long putts to a 1 m circle, and drill your 1–2 m putts.`;
  cat.appr = `${(A.gir * .18).toFixed(1)} greens per 18.${apprW ? ` Your weakest range is ${APR[apprW[0]]} (${sgn(apprW[1][1] / apprW[1][0], 2)} per shot).` : ''} Aim at the middle of the green and take one more club.`;
  cat.short = `Getting up and down around the green. Chip with less loft, land it on the putting surface and let it run.`;
  cat.drive = A.sg.drive >= 0 ? `Your strength: ${A.fw != null ? A.fw.toFixed(0) + '% fairways' : 'gaining shots off the tee'}.${missSide ? ` Misses lean ${missSide}.` : ''} Keep doing what you're doing.`
    : `Tee shots are costing you.${missSide ? ` Misses lean ${missSide}.` : ''} On tight holes, use the club you hit straightest.`;
  return CATS.map(([k, l]) => [k, l, A.sg[k], cat[k]]).sort((a, b) => a[2] - b[2]);
}
function road(A) {
  const need = A.score - 89, L = [];
  if (A.three > 2) L.push([`Cut 3-putts from ${A.three.toFixed(1)} to 2 per 18`, A.three - 2]);
  if (A.sg) {
    const restPutt = -A.sg.putt - Math.max(0, A.three - 2); if (restPutt > .3) L.push(['Rest of putting up to the benchmark', restPutt]);
    if (A.sg.appr < 0) L.push(['Approach play up to the benchmark', -A.sg.appr]);
    if (A.sg.short < 0) L.push(['Short game up to the benchmark', -A.sg.short]);
  }
  if (A.pens > 1) L.push([`Halve penalties (${A.pens.toFixed(1)} per 18)`, A.pens / 2]);
  L.push(['One more green in regulation per 9', .6]);
  let tot = L.reduce((a, x) => a + x[1], 0);
  const gap = need - tot;
  if (A.overDbl > 1 && gap > 0) { const v = Math.min(A.overDbl / 2, gap); L.push([`Turn some doubles into bogeys (now ${A.overDbl.toFixed(1)} shots over bogey per 18)`, v]); tot += v; }
  return { need, L, proj: A.score - tot };
}
function renderInsights() {
  $('#title').textContent = 'Caddie';
  const { f, sel } = filtered(), A = aggregate(sel);
  if (!A.rounds) { $('#view').innerHTML = `<div class="page wide"><div class="phead row2"><h2>Insights</h2>${filterBar(f)}</div>${empty('Finish a round (9 or 18 holes) to see your insights.')}</div>`; return wireFilters(renderInsights); }
  const R = road(A), lk = A.sg ? leaks(A) : null;
  const D = ['Birdie+', 'Par', 'Bogey', 'Double', 'Triple+'], DC = ['b', 'e', 'o', 'd', 't'];
  const BN = ['Tap In', 'Short', 'Medium', 'Long', 'Very Long'], bands = Object.entries(A.bands).sort((a, b) => (BN.indexOf(a[0]) + 1 || 9) - (BN.indexOf(b[0]) + 1 || 9));
  const APR = ['45–90 m', '90–135 m', '135–180 m', '180 m+'];
  $('#view').innerHTML = `<div class="page wide">
    <div class="phead row2"><h2>Insights</h2>${filterBar(f)}</div>
    <div class="tiles">
      ${tile('Avg score', A.score.toFixed(1), R.need > 0 ? `${R.need.toFixed(1)} shots to break 90` : 'Breaking 90 on average!')}
      ${A.sg ? CATS.map(([k, l]) => tile('SG ' + l.toLowerCase(), sgn(A.sg[k]), `per 18${lk[0][0] === k ? ' · biggest leak' : lk[3][0] === k ? ' · strength' : ''}`, pn(A.sg[k]))).join('') : tile('GIR', A.gir.toFixed(0) + '%', 'greens in regulation')}
      ${tile('3-putts', A.three.toFixed(1), 'per 18 · target 2', A.three > 3 ? 'neg' : '')}
    </div>
    <div class="igrid">
      <div class="lcard"><h3>Score trend</h3><p class="sub">18-hole equivalent, last ${A.rounds} complete round${A.rounds > 1 ? 's' : ''}</p>${lineChart(sel)}</div>
      ${A.sg ? `<div class="lcard"><h3>Strokes gained by category</h3><p class="sub">Per 18 holes vs a 20-handicap benchmark${A.sgRounds < A.rounds ? ` · ${A.sgRounds} rounds with SG data` : ''}</p>${sgChart(A)}
        <div class="minis">${CATS.map(([k, l]) => `<div><small>${l}</small>${miniBars(sel, k)}</div>`).join('')}</div></div>` : ''}
      ${lk ? `<div class="lcard"><h3>Where the shots go</h3><p class="sub">Ranked by shots lost per 18</p>${lk.map(([k, l, v, t], i) => `<div class="leak"><span class="n">${i + 1}</span><div><b>${l}</b><p>${t}</p></div><b class="${pn(v)}">${sgn(v)}</b></div>`).join('')}</div>` : ''}
      <div class="lcard road"><h3>Road to 89</h3><p class="sub">You average ${A.score.toFixed(1)}. ${R.need > 0 ? `You need about ${Math.ceil(R.need)} shots.` : 'Keep it there.'}</p>
        ${R.L.map(([t, v]) => `<div class="step"><span>${t}</span><b class="pos">−${v.toFixed(1)}</b></div>`).join('')}
        <div class="step proj"><b>Projected average</b><b>${R.proj.toFixed(0)}</b></div><p class="note">The savings overlap a little (fewer 3-putts also means fewer doubles), so treat the total as a target, not a promise.</p></div>
      <div class="lcard"><h3>Scoring mix</h3><p class="sub">Holes per 18</p>
        <div class="stack">${A.dist.map((v, i) => v > 0.05 ? `<i class="${DC[i]}" style="flex:${v}" title="${D[i]} ${v.toFixed(1)}"></i>` : '').join('')}</div>
        <div class="mix">${A.dist.map((v, i) => `<div><span class="sw ${DC[i]}"></span>${D[i]}<b>${v.toFixed(1)}</b></div>`).join('')}</div>
        <div class="kv three">${A.byPar.map(([p, v, n]) => `<div><span>Par ${p}s</span><b>${v != null ? (v >= 0 ? '+' : '') + v.toFixed(2) : '–'}</b><small>${n} holes</small></div>`).join('')}</div>
        <p class="note">Bogey golf (+1.00 on every hole) is 90 on a par 72.</p></div>
      ${bands.length ? `<div class="lcard"><h3>Putting</h3><p class="sub">By first-putt length (Tangent's bands)</p>
        <table class="shots"><tr><th>First putt</th><th>Holes</th><th>Putts avg</th><th>1-putt</th><th>3-putt</th></tr>
        ${bands.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v[0]}</td><td>${(v[1] / v[0]).toFixed(2)}</td><td>${Math.round(v[3] / v[0] * 100)}%</td><td class="${v[2] / v[0] > .15 ? 'neg' : ''}">${Math.round(v[2] / v[0] * 100)}%</td></tr>`).join('')}</table></div>` : ''}
      ${Object.keys(A.appr).length ? `<div class="lcard"><h3>Approach by distance</h3><p class="sub">Shots from 45 m out, excluding tee shots on par 4s and 5s</p>
        <table class="shots"><tr><th>Distance</th><th>Shots</th><th>SG per shot</th><th>Green hit</th></tr>
        ${[0, 1, 2, 3].filter(i => A.appr[i]).map(i => { const v = A.appr[i]; return `<tr><td>${APR[i]}</td><td>${v[0]}</td><td class="${pn(v[1])}">${sgn(v[1] / v[0], 2)}</td><td>${Math.round(v[2] / v[0] * 100)}%</td></tr>`; }).join('')}</table></div>` : ''}
    </div>
  </div>`;
  wireFilters(renderInsights);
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
  $('#prev').onclick = () => { stay.add(holeKey(r, n - 1)); go(`#/play/${r.id}/${n === 1 ? 18 : n - 1}`); };
  $('#next').onclick = () => go(`#/play/${r.id}/${n === 18 ? 1 : n + 1}`);
  drawHole(); drawPanel(); startGPS(); keepAwake(!r.finishedAt);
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
  Object.assign(cur, { near, teeP });
  const gps = gpsLabel(near);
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
  const wind = getWind(c), rel = windRel(wind, from, g.middle), pl = playsLike(dist(from, g.middle), rel);
  const offTee = (cur.r?.shots || []).some(x => x.hole === cur.n && x.source === 'caddie') || (near && dist(me, teeP) > 40);
  cur.offTee = offTee;
  const pin = cur.r?.holes?.[cur.n]?.pin || null, ap = approach(from, g, wind, offTee, pin);
  const sname = suggest(pl, offTee).replace(/\+$/, ''); cur.sugg = ap ? ap.mid.id : profile().bag.find(b => b.name === sname)?.id || null;
  const target = pinPoint(g, pin), [px, py] = fwd(target);
  let tapSvg = '', tapHtml = '';
  if (tap) {
    const [tx, ty] = fwd(tap);
    tapSvg = `<line x1="${ux}" y1="${uy}" x2="${tx}" y2="${ty}" stroke="#fff" stroke-width="1.6"/><line x1="${tx}" y1="${ty}" x2="${px}" y2="${py}" stroke="#fff" stroke-width="1.6" stroke-dasharray="4 3"/><circle cx="${tx}" cy="${ty}" r="5" fill="#fff" stroke="#000" stroke-width="1.5"/>`;
    const a = dist(from, tap), b = dist(tap, target), club = suggest(playsLike(a, windRel(wind, from, tap)), offTee);
    tapHtml = `<div class="tapinfo">To here <b>${fmt(a)}</b> · then <b>${fmt(b)}</b> to ${pin ? pin + ' pin' : 'middle'}${club ? ` · ${esc(club)}` : ''}</div>`;
  }
  map.innerHTML = `<svg id="svg" viewBox="${x0} ${y0} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet">
    ${P(f.course, '#3b7d58')}${P(f.fairway, 'var(--fair)')}${P(f.water, 'var(--water)')}
    ${P(f.tee, 'var(--tee)')}${P(f.green, 'var(--green)')}${P(f.bunker, 'var(--sand)')}
    <polyline points="${pts(hole.line, fwd)}" fill="none" stroke="#ffffffaa" stroke-width="1.4" stroke-dasharray="5 4"/>
    <line x1="${fx}" y1="${fy}" x2="${bx}" y2="${by}" stroke="#0d3b2c" stroke-width="1"/>
    <circle cx="${fx}" cy="${fy}" r="2.2" fill="#0d3b2c"/><circle cx="${bx}" cy="${by}" r="2.2" fill="#0d3b2c"/>
    <circle cx="${mx}" cy="${my}" r="3.4" fill="var(--acc)" stroke="#0d3b2c" stroke-width="1"/>
    ${pin ? `<line x1="${px}" y1="${py}" x2="${px}" y2="${py - 14}" stroke="#fff" stroke-width="1.4"/><path d="M${px} ${py - 14}l9 3-9 3z" fill="var(--hot)"/>` : ''}
    ${near ? `<circle cx="${ux}" cy="${uy}" r="${Math.min(30, meAcc || 5)}" fill="#4aa3d633"/><circle cx="${ux}" cy="${uy}" r="5" fill="#2f8cff" stroke="#fff" stroke-width="2"/>` : ''}
    ${near ? '' : (() => { const [a, b] = fwd(teeP); return `<rect x="${a - 4}" y="${b - 3}" width="8" height="6" rx="1.5" fill="${cur.tee.color}" stroke="#000" stroke-width="1"/>`; })()}
    ${tapSvg}
  </svg>
  <div class="dist"><div><span>Back</span><b>${fmt(dist(from, g.back))}</b></div><div class="mid"><span>Middle</span><b>${fmt(dist(from, g.middle))}</b></div><div><span>Front</span><b>${fmt(dist(from, g.front))}</b></div>
    <div class="plays"><span>Plays</span><b>${fmt(pl)}</b><em>${esc(ap ? ap.mid.name : suggest(pl, offTee))}</em>${ap ? approachHtml(ap, pin) : ''}</div></div>
  ${wind ? `<div class="wind" title="Wind from ${wind.dir}°, gusts ${wind.gust} km/h"><i style="transform:rotate(${(wind.dir + 180 - bearing(hole.tee, g.middle) + 360) % 360}deg)">↑</i><b>${wind.kmh}</b><small>km/h${wind.gust > wind.kmh + 5 ? ` · gusts ${wind.gust}` : ''}<br>${windText(rel)}</small></div>` : ''}
  <div class="pinsel" role="group" aria-label="Pin position"><span>Pin</span>${PINS.slice().reverse().map(k => `<button data-pin="${k}" aria-pressed="${pin === k}" class="${pin === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
  <button class="gps ${gps[0]}" data-gps aria-label="${gps[1]}">${gps[1]}</button>${tapHtml}`;
  map.classList.toggle('stale', gps[0] === 'old');
  // GPS moves the suggestion; keep the club picker in step until one is picked by hand.
  const sel = $('#club');
  if (sel && !cur.club && cur.sugg && document.activeElement !== sel && [...sel.options].some(o => o.value === cur.sugg)) sel.value = cur.sugg;
  const svg = $('#svg');
  svg.onclick = e => {
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    cur.tap = cur.tap && Math.hypot(...[0, 1].map(i => fwd(cur.tap)[i] - [q.x, q.y][i])) < 8 ? null : inv(q.x, q.y);
    drawHole();
  };
}

// ---------- clubs, learned distances, wind ----------
const clubId = code => {
  if (!code) return null; const c = String(code);
  if (/^dr$/i.test(c) || /^driver$/i.test(c)) return 'driver';
  let m;
  if ((m = c.match(/^(\d)W$/i))) return m[1] + 'wood';
  if (/^\dH$/i.test(c) || /^hybrid$/i.test(c)) return 'hybrid';
  if ((m = c.match(/^(\d)I$/i))) return m[1] + 'iron';
  if (/^AW$/i.test(c)) return 'gw';
  if (/^(PW|GW|SW|LW)$/i.test(c)) return c.toLowerCase();
  if (/^pu/i.test(c)) return 'putter';
  return c.toLowerCase().replace(/\s/g, '');
};
let learnedMemo = null;
function learned() {
  const rounds = Store.list('rounds/'), key = rounds.length + ':' + rounds.reduce((a, r) => a + (r.shots?.length || 0), 0);
  if (learnedMemo?.key === key) return learnedMemo.v;
  const by = {};
  for (const r of rounds) {
    const c = COURSES[r.courseId], shots = (r.shots || []).slice().sort((a, b) => a.hole - b.hole || a.n - b.n);
    shots.forEach((x, i) => {
      if (x.putt || x.penalties || !x.club || (x.auto && !x.clubSet)) return;
      const id = clubId(x.club); if (!id || id === 'putter') return;
      if (x.lie && !['Tee', 'Fairway', 'Rough'].includes(x.lie)) return;
      const nx = shots[i + 1]?.hole === x.hole ? shots[i + 1] : null;
      if (nx?.ok === false) return;   // where this shot finished is not confirmed yet
      let yd = null;
      if (x.source === 'caddie') {
        yd = x.yards || (!nx && r.holes?.[x.hole]?.putts && c ? dist([x.lat, x.lon], c.holes[x.hole - 1].green.middle) * 1.09361 : null);
      } else if (x.toPinYd != null) {
        // Tangent: shot length from the change in distance to the pin (its GPS points are interpolated).
        if (x.endLie === 'Green' || nx?.putt) yd = x.toPinYd;
        else if (nx?.toPinYd != null) yd = x.toPinYd - nx.toPinYd;
      }
      const m = yd * YD; if (!m || m < 35) return;
      (by[id] = by[id] || []).push(m);
    });
  }
  const v = {};
  // 65th percentile: a solid strike, not a mishit or a layup.
  for (const [id, a] of Object.entries(by)) { a.sort((p, q) => p - q); v[id] = { m: a[Math.floor(a.length * 0.65)], n: a.length }; }
  learnedMemo = { key, v };
  return v;
}
const carryOf = b => { const l = learned()[b.id]; return l && l.n >= 5 ? l.m : b.carry; };
function suggest(m, offTee = false) {
  const bag = profile().bag.filter(b => b.id !== 'putter' && !(offTee && b.id === 'driver') && carryOf(b) > 0).map(b => ({ ...b, c: carryOf(b) })).sort((a, b) => a.c - b.c);
  const b = bag.find(x => x.c >= m - 4);
  return b ? b.name : bag.length ? bag[bag.length - 1].name + '+' : '';
}
// ---------- approach: play for the middle of the green ----------
const PINS = ['front', 'middle', 'back'];
// A front or back pin sits in the centre of that third of the green.
function pinPoint(g, pin) {
  const end = pin === 'front' ? g.front : pin === 'back' ? g.back : null;
  return end ? g.middle.map((v, i) => v + (end[i] - v) * 2 / 3) : g.middle;
}
// The club that finishes closest to the target. Short counts 1.5x because most misses are short.
// Skips a club whose shots go no further than a more lofted one's (a hybrid mostly used for punch-outs).
function closestClub(m, offTee) {
  const l = learned(), n5 = b => l[b.id]?.n >= 5;
  const cost = b => b.c >= m ? b.c - m : (m - b.c) * 1.5;
  const bag = profile().bag.filter(b => b.id !== 'putter' && !(offTee && b.id === 'driver')).map(b => ({ ...b, c: carryOf(b) })).filter(b => b.c > 0);
  const ok = bag.filter(b => !n5(b) || !bag.some(x => n5(x) && x.carry < b.carry && x.c >= b.c));
  return ok.sort((a, b) => cost(a) - cost(b))[0] || null;
}
// Null when the green is out of range, or so close that no full swing fits.
function approach(from, g, wind, offTee, pin) {
  const plays = q => playsLike(dist(from, q), windRel(wind, from, q));
  const m = plays(g.middle), mid = closestClub(m, offTee);
  if (!mid || mid.c < m - 10 || mid.c > m + 15) return null;
  const front = plays(g.front) - m, back = plays(g.back) - m, pinAt = plays(pinPoint(g, pin)) - m;
  const at = b => { const d = b.c - m; return { id: b.id, name: b.name, d, putt: Math.abs(d - pinAt), on: d >= front && d <= back, spare: Math.min(d - front, back - d) }; };
  const pc = pin && pin !== 'middle' ? closestClub(m + pinAt, offTee) : null;
  return { mid: at(mid), pin: pc && pc.id !== mid.id ? at(pc) : null };
}
function approachHtml(ap, pin) {
  const len = v => fmt(Math.abs(v)) + unit(), { mid, pin: pc } = ap;
  const where = Math.abs(mid.d) < 3 ? 'Solid hit: middle' : `Solid hit: ${len(mid.d)} ${mid.d > 0 ? 'past' : 'short of'} middle`;
  if (!pin || pin === 'middle') return `<small>${where}</small>`;
  const edge = !pc ? '' : !pc.on ? `misses ${pc.d > 0 ? 'long' : 'short'}` : `${len(pc.spare)} from the ${pc.d > 0 ? 'back' : 'front'} edge`;
  return `<small>${where}, about ${len(mid.putt)} to the pin</small>${pc ? `<small class="alt">At the pin: <b>${esc(pc.name)}</b>, ${edge}</small>` : ''}`;
}
const bearing = (a, b) => { const y = Math.sin((b[1] - a[1]) * rad) * Math.cos(b[0] * rad), x = Math.cos(a[0] * rad) * Math.sin(b[0] * rad) - Math.sin(a[0] * rad) * Math.cos(b[0] * rad) * Math.cos((b[1] - a[1]) * rad); return (Math.atan2(y, x) / rad + 360) % 360; };
const windCache = {};
function getWind(c) {
  const w = windCache[c.id];
  if (w && Date.now() - w.t < 10 * 60e3) return w.data;
  if (w?.loading) return w.data;
  const [lat, lon] = c.holes[0].tee;
  windCache[c.id] = { t: w?.t || 0, data: w?.data || null, loading: true };
  fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kmh&timezone=auto`)
    .then(r => r.json()).then(j => {
      const cw = j.current; if (!cw) throw new Error('no wind');
      windCache[c.id] = { t: Date.now(), data: { kmh: Math.round(cw.wind_speed_10m), dir: Math.round(cw.wind_direction_10m), gust: Math.round(cw.wind_gusts_10m), at: cw.time } };
      if (cur.hole && cur.c?.id === c.id) drawHole();
    }).catch(() => { windCache[c.id] = { t: Date.now() - 8 * 60e3, data: w?.data || null }; });
  return w?.data || null;
}
// Wind relative to a shot from a to b: head > 0 is into the wind, cross > 0 blows right to left.
function windRel(w, a, b) {
  if (!w) return null;
  const d = (w.dir - bearing(a, b)) * rad;
  return { head: w.kmh * Math.cos(d), cross: w.kmh * Math.sin(d) };
}
// Rule of thumb: 1% per mph into the wind, 0.5% per mph downwind.
const playsLike = (m, rel) => { if (!rel) return m; const mph = rel.head / 1.609; return m * (1 + (mph > 0 ? 0.01 : 0.005) * mph); };
const windText = rel => { if (!rel) return ''; const p = []; if (rel.head >= 3) p.push(`into ${Math.round(rel.head)}`); else if (rel.head <= -3) p.push(`helping ${Math.round(-rel.head)}`);
  if (Math.abs(rel.cross) >= 3) p.push(`${rel.cross > 0 ? 'R→L' : 'L→R'} ${Math.round(Math.abs(rel.cross))}`); return p.join(' · ') || 'calm'; };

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
    ${r.finishedAt ? '' : (() => {
      const hs = (r.shots || []).filter(x => x.hole === n && x.source === 'caddie').sort((a, b) => a.n - b.n);
      const clubs = profile().bag.filter(b => b.id !== 'putter'), todo = hs.length - counted(hs).length;
      const want = cur.club || cur.sugg, pick = want && clubs.some(b => b.id === want) ? want : null;
      return `<div class="logrow"><select id="club" aria-label="Club"><option value="">Club…</option>${clubs.map(b => `<option value="${esc(b.id)}" ${pick === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
        <button class="btn" id="logshot">Log shot ${hs.length + 1}</button>${hs.length ? `<button class="chip" id="undoshot" aria-label="Undo last shot">Undo</button>` : ''}</div>
        ${hs.length ? `<div class="shots">${hs.map(x => `<button class="chip shot ${x.ok === false || (x.auto && !x.clubSet) ? 'guess' : ''}" data-shot="${x.n}">${x.n}. ${esc(x.clubName)}${x.auto && !x.clubSet ? '?' : ''}${x.yards ? ' · ' + fmt(x.yards * YD) + unit() : ''}</button>`).join('')}${todo ? `<button class="chip ok" id="countshots">Count ${todo} shot${todo > 1 ? 's' : ''} ✓</button>` : hs.some(x => x.auto && !x.clubSet) ? `<button class="chip ok" id="clubsok">Clubs right ✓</button>` : ''}</div>` : ''}
        <p class="note logged" id="lognote">${todo ? 'Not in your score yet. Tap a shot to remove it.' : hs.length ? '' : cur.near ? (autoOn() ? 'Auto shots on: stand at your ball, hit, walk on. Tap a shot to fix the club.' : '') : 'Off course: tap where your ball is before each later shot.'}</p>`;
    })()}
    ${(() => {
      const holes = mapHoles(r), m = holes.includes(n) ? n : holes.filter(i => i < n).pop();
      return m ? `<button class="chip mapbtn" data-shotmap="${m}">${m === n ? 'See shots on map' : `See hole ${m} shots on map`}</button>` : '';
    })()}
    <div class="foot"><span>Thru ${s.n}: <b>${s.strokes || 0}</b> (${d > 0 ? '+' : ''}${s.n ? d : 'E'}) · vs 90: <b>${s.n ? (vs90 > 0 ? '+' : '') + vs90 : '–'}</b></span>
      ${s.n >= 9 && !r.finishedAt ? `<button class="btn sm" id="finish">Finish</button>` : ''}<button class="btn ghost sm" id="cardBtn">Card</button></div>
    ${cur.hole.flags?.length ? `<p class="note">⚠ ${esc(cur.hole.flags.join('; '))}</p>` : ''}`;
}

// The map redraws on every GPS fix, which can swallow a click, so pin buttons act on press. detail 0 is a keyboard click.
const setPin = e => {
  const k = e.target.closest?.('[data-pin]')?.dataset.pin; if (!k || !cur.r || (e.type === 'click' && e.detail)) return;
  const h = cur.r.holes[cur.n] = { ...(cur.r.holes[cur.n] || {}) };
  if (h.pin === k) delete h.pin; else h.pin = k;
  saveRound(cur.r); drawHole(); drawPanel();
};
document.addEventListener('pointerdown', setPin);
const retryGPS = e => { if (e.target.closest?.('[data-gps]') && !(e.type === 'click' && e.detail)) { gpsDenied = false; restartGPS(); } };
document.addEventListener('pointerdown', retryGPS);
document.addEventListener('click', retryGPS);
document.addEventListener('click', setPin);
document.addEventListener('change', e => { if (e.target.id === 'club') cur.club = e.target.value; });
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const ds = t.dataset;
  if (ds.go) return go(ds.go);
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
    if (k === 'putts') { const ns = counted(holeShots(cur.r, cur.n)).length; if (ns && (h.strokes || 0) < ns + h.putts) h.strokes = ns + h.putts; }
    saveRound(cur.r); return drawPanel();
  }
  if (ds.fw && cur.r) { const h = cur.r.holes[cur.n] = { ...(cur.r.holes[cur.n] || {}) }; h.fairway = h.fairway === ds.fw ? null : ds.fw; saveRound(cur.r); return drawPanel(); }
  if (t.id === 'cardBtn') return showCard(cur.r);
  if (t.id === 'logshot' && cur.r) return logShot();
  if (t.id === 'clubsok' && cur.r) { holeShots(cur.r, cur.n).forEach(x => { if (x.auto) x.clubSet = true; }); saveRound(cur.r); return drawPanel(); }
  if (ds.shotmap && cur.r) return mapSheet(+ds.shotmap);
  if (ds.shot && cur.r) return shotSheet(+ds.shot);
  if (ds.setclub && cur.r) {
    const [k, id] = ds.setclub.split(':'), x = holeShots(cur.r, cur.n).find(y => y.n === +k), b = profile().bag.find(b => b.id === id);
    if (x && b) { x.club = b.id; x.clubName = b.name; x.clubSet = true; if (x.ok === false) { x.ok = true; raiseScore(cur.r, cur.n); } saveRound(cur.r); }
    return closeSheet();
  }
  if (ds.delshot && cur.r) { removeShot(cur.r, cur.n, +ds.delshot); return closeSheet(); }
  if (t.id === 'countshots' && cur.r) { holeShots(cur.r, cur.n).forEach(x => { if (x.ok === false) x.ok = true; }); raiseScore(cur.r, cur.n); saveRound(cur.r); return drawPanel(); }
  if (t.id === 'autoT' || t.id === 'awakeT') {
    const k = t.id === 'autoT' ? 'caddie:auto' : 'caddie:awake', on = localStorage.getItem(k) === 'off';
    localStorage.setItem(k, on ? 'on' : 'off'); t.classList.toggle('on', on); t.setAttribute('aria-pressed', on);
    if (t.id === 'awakeT') keepAwake(on && !!cur.hole); return;
  }
  if (t.id === 'undoshot' && cur.r) { removeShot(cur.r, cur.n, holeShots(cur.r, cur.n).length); return drawPanel(); }
  if (t.id === 'discard') { if (confirm('Discard this round? Scores entered so far will be deleted.')) { Store.remove('rounds/' + cur.r.id); cur.r = null; go('#/'); } return; }
  if (t.id === 'finish') { cur.r.finishedAt = new Date().toISOString(); saveRound(cur.r); toast('Round saved'); return go(`#/round/${cur.r.id}`); }
  if (t.id === 'back') return go(location.hash.startsWith('#/round/') ? '#/rounds' : '#/');
  if (t.id === 'gear' || t.dataset.act === 'settings') return showSettings();
  if (t.classList.contains('close')) return closeSheet();
});

function logShot() {
  const { r, n, hole } = cur, note = t => { const el = $('#lognote'); if (el) el.textContent = t; };
  const clubIdv = $('#club').value; if (!clubIdv) return note('Pick a club first.');
  const club = profile().bag.find(b => b.id === clubIdv);
  r.shots = r.shots || [];
  const hs = r.shots.filter(x => x.hole === n && x.source === 'caddie').sort((a, b) => a.n - b.n);
  const start = cur.near && gpsFresh() ? me : cur.tap || (hs.length ? null : cur.teeP);
  if (!start) return note(cur.near ? 'GPS is catching up. Wait a moment, or tap the map where your ball is.' : 'Tap the map where your ball is, then log the shot.');
  if (start === me && autoOn()) {
    const picked = cur.club;
    // Already walking off a stop that auto has not turned into a shot yet: spot it now, so it can't turn up again later.
    if (stopSt && (stopSt.t - stopSt.t0) / 1000 >= STOP_S && dist(me, stopSt.c) > STOP_R) {
      const c = stopSt.c; stopSt = here ? { ...here, k: 1 } : null;
      cur.club = null; autoShot(c); cur.club = picked;
    }
    // Tapped on the walk after a shot auto already spotted: count that one instead of adding a second.
    const all = holeShots(r, n), last = all[all.length - 1], d = last ? dist([last.lat, last.lon], me) : 0;
    if (last?.auto && last.ok === false && d > STOP_R && d <= 60 && !settled()) {
      const at = me;
      last.ok = true;
      if (picked) { last.club = club.id; last.clubName = club.name; last.clubSet = true; }
      raiseScore(r, n);
      cur.club = null; cur.tap = null;
      saveRound(r); drawHole(); drawPanel();
      return toast(`Shot ${last.n} counted`, 'Hit from here too', () => { if (cur.r?.id === r.id && cur.n === n) addShot(club, at, true); });
    }
  }
  addShot(club, start, start === me);
}
function addShot(club, start, gps) {
  const { r, n, hole } = cur, hs = holeShots(r, n), prev = hs[hs.length - 1];
  if (prev) endShot(prev, start);
  const w = getWind(cur.c);
  r.shots.push({ source: 'caddie', clubSet: true, hole: n, n: hs.length + 1, club: club.id, clubName: club.name, lat: +start[0].toFixed(6), lon: +start[1].toFixed(6),
    at: new Date().toISOString(), gps, lie: hs.length ? null : 'Tee', toPinYd: Math.round(dist(start, hole.green.middle) * 1.09361),
    wind: w ? { kmh: w.kmh, dir: w.dir, gust: w.gust } : null, penalties: 0, putt: null });
  raiseScore(r, n);
  cur.club = null; cur.tap = null;
  saveRound(r); drawHole(); drawPanel();
}

// ---------- sheets ----------
function shotSheet(k) {
  const x = holeShots(cur.r, cur.n).find(y => y.n === k); if (!x) return;
  sheet(`<button class="icon close" aria-label="Close">×</button><h2>Shot ${k}${x.yards ? ` · ${fmt(x.yards * YD)}${unit()}` : ''}</h2>
    <p class="note" style="margin:-6px 0 10px">${x.auto ? (x.clubSet ? 'Logged automatically.' : 'Logged automatically. The club is a guess from distance and wind, pick the one you hit.') : 'Logged by you.'}</p>
    <div class="clubgrid">${profile().bag.filter(b => b.id !== 'putter').map(b => `<button class="chip ${x.club === b.id ? 'on' : ''}" data-setclub="${k}:${esc(b.id)}">${esc(b.name)}</button>`).join('')}</div>
    <button class="discard" data-delshot="${k}">Not a shot, remove it</button>`);
}
// Opening a sheet adds a history entry, so the phone's back gesture closes the sheet and stays on the hole.
let sheetUp = false;
function sheet(html) {
  const s = $('#sheet'); s.innerHTML = `<div class="s" role="dialog" aria-modal="true">${html}</div>`; s.hidden = false;
  if (!sheetUp) { sheetUp = true; history.pushState({ sheet: 1 }, ''); }
}
function hideSheet() { $('#sheet').hidden = true; sheetUp = false; if (cur.r && $('#panel')) drawPanel(); }
function closeSheet() { if (!sheetUp) return; hideSheet(); history.back(); }
window.addEventListener('popstate', () => { if (sheetUp) hideSheet(); });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

function showCard(r, done) {
  const s = roundSummary(r); if (!s) return;
  const { tee } = s, H = r.holes;
  const st = roundStats(r), sg = r.finishedAt ? st.sg : null;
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
    ${sg ? `<p class="note" style="margin:-4px 0 12px">Strokes gained ${sgFrom(st)}: ${[...CATS.map(([k, l]) => [l, sg[k]]), ['Total', sg.total]].map(([l, v]) => `${l} <b style="color:${v >= 0 ? 'var(--fair)' : '#d33'}">${sgn(v)}</b>`).join(' · ')}</p>` : ''}
    <div class="scroll">${half([1, 2, 3, 4, 5, 6, 7, 8, 9])}</div><div class="scroll" style="margin-top:10px">${half([10, 11, 12, 13, 14, 15, 16, 17, 18])}</div>
    <div class="toggles" style="margin-top:14px">${r.finishedAt ? `<button class="btn ghost" data-go="#/play/${esc(r.id)}/1" style="flex:1">Edit holes</button>` : ''}<button class="btn" data-go="#/" style="flex:1">Home</button></div>
    ${!r.finishedAt ? `<button class="discard" id="discard">Discard this round</button>` : ''}`);
}

let settingsSub = null, settingsT = null, bagMsg = '', pwMsg = '';
function showSettings() {
  const p = profile();
  const syncHtml = !Store.configured
    ? `<p class="note">Cross-device sync isn't switched on yet; data is saved on this device.</p>`
    : Store.user
      ? `<p>Signed in as <b>${esc(Store.user.email)}</b> · ${esc(Store.status)}${Store.lastSync ? ` · last synced ${Store.lastSync.toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit' })}` : ''}</p><button class="btn ghost" id="signout">Sign out</button> <button class="btn ghost" id="syncnow">Sync now</button>
         <form id="pwset" style="margin-top:14px"><input type="email" autocomplete="username" value="${esc(Store.user.email)}" readonly hidden>
         <div class="field"><label for="newpw">Password for your other devices</label><input id="newpw" type="password" autocomplete="new-password" minlength="8" required></div>
         <button class="btn ghost">Save password</button><p class="note" id="authmsg">${esc(pwMsg || 'Set one here, then sign in on your phone with your email and this password.')}</p></form>`
      : `<form id="pwin"><div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="username" placeholder="you@example.com" required></div>
         <div class="field" style="margin-top:10px"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required></div>
         <button class="btn">Sign in</button></form>
         <p class="note">No password yet? Sign in by email on your computer first, then set one there under Settings.</p>
         <button class="btn ghost" id="sendcode">Email me a sign-in link</button>
         <div id="codebox" hidden><div class="field" style="margin-top:10px"><label for="code">Code from email</label><input id="code" inputmode="numeric" autocomplete="one-time-code"></div><button class="btn" id="verify">Sign in</button></div>
         <p class="note" id="authmsg"></p>`;
  sheet(`<button class="icon close" aria-label="Close">×</button><h2 id="settingsH">Settings</h2>
    <div class="grid2">
      <div class="field"><label for="units">Distances</label><select id="units"><option value="m">Metres</option><option value="yd">Yards</option></select></div>
      <div class="field"><label for="hcp">Handicap index</label><input id="hcp" type="number" step="0.1" inputmode="decimal" value="${p.handicap ?? ''}"></div>
    </div>
    <h3 style="margin:10px 0 8px">On the course</h3>
    <div class="toggles"><button class="chip ${autoOn() ? 'on' : ''}" id="autoT" aria-pressed="${autoOn()}">Auto-detect shots</button><button class="chip ${awakeOn() ? 'on' : ''}" id="awakeT" aria-pressed="${awakeOn()}">Keep screen awake</button></div>
    <p class="note">Auto-detect logs a shot when you stand still at your ball for 15 seconds, then walk off, and moves to the next hole when you stop on its tee. It only works with the app open, so keep the screen awake (uses more battery). These settings are for this phone only.</p>
    <h3 style="margin:16px 0 8px">Your bag · carry (${unit()})</h3>
    <div class="bag"><small>Club</small><small>Your carry</small><small>From shots</small>${p.bag.map(b => { const l = learned()[b.id]; return `<input data-bn="${esc(b.id)}" value="${esc(b.name)}" aria-label="Club name"><input data-bc="${esc(b.id)}" type="number" inputmode="numeric" value="${b.carry ? fmt(b.carry) : ''}" aria-label="Carry"><span class="lrn">${l ? `${fmt(l.m)} <small>(${l.n})</small>` : '–'}</span>`; }).join('')}</div>
    <p class="note">“From shots” is a solid strike from your Tangent and logged shots (the 65th percentile, so mishits and layups don't drag it down). Club suggestions use it once a club has 5 shots, otherwise your carry.</p>
    ${Store.user ? `<button class="btn ghost" id="pushbag" style="margin-top:6px">Use this bag on all my devices</button><p class="note" id="bagmsg">${esc(bagMsg)}</p>` : ''}
    <h3 style="margin:16px 0 8px">Sync</h3>${syncHtml}
    <h3 style="margin:16px 0 8px">Move rounds between devices</h3>
    <p class="note">Save your rounds to a file, then import that file on another device or browser. Rounds already there are kept.</p>
    <div class="toggles"><button class="btn ghost" id="exportRounds" style="flex:1">Export rounds (${Store.list('rounds/').length})</button><label class="btn ghost" style="flex:1;text-align:center;cursor:pointer">Import rounds file<input id="importRounds" type="file" accept=".json,application/json" hidden></label></div>
    <p class="note" id="iomsg"></p>`);
  $('#units').value = p.units;
  // Apply only the field that was edited, on top of the latest profile, so a sheet opened
  // before a sync can't write old values for the other clubs back over newer ones.
  const upd = el => {
    const before = profile(), q = { ...before, bag: before.bag.map(b => ({ ...b })) };
    const k = p.units === 'yd' ? 1 / 1.09361 : 1, club = q.bag.find(b => b.id === (el.dataset.bn ?? el.dataset.bc));
    if (el.id === 'units') q.units = el.value;
    else if (el.id === 'hcp') q.handicap = el.value === '' ? null : +el.value;
    else if (club && el.dataset.bn != null) club.name = el.value || club.name;
    else if (club && el.dataset.bc != null) club.carry = Math.round((+el.value || 0) * k);
    else return;
    const now = Date.now(); q._t = { ...(before._t || {}) };
    let changed = false;
    for (const f of PROFILE_FIELDS) if (JSON.stringify(before[f]) !== JSON.stringify(q[f])) { q._t[f] = Math.max(now, (q._t[f] || 0) + 1); changed = true; }
    if (changed) setProfile(q);
  };
  $('#sheet').querySelectorAll('input,select').forEach(el => el.addEventListener('change', () => { upd(el); if (el.id === 'units') showSettings(); }));
  // Redraw when a sync brings in changes from another device (skip while typing).
  settingsSub?.();
  settingsSub = Store.on(() => {
    if ($('#sheet').hidden || !$('#settingsH')) { settingsSub?.(); settingsSub = null; return; }
    if (!Store.user || ($('#sheet').contains(document.activeElement) && document.activeElement.matches('input,select'))) return;
    clearTimeout(settingsT);
    settingsT = setTimeout(() => { if ($('#sheet').hidden || !$('#settingsH')) return; const sc = $('#sheet .s').scrollTop; showSettings(); $('#sheet .s').scrollTop = sc; }, 200);
  });
  const msg = t => { const m = $('#authmsg'); if (m) m.textContent = t; };
  $('#sendcode')?.addEventListener('click', async () => { try { await Store.signIn($('#em').value.trim()); $('#codebox').hidden = false; msg('Check your email and tap the link. It signs in the browser it opens in, not an app on your home screen. If the email shows a code, you can type it here instead.'); } catch (e) { msg(e.message); } });
  $('#verify')?.addEventListener('click', async () => { try { await Store.verify($('#em').value.trim(), $('#code').value.trim()); showSettings(); } catch (e) { msg(e.message); } });
  $('#pwin')?.addEventListener('submit', async e => { e.preventDefault(); msg('Signing in…'); try { await Store.signInPassword($('#em').value.trim(), $('#pw').value); document.activeElement?.blur(); showSettings(); } catch (err) { msg(err.message); } });
  $('#pwset')?.addEventListener('submit', async e => { e.preventDefault(); msg('Saving…'); try { await Store.setPassword($('#newpw').value); $('#newpw').value = ''; document.activeElement?.blur(); msg(pwMsg = 'Password saved. Use it with this email on your phone.'); setTimeout(() => { pwMsg = ''; }, 30000); } catch (err) { msg(err.message); } });
  $('#signout')?.addEventListener('click', async () => { await Store.signOut(); showSettings(); });
  $('#syncnow')?.addEventListener('click', () => Store.sync());
  // Re-stamp the bag as newer than any edit this device has seen, so it wins on every device, whatever older edit times say.
  $('#pushbag')?.addEventListener('click', async () => {
    const q = profile(); q._t = { ...(q._t || {}), bag: Math.max(Date.now(), (q._t?.bag || 0) + 1) }; setProfile(q);
    await Store.sync();
    if (Store.status === 'syncing') { await new Promise(r => setTimeout(r, 1500)); await Store.sync(); }
    bagMsg = Store.status === 'synced' ? 'Sent. On your other device open Settings and tap Sync now.' : 'Could not sync just now. Try again when you have signal.';
    const m = $('#bagmsg'); if (m) m.textContent = bagMsg;
    setTimeout(() => { bagMsg = ''; }, 10000);
  });
  const io = t => { $('#iomsg').textContent = t; };
  $('#exportRounds').addEventListener('click', () => {
    const rounds = Store.list('rounds/').map(({ path, ...r }) => r);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'caddie', kind: 'rounds', version: 1, exportedAt: new Date().toISOString(), rounds })], { type: 'application/json' }));
    a.download = `caddie-rounds-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    io(`Saved ${rounds.length} rounds to your downloads.`);
  });
  $('#importRounds').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const list = Array.isArray(d) ? d : d.rounds;
      if (!Array.isArray(list)) throw new Error('That file has no rounds in it.');
      const ok = list.filter(r => r && typeof r.id === 'string' && /^[\w-]{1,64}$/.test(r.id) && COURSES[r.courseId] && r.holes && typeof r.holes === 'object');
      let added = 0;
      for (const r of ok) if (!Store.get('rounds/' + r.id)) { Store.put('rounds/' + r.id, r); added++; }
      io(`Imported ${added} new round${added === 1 ? '' : 's'}${ok.length - added ? `, ${ok.length - added} already here` : ''}${list.length - ok.length ? `, ${list.length - ok.length} skipped` : ''}.${Store.user ? ' Syncing now.' : ' Sign in above to sync them to your other devices.'}`);
    } catch (err) { io('Could not import: ' + err.message); }
    e.target.value = '';
  });
}

// ---------- boot ----------
Store.on(() => { if (!$('#sheet').hidden || cur.hole || location.hash.includes('play') || document.activeElement?.tagName === 'SELECT') return; clearTimeout(cur.rt); cur.rt = setTimeout(render, 150); });
window.addEventListener('resize', () => cur.hole && drawHole());
fetch('courses.json').then(r => r.json()).then(d => { COURSES = d; render(); Store.init(); })
  .catch(() => { if (!Object.keys(COURSES).length) { $('#view').innerHTML = '<p class="pad">Could not load the courses. Check your signal.</p><p class="pad"><button class="btn" id="reload">Try again</button></p>'; $('#reload').onclick = () => location.reload(); } });
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded && !cur.hole) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}
}
