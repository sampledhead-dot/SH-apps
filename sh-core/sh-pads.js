/* sh-pads.js — SHNat: sonido nativo de baja latencia en la app de Android para todas las apps de Sampled Head (v1.3.0, 02-01-2027).
 * Se edita SOLO en SH-apps/sh-core; `node sh-core/sync.js` lo mete en el index.html de cada app, dentro del bloque «sh-audio».
 * En el Redmi del usuario el audio web del WebView se corta con cualquier ajuste (15–24 cortes por minuto); la salida nativa «SHPads»
 * del programa de Android (27.01.4 o posterior; PadEngine.java) no se corta. Pop!Pads la usa desde la 27.01.4 con su propio código;
 * este módulo es lo mismo para las demás apps:
 *   SHNat.setup({ctx, id, live, keep, onReady})  → abre la salida nativa en segundo plano (solo en la app de Android). live() = muestras
 *                                    que conviene tener ya pasadas (se pasan en ratos libres y se sueltan las que ya no estén). keep: quedarse
 *                                    la salida aunque tarde más que la web (1.3.0, para el puente). onReady(info) cuando ya suena.
 *   SHNat.on                       → true si suena por ahí.
 *   SHNat.play(buf, cuando, {gain, rate, start, len, pan|gl/gr, loop, attack, mono})
 *                                  → número de voz, o 0 si no se puede (la app suena entonces por la web, como siempre).
 *                                    «cuando» es la hora del AudioContext (0 = ahora): se convierte para que se oiga a la misma hora.
 *   SHNat.stop(voz, cuando)        → la para con un fundido de 25 ms.
 *   1.2.0: {cut, q} = paso bajo del pad (Hz, Q en dB como el BiquadFilter de la web), con el programa 27.01.9 (play3).
 *          La ganancia se divide entre 1,5: el limitador final de la salida nativa (el de Pop!Pads, 1,5·x − 0,5·x³) sube 1,5 veces
 *          los sonidos flojos, y estas apps no lo llevan en la web (hasta 1.1.0, lo nativo sonaba 3,5 dB más fuerte).
 *   SHNat.note(motivo)             → apunta un golpe que fue por la web y por qué (1.1.0: el informe cuenta nativo/web).
 *   1.3.0 (programa 27.01.10):
 *   · App única: el sonido nativo rápido pasa a la app que está delante. Cuando cambia de salida («gen» en info()), se vuelven a pasar
 *     las muestras solas; el reloj y los números de voz siguen valiendo.
 *   · SHNat.bridge(nodo, {ms, mute}) → «puente»: TODO lo que sale de ese nodo (p. ej. el máster de DarkHead, con su cadena de pista y
 *     su masterización) suena por la salida nativa, que no se corta. Un AudioWorklet copia el audio por trozos de 1024 frames y la app
 *     de Android lo mezcla con un margen (ms, 100 por defecto, crece 20 ms con cada corte). mute(true) se llama cuando lo nativo ya
 *     suena: la app calla entonces su salida directa a ctx.destination (y mute(false) al parar o si se pierde). Devuelve una promesa de
 *     {stop(), info(), heard(), on} o null (web, programa anterior a 27.01.10 o sin AudioWorklet). Con el puente puesto, fromCtx()
 *     coloca los golpes directos a la vez que el audio del puente, y heard() da la hora del AudioContext que se oye (para el cursor).
 *     Retraso: el del margen + el de la salida nativa (en el Redmi, ~100 + 67 ms): para la canción, no para tocar pads en directo.
 *   SHNat.line()                   → línea para el informe.  SHNat.row() → ajuste «Sonido de la app de Android» para ⚙️.
 * Diseño del motor: Arc (github.com/n-drobyshevski/Arc, licencia MIT). Cada app decide qué voces van por aquí: las que no pasan por
 * efectos en directo (filtros que se mueven, ecos, reverb…), porque esos siguen en la web. */
(function (G) {
  'use strict';
  if (G.SHNat) return;
  const N = (() => { try { return G.SHPads && typeof G.SHPads.open === 'function' ? G.SHPads : null; } catch (e) { return null; } })();
  let ctx = null, on = false, off = 0, lat = 0, info = null, last = 0, infoT = 0, tried = false, KEY = 'sh.nat', mode = 'auto', why = '', live = null, sw = 0;
  const SL = new Map(), Q = []; let slotN = 1, busy = false, gen0 = -1, forceT = 0, BR = null;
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
      const wl = webLat(), ok = j.fast || !!o.keep || (j.lat > 0 && j.lat <= Math.max(.12, wl + .03));   // keep (1.3.0): quedársela aunque tarde más (para el puente)
      if (!ok) { try { N.close(); } catch (e) {} why = 'salida normal con ' + Math.round(j.lat * 1000) + ' ms (la web da ' + Math.round(wl * 1000) + ')'; step('Audio nativo: ' + why + '; sigo con la web'); return; }
      on = true; info = j; if (j.lat > 0) lat = j.lat; sync(true);
      step('Audio nativo: ' + (j.fast ? 'salida rápida' : 'salida normal') + ', ' + j.rate + ' Hz, ráfaga ' + j.burst + ', margen ' + j.buffer + ' frames' + (j.lat > 0 ? ', ' + Math.round(j.lat * 1000) + ' ms' : '') + ' (' + j.tries + ')');
      sw = setInterval(sweep, 1500); sweep();
      document.addEventListener('visibilitychange', () => { if (!on) return; try { if (document.hidden) N.pause(); else { N.resume(); sync(true); } } catch (e) {} });
      G.addEventListener('sh-bandeja', () => { if (on) setTimeout(() => { try { sync(true); } catch (e) {} }, 600); });   // 1.3.0: app única, al ponerse delante
      if (typeof o.onReady === 'function') try { o.onReady(j); } catch (e) { console.warn(e); }
    };
    setTimeout(poll, 120);
  }
  function sync(force) {
    if (!on) return; const o = N.clock() - performance.now() / 1000;
    if (force || Math.abs(o - off) > .03) off = o; else off += (o - off) * .1;
    const n = performance.now();
    if (force || n - infoT > 500) { infoT = n; try { info = JSON.parse(N.info()); if (info.lat > 0) lat = info.lat; if (info.dead) { on = false; step('Audio nativo parado: vuelvo al audio web'); if (BR) BR.lose('salida parada'); } regen(); } catch (e) {} }
  }
  /* 1.3.0: la app de Android cambió esta app de salida (app única: AAudio pasa a la de delante). Las muestras no están en la nueva. */
  function regen() {
    const g = info && info.gen != null ? info.gen | 0 : 0;
    if (gen0 < 0) { gen0 = g; return; }
    if (g === gen0) return;
    gen0 = g; SL.clear(); Q.length = 0; step('Audio nativo: cambio de salida (' + (info.aaudio ? 'AAudio ' + (info.mode || '') : 'AudioTrack') + '); vuelvo a pasar las muestras');
    sweep();
  }
  function now() { const p = performance.now(); if (p - last > 20) { last = p; sync(); } return p / 1000 + off; }
  /* hora del AudioContext → hora del reloj nativo, para que se oiga a la vez que se oiría por la web */
  function fromCtx(a) {
    if (!(a > 0) || !ctx) return 0;
    if (BR && BR.st.muted) { const j = BR.sinfo(); if (j.sctx >= 0) { const t = j.sclk + (a - j.sctx); return t <= now() ? 0 : t; } }   // 1.3.0: a la vez que el puente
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
    if (id) CNT.nat++; else { note('el motor no aceptó el golpe'); const p = performance.now(); if (p - forceT > 300) { forceT = p; sync(true); } }
    return id;
  }
  /* 1.3.0 — puente (ver la cabecera) */
  async function bridge(node, o) {
    o = o || {};
    if (BR) return BR.api;
    if (!on || !N || typeof N.sopen !== 'function' || !ctx || !ctx.audioWorklet || !node) return null;
    const n = Math.max(256, Math.min(4096, o.chunk | 0 || 1024));
    const code = "registerProcessor('sh-tap',class extends AudioWorkletProcessor{constructor(){super();this.n=" + n + ";this.b=new Float32Array(this.n*2);this.k=0;this.t=0;this.nx=0;this.on=true;this.port.onmessage=e=>{if(e.data==='stop')this.on=false}}" +
      "process(inp){if(!this.on)return false;const i=inp[0],L=i&&i[0],R=i&&(i[1]||i[0]),m=L?L.length:128;" +
      "if(this.k>0&&Math.abs(currentTime-this.nx)>1e-7)this.k=0;this.nx=currentTime+m/sampleRate;" +   // un salto en la hora: el trozo empieza de nuevo (cada trozo, seguido)
      "for(let j=0;j<m;j++){if(this.k===0)this.t=currentTime+j/sampleRate;this.b[2*this.k]=L?L[j]:0;this.b[2*this.k+1]=R?R[j]:0;" +
      "if(++this.k===this.n){this.port.postMessage({t:this.t,b:this.b},[this.b.buffer]);this.b=new Float32Array(this.n*2);this.k=0}}return true}})";
    let tap;
    try {
      if (!G.__shTap) { const u = URL.createObjectURL(new Blob([code], { type: 'application/javascript' })); G.__shTap = ctx.audioWorklet.addModule(u); }
      await G.__shTap;
      tap = new AudioWorkletNode(ctx, 'sh-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
    } catch (e) { step('Puente nativo: sin AudioWorklet (' + e + ')'); return null; }
    if (BR) { try { tap.port.postMessage('stop'); } catch (e) {} return BR.api; }
    let okOpen = false; try { okOpen = N.sopen(ctx.sampleRate, o.ms > 0 ? o.ms : 100); } catch (e) {}
    if (!okOpen) { step('Puente nativo: la salida no lo abrió'); return null; }
    const st = { muted: false, fed: 0, lost: 0, info: null, infoT: 0, ok: true };
    function sinfo() { const p = performance.now(); if (!st.info || p - st.infoT > 250) { st.infoT = p; try { st.info = JSON.parse(N.sinfo()); } catch (e) {} } return st.info || {}; }
    function mute(v) { if (st.muted === v) return; st.muted = v; try { if (typeof o.mute === 'function') o.mute(v); } catch (e) { console.warn(e); } }
    function stop() {
      if (!st.ok) return; st.ok = false;
      try { tap.port.postMessage('stop'); } catch (e) {} try { node.disconnect(tap); } catch (e) {} try { tap.disconnect(); } catch (e) {}
      mute(false); try { N.sclose(); } catch (e) {} BR = null;
    }
    function lose(w) { if (!st.ok) return; step('Puente nativo: ' + w + '; vuelvo al audio web'); stop(); }
    tap.port.onmessage = e => {
      if (!st.ok) return; const d = e.data; let r = -2;
      try { r = N.sfeed(b64(d.b), d.b.length >> 1, d.t); } catch (x) {}
      if (r === -2) return lose('el puente se cerró');
      if (r < 0) st.lost++; else st.fed++;
      if (!st.muted) { const j = sinfo(); if (j.primed) { mute(true); step('Puente nativo: sonando (margen ' + Math.round((j.target || 0) / ctx.sampleRate * 1000) + ' ms)'); } }
    };
    node.connect(tap); tap.connect(ctx.destination);   // su salida es silencio: así el navegador la hace funcionar
    /* hora del AudioContext que se oye ahora mismo (para el cursor de reproducción) */
    function heard() { const j = sinfo(); if (!st.muted || !(j.sctx >= 0)) return ctx.currentTime - webLat(); return j.sctx + (now() - lat - j.sclk); }
    BR = { st, sinfo, lose, api: { stop, heard, info: () => Object.assign({ fed: st.fed, lost: st.lost, muted: st.muted }, sinfo()), get on() { return st.ok; } } };
    step('Puente nativo: abierto (margen ' + (o.ms > 0 ? o.ms : 100) + ' ms)');
    return BR.api;
  }
  function stop(id, when) { if (on && id > 0) try { N.stop(id, when > 0 ? fromCtx(when) : 0); } catch (e) {} }
  function stopAll() { if (on) try { N.stopAll(); } catch (e) {} }
  function counts() { const w = Object.entries(CNT.why).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join(', '); return 'golpes: nativo ' + CNT.nat + ', web ' + CNT.web + (w ? ' (' + w + ')' : ''); }
  function line() { try { return on ? 'Audio nativo: ' + N.info() + ' · ' + counts() + (BR ? ' · puente: ' + JSON.stringify(BR.api.info()) : '') : 'Audio nativo: ' + (why || 'sin usar'); } catch (e) { return 'Audio nativo: ?'; } }
  function row() {
    if (!N) return null;
    const d = document.createElement('label'); d.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0;min-height:44px';
    d.innerHTML = '<span>🔊 Sonido de la app de Android</span>';
    const s = document.createElement('select'); s.style.cssText = 'min-height:40px;font-size:15px';
    s.innerHTML = '<option value="auto">Automático (nativo si va mejor)</option><option value="web">Solo el audio web</option>'; s.value = mode;
    s.onchange = () => { try { localStorage.setItem(KEY, s.value); } catch (e) {} mode = s.value; if (mode === 'web') { stopAll(); on = false; } else if (!on) { tried = false; setup({}); } };
    d.appendChild(s); return d;
  }
  G.SHNat = { version: '1.3.0', setup, play, stop, stopAll, now, fromCtx, line, row, note, counts, bridge, get bridged() { return !!(BR && BR.st.muted); }, get on() { return on; }, get lat() { return lat; }, webLat: () => ctx ? webLat() : 0, get native() { return !!N; } };
})(window);
