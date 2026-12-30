/* sh-cloud.js — guardar y sincronizar en Google Drive, igual en todas las apps de Sampled Head (v1.0.0, 24-12-2026)
 * Se edita SOLO aquí. `node sh-core/sync.js` lo pega al final de sh-core.js y lo copia suelto a PocketHead y Pop!Pads.
 *
 * Reglas:
 *  · Primero se guarda en el dispositivo, como siempre; la subida va después y, sin conexión, espera su turno.
 *  · Nunca se pierde nada: si un proyecto cambió en dos sitios, se quedan los dos («Nombre (copia)»). Borrar aquí no borra
 *    en Drive (se pregunta) y lo que se borra en Drive va a su papelera (30 días).
 *  · Permiso drive.file: solo se ven los archivos que crean estas apps, no el resto del Drive.
 *  · Los audios de más de 64 KB van aparte, por su huella SHA-256: cambiar un proyecto no vuelve a subir sus audios.
 *
 * En Drive: SampledHead/<App>/<Nombre>.shnube · SampledHead/<App>/Exportaciones/… · SampledHead/Audios de los proyectos/<huella>
 * Archivo .shnube: «SHNUBE1\n» + u32 LE (largo del JSON) + JSON + binarios pequeños seguidos.
 * Para saber qué ha cambiado no hace falta tocar cada app: se vigilan put, delete y get de sus almacenes (SPEC).
 */
(function (G) {
  'use strict';
  if (!G.document || !G.indexedDB || (G.SH && G.SH.cloud)) return;
  const VERSION = '1.0.0';
  const WEB_CLIENT = '656045340604-h9bba3a69lq0pqnrg7rbmfug4dm06bd0.apps.googleusercontent.com';
  const SITE = 'https://sampledhead-dot.github.io', PAGE = SITE + '/SH-apps/drive.html';
  const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname), TEST = LOCAL ? G.SH_CLOUD_TEST || null : null;   // solo para las pruebas en local
  const API = TEST ? TEST.api : 'https://www.googleapis.com';
  const D = G.shDesktop || null, AD = !D && G.SHDrive && typeof G.SHDrive.token === 'function' ? G.SHDrive : null;
  const INLINE = 65536, CHUNK = 8 * 1048576, BORN = Date.now();
  const EN = () => /^en/i.test(document.documentElement.lang || ''), L = (es, en) => EN() ? en : es;

  /* ---------------- Qué guarda cada app ----------------
   * c: colección · db/st: base y almacén · kp: keyPath del almacén (null si la clave va aparte) · stores: almacenes que tiene que haber
   * ok(k): ¿esta clave es un proyecto? · title(k, v) · key(k, title): clave para una copia · parts(k, v): lo que cuelga de él [[almacén, clave]]
   * owner(st, k): a qué proyecto pertenece una clave de otro almacén · ls: listas propias de localStorage que se suman entre dispositivos */
  const pre = k => { const m = /^(proj|bass|keys):/.exec(k); return m ? m[0] : ''; };
  const byName = { title: (k, v) => String((v && v.name) || k), key: (k, t) => t };
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const byId = { title: (k, v) => String((v && (v.name || v.title)) || k), key: newId };
  const all = k => k != null;
  const SPEC = {
    sampler: { name: 'SampledHead App', ls: ['sh_scenes'], cols: [{ c: 'kits', db: 'sampler', st: 'kits', kp: null, stores: { kits: null },
      ok: k => typeof k === 'string' && k !== 'proj:__auto__' && !/^gen:/.test(k), title: k => k.slice(pre(k).length), key: (k, t) => pre(k) + t,
      kind: k => ({ 'proj:': L('Proyecto', 'Project'), 'bass:': L('Bajo', 'Bass'), 'keys:': L('Teclas', 'Keys') })[pre(k)] || 'Kit' }] },
    editor: { name: 'SampledHead Editor', ls: ['shed.mine'], cols: [Object.assign({}, byName, { c: 'proj', db: 'shed-projects', st: 'meta', kp: 'name', stores: { meta: 'name', data: null }, ok: all, parts: k => [['data', k]], owner: (s, k) => k })] },
    crazyhead: { name: 'CrazyHead', ls: ['glitchhead.userPresets'], cols: [Object.assign({}, byName, { c: 'proj', db: 'crazyhead', st: 'proj', kp: null, stores: { aud: null, proj: null }, ok: all })] },
    fuzzhead: { name: 'FuzzHead', ls: ['fuzzhead-user-presets'], cols: [] },
    glitchhead: { name: 'GlitchHead', ls: ['glitchhead.userPresets'], cols: [] },
    tuner: { name: 'TunerHead', ls: [], cols: [] },
    tonopad: { name: 'TonoPad', ls: [], cols: [
      Object.assign({}, byId, { c: 'proj', db: 'tonopad', st: 'projects', kp: 'id', stores: { projects: 'id', audio: null, inst: 'id' }, ok: all, parts: k => [['audio', k], ['audio', k + '#s']], owner: (s, k) => String(k).replace(/#s$/, '') }),
      Object.assign({}, byId, { c: 'inst', db: 'tonopad', st: 'inst', kp: 'id', stores: { projects: 'id', audio: null, inst: 'id' }, ok: all, kind: () => L('Instrumento', 'Instrument') })] },
    chuleta: { name: 'Chuleta Beat', ls: ['chuleta.notes', 'chuleta404.pinned'], cols: [] },
    spb: { name: 'Sample Pack Builder', ls: [], cols: [Object.assign({}, byName, { c: 'proj', db: 'spb-projects', st: 'p', kp: 'name', stores: { p: 'name' }, ok: all })] },
    splive: { name: 'SP Live Head', ls: [], cols: [Object.assign({}, byId, { c: 'proj', db: 'splivehead', st: 'projects', kp: 'id', stores: { projects: 'id' }, ok: all })] },
    mpchead: { name: 'MPC-Head', ls: [], cols: [Object.assign({}, byId, { c: 'proj', db: 'mpchead', st: 'projects', kp: 'id', stores: { projects: 'id' }, ok: all })] },
    darkhead: { name: 'DarkHead', ls: ['darkhead.lib', 'darkhead.rep'], cols: [{ c: 'proj', db: 'darkhead', st: 'projects', kp: null, stores: { projects: null, packs: null }, ok: k => typeof k === 'string' && k.startsWith('p:'),
      title: k => k.slice(2), key: (k, t) => 'p:' + t, name: (v, t) => { if (v && v.S) v.S = Object.assign({}, v.S, { name: t }); },
      parts: (k, v) => { const S = v && v.S || {}, ids = new Set(); if (S.ref && S.ref.id) ids.add(S.ref.id); (S.voces || []).forEach(x => x && x.id && ids.add(x.id)); return [...ids].map(i => ['projects', 'ref:' + i]); } }] },
    pockethead: { name: 'PocketHead', ls: ['pockethead.library'], cols: [] },
    poppads: { name: 'Pop!Pads', ls: [], cols: [Object.assign({}, byId, { c: 'song', db: 'poppads-canciones', st: 'songs', kp: 'id', stores: { songs: 'id', recs: 'id' }, ok: all, kind: () => L('Canción', 'Song') })] }
  };
  const TIMES = ['ts', 't', 'saved', 'savedAt', 'date'];   // la hora de guardado no cuenta como cambio
  const colOf = (app, c) => SPEC[app] && SPEC[app].cols.find(x => x.c === c);
  const kindOf = (col, k) => col.kind ? col.kind(k) : L('Proyecto', 'Project');

  /* ---------------- utilidades ---------------- */
  const enc8 = new TextEncoder(), dec8 = new TextDecoder(), wait = ms => new Promise(r => setTimeout(r, ms));
  const hex = ab => { const u = new Uint8Array(ab); let s = ''; for (const b of u) s += (b < 16 ? '0' : '') + b.toString(16); return s; };
  const sha = async u => hex(await crypto.subtle.digest('SHA-256', u));
  const req = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
  const done = tx => new Promise((ok, ko) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => ko(tx.error || new Error(L('No se pudo guardar (¿falta espacio?)', 'Could not save (no space left?)'))); });
  const fail = (code, msg) => Object.assign(new Error(msg || code), { code });
  const TA = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView'];
  async function enc(v, bins) {
    if (v === undefined) return { __u: 1 }; if (v === null) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : { __n: String(v) };
    if (typeof v !== 'object') return v;
    if (v instanceof ArrayBuffer) { bins.push(new Uint8Array(v)); return { __b: bins.length - 1 }; }
    if (ArrayBuffer.isView(v)) { bins.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return { __t: v.constructor.name, __b: bins.length - 1 }; }
    if (v instanceof Blob) { bins.push(new Uint8Array(await v.arrayBuffer())); return { __blob: v.type || '', __b: bins.length - 1, __name: v.name || null }; }
    if (v instanceof Date) return { __date: v.getTime() };
    if (v instanceof Map) return { __map: await enc([...v.entries()], bins) };
    if (v instanceof Set) return { __set: await enc([...v.values()], bins) };
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await enc(x, bins)); return o; }
    const o = {}; for (const k of Object.keys(v)) { const x = v[k]; if (typeof x !== 'function') o[k] = await enc(x, bins); } return o;
  }
  function dec(v, bins) {
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(x => dec(x, bins));
    if (v.__u) return undefined; if (v.__n) return Number(v.__n);
    if (v.__b != null) {
      const u = bins[v.__b], ab = () => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
      if (v.__t) return v.__t === 'DataView' ? new DataView(ab()) : new (TA.includes(v.__t) ? G[v.__t] : Uint8Array)(ab());
      if (v.__blob != null) return v.__name ? new File([u], v.__name, { type: v.__blob }) : new Blob([u], { type: v.__blob });
      return ab();
    }
    if (v.__date != null) return new Date(v.__date);
    if (v.__map) return new Map(dec(v.__map, bins)); if (v.__set) return new Set(dec(v.__set, bins));
    const o = {}; for (const k of Object.keys(v)) o[k] = dec(v[k], bins); return o;
  }

  /* ---------------- bases de datos ---------------- */
  let mine = 0;   // >0: es esta pieza quien lee o escribe, no la app
  const own = f => { mine++; try { return f(); } finally { mine--; } };
  function openDb(name, stores) {
    const names = Object.keys(stores), make = d => names.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, stores[s] ? { keyPath: stores[s] } : undefined); });
    return new Promise((ok, ko) => {
      const go = v => { const r = v ? indexedDB.open(name, v) : indexedDB.open(name), t = setTimeout(() => ko(new Error(L('La base de datos está ocupada: cierra las otras pestañas de esta app', 'Database busy: close the other tabs of this app'))), 8000);
        r.onupgradeneeded = () => make(r.result); r.onerror = () => { clearTimeout(t); ko(r.error); };
        r.onsuccess = () => { clearTimeout(t); const d = r.result; if (names.some(s => !d.objectStoreNames.contains(s))) { const nv = d.version + 1; d.close(); return go(nv); } d.onversionchange = () => d.close(); ok(d); }; };
      go(0);
    });
  }
  async function exists(name) { try { return !indexedDB.databases || (await indexedDB.databases()).some(d => d.name === name); } catch (e) { return true; } }
  let sdbP = null; const sdb = () => sdbP || (sdbP = openDb('sh-cloud', { st: 'id', blob: null, meta: null, out: 'id' }).catch(e => { sdbP = null; throw e; }));
  async function sget(s, k) { const d = await sdb(); return req(d.transaction(s).objectStore(s).get(k)); }
  async function sall(s) { const d = await sdb(); return req(d.transaction(s).objectStore(s).getAll()); }
  async function sput(s, v, k) { const d = await sdb(), tx = d.transaction(s, 'readwrite'), p = done(tx); if (k === undefined) tx.objectStore(s).put(v); else tx.objectStore(s).put(v, k); return p; }
  async function sdel(s, k) { const d = await sdb(), tx = d.transaction(s, 'readwrite'), p = done(tx); tx.objectStore(s).delete(k); return p; }
  const kid = async (app, c, k) => app + '|' + c + '|' + (await sha(enc8.encode(typeof k + ':' + k))).slice(0, 40);
  // cambia el estado de un proyecto sin pisar lo que haya escrito otra función entre medias
  async function patch(id, o) { const d = await sdb(), tx = d.transaction('st', 'readwrite'), p = done(tx), st = tx.objectStore('st'), cur = await req(st.get(id)); const n = Object.assign({ id }, cur, o); for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k]; st.put(n); await p; return n; }

  /* ---------------- vigilancia: qué guarda, abre o borra la app ---------------- */
  const WATCH = new Map(); for (const app in SPEC) for (const col of SPEC[app].cols) for (const s of [col.st, ...(col.owner ? Object.keys(col.stores).filter(x => x !== col.st && x !== 'inst' && x !== 'projects') : [])]) { const k = col.db + '|' + s; WATCH.set(k, (WATCH.get(k) || []).concat([[app, col, s]])); }
  const touched = new Set();   // lo que la app ha abierto o guardado desde que se cargó esta página
  function note(store, what, key) {
    if (mine || key === undefined || !cfg.on) return; let w; try { w = WATCH.get(store.transaction.db.name + '|' + store.name); } catch (e) { return; } if (!w) return;
    for (const [app, col, s] of w) {
      if (typeof key === 'object') continue; const k = s === col.st ? key : col.owner(s, key); if (!col.ok(k) || (what === 'del' && s !== col.st)) continue;
      kid(app, col.c, k).then(async id => {
        const S = await sget('st', id);
        if (what === 'get') { if (S) { touched.add(id); if (S.seen === false || !(S.used > Date.now() - 36e5)) await patch(id, { seen: true, used: Date.now() }); } return; }
        if (what === 'del') { if (S && !S.gone) { await patch(id, { gone: 'del', dirty: undefined }); if (S.fid) askDel(app, S); } return; }
        const clash = !!(S && S.seen === false && !touched.has(id) && col.key !== newId); touched.add(id);   // guardado encima de una versión que llegó de otro sitio y que nadie abrió aquí
        await patch(id, { app, col: col.c, key: k, dirty: 1, used: Date.now(), seen: true, gone: undefined, clash: clash || (S && S.clash) || undefined }); later(app);
      }).catch(e => console.warn('[nube] aviso', e));
    }
  }
  const OS = G.IDBObjectStore && IDBObjectStore.prototype;
  if (OS && !OS.__shCloud) {
    OS.__shCloud = true; const oPut = OS.put, oDel = OS.delete, oGet = OS.get, kp = (s, v) => typeof s.keyPath === 'string' && v ? v[s.keyPath] : undefined;
    OS.put = function (v, k) { const r = arguments.length > 1 && k !== undefined ? oPut.call(this, v, k) : oPut.call(this, v); try { note(this, 'put', k !== undefined ? k : kp(this, v)); } catch (e) {} return r; };
    OS.delete = function (k) { const r = oDel.call(this, k); try { note(this, 'del', k); } catch (e) {} return r; };
    OS.get = function (k) { const r = oGet.call(this, k); try { note(this, 'get', k); } catch (e) {} return r; };
  }

  if (G.Storage && !Storage.prototype.__shCloud) { const oS = Storage.prototype.setItem; Object.defineProperty(Storage.prototype, '__shCloud', { value: 1 }); Storage.prototype.setItem = function (k, v) { const ch = !mine && cfg.on && me && this === G.localStorage && SPEC[me].ls.includes(k) && this.getItem(k) !== String(v), r = oS.call(this, k, v); if (ch) later(me); return r; }; }

  /* ---------------- ajustes y estado ---------------- */
  const CK = 'sh-cloud.cfg'; let cfg = { on: false, mode: 'both', exp: true };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(CK) || '{}')); } catch (e) {}
  async function loadCfg() { if (D && D.cloud) { try { const c = await D.cloud.cfg(); if (c) Object.assign(cfg, c); } catch (e) {} } else try { Object.assign(cfg, JSON.parse(localStorage.getItem(CK) || '{}')); } catch (e) {} return cfg; }
  async function saveCfg(o) { Object.assign(cfg, o); try { localStorage.setItem(CK, JSON.stringify(cfg)); } catch (e) {} if (D && D.cloud) try { await D.cloud.cfg(cfg); } catch (e) {} emit(); }
  let dev = null; try { dev = localStorage.getItem('sh-cloud.dev'); if (!dev) { dev = Math.random().toString(36).slice(2, 10); localStorage.setItem('sh-cloud.dev', dev); } } catch (e) { dev = 'x' + BORN.toString(36); }
  const devName = () => { const u = navigator.userAgent; return D ? (D.platform === 'mac' ? 'Mac' : D.platform === 'windows' ? 'Windows' : 'Linux') : /iPad/.test(u) ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Mac OS X/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Linux'; };
  const st = { state: 'off', msg: '', n: 0, of: 0, last: 0, err: '' }, subs = new Set();
  const emit = o => { if (o) Object.assign(st, o); subs.forEach(f => { try { f(st); } catch (e) {} }); };
  const can = () => !!(TEST || (D && D.cloud) || AD || location.origin === SITE);
  const why = () => D ? L('Actualiza el programa SampledHead para usar Google Drive.', 'Update the SampledHead program to use Google Drive.') : (G.SHAndroid || G.SHSuite) ? L('Actualiza la app de Android para usar Google Drive.', 'Update the Android app to use Google Drive.') : L('Google Drive funciona en la app web, en Windows, en Mac y en Android; no en este archivo suelto.', 'Google Drive works in the web, Windows, Mac and Android apps, not in this single file.');

  /* ---------------- entrar en Google ---------------- */
  const TK = 'sh-cloud.tok', readTok = () => { try { const t = JSON.parse(localStorage.getItem(TK) || 'null'); return t && t.x > Date.now() + 60000 ? t : null; } catch (e) { return null; } };
  let quietAt = 0, adN = 0; const adWait = new Map();
  G.__shDriveEv = (id, tok, err) => { const f = adWait.get(id); if (f) { adWait.delete(id); f(tok ? { t: tok } : { err }); } };
  function webWait(ms, alive) { const t0 = Date.now(); return new Promise(ok => { const f = () => { const t = readTok(); if (t && t.at >= t0 - 1000) return end(t); if (Date.now() - t0 > ms || (alive && !alive())) return setTimeout(() => end(readTok()), 400); tm = setTimeout(f, 300); }; let tm = setTimeout(f, 300), over = false; const end = t => { if (over) return; over = true; clearTimeout(tm); ok(t); }; }); }
  async function token(ask, bad) {
    if (TEST) return TEST.token;
    if (D && D.cloud) { const r = await D.cloud.token(!!ask, bad || ''); return r || null; }
    if (AD) return new Promise((ok, ko) => { const id = ++adN; adWait.set(id, r => r.t ? ok(r.t) : ask && r.err && r.err !== 'login' ? ko(new Error(r.err)) : ok(null)); AD.token(id, !!ask, bad || ''); });
    if (location.origin !== SITE) return null;
    if (bad) try { const t = readTok(); if (t && t.t === bad) localStorage.removeItem(TK); } catch (e) {}
    const t = readTok(); if (t) return t.t; const hint = cfg.email ? '&hint=' + encodeURIComponent(cfg.email) : '';
    if (ask) {
      const w = G.open(PAGE + '?go=popup' + hint, 'shdrive', 'width=500,height=660'); if (!w) { if (!(navigator.userActivation && navigator.userActivation.isActive)) { emit({ state: 'login' }); throw fail('login'); } if (!confirm(L('El navegador ha bloqueado la ventana de Google. ¿Abrirla en esta misma pestaña? Guarda antes lo que tengas a medias.', 'The browser blocked the Google window. Open it in this tab? Save your work first.'))) return null; location.href = PAGE + '?go=back&back=' + encodeURIComponent(location.href) + hint; return new Promise(() => {}); }
      const r = await webWait(300000, () => !w.closed); return r ? r.t : null;
    }
    if (!cfg.email || Date.now() - quietAt < 600000) return null; quietAt = Date.now();   // renovar sin molestar: Google responde solo si la sesión sigue abierta
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:1px;height:1px;left:-9px;top:-9px;border:0;opacity:0'; f.setAttribute('aria-hidden', 'true'); f.src = PAGE + '?go=quiet' + hint; document.body.appendChild(f);
    const r = await webWait(9000); f.remove(); return r ? r.t : null;
  }

  /* ---------------- Drive ---------------- */
  let tok = null;
  async function call(url, o, tries) {
    o = o || {}; tries = tries || 0; if (!tok) tok = await token(false); if (!tok) throw fail('login');
    let r; try { r = await fetch(/^https?:/.test(url) ? url : API + url, { method: o.method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + tok }, o.headers || {}), body: o.body }); }
    catch (e) { if (tries < 3 && navigator.onLine !== false) { await wait(800 * 2 ** tries); return call(url, o, tries + 1); } throw fail('offline', L('Sin conexión', 'Offline')); }
    if (r.ok || (o.okay && o.okay.includes(r.status))) return r;
    if (r.status === 401) { const b = tok; tok = null; if (tries < 1) { tok = await token(false, b); if (tok) return call(url, o, tries + 1); } throw fail('login'); }
    let j = null; try { j = await r.json(); } catch (e) {} const why = j && j.error && ((j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.status || '') || '';
    if (r.status === 429 || r.status >= 500 || /rateLimit|backendError/i.test(why)) { if (tries < 5) { await wait(1000 * 2 ** tries + Math.random() * 500); return call(url, o, tries + 1); } }
    if (/storageQuota/i.test(why)) throw fail('full', L('Tu Google Drive está lleno: libera espacio para seguir subiendo', 'Your Google Drive is full'));
    throw Object.assign(fail('http', 'Google Drive ' + r.status + (j && j.error ? ': ' + (j.error.message || why) : '')), { status: r.status });
  }
  const F = 'id,name,size,modifiedTime,createdTime,appProperties,sha256Checksum,webViewLink', FOLDER = 'application/vnd.google-apps.folder';
  const prop = (k, v) => "appProperties has { key='" + k + "' and value='" + v + "' }";
  async function list(q) { const out = []; let p = ''; do { const r = await (await call('/drive/v3/files?spaces=drive&pageSize=1000&orderBy=createdTime&fields=' + encodeURIComponent('nextPageToken,files(' + F + ')') + '&q=' + encodeURIComponent('trashed = false and ' + q) + (p ? '&pageToken=' + encodeURIComponent(p) : ''))).json(); out.push(...(r.files || [])); p = r.nextPageToken || ''; } while (p); return out; }
  const folders = new Map();
  async function folder(tag, name, parent) {
    if (folders.has(tag)) return folders.get(tag);
    const p = (async () => { const f = await list("mimeType = '" + FOLDER + "' and " + prop('sh', 'dir') + ' and ' + prop('dir', tag)); if (f[0]) return f[0].id;
      return (await (await call('/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: parent ? [parent] : undefined, appProperties: { sh: 'dir', dir: tag } }) })).json()).id; })();
    folders.set(tag, p); p.catch(() => folders.delete(tag)); return p;
  }
  const root = () => folder('root', 'SampledHead'), appDir = async app => folder('app-' + app, SPEC[app].name, await root());
  const blobDir = async () => folder('blobs', L('Audios de los proyectos', 'Project audio'), await root()), expDir = async app => folder('exp-' + app, L('Exportaciones', 'Exports'), await appDir(app));
  /* Sube un archivo nuevo (fid vacío) o una versión nueva de uno que ya está, y comprueba la huella */
  async function upload(blob, meta, fid, onP) {
    const q = '?uploadType=' + (blob.size > 4194304 ? 'resumable' : 'multipart') + '&fields=' + encodeURIComponent(F), url = '/upload/drive/v3/files' + (fid ? '/' + fid : '') + q, method = fid ? 'PATCH' : 'POST', type = blob.type || 'application/octet-stream'; let f;
    const whole = async u => { const b = 'shnube' + Math.random().toString(36).slice(2); f = await (await call(u, { method, headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: new Blob(['--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + b + '\r\nContent-Type: ' + type + '\r\n\r\n', blob, '\r\n--' + b + '--']) })).json(); };
    if (blob.size <= 4194304) await whole(url);
    else {
      const loc = (await call(url, { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(meta) })).headers.get('Location'); 
      if (!loc) await whole(url.replace('uploadType=resumable', 'uploadType=multipart'));   // sin dirección para subir por trozos (algún filtro de red la quita): de una vez
      let at = 0, bad = 0;
      while (!f) {
        const end = Math.min(blob.size, at + CHUNK); let r = null, asked = false;
        try { r = await call(loc, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + at + '-' + (end - 1) + '/' + blob.size }, body: blob.slice(at, end), okay: [308] }, 3); }
        catch (e) { if (e.code === 'login' || e.code === 'full' || ++bad > 5) throw e; await wait(1500 * bad); asked = true; r = await call(loc, { method: 'PUT', headers: { 'Content-Range': 'bytes */' + blob.size }, okay: [308] }); }   // se cortó: se pregunta por dónde iba
        if (r.status === 308) { const g = /-(\d+)$/.exec(r.headers.get('Range') || ''); if (g) at = +g[1] + 1; else if (asked) throw fail('offline', L('La subida se cortó', 'Upload interrupted')); else at = end; if (onP) onP(at / blob.size); } else f = await r.json();
      }
    }
    if (f.sha256Checksum && f.sha256Checksum !== await sha(await blob.arrayBuffer())) throw fail('http', L('La copia de Drive no coincide con la de aquí; se volverá a intentar', 'Drive copy does not match; will retry'));
    if (onP) onP(1); return f;
  }
  const trash = fid => call('/drive/v3/files/' + fid + '?fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}', okay: [404] });
  const down = async fid => new Uint8Array(await (await call('/drive/v3/files/' + fid + '?alt=media')).arrayBuffer());

  /* ---------------- un proyecto: leerlo, empaquetarlo, escribirlo ---------------- */
  async function readLocal(col, k) {
    const d = await openDb(col.db, col.stores); try {
      const tx = d.transaction(Object.keys(col.stores)), main = await req(own(() => tx.objectStore(col.st).get(k))); if (main === undefined) return null; const parts = [];
      if (col.parts) for (const [s, pk] of col.parts(k, main)) { const v = await req(own(() => tx.objectStore(s).get(pk))); if (v !== undefined) parts.push({ s, k: pk, v }); }
      return { main, parts };
    } finally { d.close(); }
  }
  async function keysOf(col) { if (!await exists(col.db)) return []; const d = await openDb(col.db, col.stores); try { return (await req(d.transaction(col.st).objectStore(col.st).getAllKeys())).filter(k => col.ok(k)); } finally { d.close(); } }
  async function write(col, k, main, parts) {
    const d = await openDb(col.db, col.stores); try { const tx = d.transaction(Object.keys(col.stores), 'readwrite'), p = done(tx);
      own(() => { for (const x of parts) { const s = tx.objectStore(x.s); if (s.keyPath) s.put(x.v); else s.put(x.v, x.k); } const s = tx.objectStore(col.st); if (col.kp) s.put(main); else s.put(main, k); }); await p; } finally { d.close(); }
  }
  async function dropLocal(col, k) {
    const cur = await readLocal(col, k); if (!cur) return; const d = await openDb(col.db, col.stores); let keep = new Set();
    try { if (col.db === 'darkhead') { for (const o of await keysOf(col)) if (o !== k) { const v = await readLocal(col, o); v && v.parts.forEach(x => keep.add(x.k)); } }   // voces que usa otro proyecto
      const tx = d.transaction(Object.keys(col.stores), 'readwrite'), p = done(tx); own(() => { cur.parts.forEach(x => { if (!keep.has(x.k)) tx.objectStore(x.s).delete(x.k); }); tx.objectStore(col.st).delete(k); }); await p; } finally { d.close(); }
  }
  /* huella del contenido (sin la hora de guardado; con body=true, tampoco el nombre) */
  async function pack(app, col, k, cur, body) {
    const bins = [], main = await enc(cur.main, bins), parts = []; for (const x of cur.parts) parts.push({ s: x.s, k: x.k, v: await enc(x.v, bins) });
    const hs = []; for (const b of bins) hs.push(await sha(b)); const m = main && typeof main === 'object' && !Array.isArray(main) && main.__b == null ? Object.assign({}, main) : main;
    if (m !== main) { TIMES.forEach(t => delete m[t]); if (body) { delete m.name; if (col.kp) delete m[col.kp]; if (m.S && col.name) { m.S = Object.assign({}, m.S); delete m.S.name; } } }
    const hash = (await sha(enc8.encode(JSON.stringify([m, parts.map(x => body ? [x.s, x.v] : x), hs])))).slice(0, 40);
    return { bins, hs, main, parts, hash };
  }
  const safe = n => String(n).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 100) || 'proyecto';
  const cut = (s, n) => { s = String(s); while (enc8.encode(s).length > n) s = s.slice(0, -1); return s; };
  async function push(app, col, k, cur, P, fid, onP) {
    const title = col.title(k, cur.main), big = P.bins.map((b, i) => [b, P.hs[i], b.byteLength > INLINE]), need = big.filter(x => x[2]); let i = 0;
    if (need.length) { const dir = await blobDir(); for (const [b, h] of need) { let id = blobs.get(h); if (!id) { id = (await upload(new Blob([b]), { name: h, parents: [dir], appProperties: { sh: 'blob', h: h.slice(0, 60) } }, null, p => onP && onP((i + p) / (need.length + 1)))).id; blobs.set(h, id); } i++; onP && onP(i / (need.length + 1)); } }
    let off = 0; const inl = [], bins = big.map(([b, h, x]) => { if (x) return { n: b.byteLength, h, f: blobs.get(h) }; const r = { n: b.byteLength, h, o: off }; off += b.byteLength; inl.push(b); return r; });
    const js = enc8.encode(JSON.stringify({ v: 1, app, col: col.c, key: k, title, kind: kindOf(col, k), ts: Date.now(), dev, devName: devName(), hash: P.hash, main: P.main, parts: P.parts, bins })), hd = new Uint8Array(12); hd.set(enc8.encode('SHNUBE1\n')); new DataView(hd.buffer).setUint32(8, js.length, true);
    const meta = { name: safe(title) + '.shnube', appProperties: { sh: 'item', app, col: col.c, kh: (await kid(app, col.c, k)).split('|')[2], hash: P.hash, dev, dn: devName(), t: cut(title, 110), kd: cut(kindOf(col, k), 60) } }; if (!fid) meta.parents = [await appDir(app)];
    const f = await upload(new Blob([hd, js, ...inl]), meta, fid, null); onP && onP(1); return f;
  }
  async function fetchItem(fid, onP) {
    const u = await down(fid); if (dec8.decode(u.subarray(0, 8)) !== 'SHNUBE1\n') throw fail('bad', L('El archivo de Drive está dañado', 'The Drive file is damaged')); const n = new DataView(u.buffer, u.byteOffset).getUint32(8, true), J = JSON.parse(dec8.decode(u.subarray(12, 12 + n))); if (J.v > 1) throw fail('new', L('Se guardó con una versión más nueva: actualiza la app', 'Saved by a newer version: update the app'));
    const base = 12 + n, bins = []; let i = 0;
    for (const b of J.bins) { let x; if (b.o != null) x = u.slice(base + b.o, base + b.o + b.n); else { const id = blobs.get(b.h) || b.f; try { x = await down(id); } catch (e) { if (e.status !== 404) throw e; const f = (await list(prop('sh', 'blob') + ' and ' + prop('h', b.h.slice(0, 60))))[0]; if (!f) throw fail('bad', L('Falta un audio de este proyecto en Drive', 'An audio file of this project is missing in Drive')); x = await down(f.id); } blobs.set(b.h, id); } if (await sha(x) !== b.h) throw fail('bad', L('Un audio llegó dañado; se volverá a intentar', 'Audio arrived damaged; will retry')); bins.push(x); onP && onP(++i / J.bins.length); }
    return { J, main: dec(J.main, bins), parts: J.parts.map(x => ({ s: x.s, k: x.k, v: dec(x.v, bins) })) };
  }
  /* guarda aquí lo que llega con otro nombre, sin tocar lo que hay; si esa misma copia ya está, no la repite */
  async function asCopy(app, col, k, it) {
    const t0 = col.title(k, it.main), have = new Set((await keysOf(col)).map(String)), bh = (await pack(app, col, k, it, true)).hash, titles = new Map(); for (const o of await keysOf(col)) { const v = await readLocal(col, o); if (v) titles.set(col.title(o, v.main), [o, v]); }
    for (let n = 1; n < 500; n++) {
      const t = t0 + (n > 1 ? ' (' + L('copia', 'copy') + ' ' + n + ')' : ' (' + L('copia', 'copy') + ')'), e = titles.get(t); if (e) { if ((await pack(app, col, e[0], e[1], true)).hash === bh) return { k: e[0], t, old: true }; continue; }
      const nk = col.key(k, t); if (have.has(String(nk))) continue; let main = it.main; if (main && typeof main === 'object') { main = Object.assign({}, main); if (col.kp) main[col.kp] = nk; if (typeof main.name === 'string') main.name = t; if (col.name) col.name(main, t); }
      const parts = it.parts.map(x => col.owner && typeof x.k === 'string' && x.k.startsWith(String(k)) ? Object.assign({}, x, { k: nk + x.k.slice(String(k).length) }) : x);
      await write(col, nk, main, parts); return { k: nk, t };
    }
    throw new Error('demasiadas copias');
  }

  /* ---------------- listas propias de localStorage (presets, escenas, notas…): fusión de tres vías ---------------- */
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x), nk = x => isObj(x) ? (x.id != null ? 'i' + x.id : ['n', 'name', 'nombre', 'title', 'k'].map(f => typeof x[f] === 'string' ? 'n' + x[f] : null).find(Boolean) || 'j' + JSON.stringify(x)) : 's' + JSON.stringify(x);
  function merge3(o, a, b) {   // o: de dónde partían los dos · a: lo de aquí · b: lo de Drive
    if (a === undefined) return b; if (b === undefined) return a; const arr = Array.isArray(a) && Array.isArray(b); if (!arr && !(isObj(a) && isObj(b))) return JSON.stringify(a) === JSON.stringify(o) ? b : a;
    const M = x => { const m = new Map(); if (Array.isArray(x)) x.forEach(v => m.set(nk(v), v)); else if (isObj(x)) for (const k in x) m.set(k, x[k]); return m; }, O = M(o), A = M(a), B = M(b), out = new Map(), J = x => x === undefined ? '' : JSON.stringify(x);
    for (const k of new Set([...A.keys(), ...B.keys()])) { const x = A.get(k), y = B.get(k), z = O.get(k);
      if (J(x) === J(y) || J(y) === J(z)) { if (x !== undefined) out.set(k, x); } else if (J(x) === J(z)) { if (y !== undefined) out.set(k, y); }
      else if (x === undefined) out.set(k, y); else { out.set(k, x); if (y !== undefined && (isObj(y) || !arr)) { const cp = s => s + ' (' + L('copia', 'copy') + ')'; if (!arr) { if (isObj(y)) out.set(cp(k), y); } else { const f = ['n', 'name', 'nombre', 'title'].find(q => typeof y[q] === 'string'); if (f) { const c = Object.assign({}, y, { [f]: cp(y[f]) }); if (c.id != null) c.id = c.id + '-c'; out.set(nk(c), c); } } } } }
    return arr ? [...out.values()] : Object.fromEntries(out);
  }
  async function syncLists(app) {
    const keys = SPEC[app].ls; if (!keys.length) return; const S = (await sget('meta', 'ls|' + app)) || { base: {}, prev: {}, at: 0 }, f = (await list(prop('sh', 'list') + ' and ' + prop('app', app)))[0], loc = {}; for (const k of keys) { try { const v = localStorage.getItem(k); if (v != null) loc[k] = JSON.parse(v); } catch (e) {} }
    let rem = null; if (f && (f.appProperties.hash !== S.hash || JSON.stringify(loc) !== JSON.stringify(S.base))) rem = JSON.parse(dec8.decode(await down(f.id))); else if (f) return; if (!f && !Object.keys(loc).length) return;
    const stale = S.at > BORN, base = {}, out = {}; for (const k of keys) base[k] = stale && JSON.stringify(loc[k]) !== JSON.stringify(S.base[k]) ? S.prev[k] : S.base[k]; let got = false; for (const k of keys) { const m = merge3(base[k], loc[k], rem ? rem[k] : undefined); if (m !== undefined) { out[k] = m; if (JSON.stringify(m) !== JSON.stringify(loc[k])) got = true; } }   // stale: la app sigue con la lista de antes en memoria
    if (got) own(() => { for (const k in out) localStorage.setItem(k, JSON.stringify(out[k])); });
    const js = JSON.stringify(out), h = (await sha(enc8.encode(js))).slice(0, 40); if (!f || f.appProperties.hash !== h) await upload(new Blob([js], { type: 'application/json' }), Object.assign({ name: L('Presets y listas', 'Presets and lists') + '.json', appProperties: { sh: 'list', app, hash: h, dev } }, f ? {} : { parents: [await appDir(app)] }), f && f.id);
    await sput('meta', { base: out, prev: got && !stale ? loc : S.prev, at: got ? Date.now() : S.at, hash: h }, 'ls|' + app);
    if (got && app === me) bar(L('Han llegado presets o listas de otro dispositivo', 'Presets or lists arrived from another device'), [[L('Recargar', 'Reload'), () => location.reload()]]);
  }

  /* ---------------- sincronizar ---------------- */
  const blobs = new Map(); let askAt = 0, me = null, busy = null, again = null, tm = 0, t0 = 0;
  async function step(app, col, k, R, S, id, o) {
    const cur = k === undefined ? null : await readLocal(col, k), prog = n => p => emit({ msg: n + (p < 1 ? ' · ' + Math.round(p * 100) + ' %' : '') });
    const link = async (f, h, x) => { await patch(id, Object.assign({ app, col: col.c, key: k, title: cur ? col.title(k, cur.main) : f.appProperties.t, kind: f.appProperties.kd, fid: f.id, hash: h, size: +f.size || 0, mt: f.modifiedTime, from: f.appProperties.dn, dirty: undefined, clash: undefined, gone: undefined, det: undefined, newer: undefined, err: undefined }, x)); };
    const pull = async () => { const nm = R.appProperties.t; emit({ msg: L('Bajando ', 'Downloading ') + nm }); const it = await fetchItem(R.id, prog(L('Bajando ', 'Downloading ') + nm)); if (await kid(app, col.c, it.J.key) !== id) throw fail('bad', 'clave'); await write(col, it.J.key, it.main, it.parts); k = it.J.key; touched.delete(id); await patch(id, { app, col: col.c, key: k, title: it.J.title, kind: R.appProperties.kd, fid: R.id, hash: R.appProperties.hash, size: +R.size || 0, mt: R.modifiedTime, from: R.appProperties.dn, seen: false, dirty: undefined, clash: undefined, gone: undefined, det: undefined, newer: undefined, err: undefined }); o.got++; };
    if (S && S.local && !o.force) return;
    if (!cur) {
      if (!R) { if (S) await sdel('st', id); return; }
      if (o.force) return pull();
      if (S && S.gone) { if (S.hash !== R.appProperties.hash) await patch(id, { hash: R.appProperties.hash, title: R.appProperties.t, mt: R.modifiedTime, from: R.appProperties.dn }); return; }
      if (S && S.fid) return void await patch(id, { gone: 'del' });
      if (cfg.mode === 'cloud') return void await patch(id, { app, col: col.c, title: R.appProperties.t, kind: R.appProperties.kd, fid: R.id, hash: R.appProperties.hash, size: +R.size || 0, mt: R.modifiedTime, from: R.appProperties.dn, gone: 'space' });
      return pull();
    }
    const rh = R && R.appProperties.hash, rnew = R && (!S || !S.hash || rh !== S.hash);
    if (S && S.hash && !S.dirty && !o.full && !o.force) { if (!R) { if (!S.det) await patch(id, { det: 1 }); return; } if (!rnew) return; if (touched.has(id)) { if (!S.newer) { await patch(id, { newer: 1 }); newer(app, col, k, S.title); } return; } return pull(); }
    const P = await pack(app, col, k, cur), chg = !S || !S.hash || P.hash !== S.hash, nm = col.title(k, cur.main);
    if (R && rh === P.hash) return link(R, P.hash);
    if (!R) { if (S && S.fid && !chg && !o.force) return void await patch(id, { det: 1, dirty: undefined }); emit({ msg: L('Subiendo ', 'Uploading ') + nm }); const f = await push(app, col, k, cur, P, null, prog(L('Subiendo ', 'Uploading ') + nm)); o.sent++; return link(f, P.hash, { used: (S && S.used) || Date.now() }); }
    if (!chg) { if (touched.has(id) && !o.force) { if (!S.newer) { await patch(id, { newer: 1, dirty: undefined }); newer(app, col, k, nm); } return; } return pull(); }
    if (rnew || S.clash) {   // cambió en los dos sitios: aquí se queda lo de aquí y lo otro llega como copia
      emit({ msg: L('Guardando las dos versiones de ', 'Keeping both versions of ') + nm }); const it = await fetchItem(R.id), c = await asCopy(app, col, k, it); o.copies.push(c.t);
      const c2 = await readLocal(col, c.k), cid = await kid(app, col.c, c.k), Pc = await pack(app, col, c.k, c2), old = await sget('st', cid); if (!old || !old.fid) { const f = await push(app, col, c.k, c2, Pc, null); await patch(cid, { app, col: col.c, key: c.k, title: c.t, kind: f.appProperties.kd, fid: f.id, hash: Pc.hash, size: +f.size || 0, mt: f.modifiedTime, from: f.appProperties.dn, seen: true }); }
    }
    emit({ msg: L('Subiendo ', 'Uploading ') + nm }); const f = await push(app, col, k, cur, P, R.id, prog(L('Subiendo ', 'Uploading ') + nm)); o.sent++; return link(f, P.hash);
  }
  async function run(app, opt) {
    const o = Object.assign({ got: 0, sent: 0, copies: [], errs: [] }, opt); tok = await token(false); if (!tok) throw fail('login'); folders.clear();
    const items = await list(prop('sh', 'item') + ' and ' + prop('app', app)), R = new Map(), dup = []; for (const f of items) { const id = app + '|' + f.appProperties.col + '|' + f.appProperties.kh; if (R.has(id)) dup.push([id, f]); else R.set(id, f); }
    if (!blobs.size || o.full) { blobs.clear(); for (const f of await list(prop('sh', 'blob'))) if (!blobs.has(f.name)) blobs.set(f.name, f.id); }
    const S = new Map((await sall('st')).filter(x => x.app === app || x.id.startsWith(app + '|')).map(x => [x.id, x])), K = new Map(); for (const col of SPEC[app].cols) for (const k of await keysOf(col)) K.set(await kid(app, col.c, k), k);
    const ids = [...new Set([...K.keys(), ...S.keys(), ...R.keys()])]; let n = 0; emit({ of: ids.length, n: 0 });
    for (const id of ids) { const col = colOf(app, id.split('|')[1]); if (!col) continue; try { await step(app, col, K.get(id), R.get(id), S.get(id), id, o); } catch (e) { if (['login', 'offline', 'full'].includes(e.code)) throw e; console.error('[nube]', id, e); o.errs.push(((S.get(id) || {}).title || (R.get(id) ? R.get(id).appProperties.t : K.get(id))) + ': ' + (e.message || e)); try { await patch(id, { app, err: String(e.message || e) }); } catch (x) {} } emit({ n: ++n }); }
    for (const [id, f] of dup) { const col = colOf(app, f.appProperties.col), m = R.get(id); try { if (col && f.appProperties.hash !== m.appProperties.hash) { const it = await fetchItem(f.id), c = await asCopy(app, col, it.J.key, it); if (!c.old) o.copies.push(c.t); o.more = 1; } await trash(f.id); } catch (e) { console.warn('[nube] repetido', e); } }   // dos dispositivos lo subieron a la vez por primera vez
    await syncLists(app); await sendOut(app);
    if (cfg.mode === 'cloud') for (const s of await sall('st')) if (s.app === app && s.fid && !s.dirty && !s.gone && !s.local && !s.det && !s.err && !touched.has(s.id) && !(s.used > Date.now() - 7 * 864e5)) { const col = colOf(app, s.col); if (!col) continue; const cur = await readLocal(col, s.key); if (cur && (await pack(app, col, s.key, cur)).hash === s.hash) { await dropLocal(col, s.key); await patch(s.id, { gone: 'space' }); } }
    await sput('meta', Date.now(), 'last|' + app); return o;
  }
  async function sync(opt) {
    const app = (opt && opt.app) || me; if (!app || !SPEC[app]) return null; await loadCfg(); if (!cfg.on || !can()) { emit({ state: 'off' }); return null; }
    if (busy) { again = Object.assign(again || {}, opt); return busy; } if (navigator.onLine === false) { emit({ state: 'offline', msg: '' }); return null; }
    busy = (async () => {
      emit({ state: 'sync', msg: L('Mirando tu Drive…', 'Checking your Drive…'), err: '', n: 0, of: 0 }); let r = null;
      const go = async () => { r = await run(app, opt || {}); if (r.more) await run(app, {}); };
      try {
        if (navigator.locks) { let got = false; await navigator.locks.request('sh-cloud-' + app, { ifAvailable: true }, async l => { if (l) { got = true; await go(); } }); if (!got) { emit({ state: 'idle', msg: '' }); return null; } } else await go();
        emit({ state: r.errs.length ? 'error' : 'idle', msg: '', last: Date.now(), err: r.errs.join('\n') });
        if (r.copies.length) bar(L('Había cambios en dos sitios: tienes las dos versiones. La otra se llama «', 'Changed in two places: you have both versions. The other one is «') + r.copies.join('», «') + '»');
        else if (r.got && !(opt && opt.quiet) && !document.querySelector('.shn-bar button.pri')) bar(r.got === 1 ? L('Ha llegado 1 proyecto de Drive', '1 project arrived from Drive') : L('Han llegado ' + r.got + ' proyectos de Drive', r.got + ' projects arrived from Drive'));
        return r;
      } catch (e) { if (e.code === 'login' && Date.now() - askAt > 3e6 && !document.querySelector('.shn-ov')) { askAt = Date.now(); bar(L('Para seguir subiendo a Drive, Google pide que vuelvas a entrar. Mientras, todo se queda guardado aquí.', 'Google needs you to sign in again to keep uploading. Meanwhile, everything stays saved here.'), [[L('Conectar', 'Connect'), async () => { try { if (await connect()) sync({}); } catch (x) { if (x.code !== 'login') alert(x.message || x); } }]]); } if (e.code !== 'login' && e.code !== 'offline') console.error('[nube]', e); emit({ state: e.code === 'login' ? 'login' : e.code === 'offline' ? 'offline' : 'error', msg: '', err: e.code === 'login' || e.code === 'offline' ? '' : e.message || String(e) }); return null; }
      finally { busy = null; tok = null; if (again) { const a = again; again = null; setTimeout(() => sync(a), 300); } }
    })();
    return busy;
  }
  // tras guardar: espera a que se pare de tocar (8 s, 60 s como mucho); al esconder la app, enseguida
  function later(app) { if (app !== me) return; if (!t0) t0 = Date.now(); clearTimeout(tm); tm = setTimeout(() => { t0 = 0; tm = 0; sync({ quiet: true }); }, TEST ? 400 : Math.max(500, Math.min(8000, 60000 - (Date.now() - t0)))); emit(); }

  /* ---------------- exportaciones: una copia de lo que se descarga ---------------- */
  const SKIP = /informe|\.shdatos$|\.log$/i;
  async function keepExport(name, blob) { if (!me || !cfg.on || !cfg.exp || !blob || !blob.size || SKIP.test(name)) return; await sput('out', { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), app: me, name, blob, ts: Date.now() }); later(me); }
  async function sendOut(app) { for (const x of (await sall('out')).filter(q => q.app === app).sort((a, b) => a.ts - b.ts)) { emit({ msg: L('Subiendo ', 'Uploading ') + x.name }); await upload(x.blob, { name: safe(x.name), parents: [await expDir(app)], appProperties: { sh: 'exp', app, dn: devName() } }, null, p => emit({ msg: L('Subiendo ', 'Uploading ') + x.name + ' · ' + Math.round(p * 100) + ' %' })); await sdel('out', x.id); } }
  if (G.HTMLAnchorElement) { const oc = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { try { if (cfg.on && cfg.exp && me && this.hasAttribute('download') && /^blob:/.test(this.href)) { const n = this.getAttribute('download') || 'archivo'; fetch(this.href).then(r => r.blob()).then(b => keepExport(n, b)).catch(() => {}); } } catch (e) {} return oc.apply(this, arguments); }; }

  /* ---------------- interfaz ---------------- */
  const CSS = '.shn-ov{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:100000;display:flex;align-items:flex-end;justify-content:center;font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}@media(min-width:640px){.shn-ov{align-items:center}}' +
    '.shn{box-sizing:border-box;background:#1b1712;color:#f3efe9;width:min(540px,100%);max-height:88vh;max-height:88dvh;overflow:auto;border-radius:16px 16px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));text-align:left}@media(min-width:640px){.shn{border-radius:16px}}.shn *{box-sizing:border-box}' +
    '.shn h3,.shn h4{text-transform:none;letter-spacing:0;font-family:inherit;border:0;padding:0;background:none}.shn h3{margin:0 0 4px;font-size:18px;color:#f3efe9}.shn p{margin:4px 0 10px;font-size:13px;opacity:.85}.shn h4{margin:16px 2px 4px;font-size:13px;opacity:.75;color:#f3efe9}' +
    '.shn-r{display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:10px;background:#2a241d;margin:5px 0;flex-wrap:wrap}.shn-r>div{flex:1 1 150px;min-width:0}.shn-r b{display:block;font-size:14px;overflow-wrap:anywhere}.shn-r small{display:block;opacity:.72;font-size:12px;overflow-wrap:anywhere}' +
    '.shn button{appearance:none;border:0;border-radius:9px;padding:9px 12px;min-height:40px;font:600 13px system-ui,sans-serif;cursor:pointer;background:#3a3229;color:#f3efe9;margin:0;width:auto;box-shadow:none;text-transform:none;letter-spacing:0}.shn button.pri{background:#d65f00;color:#fff}.shn button:disabled{opacity:.45}.shn button:focus-visible,.shn-bar button:focus-visible{outline:2px solid #ffb27a;outline-offset:2px}' +
    '.shn label{display:flex;gap:10px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:#2a241d;margin:5px 0;font-size:14px;cursor:pointer;color:#f3efe9;text-transform:none;letter-spacing:0}.shn label input{margin:3px 0 0;width:18px;height:18px;flex:none;accent-color:#d65f00}.shn label small{display:block;opacity:.72;font-size:12px}' +
    '.shn-f{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px}.shn-st{padding:10px;border-radius:10px;background:#2a241d;margin:8px 0;font-size:13px;overflow-wrap:anywhere;white-space:pre-line}.shn-st.err{background:#4a1d14}' +
    '.shn-bar{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));margin:auto;max-width:520px;z-index:100001;background:#2a241d;color:#f3efe9;border:1px solid #5a4a38;border-radius:12px;padding:10px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45)}.shn-bar span{flex:1 1 180px}.shn-bar button{appearance:none;border:0;border-radius:9px;padding:8px 11px;min-height:38px;font:600 13px system-ui;background:#3a3229;color:#f3efe9;cursor:pointer}.shn-bar button.pri{background:#d65f00;color:#fff}@media print{.shn-ov,.shn-bar{display:none!important}}';
  function css() { if (document.getElementById('shn-css')) return; const s = document.createElement('style'); s.id = 'shn-css'; s.textContent = CSS; document.head.appendChild(s); }
  function el(t, c, x) { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  const btn = (x, f, c) => { const b = el('button', c, x); b.type = 'button'; b.onclick = async () => { b.disabled = true; try { await f(b); } catch (e) { console.error('[nube]', e); alert(e.code === 'login' ? L('Conecta Google Drive para seguir.', 'Connect Google Drive to continue.') : e.message || e); } finally { b.disabled = false; } }; return b; };
  function bar(txt, acts, ms) { css(); document.querySelectorAll('.shn-bar').forEach(x => x.remove()); const b = el('div', 'shn-bar'); b.setAttribute('role', 'status'); b.appendChild(el('span', null, txt)); (acts || []).forEach(([t, f], i) => { const q = el('button', i ? '' : 'pri', t); q.type = 'button'; q.onclick = () => { b.remove(); f(); }; b.appendChild(q); }); const x = el('button', null, acts && acts.length ? L('Ahora no', 'Not now') : L('Vale', 'OK')); x.type = 'button'; x.onclick = () => b.remove(); b.appendChild(x); document.body.appendChild(b); setTimeout(() => b.remove(), ms || (acts && acts.length ? 20000 : 9000)); }
  const askDel = (app, S) => bar(L('Has borrado «', 'You deleted «') + (S.title || '') + L('» de este dispositivo. En Drive sigue guardado.', '» from this device. It is still in Drive.'), [[L('Borrarlo también de Drive', 'Delete it from Drive too'), () => act(async () => { await trash(S.fid); await sdel('st', S.id); }).catch(e => alert(e.message))]]);
  const newer = (app, col, k, t) => bar(L('En otro dispositivo hay una versión más nueva de «', 'Another device has a newer version of «') + t + '»', [[L('Traerla', 'Get it'), async () => { touched.delete(await kid(app, col.c, k)); await patch(await kid(app, col.c, k), { newer: undefined }); await sync({ quiet: true }); bar(L('Ya está aquí. Ábrela otra vez desde tus proyectos.', 'It is here. Open it again from your projects.')); }]]);
  // una acción suelta que necesita Drive (con permiso a mano si hace falta)
  async function act(f, quiet) { if (busy) await busy; tok = await token(false) || (quiet ? null : await token(true)); if (!tok) throw fail('login'); try { return await f(); } finally { tok = null; } }
  async function connect() {
    const t = await token(true); if (!t) return false; tok = t; const a = await (await call('/drive/v3/about?fields=' + encodeURIComponent('user(emailAddress,permissionId),storageQuota(limit,usage)'))).json(), acct = a.user && a.user.permissionId || ''; tok = null;
    if (cfg.acct && acct && cfg.acct !== acct) { for (const x of await sall('st')) await sdel('st', x.id); for (const app in SPEC) await sdel('meta', 'ls|' + app); blobs.clear(); }   // otra cuenta: se empieza de cero, sin borrar nada
    await saveCfg({ on: true, email: a.user && a.user.emailAddress || '', acct, quota: a.storageQuota || null }); try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {} return true;
  }
  async function disconnect() { await saveCfg({ on: false }); try { localStorage.removeItem(TK); } catch (e) {} if (D && D.cloud) await D.cloud.out(); if (AD && AD.out) AD.out(); emit({ state: 'off', msg: '', err: '' }); }
  const mb = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', EN() ? '.' : ',') + ' MB', gb = n => (n / 1073741824).toFixed(1).replace('.', EN() ? '.' : ',') + ' GB';
  const when = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleDateString(EN() ? 'en' : 'es-ES', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString(EN() ? 'en' : 'es-ES', { hour: '2-digit', minute: '2-digit' }); };
  function label() { if (!cfg.on) return L('Guardar en Google Drive…', 'Save to Google Drive…'); return st.state === 'sync' ? L('Google Drive: sincronizando…', 'Google Drive: syncing…') : st.state === 'login' ? L('Google Drive: toca para conectar', 'Google Drive: tap to connect') : st.state === 'error' ? L('Google Drive: hay un aviso', 'Google Drive: check a notice') : st.state === 'offline' ? L('Google Drive: sin conexión', 'Google Drive: offline') : 'Google Drive'; }
  const hint = () => cfg.on ? (st.last ? L('Al día a las ', 'Up to date at ') + new Date(st.last).toTimeString().slice(0, 5) : cfg.email || '') : L('Empieza en el móvil y sigue en el ordenador', 'Start on your phone, continue on your computer');

  function sheet() {
    css(); const ov = el('div', 'shn-ov'), box = el('div', 'shn'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Google Drive'); ov.appendChild(box); document.body.appendChild(ov);
    const close = () => { ov.remove(); subs.delete(paint); document.removeEventListener('keydown', esc); }, esc = e => { if (e.key === 'Escape') close(); }; document.addEventListener('keydown', esc); ov.addEventListener('click', e => { if (e.target === ov) close(); });
    let was = '', ver = 0; const stBox = el('div', 'shn-st'); stBox.setAttribute('role', 'status');
    function paint() { const s = st.state; stBox.className = 'shn-st' + (s === 'error' ? ' err' : ''); stBox.textContent = s === 'sync' ? (st.msg || L('Sincronizando…', 'Syncing…')) + (st.of > 1 ? ' (' + Math.min(st.n + 1, st.of) + L(' de ', ' of ') + st.of + ')' : '') : s === 'login' ? L('Google pide que vuelvas a entrar. Lo que hagas mientras tanto se queda guardado aquí y se subirá después.', 'Google needs you to sign in again. Your work stays saved here and will upload later.') : s === 'offline' ? L('Sin conexión. Se subirá cuando vuelva.', 'Offline. It will upload when you are back.') : s === 'error' ? L('No se ha podido subir todo:\n', 'Not everything uploaded:\n') + st.err : st.last ? L('Todo al día · ', 'Up to date · ') + when(st.last) : L('Conectado', 'Connected'); if (was !== s) { was = s; draw(); } }
    async function draw() {
      const v = ++ver, keep = box.scrollTop, app = me, f = document.createDocumentFragment(); await loadCfg();
      f.appendChild(el('h3', null, 'Google Drive'));
      if (!can()) { f.appendChild(el('p', null, why())); }
      else if (!cfg.on) {
        f.appendChild(el('p', null, L('Tus proyectos se guardan en este dispositivo y también en tu Drive. Así empiezas una canción en el móvil y la sigues en el ordenador. Sirve la misma cuenta para todas las apps de Sampled Head.', 'Your projects are saved on this device and in your Drive, so you can start a song on your phone and continue on your computer. One account for all Sampled Head apps.')));
        f.appendChild(el('p', null, L('Las apps solo pueden ver los archivos que crean ellas, no el resto de tu Drive.', 'The apps can only see the files they create, not the rest of your Drive.')));
        f.appendChild(btn(L('Conectar con Google Drive', 'Connect Google Drive'), async () => { if (await connect()) { emit(); draw(); if (me) sync({ full: true }); else emit({ state: 'idle' }); } }, 'pri'));
        const a = el('a', null, L('Privacidad', 'Privacy')); a.href = SITE + '/SH-apps/privacidad.html'; a.target = '_blank'; a.rel = 'noopener'; a.style.cssText = 'color:inherit;margin-left:14px;font-size:13px'; f.appendChild(a);
      } else {
        const q = cfg.quota; f.appendChild(el('p', null, (cfg.email || '') + (q && q.limit ? ' · ' + gb(+q.usage) + L(' de ', ' of ') + gb(+q.limit) : ''))); if (app) f.appendChild(stBox);
        const top = el('div', 'shn-f'); top.style.justifyContent = 'flex-start';
        if (app) top.appendChild(st.state === 'login' ? btn(L('Conectar', 'Connect'), async () => { if (await connect()) await sync({}); }, 'pri') : btn(L('Sincronizar ahora', 'Sync now'), () => sync({ full: true }), 'pri')); f.appendChild(top);
        if (app) await rows(f, app); else await summary(f);
        f.appendChild(el('h4', null, L('Dónde guardar', 'Where to save')));
        const opt = (m, t, s) => { const l = el('label'), i = el('input'); i.type = 'radio'; i.name = 'shn-m'; i.checked = cfg.mode === m; i.onchange = async () => { await saveCfg({ mode: m }); if (me) sync({}); }; const d = el('span', null, t); d.appendChild(el('small', null, s)); l.appendChild(i); l.appendChild(d); f.appendChild(l); };
        opt('both', L('En este dispositivo y en Drive', 'On this device and in Drive'), L('Lo tienes todo siempre a mano, también sin conexión.', 'Always at hand, even offline.'));
        opt('cloud', L('Sobre todo en Drive', 'Mostly in Drive'), L('Lo que no abras en 7 días se quita de aquí para ahorrar espacio y queda en Drive.', 'What you do not open for 7 days is removed from here to save space and stays in Drive.'));
        const l = el('label'), i = el('input'); i.type = 'checkbox'; i.checked = !!cfg.exp; i.onchange = () => saveCfg({ exp: i.checked }); const d = el('span', null, L('Subir también lo que exporte', 'Also upload what I export')); d.appendChild(el('small', null, L('WAV, proyectos de Live, Move, MPC… van a «Exportaciones».', 'WAV, Live, Move and MPC projects go to “Exports”.'))); l.appendChild(i); l.appendChild(d); f.appendChild(l);
        const g = el('div', 'shn-f'); g.appendChild(btn(L('Abrir en Drive', 'Open in Drive'), async () => { const id = await act(root); const u = 'https://drive.google.com/drive/folders/' + id; if (G.SHSuite && G.SHSuite.openUrl) G.SHSuite.openUrl(u); else G.open(u, '_blank', 'noopener'); })); g.appendChild(btn(L('Desconectar', 'Disconnect'), async () => { if (confirm(L('¿Dejar de usar Google Drive en todas las apps de este dispositivo? No se borra nada, ni aquí ni en Drive.', 'Stop using Google Drive in all apps on this device? Nothing is deleted.'))) { await disconnect(); draw(); } })); f.appendChild(g);
      }
      const c = el('div', 'shn-f'), x = el('button', null, L('Cerrar', 'Close')); x.type = 'button'; x.onclick = close; c.appendChild(x); f.appendChild(c);
      if (v !== ver) return; box.replaceChildren(f); box.scrollTop = keep;
    }
    async function rows(f, app) {
      const S = (await sall('st')).filter(x => x.app === app && x.fid || (x.app === app && x.local)), seen = new Map(S.map(x => [x.id, x])), L1 = [];
      for (const col of SPEC[app].cols) for (const k of await keysOf(col)) { const id = await kid(app, col.c, k); if (!seen.has(id)) L1.push({ id, col: col.c, key: k, title: null, fresh: true }); }
      for (const x of L1) { const col = colOf(app, x.col), v = await readLocal(col, x.key); x.title = v ? col.title(x.key, v.main) : String(x.key); x.kind = kindOf(col, x.key); }
      const A = [...S, ...L1].sort((a, b) => String(a.title).localeCompare(String(b.title), 'es', { numeric: true })); if (!SPEC[app].cols.length) { f.appendChild(el('p', null, SPEC[app].ls.length ? L('De esta app se sincronizan tus presets y listas.', 'This app syncs your presets and lists.') : L('Esta app no guarda proyectos. Con Drive se suben sus exportaciones.', 'This app has no projects. Its exports go to Drive.'))); return; }
      if (!A.length) { f.appendChild(el('p', null, L('Todavía no hay proyectos guardados. Al guardar uno, se sube solo.', 'No saved projects yet. They upload by themselves when you save.'))); return; }
      f.appendChild(el('h4', null, L('Tus proyectos', 'Your projects')));
      for (const x of A) {
        const r = el('div', 'shn-r'), d = el('div'), col = colOf(app, x.col); if (!col) continue; d.appendChild(el('b', null, x.title || '')); const only = x.gone ? L('Solo en Drive', 'Only in Drive') : x.local || x.det ? L('Solo en este dispositivo', 'Only on this device') : x.newer ? L('Hay una versión más nueva en Drive', 'Newer version in Drive') : x.fresh || x.dirty ? L('Pendiente de subir', 'Waiting to upload') : L('Aquí y en Drive', 'Here and in Drive');
        d.appendChild(el('small', null, (x.err ? '⚠ ' + x.err + ' · ' : '') + [x.kind, only, x.mt && when(x.mt) + (x.from ? ' (' + x.from + ')' : '')].filter(Boolean).join(' · '))); r.appendChild(d);
        const add = (t, g, c) => r.appendChild(btn(t, async () => { await g(); await draw(); }, c));
        if (x.gone) { add(L('Traer', 'Get'), () => act(async () => { const R = (await list(prop('sh', 'item') + ' and ' + prop('app', app) + ' and ' + prop('kh', x.id.split('|')[2])))[0]; if (!R) { await sdel('st', x.id); throw new Error(L('Ya no está en Drive', 'It is no longer in Drive')); } await step(app, col, undefined, R, x, x.id, { force: true, got: 0, sent: 0, copies: [] }); await patch(x.id, { used: Date.now() }); emit({ msg: '' }); }), 'pri'); add(L('Borrar', 'Delete'), async () => { if (confirm(L('¿Borrar «', 'Delete «') + x.title + L('» de Drive? Irá a su papelera.', '» from Drive? It goes to its trash.'))) await act(async () => { await trash(x.fid); await sdel('st', x.id); }); }); }
        else if (x.newer) add(L('Traer la nueva', 'Get the new one'), async () => { touched.delete(x.id); await patch(x.id, { newer: undefined }); await sync({ quiet: true }); }, 'pri');
        else if (x.local || x.det) add(L('Subir', 'Upload'), async () => { await patch(x.id, { app, col: x.col, key: x.key, local: undefined, det: undefined, fid: undefined, hash: undefined, dirty: 1 }); await sync({}); }, 'pri');
        else { if (x.fid && !x.dirty) add(L('Dejar solo en Drive', 'Keep only in Drive'), async () => { if (!confirm(L('¿Quitar «', 'Remove «') + x.title + L('» de este dispositivo? Queda en Drive y puedes traerlo cuando quieras.', '» from this device? It stays in Drive.'))) return; await act(async () => { const cur = await readLocal(col, x.key), P = cur && await pack(app, col, x.key, cur), R = await (await call('/drive/v3/files/' + x.fid + '?fields=' + encodeURIComponent('trashed,' + F))).json(); if (!cur || R.trashed || R.appProperties.hash !== P.hash) throw new Error(L('Sincroniza antes: la copia de Drive no es igual que la de aquí.', 'Sync first: the Drive copy is different.')); await dropLocal(col, x.key); await patch(x.id, { gone: 'space' }); }); }); if (!x.fid) add(L('No subir', 'Do not upload'), () => patch(x.id, { app, col: x.col, key: x.key, title: x.title, kind: x.kind, local: 1, dirty: undefined })); }
        f.appendChild(r);
      }
    }
    async function summary(f) { try { const its = await act(() => list('(' + prop('sh', 'item') + ' or ' + prop('sh', 'exp') + ')'), true), n = {}; its.forEach(x => { const a = x.appProperties.app, o = n[a] || (n[a] = { i: 0, e: 0 }); if (x.appProperties.sh === 'item') o.i++; else o.e++; }); f.appendChild(el('h4', null, L('En tu Drive', 'In your Drive'))); if (!its.length) f.appendChild(el('p', null, L('Todavía no hay nada. Abre cualquier app y guarda un proyecto.', 'Nothing yet. Open any app and save a project.'))); for (const a in SPEC) if (n[a]) { const r = el('div', 'shn-r'), d = el('div'); d.appendChild(el('b', null, SPEC[a].name)); d.appendChild(el('small', null, [n[a].i && n[a].i + (n[a].i === 1 ? L(' proyecto', ' project') : L(' proyectos', ' projects')), n[a].e && n[a].e + (n[a].e === 1 ? L(' exportación', ' export') : L(' exportaciones', ' exports'))].filter(Boolean).join(' · '))); r.appendChild(d); f.appendChild(r); } } catch (e) { f.appendChild(el('p', null, e.code === 'login' ? L('Google pide que vuelvas a entrar.', 'Google needs you to sign in again.') : e.message)); f.appendChild(btn(L('Conectar', 'Connect'), async () => { if (await connect()) draw(); }, 'pri')); } }
    subs.add(paint); was = st.state; paint(); draw(); return { close };
  }

  /* ---------------- arranque: lo llama el menú común (sh-core) o cada app que no lo lleva ---------------- */
  async function start(app) {
    if (me || !SPEC[app]) return; me = app; await loadCfg(); if (!cfg.on || !can()) return emit(); try { st.last = (await sget('meta', 'last|' + app)) || 0; } catch (e) {} emit({ state: 'idle' });
    setTimeout(() => sync({ full: Date.now() - st.last > 7 * 864e5 }), TEST ? 300 : 4000); let seen = Date.now();
    addEventListener('online', () => sync({ quiet: true }));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (tm) { clearTimeout(tm); tm = 0; t0 = 0; sync({ quiet: true }); } } else if (Date.now() - seen > 120000) { seen = Date.now(); sync({}); } });
  }
  G.SH = Object.assign(G.SH || {}, { cloud: { version: VERSION, start, sync, sheet, connect, disconnect, label, hint, can, keepExport, get state() { return st; }, get cfg() { return cfg; }, on: f => { subs.add(f); return () => subs.delete(f); }, _t: { merge3, sall, sget, touched, SPEC, pack, readLocal, kid } } });
})(typeof window !== 'undefined' ? window : self);
