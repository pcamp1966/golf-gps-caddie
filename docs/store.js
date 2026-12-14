// Local-first document store. Every doc lives in localStorage; if Supabase is
// configured and the user is signed in, docs sync both ways (last write wins).
const Store = (() => {
  const KEY = 'caddie:docs:v1';
  let docs = {};
  try { docs = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { docs = {}; }
  const subs = new Set(), mergers = {};
  let sb = null, user = null, syncing = false, status = 'local', lastSync = null;

  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(docs)); } catch {} };
  const emit = () => subs.forEach(f => f());
  const setStatus = s => { status = s; emit(); };

  function get(path) { return docs[path] && !docs[path].deleted ? docs[path].data : null; }
  function list(prefix) {
    return Object.entries(docs)
      .filter(([p, d]) => p.startsWith(prefix) && !d.deleted)
      .map(([p, d]) => ({ path: p, ...d.data }));
  }
  function put(path, data) {
    docs[path] = { data, updatedAt: new Date().toISOString(), dirty: true };
    save(); emit(); pushSoon();
  }
  function remove(path) {
    if (!docs[path]) return;
    docs[path] = { data: null, deleted: true, updatedAt: new Date().toISOString(), dirty: true };
    save(); emit(); pushSoon();
  }

  let t = null;
  function pushSoon() { clearTimeout(t); t = setTimeout(sync, 800); }

  async function init() {
    const cfg = window.CADDIE_CONFIG || {};
    if (!cfg.supabaseUrl || !cfg.supabaseKey || !window.supabase) { setStatus('local'); return; }
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true, detectSessionInUrl: true } });
    const { data } = await sb.auth.getSession();
    user = data.session?.user || null;
    sb.auth.onAuthStateChange((_e, s) => { user = s?.user || null; setStatus(user ? 'signed-in' : 'signed-out'); if (user) sync(); });
    setStatus(user ? 'signed-in' : 'signed-out');
    if (user) sync();
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }

  async function sync() {
    if (!sb || !user || syncing || !navigator.onLine) return;
    syncing = true; setStatus('syncing');
    try {
      const { data: rows, error } = await sb.from('golf_docs').select('path,data,deleted,updated_at');
      if (error) throw error;
      for (const r of rows) {
        const l = docs[r.path], m = mergers[r.path.split('/')[0]];
        if (m && l && !l.deleted && !r.deleted && r.data && l.data) {
          const data = m(l.data, r.data), dirty = JSON.stringify(data) !== JSON.stringify(r.data);
          docs[r.path] = dirty ? { data, updatedAt: new Date().toISOString(), dirty } : { data: r.data, updatedAt: r.updated_at, dirty: false };
          continue;
        }
        if (!l || (!l.dirty && l.updatedAt !== r.updated_at) || (l.dirty && r.updated_at > l.updatedAt)) {
          docs[r.path] = { data: r.data, deleted: r.deleted, updatedAt: r.updated_at, dirty: false };
        }
      }
      const up = Object.entries(docs).filter(([, d]) => d.dirty)
        .map(([path, d]) => ({ user_id: user.id, path, data: d.data, deleted: !!d.deleted, updated_at: d.updatedAt }));
      if (up.length) {
        const { error: e2 } = await sb.from('golf_docs').upsert(up, { onConflict: 'user_id,path' });
        if (e2) throw e2;
        up.forEach(u => { docs[u.path].dirty = false; });
      }
      save(); lastSync = new Date(); setStatus('synced');
    } catch (e) { console.warn('sync failed', e); setStatus('sync-error'); }
    finally { syncing = false; emit(); }
  }

  async function signIn(email) {
    if (!sb) throw new Error('Sync is not configured');
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
  }
  async function verify(email, token) {
    const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw error;
  }
  async function signOut() { if (sb) await sb.auth.signOut(); }

  return {
    get, put, list, remove, init, sync, signIn, verify, signOut,
    merge: (prefix, fn) => { mergers[prefix] = fn; },
    on: f => (subs.add(f), () => subs.delete(f)),
    get status() { return status; }, get lastSync() { return lastSync; }, get user() { return user; }, get configured() { return !!sb; },
  };
})();
