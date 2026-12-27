// Strokes gained for rounds tracked in the app, on the same scale as the imported Tangent rounds.
// Shot value = expected strokes before - expected strokes after - 1, against a scratch-level table.
// Tangent's own per-shot numbers match this table to within 0.01.
const SG = (() => {
  // [first distance, step, expected strokes...], distances in yards to the pin.
  const T = {
    Tee: [100, 20, 2.92, 2.99, 2.97, 2.99, 3.05, 3.12, 3.17, 3.25, 3.45, 3.65, 3.71, 3.79, 3.86, 3.92, 3.96, 3.99, 4.02, 4.08, 4.17, 4.28, 4.41, 4.54, 4.65, 4.74, 4.79, 4.82],
    Fairway: [0, 20, 2.18, 2.40, 2.60, 2.70, 2.75, 2.80, 2.85, 2.91, 2.98, 3.08, 3.19, 3.32, 3.45, 3.58, 3.69, 3.78, 3.84, 3.88, 3.95, 4.03, 4.11, 4.15, 4.20, 4.29, 4.40, 4.53, 4.66, 4.78, 4.86],
    Rough: [0, 20, 2.34, 2.59, 2.78, 2.91, 2.96, 3.02, 3.08, 3.15, 3.23, 3.31, 3.42, 3.53, 3.64, 3.74, 3.83, 3.90, 3.95, 4.02, 4.11, 4.21, 4.30, 4.34, 4.39, 4.48, 4.59, 4.72, 4.85],
    Sand: [0, 20, 2.43, 2.53, 2.82, 3.15, 3.24, 3.23, 3.21, 3.22, 3.28, 3.40, 3.55, 3.70, 3.84, 3.93, 4.00, 4.04, 4.12],
  };
  // Putts are entered as a count, so every first putt starts from the same value (as Tangent's hole totals do).
  const GREEN = 1.83;
  // Per-hole shift from scratch to a 20 handicap: Tangent round totals minus its hole totals, constant across all 18 rounds.
  const VS20 = { driving: .480, approach: .634, short: .293, putting: .242 };
  const SHORT_YD = 50, MAX_LAST_YD = 250, MAX_SHOT_YD = 330, M2YD = 1.09361;

  function expected(lie, yd) {
    const [d0, step, ...v] = T[lie], x = Math.max(0, (yd - d0) / step), i = Math.floor(x);
    if (i >= v.length - 1) return v[v.length - 1] + (yd - d0 - step * (v.length - 1)) * .0055;
    return v[i] + (v[i + 1] - v[i]) * (x - i);
  }

  function lieAt(p, yd, second, fairway, hole, features, geo) {
    if ((features.bunker || []).some(b => geo.inPoly(p, b))) return 'Sand';
    if (second && fairway) return fairway === 'hit' ? 'Fairway' : 'Rough';
    if (features.fairway?.length) return features.fairway.some(f => geo.inPoly(p, f)) ? 'Fairway' : 'Rough';
    return yd > 40 && geo.nearLine(p, hole) <= 16 ? 'Fairway' : 'Rough';
  }

  // Returns { cat, shots, missing } or null when too little was logged to split the hole up.
  function scoreHole(h, logged, hole, par, teeM, features, geo) {
    const toGreen = (h?.strokes || 0) - (h?.putts ?? NaN);
    if (!logged.length || !(toGreen >= 1)) return null;
    let pens = h.penalties || 0, S = logged.map(x => ({ x, yd: x.toPinYd ?? geo.dist([x.lat, x.lon], hole.green.middle) * M2YD }));
    const teeYd = teeM * M2YD;
    // The score is right by definition: drop penalties not in it, then the least likely auto shots.
    pens = Math.max(0, Math.min(pens, toGreen - S.length));
    while (S.length > toGreen) {
      const later = S.slice(1), auto = later.filter(s => s.x.auto && !s.x.clubSet), pool = auto.length ? auto : later;
      const drop = pool.reduce((a, b) => ((b.x.yards ?? Infinity) < (a.x.yards ?? Infinity) ? b : a));
      S = S.filter(s => s !== drop);
    }
    let missing = toGreen - pens - S.length;
    const first = S[0].x, offTee = geo.dist([first.lat, first.lon], geo.teePoint(hole, teeM)) > 60 && S[0].yd < teeYd - 65;
    if (offTee && !missing) return null;
    if (offTee) { S.unshift({ yd: teeYd, lie: 'Tee' }); missing--; }
    else { S[0].yd = teeYd; S[0].lie = 'Tee'; }
    S.forEach((s, i) => { s.lie = s.lie || lieAt([s.x.lat, s.x.lon], s.yd, i === 1 && par > 3, h.fairway, hole, features, geo); });
    if (S.some((s, i) => S[i + 1] && s.yd - S[i + 1].yd > MAX_SHOT_YD)) return null;
    const last = S[S.length - 1];
    if (last.yd > (missing ? MAX_LAST_YD : MAX_SHOT_YD)) return null;
    // Strokes nobody logged are nearly always chips by the green, which auto tracking can't separate.
    for (let i = 0; i < missing; i++) S.push({ yd: Math.min(20, last.yd), lie: last.yd <= 20 ? last.lie : 'Rough' });

    S.forEach((s, i) => {
      const nx = S[i + 1];
      s.sg = expected(s.lie, s.yd) - 1 - (nx ? expected(nx.lie, nx.yd) : h.putts ? GREEN : 0);
      s.endLie = nx ? nx.lie : h.putts ? 'Green' : 'Holed';
    });
    const cat = { driving: 0, approach: 0, short: 0, putting: h.putts ? GREEN - h.putts : 0 };
    if (pens) { const w = S.filter(s => s.x).reduce((a, b) => (b.sg < a.sg ? b : a)); w.sg -= pens; w.pens = pens; }
    S.forEach((s, i) => { cat[i === 0 && par > 3 ? 'driving' : i > 0 && s.yd <= SHORT_YD ? 'short' : 'approach'] += s.sg; });
    const r2 = v => Math.round(v * 100) / 100;
    const shots = S.filter(s => s.x).map(s => ({ ...s.x, lie: s.lie, endLie: s.endLie, toPinYd: Math.round(s.yd), sg: r2(s.sg), penalties: s.pens || 0,
      yards: s.x.yards ?? (s.endLie === 'Green' ? Math.round(s.yd) : null) }));
    return { cat: Object.fromEntries(Object.entries(cat).map(([k, v]) => [k, r2(v)])), shots, missing: S.length - shots.length };
  }

  // Copy of an app-tracked round with sg on its shots, sgCat on its holes and sg/sgN for the round. Never saved.
  function enrich(r, course, tee, geo) {
    const holes = { ...r.holes }, done = {}, sum = { driving: 0, approach: 0, short: 0, putting: 0 };
    let sgN = 0;
    for (let n = 1; n <= 18; n++) {
      const logged = (r.shots || []).filter(x => x.hole === n && x.source === 'caddie' && x.ok !== false).sort((a, b) => a.n - b.n);
      const z = scoreHole(holes[n], logged, course.holes[n - 1], tee.par[n - 1], tee.m[n - 1], course.features || {}, geo);
      if (!z) continue;
      holes[n] = { ...holes[n], sgCat: z.cat, sgMissing: z.missing }; done[n] = z.shots; sgN++;
      for (const k in sum) sum[k] += z.cat[k] + VS20[k];
    }
    const shots = [...(r.shots || []).filter(x => !done[x.hole]), ...Object.values(done).flat()];
    return { ...r, holes, shots, sgN, sgVs20: sgN ? { ...sum, total: Object.values(sum).reduce((a, b) => a + b, 0) } : null };
  }

  // Up to mid-2026 Tangent valued reaching the green at 1.60 putts, then moved to 1.83. The same putting looked about
  // 4 shots per 18 worse in older rounds, with approach and chipping flattered to match. This returns a copy on the current
  // value (totals don't change). The stored round keeps Tangent's own numbers.
  const OLD_GREEN = 1.60, isPutt = x => !!x.putt || /^pu/i.test(x.club || '') || x.lie === 'Green';
  function rebase(r, tee) {
    const old = h => h?.sgCat && h.putts && Math.abs(h.sgCat.putting + h.putts - OLD_GREEN) < .015;
    const at = Object.keys(r.holes || {}).filter(n => old(r.holes[n]));
    if (!at.length || !r.tangent?.sg) return r;
    const d = GREEN - OLD_GREEN, r2 = v => Math.round(v * 100) / 100, holes = { ...r.holes }, sg = { ...r.tangent.sg }, moved = new Map();
    for (const n of at) {
      const shots = (r.shots || []).filter(x => x.hole === +n).sort((a, b) => a.n - b.n), i = shots.findIndex(isPutt);
      const last = i > 0 ? shots[i - 1] : null, c = holes[n].sgCat;
      const k = !last ? 'approach' : i === 1 && tee.par[n - 1] > 3 ? 'driving' : i > 1 && last.toPinYd <= SHORT_YD ? 'short' : 'approach';
      holes[n] = { ...holes[n], sgCat: { ...c, putting: r2(c.putting + d), [k]: r2(c[k] - d) } };
      sg.putting += d; sg[k] -= d;
      if (last?.sg != null && shots[i].sg != null) { moved.set(last, -d); moved.set(shots[i], d); }
    }
    return { ...r, holes, tangent: { ...r.tangent, sg }, shots: r.shots.map(x => (moved.has(x) ? { ...x, sg: r2(x.sg + moved.get(x)) } : x)), sgRebased: r.tangent.sg };
  }
  return { enrich, rebase, expected };
})();
if (typeof module !== 'undefined') module.exports = SG;
