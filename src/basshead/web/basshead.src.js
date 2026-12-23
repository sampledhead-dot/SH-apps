/* BassHead para la web (Sampled Head) — el mismo motor que la MPC (Melodee) y el VST, compilado a WebAssembly.
 * Lo generan `src/basshead/web/build.py` (tablas y .wasm sacados de core/basshead.h): no editar basshead.js a mano.
 *   BH.ready()                         → Promise: el módulo compilado (una vez)
 *   new BH.Engine(sr)                  → motor síncrono (tras ready): set/get/preset/noteOn/play/release/render(n)
 *   BH.render(opts)                    → Float32Array: notas programadas sin tiempo real (exportar)
 *   BH.node(ctx)                       → Promise<nodo>: AudioWorklet con notas programadas al tiempo del AudioContext
 *   BH.stateWrite / BH.stateRead       → el estado en texto («basshead 1…», igual que Melodee y el VST)
 *   BH.bajos() / BH.hasBajos()         → el bajo real (basshead-bajos.js, al lado de este archivo; lo carga ready())
 * Notas: 36 + 16·banco + pad (pad 1 = raíz); play(b, nota MIDI, vel, idx) toca cualquier nota con el sonido del banco b. */
(function (G) {
  'use strict';
  const BH = G.BH = G.BH || {};
  const T = /*TABLES*/null;
  Object.assign(BH, T);
  const WASM_B64 = /*WASM*/'';
  const MATH = { bh_sin: Math.sin, bh_cos: Math.cos, bh_exp: Math.exp, bh_log: Math.log, bh_pow: Math.pow, bh_tanh: Math.tanh, bh_sqrt: Math.sqrt, bh_atan2: Math.atan2 };
  BH.bytes = function () { const s = atob(WASM_B64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  let MOD = null, MODP = null;
  // 1.2.0: bajo real (muestras de OMB2, ~4 MB) en basshead-bajos.js, al lado de este archivo; se carga con ready().
  // En la versión de un solo archivo va dentro (BH.BAJOS_B64). Si no se encuentra, los bajos sintetizados siguen sonando.
  const SRC = (G.document && G.document.currentScript && G.document.currentScript.src) || '';
  BH.BAJOS_URL = BH.BAJOS_URL || 'https://sampledhead-dot.github.io/SH-apps/basshead/basshead-bajos.js';
  let BAJOS = null, BAJOSP = null;
  function b64(s) { const t = atob(s), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; }
  BH.bajos = function () {
    if (BAJOSP) return BAJOSP;
    BAJOSP = new Promise(res => {
      const done = () => { try { if (BH.BAJOS_B64) { BAJOS = b64(BH.BAJOS_B64); BH.BAJOS_B64 = null; } } catch (e) { BAJOS = null; } res(BAJOS); };
      if (BH.BAJOS_B64 || !G.document) return done();
      // primero al lado de basshead.js; si no está (SampledHead App no lo lleva en su repositorio), el del portal
      const urls = [SRC ? new URL('basshead-bajos.js', SRC).href : 'basshead-bajos.js', BH.BAJOS_URL];
      // si la etiqueta <script> falla (algún móvil), se lee como texto; si tampoco, no se guarda el fallo: la próxima vez se intenta de nuevo
      const porTexto = async i => {
        if (i >= urls.length) { BAJOSP = null; BH.bajosError = BH.bajosError || 'no se encuentra basshead-bajos.js'; return res(null); }
        try { const r = await fetch(urls[i]); if (!r.ok) throw new Error('HTTP ' + r.status); const m = /BAJOS_B64\s*=\s*'([^']+)'/.exec(await r.text()); if (!m) throw new Error('archivo incompleto'); BH.BAJOS_B64 = m[1]; return done(); }
        catch (e) { BH.bajosError = String(e && e.message || e); return porTexto(i + 1); }
      };
      const load = i => {
        if (i >= urls.length || !urls[i]) return porTexto(0);
        const sc = G.document.createElement('script'); sc.src = urls[i];
        sc.onload = () => BH.BAJOS_B64 ? done() : load(i + 1); sc.onerror = () => { sc.remove(); load(i + 1); };
        (G.document.head || G.document.documentElement).appendChild(sc);
      };
      load(0);
    });
    return BAJOSP;
  };
  BH.hasBajos = () => !!BAJOS;
  BH.ready = function () { return MODP || (MODP = Promise.all([WebAssembly.compile(BH.bytes()), BH.bajos()]).then(r => (MOD = r[0]))); };
  BH.isReady = () => !!MOD;

  BH.Engine = class {
    constructor(sr) {
      if (!MOD) throw new Error('BassHead: llama antes a BH.ready()');
      this.x = new WebAssembly.Instance(MOD, { env: MATH }).exports; if (this.x._initialize) this.x._initialize(); this.sr = sr || 48000; this.x.init(this.sr);
      if (BAJOS && BAJOS.length <= this.x.bajosCap()) { new Uint8Array(this.x.memory.buffer, this.x.bajosBuf(), BAJOS.length).set(BAJOS); this.x.bajosLoad(BAJOS.length); }
    }
    set(b, i, v) { this.x.set(b, i, v); }
    get(b, i) { return this.x.get(b, i); }
    preset(b, k) { this.x.preset(b, k); }
    setBank(b, vals) { for (let i = 0; i < vals.length && i < BH.NP; i++) this.x.set(b, i, vals[i]); }
    bank(b) { const a = []; for (let i = 0; i < BH.NP; i++) a.push(this.x.get(b, i)); return a; }
    noteOn(n, v) { this.x.noteOn(n, v == null ? 0.85 : v); }
    noteOff(n) { this.x.noteOff(n); }
    play(b, note, v, idx) { this.x.play(b, note, v == null ? 0.85 : v, idx == null ? 1000 + note : idx); }
    release(idx) { this.x.release(idx); }
    allOff() { this.x.allOff(); }
    transport(bpm, beat, playing) { this.x.transport(bpm, beat, playing ? 1 : 0); }
    sounding() { return this.x.sounding(); }
    /** n muestras (las copia en out desde off si se da) */
    render(n, out, off) {
      out = out || new Float32Array(n); off = off || 0;
      for (let p = 0; p < n; p += 1024) {
        const k = Math.min(1024, n - p), ptr = this.x.process(k);
        out.set(new Float32Array(this.x.memory.buffer, ptr, k), off + p);
      }
      return out;
    }
  };

  /** Render sin tiempo real. opts: { sr, frames, banks: {b: [18 valores]}, bpm, events: [{t (s), on: true|false, b, note, vel, idx}] } */
  BH.render = function (o) {
    const E = new BH.Engine(o.sr || 48000), out = new Float32Array(o.frames);
    for (const b in (o.banks || {})) E.setBank(+b, o.banks[b]);
    E.transport(o.bpm || 90, 0, true);
    const ev = (o.events || []).slice().sort((a, b) => a.t - b.t || (a.on === b.on ? 0 : a.on ? 1 : -1));
    let pos = 0;
    for (const e of ev) {
      const f = Math.max(0, Math.min(o.frames, Math.round(e.t * E.sr)));
      if (f > pos) { E.render(f - pos, out, pos); pos = f; }
      if (e.kill) E.allOff();
      else if (e.on) E.play(e.b || 0, e.note, e.vel, e.idx);
      else E.release(e.idx == null ? 1000 + e.note : e.idx);
    }
    if (pos < o.frames) E.render(o.frames - pos, out, pos);
    return out;
  };

  // ---------------- AudioWorklet: el mismo motor en tiempo real, con las notas a su hora (tiempo del AudioContext)
  const PROC = `
const MATH = { bh_sin: Math.sin, bh_cos: Math.cos, bh_exp: Math.exp, bh_log: Math.log, bh_pow: Math.pow, bh_tanh: Math.tanh, bh_sqrt: Math.sqrt, bh_atan2: Math.atan2 };
class BassHeadProc extends AudioWorkletProcessor {
  constructor(o) {
    super(); const p = o.processorOptions || {};
    this.x = new WebAssembly.Instance(new WebAssembly.Module(p.bytes), { env: MATH }).exports; if (this.x._initialize) this.x._initialize(); this.x.init(sampleRate);
    if (p.bajos && p.bajos.byteLength <= this.x.bajosCap()) { new Uint8Array(this.x.memory.buffer, this.x.bajosBuf(), p.bajos.byteLength).set(new Uint8Array(p.bajos)); this.x.bajosLoad(p.bajos.byteLength); }
    this.q = []; this.snd = -2; this.bpm = 90; this.beat = 0; this.playing = false;
    this.port.onmessage = e => this.msg(e.data);
  }
  msg(d) {
    const x = this.x;
    if (d.t === 'ev') { for (const e of d.ev) this.q.push(e); this.q.sort((a, b) => a.time - b.time || (a.on === b.on ? 0 : a.on ? 1 : -1)); }
    else if (d.t === 'set') x.set(d.b, d.i, d.v);
    else if (d.t === 'bank') for (let i = 0; i < d.v.length; i++) x.set(d.b, i, d.v[i]);
    else if (d.t === 'preset') x.preset(d.b, d.k);
    else if (d.t === 'stop') { this.q = this.q.filter(e => e.time < d.time); this.q.push({ time: d.time, kill: true }); }
    else if (d.t === 'tempo') { this.bpm = d.bpm; if (d.beat != null) this.beat = d.beat; this.playing = !!d.playing; x.transport(this.bpm, this.beat, this.playing ? 1 : 0); }
  }
  run(e) {
    const x = this.x;
    if (e.kill) x.allOff();
    else if (e.on) x.play(e.b || 0, e.note, e.vel == null ? 0.85 : e.vel, e.idx == null ? 1000 + e.note : e.idx);
    else x.release(e.idx == null ? 1000 + e.note : e.idx);
  }
  process(ins, outs) {
    const o = outs[0], L = o[0], n = L.length, t0 = currentTime, x = this.x;
    let pos = 0;
    while (pos < n) {
      let next = n;
      while (this.q.length) {
        const f = Math.round((this.q[0].time - t0) * sampleRate);
        if (f <= pos) { this.run(this.q.shift()); continue; }
        next = Math.min(n, f); break;
      }
      const k = next - pos, ptr = x.process(k);
      L.set(new Float32Array(x.memory.buffer, ptr, k), pos); pos = next;
    }
    for (let c = 1; c < o.length; c++) o[c].set(L);
    const s = x.sounding(); if (s !== this.snd) { this.snd = s; this.port.postMessage({ snd: s }); }
    return true;
  }
}
registerProcessor('basshead', BassHeadProc);`;
  const LOADED = new WeakMap();
  BH.node = async function (ctx) {
    let p = LOADED.get(ctx);
    if (!p) {
      // blob: en https y http; en file:// (versión de un solo archivo abierta desde el disco) el blob no carga → data:
      const url = URL.createObjectURL(new Blob([PROC], { type: 'application/javascript' }));
      p = ctx.audioWorklet.addModule(url).catch(() => ctx.audioWorklet.addModule('data:text/javascript;base64,' + btoa(unescape(encodeURIComponent(PROC)))));
      LOADED.set(ctx, p);
    }
    await p;
    const node = new AudioWorkletNode(ctx, 'basshead', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { bytes: BH.bytes().buffer, bajos: BAJOS ? BAJOS.buffer : null } });
    node.sounding = -1;
    node.port.onmessage = e => { if (e.data && 'snd' in e.data) { node.sounding = e.data.snd; if (node.onsounding) node.onsounding(e.data.snd); } };
    node.events = ev => node.port.postMessage({ t: 'ev', ev });
    node.on = (time, b, note, vel, idx) => node.events([{ time, on: true, b, note, vel, idx }]);
    node.off = (time, note, idx) => node.events([{ time, on: false, note, idx }]);
    node.stop = time => node.port.postMessage({ t: 'stop', time: time == null ? 0 : time });
    node.set = (b, i, v) => node.port.postMessage({ t: 'set', b, i, v });
    node.bank = (b, v) => node.port.postMessage({ t: 'bank', b, v: Array.from(v) });
    node.preset = (b, k) => node.port.postMessage({ t: 'preset', b, k });
    node.tempo = (bpm, beat, playing) => node.port.postMessage({ t: 'tempo', bpm, beat, playing });
    return node;
  };

  // ---------------- valores de serie y presets (como el motor)
  BH.defaults = function (b) {
    const v = BH.PARAMS.map(p => p.def), pr = BH.PRESETS[BH.BANK_PRESET[b]].v;
    for (let i = 0; i < BH.NP; i++) if (i !== BH.P.scale && i !== BH.P.root && i !== BH.P.oct) v[i] = pr[i];
    v[BH.P.scale] = BH.BANK_SCALE[b][0]; v[BH.P.root] = BH.BANK_SCALE[b][1]; v[BH.P.oct] = BH.BANK_SCALE[b][2];
    return v;
  };
  BH.applyPreset = function (vals, k) { const pr = BH.PRESETS[k].v, v = vals.slice(); for (let i = 0; i < BH.NP; i++) if (i !== BH.P.scale && i !== BH.P.root && i !== BH.P.oct) v[i] = pr[i]; return v; };
  BH.padNote = function (sc, root, oct, pad) {
    sc = Math.max(0, Math.min(BH.SCALES.length - 1, sc | 0)); const st = BH.SCALES[sc].steps, L = st.length;
    return 12 * (oct + 1) + root + 12 * Math.floor(pad / L) + st[pad % L];
  };
  BH.clamp = (i, v) => Math.max(BH.PARAMS[i].min, Math.min(BH.PARAMS[i].max, v));

  // ---------------- estado (texto, igual que core/basshead_state.h)
  BH.stateWrite = function (banks, presetOf) {
    let s = 'basshead 1\n';
    for (let b = 0; b < BH.NBANKS; b++) s += 'b ' + b + ' ' + (presetOf[b] | 0) + banks[b].map(v => ' ' + Number(v).toFixed(5)).join('') + '\n';
    return s;
  };
  BH.stateRead = function (text) {
    if (!/^basshead/.test(String(text || ''))) return null;
    const banks = [0, 1, 2, 3].map(BH.defaults), presetOf = BH.BANK_PRESET.slice();
    String(text).split('\n').slice(1).forEach(line => {
      const m = /^b (\d+) (\d+)(.*)$/.exec(line.trim()); if (!m) return;
      const b = +m[1]; if (b < 0 || b >= BH.NBANKS) return;
      presetOf[b] = (+m[2]) % BH.PRESETS.length;
      m[3].trim().split(/\s+/).forEach((x, i) => { const v = parseFloat(x); if (i < BH.NP && isFinite(v)) banks[b][i] = BH.clamp(i, v); });
    });
    return { banks, presetOf };
  };
  BH.valueText = function (i, v) {
    const k = Math.max(0, Math.round(v)), P = BH.P;
    if (i === P.model) return BH.MODELS[k % BH.MODELS.length];
    if (i === P.scale) return BH.SCALES[k % BH.SCALES.length].name;
    if (i === P.root) return BH.ROOTS[k % 12];
    if (i === P.oct) return String(k);
    if (i === P.mode) return k ? 'Gate' : 'One shot';
    if (i === P.sattype) return ['Cinta', 'Válvula', 'Fuzz'][k % 3];
    if (i === P.wah) return ['Off', 'Envolvente', 'LFO tempo'][Math.min(2, k)];
    if (i === P.wahrate) return BH.WAHRATES[k % BH.WAHRATES.length];
    if (i === P.level) { const db = v > 1e-4 ? 20 * Math.log10(v / 0.8) : -99; return (db >= 0 ? '+' : '') + db.toFixed(1) + ' dB'; }
    return Math.round(v * 100) + ' %';
  };
})(typeof self !== 'undefined' ? self : globalThis);
