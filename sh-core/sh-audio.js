/* sh-audio.js — abrir el audio sin cortes en el móvil, igual en todas las apps de Sampled Head (v1.1.0, 01-01-2027).
 * Se edita SOLO en SH-apps/sh-core; `node sh-core/sync.js` lo mete en el index.html de cada app, entre las marcas «sh-audio».
 * La web calcula el sonido de 128 en 128 muestras y el móvil no siempre llega a tiempo. Aquí se piden bloques más grandes (Chrome 152 o
 * posterior; los demás lo ignoran), se cuentan los cortes de verdad y, si los hay, la próxima vez se abre con más margen. En el ordenador no cambia nada.
 * 1.1.0: opciones para las apps que se tocan con los dedos (Pop!Pads). Sin ellas, todo sigue igual que en la 1.0.0:
 *   id     → el ajuste se guarda aparte («sh.audio.<id>»). En la web todas las apps comparten dominio y la misma clave: los cortes de
 *            una app pesada (DarkHead) hacían que las demás abrieran con más margen (hasta 200 ms).
 *   levels → escalera propia de [latencia pedida, muestras por bloque], de menos a más margen (solo en el móvil).
 *   base   → escalón por el que se empieza (por defecto 0 si live, si no 1).
 *   relax  → tras 90 s sonando sin un solo corte, la próxima vez se abre un escalón más abajo (menos retraso). */
(function (G) {
  'use strict';
  if (G.SHAudio) return;
  const UA = navigator.userAgent, MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(UA) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(UA));
  // de menos a más margen: latencia pedida (s) y muestras por bloque
  const LV0 = [['interactive', 512], [0.06, 512], [0.12, 1024], [0.2, 1024]];
  let LV = LV0, KEY = 'sh.audio', RELAX = false, ctx = null, lv = 0, base = 0, max = 1024, t0 = 0, last = 0, n = 0, ms = 0, seen = [], up = 0, down = 0, clean = 0, lastLook = 0, ck = null;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }, keep = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* sin almacenamiento: se queda el ajuste de serie */ } };
  /* o: {live: true} si se toca con los dedos (pads, teclado, micro): menos margen de salida · latencyHint: el del ordenador · sampleRate · block: bloque más grande que admite la app
   *    id, levels, base, relax: ver arriba (1.1.0) */
  function create(o) {
    o = o || {}; const AC = G.AudioContext || G.webkitAudioContext; if (!AC) throw new Error('Este navegador no tiene Web Audio'); const q = {}; if (o.sampleRate) q.sampleRate = o.sampleRate;
    if (o.id) KEY = 'sh.audio.' + o.id; if (Array.isArray(o.levels) && o.levels.length) LV = o.levels; RELAX = !!o.relax;
    if (!MOBILE) { if (o.latencyHint != null) q.latencyHint = o.latencyHint; try { return watch(new AC(q)); } catch (e) { return watch(new AC(o.sampleRate ? { sampleRate: o.sampleRate } : undefined)); } }
    base = Math.min(LV.length - 1, o.base != null ? o.base | 0 : o.live ? 0 : 1); max = o.block || 1024; const s = load(); lv = Math.min(LV.length - 1, Math.max(base, s.lv != null ? s.lv | 0 : base)); let c; const L = LV[lv];
    const opt = Object.assign({}, q, { latencyHint: L[0] }); if (L[1] && L[1] !== 128) opt.renderSizeHint = Math.min(max, L[1]);
    try { c = new AC(opt); } catch (e) { try { c = new AC(Object.assign({}, q, { latencyHint: o.latencyHint == null ? 'interactive' : o.latencyHint })); } catch (e2) { c = o.sampleRate ? new AC({ sampleRate: o.sampleRate }) : new AC(); } } return watch(c);
  }
  function watch(c) { ctx = c; t0 = 0; last = 0; if (!ck) ck = setInterval(look, 1000); return c; }
  function look() {
    const now = performance.now(), gap = lastLook ? now - lastLook : 0; lastLook = now;
    if (!ctx || ctx.state !== 'running' || document.hidden) { t0 = 0; return; } const p = ctx.playbackStats; if (!p || p.underrunEvents == null) return; const d = p.underrunEvents - last; last = p.underrunEvents; if (!t0) { t0 = now; return; } if (now - t0 < 3000) return;   // al arrancar siempre hay alguno
    if (d <= 0) {   // sin cortes: si dura, la próxima vez se puede abrir con menos margen
      if (gap > 0 && gap < 2500) clean += gap; if (RELAX && MOBILE && !up && !down && lv > base && clean >= 90000) { down = 1; keep({ lv: lv - 1 }); console.info('[audio] 90 s sin cortes: la próxima vez, menos margen'); } return;
    }
    clean = 0; n += d; ms = p.underrunDuration * 1000; seen.push([now, d]); while (seen.length && now - seen[0][0] > 15000) seen.shift(); if (!MOBILE || up || seen.reduce((a, x) => a + x[1], 0) < 4) return; if (lv < LV.length - 1) { up = 1; down = 0; keep({ lv: lv + 1 }); console.warn('[audio] ' + n + ' cortes: la próxima vez se abre con más margen'); }
  }
  // una línea para el informe
  const line = () => { if (!ctx) return 'Audio: sin abrir'; const p = ctx.playbackStats; return 'Audio: ' + ctx.sampleRate + ' Hz, ' + ctx.state + ', bloques de ' + (ctx.renderQuantumSize || 128) + ', latencia ' + Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000) + ' ms' + (MOBILE ? ', margen ' + (lv + 1) + ' de ' + LV.length : '') + ' · cortes: ' + (p && p.underrunEvents != null ? n + ' (' + Math.round(ms) + ' ms)' : 'este navegador no los cuenta') + (up ? ' · la próxima vez, más margen' : down ? ' · la próxima vez, menos margen' : ''); };
  G.SHAudio = { version: '1.1.0', create, watch, line, MOBILE, block: c => (c && c.renderQuantumSize) || 128,
    // lo que Chrome alarga cada vuelta de un eco con realimentación (un bloque): hay que restárselo al retardo para que las repeticiones caigan a tempo
    lag: c => ((c && c.renderQuantumSize) || 128) / c.sampleRate, reset: () => keep({ lv: base }), get level() { return lv; } };
})(window);
