/* sh-pads.js — SHNat: sonido nativo de baja latencia en la app de Android para todas las apps de Sampled Head (v1.2.0, 02-01-2027).
 * Se edita SOLO en SH-apps/sh-core; `node sh-core/sync.js` lo mete en el index.html de cada app, dentro del bloque «sh-audio».
 * En el Redmi del usuario el audio web del WebView se corta con cualquier ajuste (15–24 cortes por minuto); la salida nativa «SHPads»
 * del programa de Android (27.01.4 o posterior; PadEngine.java) no se corta. Pop!Pads la usa desde la 27.01.4 con su propio código;
 * este módulo es lo mismo para las demás apps:
 *   SHNat.setup({ctx, id, live})  → abre la salida nativa en segundo plano (solo en la app de Android). live() = muestras que conviene
 *                                    tener ya pasadas (se pasan en ratos libres y se sueltan las que ya no estén).
 *   SHNat.on                       → true si suena por ahí.
 *   SHNat.play(buf, cuando, {gain, rate, start, len, pan|gl/gr, loop, attack, mono})
 *                                  → número de voz, o 0 si no se puede (la app suena entonces por la web, como siempre).
 *                                    «cuando» es la hora del AudioContext (0 = ahora): se convierte para que se oiga a la misma hora.
 *   SHNat.stop(voz, cuando)        → la para con un fundido de 25 ms.
 *   1.2.0: {cut, q} = paso bajo del pad (Hz, Q en dB como el BiquadFilter de la web), con el programa 27.01.9 (play3).
 *          La ganancia se divide entre 1,5: el limitador final de la salida nativa (el de Pop!Pads, 1,5·x − 0,5·x³) sube 1,5 veces
 *          los sonidos flojos, y estas apps no lo llevan en la web (hasta 1.1.0, lo nativo sonaba 3,5 dB más fuerte).
 *   SHNat.note(motivo)             → apunta un golpe que fue por la web y por qué (1.1.0: el informe cuenta nativo/web).
 *   SHNat.line()                   → línea para el informe.  SHNat.row() → ajuste «Sonido de la app de Android» para ⚙️.
 * Diseño del motor: Arc (github.com/n-drobyshevski/Arc, licencia MIT). Cada app decide qué voces van por aquí: las que no pasan por
 * efectos en directo (filtros que se mueven, ecos, reverb…), porque esos siguen en la web. */
(function (G) {
  'use strict';
  if (G.SHNat) return;
  const N = (() => { try { return G.SHPads && typeof G.SHPads.open === 'function' ? G.SHPads : null; } catch (e) { return null; } })();
  let ctx = null, on = false, off = 0, lat = 0, info = null, last = 0, infoT = 0, tried = false, KEY = 'sh.nat', mode = 'auto', why = '', live = null, sw = 0;
  const SL = new Map(), Q = []; let slotN = 1, busy = false;
  const CNT = { nat: 0, web: 0, why: {} };
  function note(r) { if (!on) return; CNT.web++; r = r || 'otro'; CNT.why[r] = (CNT.why[r] || 0) + 1; }
  const idle = G.requestIdleCallback ? f => G.requestIdleCallback(f, { timeout: 150 }) : f => setTimeout(f, 16);
  const step = m => { try { console.info('[paso] ' + m); } catch (e) {} };
  function webLat() {
    try { const o = ctx.getOutputTimestamp && ctx.getOutputTimestamp(); if (o && o.contextTime > 0) { const d = ctx.currentTime - o.contextTime; if (d >= 0 && d < .6) return d + (ctx.baseLatency || 0); } } catch (e) {}
    return Math.min(.3, (ctx.outputLatency || 0) + (ctx.baseLatency || 0));
  }
  function setup(o) {
    o = o || {}; if (o.id) KEY = 'sh.nat.' + o.id; ctx = o.ctx || ctx; live = o.live || live;
    try { mode = localStorage.getItem(KEY) || 'auto'; } catch (e) {}
    if (!N) { why = 'no (web o programa de Android anterior a 27.01.4)'; return; }
    if (mode === 'web') { why = 'apagado en ajustes'; return; }
    if (!ctx || tried) return; tried = true;
    try { N.open(); } catch (e) { why = 'error al abrir'; return; }
    const t0 = performance.now();
    const poll = () => {
      let j; try { j = JSON.parse(N.info() || '{}'); } catch (e) { j = {}; }
      const el = performance.now() - t0;
      if (!j.rate) { if (el < 6000) return setTimeout(poll, 120); why = 'no se pudo abrir (' + (j.tries || 'sin salida') + ')'; step('Audio nativo: ' + why); return; }
      if (!j.fast && !(j.lat > 0) && el < 7000) return setTimeout(poll, 150);   // salida normal: esperar a saber su retraso
      const wl = webLat(), ok = j.fast || (j.lat > 0 && j.lat <= Math.max(.12, wl + .03));
      if (!ok) { try { N.close(); } catch (e) {} why = 'salida normal con ' + Math.round(j.lat * 1000) + ' ms (la web da ' + Math.round(wl * 1000) + ')'; step('Audio nativo: ' + why + '; sigo con la web'); return; }
      on = true; info = j; if (j.lat > 0) lat = j.lat; sync(true);
      step('Audio nativo: ' + (j.fast ? 'salida rápida' : 'salida normal') + ', ' + j.rate + ' Hz, ráfaga ' + j.burst + ', margen ' + j.buffer + ' frames' + (j.lat > 0 ? ', ' + Math.round(j.lat * 1000) + ' ms' : '') + ' (' + j.tries + ')');
      sw = setInterval(sweep, 1500); sweep();
      document.addEventListener('visibilitychange', () => { if (!on) return; try { if (document.hidden) N.pause(); else { N.resume(); sync(true); } } catch (e) {} });
      if (typeof o.onReady === 'function') try { o.onReady(j); } catch (e) { console.warn(e); }
    };
    setTimeout(poll, 120);
  }
  function sync(force) {
    if (!on) return; const o = N.clock() - performance.now() / 1000;
    if (force || Math.abs(o - off) > .03) off = o; else off += (o - off) * .1;
    const n = performance.now();
    if (force || n - infoT > 500) { infoT = n; try { info = JSON.parse(N.info()); if (info.lat > 0) lat = info.lat; if (info.dead) { on = false; step('Audio nativo parado: vuelvo al audio web'); } } catch (e) {} }
  }
  function now() { const p = performance.now(); if (p - last > 20) { last = p; sync(); } return p / 1000 + off; }
  /* hora del AudioContext → hora del reloj nativo, para que se oiga a la vez que se oiría por la web */
  function fromCtx(a) {
    if (!(a > 0) || !ctx) return 0;
    let wall = null;
    try { const o = ctx.getOutputTimestamp && ctx.getOutputTimestamp(); if (o && o.performanceTime > 0 && o.contextTime > 0) wall = o.performanceTime / 1000 + (a - o.contextTime); } catch (e) {}
    if (wall == null) wall = performance.now() / 1000 + (a - ctx.currentTime) + webLat();
    const n = now(), t = wall + off - lat;
    return t <= n ? 0 : t;
  }
  function slot(b) { if (!b) return -1; const e = SL.get(b); if (e) return e.ok ? e.s : -1; queue(b); return -1; }
  function queue(b) { if (!on || !b || SL.has(b)) return; const e = { s: slotN++, ok: false }; SL.set(b, e); Q.push({ b, e, ch: 0, off: 0, go: false }); pump(); }
  function pump() { if (busy || !Q.length) return; busy = true; idle(work); }
  function b64(f) { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ''; for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode.apply(null, u.subarray(k, k + 0x8000)); return btoa(s); }
  function work() {
    const t0 = performance.now();
    try {
      while (Q.length && performance.now() - t0 < 6) {
        const j = Q[0], b = j.b, nc = Math.min(2, b.numberOfChannels);
        if (SL.get(b) !== j.e) { Q.shift(); continue; }
        if (!j.go) { N.begin(j.e.s, nc, b.length, b.sampleRate); j.go = true; }
        const L = 16384, d = b.getChannelData(j.ch); N.chunk(j.e.s, j.ch, j.off, b64(d.subarray(j.off, j.off + L))); j.off += L;
        if (j.off >= b.length) { j.ch++; j.off = 0; }
        if (j.ch >= nc) { Q.shift(); j.e.ok = N.done(j.e.s); }
      }
    } catch (e) { console.warn('[nativo] muestra: ' + e); Q.shift(); }
    busy = false; if (Q.length) pump();
  }
  function sweep() {
    if (!on || !live) return; let L; try { L = new Set([...live()].filter(Boolean)); } catch (e) { return; }
    for (const [b, e] of SL) if (!L.has(b)) { if (e.ok) try { N.drop(e.s); } catch (x) {} SL.delete(b); }
    for (const b of L) if (!SL.has(b)) queue(b);
  }
  /* o: gain, rate (1), start (s), len (s; por defecto hasta el final), pan (-1…1, como un StereoPanner) o gl/gr, loop, attack (s), mono (grupo) */
  function play(b, when, o) {
    if (!on || !b) return 0; o = o || {}; const s = slot(b); if (s < 0) { note('muestra aún sin pasar'); return 0; }
    const rate = o.rate > 0 ? o.rate : 1, start = Math.max(0, o.start || 0), len = o.len > 0 ? o.len : Math.max(.005, (b.duration - start) / rate);
    let gl = o.gl, gr = o.gr; if (gl == null) { if (o.pan != null) { const x = (Math.max(-1, Math.min(1, o.pan)) + 1) * Math.PI / 4; gl = Math.cos(x); gr = Math.sin(x); if (b.numberOfChannels > 1) { gl = gr = 1; } } else gl = gr = 1; }
    const g = (o.gain == null ? 1 : o.gain) / 1.5; if (!(g > 0)) return -1;   // -1: no hace falta sonar (volumen a 0). /1,5: ver arriba
    const w = when > 0 ? fromCtx(when) : 0;
    let id = 0;
    try {
      if (o.cut > 0 && N.play3) id = N.play3(s, w, g, rate, start, o.loop ? 1e5 : len, o.mono | 0, gl, gr, !!o.loop, o.attack || 0, o.cut, o.q || 0) || 0;
      else if (o.cut > 0) { note('filtro (programa de Android anterior a 27.01.9)'); return 0; }
      else if (N.play2) id = N.play2(s, w, g, rate, start, o.loop ? 1e5 : len, o.mono | 0, gl, gr, !!o.loop, o.attack || 0) || 0;
      else if (o.loop || gl !== gr || o.attack) { note('programa de Android antiguo'); return 0; }   // programa 27.01.4/5: sin bucle, panorama ni ataque
      else id = N.play(s, w, g * gl, rate, start, len, o.mono | 0) || 0;
    } catch (e) { id = 0; }
    if (id) CNT.nat++; else note('el motor no aceptó el golpe');
    return id;
  }
  function stop(id, when) { if (on && id > 0) try { N.stop(id, when > 0 ? fromCtx(when) : 0); } catch (e) {} }
  function stopAll() { if (on) try { N.stopAll(); } catch (e) {} }
  function counts() { const w = Object.entries(CNT.why).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join(', '); return 'golpes: nativo ' + CNT.nat + ', web ' + CNT.web + (w ? ' (' + w + ')' : ''); }
  function line() { try { return on ? 'Audio nativo: ' + N.info() + ' · ' + counts() : 'Audio nativo: ' + (why || 'sin usar'); } catch (e) { return 'Audio nativo: ?'; } }
  function row() {
    if (!N) return null;
    const d = document.createElement('label'); d.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0;min-height:44px';
    d.innerHTML = '<span>🔊 Sonido de la app de Android</span>';
    const s = document.createElement('select'); s.style.cssText = 'min-height:40px;font-size:15px';
    s.innerHTML = '<option value="auto">Automático (nativo si va mejor)</option><option value="web">Solo el audio web</option>'; s.value = mode;
    s.onchange = () => { try { localStorage.setItem(KEY, s.value); } catch (e) {} mode = s.value; if (mode === 'web') { stopAll(); on = false; } else if (!on) { tried = false; setup({}); } };
    d.appendChild(s); return d;
  }
  G.SHNat = { version: '1.2.0', setup, play, stop, stopAll, now, fromCtx, line, row, note, counts, get on() { return on; }, get lat() { return lat; }, webLat: () => ctx ? webLat() : 0, get native() { return !!N; } };
})(window);
