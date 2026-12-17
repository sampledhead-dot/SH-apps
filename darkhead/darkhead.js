/* DarkHead (Sampled Head) — app web: escenas y clips, pads, editor, generadores, mezcla, sonidos, loops, proyectos y exportación.
 * Versión común de Sampled Head: la cambia scripts/version.py. */
(function () {
  'use strict';
  const VERSION = '26.12.70';
  const $ = id => document.getElementById(id);
  const TR = [
    { id: 'drums', name: 'Batería', col: '#c8102e' }, { id: 'bass', name: 'Bajo', col: '#7a5af8' },
    { id: 'synth', name: 'Sinte', col: '#1fa3a3' }, { id: 'keys', name: 'Teclas', col: '#c9a227' }, { id: 'loop', name: 'Loop', col: '#d65f00' }
  ];
  const HAS_BH = !!(window.BH && BH.PRESETS);
  const bhPresetIdx = name => HAS_BH ? Math.max(0, BH.PRESETS.findIndex(p => p.name === name)) : 0;
  const synthIdx = name => Math.max(0, DH.SYNTH_PRESETS.findIndex(p => p.name === name));

  /* ============ informe de error ============ */
  const step = t => { try { if (window.SH && SH.report) SH.report.step(t); } catch (e) {} };
  function reportDl(where, err) { if (window.SH && SH.report) SH.report.download(where, err); else alert('Informe no disponible: ' + (err && err.message || where || '')); }
  function reportError(where, e) { console.error('[DarkHead]', where, e); toast('Error en ' + where + ': ' + (e && e.message || e) + ' — se descarga el informe'); reportDl(where, e); }
  if (window.SH && SH.report) SH.report.install({ me: 'darkhead', version: VERSION, auto: true, options: () => ({ estilo: S.style, bpm: S.bpm, tonalidad: S.root, escala: S.scale, bateria: S.drums.src, calidad: S.drums.quality, paquete: drums && drums.bd ? Object.keys(drums.bd.zips).length + ' zips' : 'no', grooves: DH.grooves.list.length, escenas: S.scenes.length, audio: actx ? actx.sampleRate + ' Hz, ' + actx.state : 'sin crear', bassHead: HAS_BH }) });
  else { window.addEventListener('error', e => console.error(e.message)); }

  /* ============ estado ============ */
  function newState() {
    const st = DH.STYLES[0];
    return {
      v: 1, name: 'Sin título', bpm: st.bpm, style: st.id, root: 9, scale: st.scale, prog: null, seed: 1, dens: 0.5, useGrooves: true, sounds: true,
      scenes: DH.SECTIONS.map(n => ({ name: n, reps: n === 'Intro' || n === 'Final' ? 1 : 2, clips: {} })).concat([{ name: 'Escena 8', reps: 1, clips: {} }]),
      tracks: TR.map((t, i) => ({ vol: [-6, -7, -4, -4, -3][i], pan: 0, mute: false, solo: false, dly: i === 2 ? 0.2 : 0, rev: [0.12, 0.05, 0.25, 0.3, 0.1][i], fx: 'Seco', drive: 0, chorus: 0 })),
      drums: { src: 'synth', kit: {}, room: 0.35, quality: 'normal', piece: DH.PIECES.map(() => ({ vol: 0, pitch: 0, pan: 0, mute: false })) },
      bass: { preset: bhPresetIdx(st.bassPreset), vals: null },
      synth: { preset: synthIdx(st.synth[1]), cut: 1, atk: 1, rel: 1 }, keys: { preset: synthIdx(st.keys[1]), cut: 1, atk: 1, rel: 1 },
      master: { vol: -2, comp: 0.4, div: 0.75, fb: 0.35, rev: 2.6, tape: false },
      loopIn: { dev: '', bars: 2, lat: 0, count: true }
    };
  }
  let S = newState(), AUDIO = {};   // AUDIO: id → {sr, ch:[Float32Array]}
  let sel = { s: 1, t: 0 };            // clip elegido (escena, pista)
  const clipOf = (s, t) => (S.scenes[s] && S.scenes[s].clips[TR[t].id]) || null;
  const clipBeats = c => (c && c.bars ? c.bars : 4) * 4;
  const sceneBeats = s => { let m = 0; for (let t = 0; t < TR.length; t++) { const c = clipOf(s, t); if (c) m = Math.max(m, clipBeats(c)); } return m || 16; };

  /* ============ IndexedDB (sin versión fija: se crean los almacenes que falten) ============ */
  const STORES = ['projects', 'packs'];
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('darkhead');
      r.onupgradeneeded = () => STORES.forEach(s => { if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); });
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const db = r.result, need = STORES.filter(s => !db.objectStoreNames.contains(s)); if (!need.length) return res(db);
        const v = db.version + 1; db.close(); const r2 = indexedDB.open('darkhead', v);
        r2.onupgradeneeded = () => need.forEach(s => r2.result.createObjectStore(s)); r2.onsuccess = () => res(r2.result); r2.onerror = () => rej(r2.error);
      };
    });
  }
  async function dbOp(store, mode, fn) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction(store, mode), st = tx.objectStore(store); const q = fn(st); tx.oncomplete = () => { db.close(); res(q && q.result); }; tx.onerror = () => { db.close(); rej(tx.error); }; tx.onabort = () => { db.close(); rej(tx.error || new Error('IndexedDB cancelado')); }; }); }
  const dbGet = (s, k) => dbOp(s, 'readonly', st => st.get(k)), dbPut = (s, k, v) => dbOp(s, 'readwrite', st => st.put(v, k)), dbDel = (s, k) => dbOp(s, 'readwrite', st => st.delete(k)), dbKeys = s => dbOp(s, 'readonly', st => st.getAllKeys());

  /* ============ audio ============ */
  let actx = null, G = null, drums = null, bassNode = null, synth = null, keys = null, starting = null, bassFallback = null;
  function buildGraph(ctx) {
    const g = { tracks: [] };
    g.master = { in: ctx.createGain(), lp: ctx.createBiquadFilter(), sh: ctx.createWaveShaper(), comp: ctx.createDynamicsCompressor(), mk: ctx.createGain(), vol: ctx.createGain(), lim: ctx.createDynamicsCompressor() };
    const M = g.master; M.lp.type = 'lowpass'; M.lp.frequency.value = 20000; M.lim.threshold.value = -4; M.lim.ratio.value = 20; M.lim.knee.value = 0; M.lim.attack.value = 0.001; M.lim.release.value = 0.08; M.out = ctx.createGain(); M.out.gain.value = 0.89;
    M.in.connect(M.lp); M.lp.connect(M.sh); M.sh.connect(M.comp); M.comp.connect(M.mk); M.mk.connect(M.vol); M.vol.connect(M.lim); M.lim.connect(M.out); M.out.connect(ctx.destination);
    g.delay = DH.fx.delay(ctx); g.reverb = DH.fx.reverb(ctx); g.delay.output.connect(M.in); g.reverb.output.connect(M.in);
    for (let i = 0; i < TR.length; i++) {
      const t = { in: ctx.createGain(), drive: DH.fx.drive(ctx), chorus: DH.fx.chorus(ctx), vol: ctx.createGain(), pan: ctx.createStereoPanner(), gate: ctx.createGain(), dly: ctx.createGain(), rev: ctx.createGain() };
      t.in.connect(t.drive.input); t.drive.output.connect(t.chorus.input); t.chorus.output.connect(t.vol); t.vol.connect(t.pan); t.pan.connect(t.gate); t.gate.connect(M.in);
      t.gate.connect(t.dly); t.dly.connect(g.delay.input); t.gate.connect(t.rev); t.rev.connect(g.reverb.input);
      g.tracks.push(t);
    }
    g.revSecs = 0;
    g.apply = (ST, bpm) => {
      const anySolo = ST.tracks.some(t => t.solo);
      ST.tracks.forEach((s, i) => {
        const t = g.tracks[i], on = !s.mute && (!anySolo || s.solo);
        t.vol.gain.value = on ? Math.pow(10, s.vol / 20) : 0; t.pan.pan.value = s.pan; t.dly.gain.value = s.dly; t.rev.gain.value = s.rev;
        t.drive.set(s.drive); const fl = s.fx === 'Gallup flanger'; t.chorus.set(s.chorus, fl ? 0.25 : s.fx === 'Juno II' ? 0.85 : s.fx === 'Solina ensemble' ? 1.1 : 0.6, fl ? 0.95 : 0.55, fl ? 0.003 : 0.007, fl ? 0.55 : 0);
      });
      const m = ST.master; M.vol.gain.value = Math.pow(10, m.vol / 20);
      M.comp.threshold.value = -6 - m.comp * 20; M.comp.ratio.value = 1.5 + m.comp * 3; M.comp.attack.value = 0.02; M.comp.release.value = 0.2; M.mk.gain.value = Math.pow(10, (m.comp * 8) / 20);
      M.lp.frequency.value = m.tape ? 7500 : 20000; const c = new Float32Array(512), k = m.tape ? 2.2 : 0; for (let i = 0; i < 512; i++) { const x = i / 255.5 - 1; c[i] = k ? Math.tanh(k * x) / Math.tanh(k) : x; } M.sh.curve = c;
      g.delay.set(m.div * 60 / bpm, m.fb, 3000);
      if (Math.abs(g.revSecs - m.rev) > 0.05) { g.reverb.set(m.rev, 5200); g.revSecs = m.rev; }
    };
    return g;
  }
  function makeEngines(ctx, g) {
    const d = new DH.Drums(ctx, g.tracks[0].in);
    const s1 = new DH.Synth(ctx, g.tracks[2].in), s2 = new DH.Synth(ctx, g.tracks[3].in);
    return { d, s1, s2 };
  }
  function syncDrums(d) {
    d.src = S.drums.src; d.room = S.drums.room; d.quality = S.drums.quality; Object.assign(d.kit, S.drums.kit);
    d.piece = S.drums.piece.map(p => Object.assign({}, p)); d.applyMix(); if (d.bd) d.bd.selc = {};
  }
  function bassVals() { if (!HAS_BH) return null; if (!S.bass.vals) { S.bass.vals = BH.applyPreset(BH.defaults(0), S.bass.preset); S.bass.vals[BH.P.mode] = 1; } return S.bass.vals; }
  async function ensureAudio() {
    if (actx) { if (actx.state === 'suspended') await actx.resume(); return; }
    if (starting) return starting;
    starting = (async () => {
      step('crear audio');
      actx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      G = buildGraph(actx); const e = makeEngines(actx, G); drums = e.d; synth = e.s1; keys = e.s2;
      if (packBd) drums.bd = packBd;
      syncDrums(drums); applySynths(); G.apply(S, S.bpm);
      if (HAS_BH) {
        try { await BH.ready(); bassNode = await BH.node(actx); bassNode.bank(0, bassVals()); bassNode.tempo(S.bpm, null, false); bassNode.connect(G.tracks[1].in); step('BassHead listo' + (BH.hasBajos() ? ' (con bajo real)' : ' (sin bajo real)')); }
        catch (err) { console.warn('[DarkHead] BassHead', err); bassNode = null; }
      }
      if (!bassNode) { bassFallback = new DH.Synth(actx, G.tracks[1].in); bassFallback.setPreset(synthIdx('Lead Odyssey')); toast('El motor de bajo (BassHead) no ha cargado: suena un sinte de reserva'); }
      if (actx.state === 'suspended') await actx.resume();
      step('audio listo ' + actx.sampleRate + ' Hz'); setupMidi();
    })();
    try { await starting; } catch (e) { reportError('crear audio', e); throw e; } finally { starting = null; }
  }
  function applySynths() { if (synth) { synth.setPreset(S.synth.preset); Object.assign(synth, { cut: S.synth.cut, atk: S.synth.atk, rel: S.synth.rel }); } if (keys) { keys.setPreset(S.keys.preset); Object.assign(keys, { cut: S.keys.cut, atk: S.keys.atk, rel: S.keys.rel }); } }
  let vidx = 0;
  function fire(t, n, time, dur, eng) {
    eng = eng || { drums, bassNode, synth, keys, bassFallback };
    if (t === 0) eng.drums.hit(n.p, n.v, time);
    else if (t === 1) { if (eng.bassNode) { const id = 100 + (vidx++ % 400); eng.bassNode.on(time, 0, n.p, n.v, id); eng.bassNode.off(time + dur * 0.97, n.p, id); } else if (eng.bassFallback) eng.bassFallback.noteOn(n.p, n.v, time, dur); }
    else if (t === 2) eng.synth.noteOn(n.p, n.v, time, dur);
    else if (t === 3) eng.keys.noteOn(n.p, n.v, time, dur);
  }

  /* ============ transporte ============ */
  const T = { playing: false, t0: 0, sched: 0, play: TR.map(() => null), q: TR.map(() => null), song: null, loopSrc: TR.map(() => []), timer: 0 };
  const spb = () => 60 / S.bpm;
  const beatOf = t => (t - T.t0) / spb(), timeOf = b => T.t0 + b * spb();
  const nextBar = b => Math.ceil(b / 4 - 1e-6) * 4;
  function setBpm(v) {
    v = Math.max(40, Math.min(240, +v || 120)); if (actx && T.playing) { const b = beatOf(actx.currentTime); S.bpm = v; T.t0 = actx.currentTime - b * spb(); } else S.bpm = v;
    $('bpm').value = v; if (G) G.apply(S, S.bpm); if (bassNode) bassNode.tempo(S.bpm, null, T.playing); save();
  }
  async function launchScene(s, song) {
    await ensureAudio(); await prepareNotes(s);
    if (!T.playing) {
      T.t0 = actx.currentTime + 0.08; T.sched = 0; T.playing = true;
      for (let t = 0; t < TR.length; t++) { T.play[t] = clipOf(s, t) ? { s, start: 0 } : null; T.q[t] = null; }
      T.song = song ? { i: s, next: sceneBeats(s) * (S.scenes[s].reps || 1) } : null;
      clearInterval(T.timer); T.timer = setInterval(tick, 25); tick(); $('play').classList.add('on');
      if (bassNode) bassNode.tempo(S.bpm, 0, true);
    } else {
      const at = nextBar(beatOf(actx.currentTime));
      for (let t = 0; t < TR.length; t++) T.q[t] = { s: clipOf(s, t) ? s : -1, at };
      T.song = song ? { i: s, next: at + sceneBeats(s) * (S.scenes[s].reps || 1) } : T.song && !song ? null : T.song;
    }
    renderGrid();
  }
  async function launchClip(s, t) {
    await ensureAudio(); if (!clipOf(s, t)) return; await prepareNotes(s, t);
    if (!T.playing) { T.t0 = actx.currentTime + 0.08; T.sched = 0; T.playing = true; T.play = TR.map(() => null); T.q = TR.map(() => null); T.play[t] = { s, start: 0 }; T.song = null; clearInterval(T.timer); T.timer = setInterval(tick, 25); tick(); $('play').classList.add('on'); }
    else T.q[t] = { s, at: nextBar(beatOf(actx.currentTime)) };
    renderGrid();
  }
  function stopTrack(t) { if (!T.playing) return; T.q[t] = { s: -1, at: nextBar(beatOf(actx.currentTime)) }; renderGrid(); }
  function stopAll() {
    if (!actx) return; clearInterval(T.timer); T.playing = false; T.song = null;
    const now = actx.currentTime;
    G.tracks.forEach(t => { t.gate.gain.cancelScheduledValues(now); t.gate.gain.setValueAtTime(t.gate.gain.value, now); t.gate.gain.linearRampToValueAtTime(0, now + 0.05); t.gate.gain.setValueAtTime(0, now + 0.3); t.gate.gain.linearRampToValueAtTime(1, now + 0.35); });
    T.loopSrc.forEach(a => { a.forEach(s => { try { s.stop(now + 0.05); } catch (e) {} }); a.length = 0; });
    if (bassNode) { bassNode.stop(now); bassNode.tempo(S.bpm, null, false); }
    if (synth) synth.allOff(); if (keys) keys.allOff();
    T.play = TR.map(() => null); T.q = TR.map(() => null); $('play').classList.remove('on'); $('pos').textContent = '1.1';
    if (recLoop) cancelLoopRec(); renderGrid();
  }
  function tick() {
    if (!T.playing) return;
    const now = actx.currentTime, to = beatOf(now + 0.16), from = T.sched; if (to <= from) return;
    // modo canción: la escena siguiente al acabar las vueltas de la actual
    if (T.song && T.song.next < to + 0.001 && !T.song.queued) {
      const ni = nextSongScene(T.song.i);
      if (ni < 0) { for (let t = 0; t < TR.length; t++) T.q[t] = { s: -1, at: T.song.next }; T.song.end = T.song.next; }
      else { for (let t = 0; t < TR.length; t++) T.q[t] = { s: clipOf(ni, t) ? ni : -1, at: T.song.next }; T.song = { i: ni, next: T.song.next + sceneBeats(ni) * (S.scenes[ni].reps || 1) }; prepareNotes(ni); }
      if (T.song.end != null) T.song.queued = true;
    }
    for (let t = 0; t < TR.length; t++) {
      let a = from; const q = T.q[t];
      if (q && q.at < to) {
        schedTrack(t, T.play[t], a, Math.max(a, q.at));
        if (t === 4) T.loopSrc[4].forEach(s => { try { s.stop(timeOf(q.at)); } catch (e) {} });
        T.play[t] = q.s >= 0 ? { s: q.s, start: q.at } : null; T.q[t] = null; a = Math.max(a, q.at);
      }
      schedTrack(t, T.play[t], a, to);
    }
    T.sched = to;
    if (T.song && T.song.end != null && beatOf(now) > T.song.end + 0.5) stopAll();
  }
  function nextSongScene(i) { for (let k = i + 1; k < S.scenes.length; k++) if (TR.some((_, t) => clipOf(k, t))) return k; return -1; }
  function schedTrack(t, pl, a, b) {
    if (!pl || a >= b) return; const c = clipOf(pl.s, t); if (!c) return; const L = clipBeats(c);
    const k0 = Math.floor((a - pl.start) / L), k1 = Math.floor((b - pl.start) / L);
    for (let k = Math.max(0, k0); k <= k1; k++) {
      const base = pl.start + k * L;
      if (t === 4) { if (base >= a && base < b && c.audio && AUDIO[c.audio]) playLoopAt(c, base, L); continue; }
      for (const n of c.notes || []) { const tb = base + n.t; if (tb >= a && tb < b && n.t < L) fire(t, n, timeOf(tb), n.d * spb()); }
    }
  }
  const bufCache = new Map();
  function audioBuffer(ctx, id) { const key = id + '@' + (ctx === actx ? 'live' : 'off'); if (ctx === actx && bufCache.has(key)) return bufCache.get(key); const a = AUDIO[id]; const b = ctx.createBuffer(a.ch.length, a.ch[0].length, a.sr); a.ch.forEach((x, i) => b.copyToChannel(x, i)); if (ctx === actx) bufCache.set(key, b); return b; }
  function playLoopAt(c, beat, L) {
    const s = actx.createBufferSource(); s.buffer = audioBuffer(actx, c.audio); s.connect(G.tracks[4].in);
    const t = timeOf(beat); s.start(Math.max(t, actx.currentTime), Math.max(0, actx.currentTime - t), L * spb()); T.loopSrc[4].push(s); s.onended = () => { const i = T.loopSrc[4].indexOf(s); if (i >= 0) T.loopSrc[4].splice(i, 1); };
  }
  async function prepareNotes(s, t) {   // descodifica a tiempo las muestras de Bedroom Drummer que va a necesitar la escena
    if (!drums || drums.src !== 'bd' || !drums.hasPack()) return;
    const c = clipOf(s, 0); if (!c || (t != null && t !== 0)) return;
    const notes = [...new Set((c.notes || []).map(n => n.p))]; const before = drums.cache.size;
    const p = drums.prepare(notes); if (drums.cache.size === before) await Promise.race([p, new Promise(r => setTimeout(r, 1500))]);
  }
  // reloj y marcas en pantalla
  function uiLoop() {
    if (T.playing && actx) {
      const b = Math.max(0, beatOf(actx.currentTime)); $('pos').textContent = (Math.floor(b / 4) + 1) + '.' + (Math.floor(b % 4) + 1);
      document.querySelectorAll('.clip').forEach(el => { const s = +el.dataset.s, t = +el.dataset.t, pl = T.play[t]; const bar = el.querySelector('.bar'); if (pl && pl.s === s) { const L = clipBeats(clipOf(s, t)); bar.style.width = (((b - pl.start) % L + L) % L / L * 100) + '%'; } else if (bar.style.width !== '0px') bar.style.width = '0'; });
      if (curView === 'editar') drawEd();
    }
    requestAnimationFrame(uiLoop);
  }

  /* ============ vista ESCENAS ============ */
  function clipLabel(c, t) {
    if (!c) return '';
    if (t === 4) return 'Audio ' + c.bars + 'c';
    const n = (c.notes || []).length; return (c.src ? '♫' : '♪') + n + ' · ' + c.bars + 'c';
  }
  function renderGrid() {
    const g = $('grid'); g.replaceChildren();
    const hd = document.createElement('div'); hd.className = 'gh'; hd.textContent = 'Escena'; g.appendChild(hd);
    TR.forEach(t => { const h = document.createElement('div'); h.className = 'gh'; h.textContent = t.name; h.style.color = t.col; g.appendChild(h); });
    S.scenes.forEach((sc, s) => {
      const b = document.createElement('button'); b.className = 'scn' + (T.playing && T.play.some(p => p && p.s === s) ? ' on' : '');
      b.innerHTML = '<span>▶ ' + esc(sc.name) + '</span><small>×' + (sc.reps || 1) + ' · ' + sceneBeats(s) / 4 + 'c</small>';
      let lp = 0; b.onclick = () => { if (lp === -1) { lp = 0; return; } launchScene(s); }; b.oncontextmenu = e => { e.preventDefault(); lp = -1; sceneMenu(s); };
      b.onpointerdown = () => { lp = setTimeout(() => { lp = -1; sceneMenu(s); }, 550); }; b.onpointerup = b.onpointerleave = b.onpointercancel = () => { if (lp > 0) { clearTimeout(lp); lp = 0; } };
      g.appendChild(b);
      TR.forEach((tr, t) => {
        const c = clipOf(s, t), e = document.createElement('button'), pl = T.play[t], q = T.q[t];
        e.className = 'clip' + (c ? ' has' : '') + (sel.s === s && sel.t === t ? ' sel' : '') + (pl && pl.s === s ? ' play' : '') + (q && q.s === s ? ' q' : '');
        e.dataset.s = s; e.dataset.t = t; if (c) e.style.background = tr.col + (pl && pl.s === s ? 'ff' : '99');
        e.innerHTML = c ? '<span>' + (pl && pl.s === s ? '▶ ' : '') + esc(c.name || sc.name) + '</span><em>' + clipLabel(c, t) + '</em><i class="bar"></i>' : '<i class="bar"></i>' + (t === 4 ? '<em>● grabar</em>' : '<em>+</em>');
        e.onclick = () => { const was = sel.s === s && sel.t === t; sel = { s, t }; if (c && was) launchClip(s, t); renderGrid(); updSelInfo(); if (curView !== 'escenas') {} };
        e.ondblclick = () => { sel = { s, t }; show(t === 4 ? 'sonidos' : 'editar'); };
        g.appendChild(e);
      });
    });
    const sp = document.createElement('div'); g.appendChild(sp);
    TR.forEach((tr, t) => { const b = document.createElement('button'); b.className = 'stopb'; b.textContent = '■'; b.title = 'Parar ' + tr.name; b.onclick = () => stopTrack(t); g.appendChild(b); });
    updSelInfo();
  }
  function updSelInfo() {
    const c = clipOf(sel.s, sel.t); $('selInfo').textContent = 'Elegido: ' + S.scenes[sel.s].name + ' · ' + TR[sel.t].name + (c ? ' (toca otra vez para lanzarlo, dos toques para editarlo)' : ' (vacío)');
  }
  function sceneMenu(s) {
    const sc = S.scenes[s];
    dialog('<h2>Escena «' + esc(sc.name) + '»</h2><div class="row"><label>Nombre<input type="text" id="snN" value="' + esc(sc.name) + '"></label><label class="sm">Vueltas en la canción<select id="snR">' + [1, 2, 3, 4, 8].map(v => '<option' + (v === (sc.reps || 1) ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label></div>' +
      '<div class="row"><button class="btn pri" id="snOk">Hecho</button><button class="btn" id="snDup">Duplicar</button><button class="btn" id="snDel">Borrar</button><button class="btn" id="snUp">↑</button><button class="btn" id="snDn">↓</button></div>');
    $('snOk').onclick = () => { sc.name = $('snN').value || sc.name; sc.reps = +$('snR').value; closeDlg(); renderGrid(); save(); };
    $('snDup').onclick = () => { S.scenes.splice(s + 1, 0, JSON.parse(JSON.stringify(sc))); S.scenes[s + 1].name += ' (copia)'; closeDlg(); renderGrid(); save(); };
    $('snDel').onclick = () => { if (S.scenes.length < 2 || !confirm('¿Borrar la escena «' + sc.name + '»?')) return; S.scenes.splice(s, 1); sel.s = Math.min(sel.s, S.scenes.length - 1); closeDlg(); renderGrid(); save(); };
    $('snUp').onclick = () => { if (s < 1) return; S.scenes.splice(s - 1, 0, S.scenes.splice(s, 1)[0]); closeDlg(); renderGrid(); save(); };
    $('snDn').onclick = () => { if (s >= S.scenes.length - 1) return; S.scenes.splice(s + 1, 0, S.scenes.splice(s, 1)[0]); closeDlg(); renderGrid(); save(); };
  }
  $('sceneAdd').onclick = () => { S.scenes.push({ name: 'Escena ' + (S.scenes.length + 1), reps: 1, clips: {} }); renderGrid(); save(); };
  $('songPlay').onclick = async () => { const first = S.scenes.findIndex((_, s) => TR.some((_, t) => clipOf(s, t))); if (first < 0) { toast('No hay clips: genera una canción en «Generar»'); return; } if (T.playing) stopAll(); await launchScene(first, true); };

  /* ============ vista PADS ============ */
  const KEYS = ['z', 'x', 'c', 'v', 'a', 's', 'd', 'f', 'q', 'w', 'e', 'r', '1', '2', '3', '4'];
  let padT = 0; const padEls = [];
  function padNotes(t) {
    if (t === 0) return DH.DRUM_PADS;
    const st = DH.SCALES[S.scale].st, oct = +$('padOct').value; let base = (t === 1 ? 24 : t === 2 ? 48 : 60) + S.root + 12 * oct; if (t === 1 && base < 26) base += 12;
    const out = []; for (let k = 0; k < 16; k++) out.push(base + 12 * Math.floor(k / st.length) + st[k % st.length]); return out;
  }
  function renderPads() {
    const g = $('pads'); g.replaceChildren(); padEls.length = 0; const ns = padNotes(padT);
    for (let r = 3; r >= 0; r--) for (let c = 0; c < 4; c++) {
      const k = r * 4 + c, n = ns[k], e = document.createElement('button'); e.className = 'pad' + (padT && k % DH.SCALES[S.scale].st.length === 0 ? ' root' : '');
      e.innerHTML = (padT === 0 ? (DH.NOTE_NAMES[n] || n) : DH.noteName(n)) + '<small>' + (padT === 0 ? 'nota ' + n : '') + ' ' + KEYS[k].toUpperCase() + '</small>';
      e.addEventListener('pointerdown', ev => { ev.preventDefault(); padDown(k, 'p' + ev.pointerId, 0.85); });
      e.addEventListener('pointerup', ev => padUp('p' + ev.pointerId)); e.addEventListener('pointercancel', ev => padUp('p' + ev.pointerId)); e.addEventListener('pointerleave', ev => padUp('p' + ev.pointerId));
      padEls[k] = e; g.appendChild(e);
    }
    $('padInfo').textContent = padT ? DH.NOTA[S.root] + ' ' + DH.SCALES[S.scale].name.toLowerCase() : 'Mapa de notas de Bedroom Drummer';
  }
  const held = new Map();
  async function padDown(k, who, v) {
    try { await ensureAudio(); } catch (e) { return; }
    const n = padNotes(padT)[k]; if (n == null) return; playNoteNow(padT, n, v, who);
    const el = padEls[k]; if (el) { el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 120); }
  }
  function playNoteNow(t, n, v, who, noRec) {
    const now = actx.currentTime;
    if (t === 0) drums.hit(n, v, now);
    else if (t === 1) { if (bassNode) bassNode.on(now, 0, n, v, 900); else if (bassFallback) bassFallback.noteOn(n, v, now, 0.4); }
    else { const eng = t === 2 ? synth : keys; held.set(who + 'v', eng.noteOn(n, v, now, 30)); }
    const rec = noRec ? null : recNote(t, n, v); held.set(who, { t, n, rec, t0: now });
  }
  function padUp(who) {
    const h = held.get(who); if (!h) return; held.delete(who); const now = actx.currentTime;
    if (h.t === 1 && bassNode) bassNode.off(now, h.n, 900);
    const v = held.get(who + 'v'); if (v) { (h.t === 2 ? synth : keys).release(v, now); held.delete(who + 'v'); }
    if (h.rec && h.t > 0) { const d = Math.max(0.25, Math.round((now - h.t0) / spb() / 0.25) * 0.25); h.rec.d = Math.min(d, 16); renderGrid(); save(); }
  }
  // grabar lo tocado en el clip
  function recNote(t, n, v) {
    if (!recOn || !T.playing || t === 4) return null;
    let pl = T.play[t]; const b = beatOf(actx.currentTime);
    if (!pl) {   // sin clip sonando en esa pista: se crea en la escena elegida y empieza en este compás
      const s = sel.s; if (!clipOf(s, t)) S.scenes[s].clips[TR[t].id] = { notes: [], bars: +$('edBars').value || 4 };
      pl = T.play[t] = { s, start: Math.floor(b / 4) * 4 };
    }
    const c = clipOf(pl.s, t), L = clipBeats(c); let pos = Math.round((((b - pl.start) % L + L) % L) / 0.25) * 0.25; if (pos >= L) pos = 0;
    if (c.notes.some(x => x.p === n && Math.abs(x.t - pos) < 0.01)) return null;
    const note = { t: pos, d: 0.25, p: n, v }; c.notes.push(note); c.notes.sort((a, b2) => a.t - b2.t); return note;
  }
  $('padTrack').onchange = () => { padT = +$('padTrack').value; renderPads(); };
  $('padOct').onchange = renderPads;
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.repeat || e.metaKey || e.ctrlKey) return;
    if (e.code === 'Space') { e.preventDefault(); T.playing ? stopAll() : launchScene(sel.s); return; }
    const k = KEYS.indexOf(e.key.toLowerCase()); if (k >= 0 && curView === 'pads') { padDown(k, 'k' + e.key, 0.85); }
  });
  document.addEventListener('keyup', e => { const k = KEYS.indexOf(e.key.toLowerCase()); if (k >= 0) padUp('k' + e.key); });
  let midiOk = false;
  function setupMidi() {
    if (midiOk || !navigator.requestMIDIAccess) return; midiOk = true;
    navigator.requestMIDIAccess().then(m => {
      const hook = () => m.inputs.forEach(i => { i.onmidimessage = ev => { const [st, n, v] = ev.data, ty = st & 0xf0; if (ty === 0x90 && v > 0) { if (padT === 0 && n >= 36 && n < 52 && !DH.NOTE_NAMES[n]) { const k = n - 36; padDown(k, 'm' + n, v / 127); } else playNoteNow(padT, n, v / 127, 'm' + n); } else if (ty === 0x80 || (ty === 0x90 && v === 0)) padUp('m' + n); }; });
      hook(); m.onstatechange = hook;
    }).catch(() => {});
  }

  /* ============ vista EDITAR ============ */
  const ED = { cw: 26, rh: 22, lw: 70, rows: [], undo: [], clip: null };
  const edCv = $('ed'), edWrap = $('edwrap'); let clipboard = null;
  function edClip(create) {
    let c = clipOf(sel.s, sel.t);
    if (!c && create && sel.t !== 4) { c = S.scenes[sel.s].clips[TR[sel.t].id] = { notes: [], bars: +$('edBars').value || 4 }; renderGrid(); }
    return c;
  }
  function edRows() {
    if (sel.t === 0) return DH.DRUM_ROWS.slice().reverse().map(p => ({ p, name: DH.NOTE_NAMES[p], hi: false }));
    const lo = sel.t === 1 ? 26 : sel.t === 2 ? 45 : 48, hi = sel.t === 1 ? 57 : 88, st = DH.SCALES[S.scale].st, rows = [];
    const c = edClip(); let a = lo, b = hi; if (c) for (const n of c.notes || []) { a = Math.min(a, n.p); b = Math.max(b, n.p); }
    for (let p = b; p >= a; p--) { const d = ((p - S.root) % 12 + 12) % 12; rows.push({ p, name: DH.noteName(p), hi: st.includes(d), root: d === 0 }); }
    return rows;
  }
  function edLayout() {
    ED.rows = edRows(); ED.lw = sel.t === 0 ? 112 : 52; ED.rh = sel.t === 0 ? 26 : 20;
    const c = edClip(), bars = c ? c.bars : +$('edBars').value; if (c) $('edBars').value = c.bars;
    const W = ED.lw + bars * 16 * ED.cw, H = ED.rows.length * ED.rh, dpr = window.devicePixelRatio || 1;
    edCv.width = W * dpr; edCv.height = H * dpr; edCv.style.width = W + 'px'; edCv.style.height = H + 'px'; edCv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    $('edTitle').textContent = S.scenes[sel.s].name + ' · ' + TR[sel.t].name + (sel.t === 4 ? ' (audio: se edita en Sonidos › Loop)' : '');
    drawEd();
  }
  function drawEd() {
    const g = edCv.getContext('2d'), c = edClip(), W = parseFloat(edCv.style.width), H = parseFloat(edCv.style.height), sl = edWrap.scrollLeft;
    g.fillStyle = '#0a090c'; g.fillRect(0, 0, W, H);
    ED.rows.forEach((r, i) => { g.fillStyle = r.root ? '#2a1519' : r.hi ? '#17141b' : '#0d0c10'; if (sel.t === 0) g.fillStyle = i % 2 ? '#141217' : '#100e13'; g.fillRect(ED.lw, i * ED.rh, W, ED.rh); });
    const steps = (c ? c.bars : +$('edBars').value) * 16;
    for (let s = 0; s <= steps; s++) { const x = ED.lw + s * ED.cw; g.fillStyle = s % 16 === 0 ? '#5a5260' : s % 4 === 0 ? '#2e2a33' : '#1b1920'; g.fillRect(x, 0, s % 16 === 0 ? 2 : 1, H); }
    if (c && sel.t !== 4) {
      const col = TR[sel.t].col;
      for (const n of c.notes || []) { const i = ED.rows.findIndex(r => r.p === n.p); if (i < 0) continue; const x = ED.lw + n.t * 4 * ED.cw, w = Math.max(4, (sel.t === 0 ? 0.25 : n.d) * 4 * ED.cw - 2);
        g.globalAlpha = 0.45 + 0.55 * n.v; g.fillStyle = col; g.fillRect(x + 1, i * ED.rh + 2, w, ED.rh - 4); g.globalAlpha = 1; if (n.v > 0.95) { g.fillStyle = '#fff'; g.fillRect(x + 1, i * ED.rh + 2, 3, ED.rh - 4); } }
      const pl = T.play[sel.t]; if (T.playing && pl && pl.s === sel.s) { const L = clipBeats(c), b = ((beatOf(actx.currentTime) - pl.start) % L + L) % L; g.fillStyle = '#fff'; g.fillRect(ED.lw + b * 4 * ED.cw, 0, 2, H); }
    }
    // columna de nombres fija a la izquierda
    g.fillStyle = '#16141a'; g.fillRect(sl, 0, ED.lw, H); g.font = '12px system-ui'; g.textBaseline = 'middle';
    ED.rows.forEach((r, i) => { g.fillStyle = r.root ? '#ff8aa0' : r.hi || sel.t === 0 ? '#ebe5dc' : '#6d6672'; g.fillText(r.name, sl + 6, i * ED.rh + ED.rh / 2); });
  }
  edWrap.addEventListener('scroll', () => drawEd(), { passive: true });
  function edHit(e) { const r = edCv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; const sl = edWrap.scrollLeft; if (x < sl + ED.lw) return null; return { st: Math.floor((x - ED.lw) / ED.cw), row: Math.floor(y / ED.rh) }; }
  const ptr = new Map(); let gest = null;
  function snapshot() { const c = edClip(); ED.undo.push(c ? JSON.stringify(c.notes) : null); if (ED.undo.length > 60) ED.undo.shift(); }
  edCv.addEventListener('pointerdown', e => {
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptr.size === 2) {   // pellizco: se deshace lo que hubiera hecho el primer dedo
      if (gest && gest.changed) { const c = edClip(); const u = ED.undo.pop(); if (c && u) c.notes = JSON.parse(u); }
      if (gest && gest.lp) clearTimeout(gest.lp);
      const [a, b] = [...ptr.values()]; gest = { pinch: true, d0: Math.hypot(a.x - b.x, a.y - b.y), cw0: ED.cw, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, sl: edWrap.scrollLeft, st: edWrap.scrollTop }; drawEd(); return;
    }
    if (sel.t === 4) return;
    const h = edHit(e); if (!h || h.row < 0 || h.row >= ED.rows.length) return;
    gest = { x0: e.clientX, y0: e.clientY, h, moved: false, changed: false };
    gest.lp = setTimeout(() => { if (!gest || gest.moved || gest.pinch) return; const c = edClip(true); snapshot(); const p = ED.rows[h.row].p, t = h.st / 4; let n = c.notes.find(n => n.p === p && Math.abs(n.t - t) < 0.01); if (n) n.v = n.v > 0.95 ? 0.78 : 1; else c.notes.push({ t, d: 0.25, p, v: 1 }); gest.done = true; drawEd(); renderGrid(); save(); navigator.vibrate && navigator.vibrate(15); }, 450);
  });
  edCv.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gest && gest.pinch && ptr.size >= 2) {
      const [a, b] = [...ptr.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const cw = Math.max(8, Math.min(90, gest.cw0 * d / gest.d0)); const r = edWrap.getBoundingClientRect(), fx = gest.mx - r.left;
      const ratio = cw / gest.cw0; ED.cw = cw; edLayout(); edWrap.scrollLeft = (gest.sl + fx - ED.lw) * ratio + ED.lw - fx - (mx - gest.mx); edWrap.scrollTop = gest.st - (my - gest.my); drawEd(); return;
    }
    if (!gest || gest.pinch) return;
    if (!gest.moved && Math.hypot(e.clientX - gest.x0, e.clientY - gest.y0) > 8) { gest.moved = true; clearTimeout(gest.lp); }
    if (gest.moved && sel.t > 0 && Math.abs(e.clientX - gest.x0) > Math.abs(e.clientY - gest.y0)) {   // alargar la nota
      const h = edHit(e); if (!h) return; const c = edClip(true), p = ED.rows[gest.h.row].p, t = gest.h.st / 4;
      if (!gest.changed) { snapshot(); gest.changed = true; if (!c.notes.find(n => n.p === p && Math.abs(n.t - t) < 0.01)) c.notes.push({ t, d: 0.25, p, v: 0.8 }); }
      const n = c.notes.find(n => n.p === p && Math.abs(n.t - t) < 0.01); if (n) n.d = Math.max(0.25, (h.st - gest.h.st + 1) / 4); drawEd(); e.preventDefault();
    }
  });
  function endPtr(e) {
    ptr.delete(e.pointerId); if (!gest) return;
    if (gest.pinch) { if (ptr.size === 0) gest = null; return; }
    clearTimeout(gest.lp);
    if (!gest.moved && !gest.done) {   // toque: poner o quitar
      const c = edClip(true); if (c) { snapshot(); const p = ED.rows[gest.h.row].p, t = gest.h.st / 4, i = c.notes.findIndex(n => n.p === p && t >= n.t - 0.01 && t < n.t + Math.max(0.25, sel.t === 0 ? 0.25 : n.d) - 0.01);
        if (i >= 0) c.notes.splice(i, 1); else { c.notes.push({ t, d: sel.t === 0 ? 0.25 : 0.5, p, v: 0.8 }); if (actx) { playNoteNow(sel.t, p, 0.8, 'ed', true); setTimeout(() => padUp('ed'), 200); } } c.notes.sort((a, b) => a.t - b.t); }
      renderGrid(); save();
    } else if (gest.changed) { renderGrid(); save(); }
    gest = null; drawEd();
  }
  edCv.addEventListener('pointerup', endPtr);
  edCv.addEventListener('pointercancel', e => { ptr.delete(e.pointerId); if (gest && !gest.pinch) { clearTimeout(gest.lp); gest = null; } else if (gest && ptr.size === 0) gest = null; });   // el navegador se ha quedado el gesto (desplazamiento): no es un toque
  edWrap.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = edWrap.getBoundingClientRect(), fx = e.clientX - r.left, old = ED.cw; ED.cw = Math.max(8, Math.min(90, ED.cw * (e.deltaY < 0 ? 1.15 : 0.87))); const sl = edWrap.scrollLeft; edLayout(); edWrap.scrollLeft = (sl + fx - ED.lw) * ED.cw / old + ED.lw - fx; }, { passive: false });
  $('zIn').onclick = () => { ED.cw = Math.min(90, ED.cw * 1.25); edLayout(); };
  $('zOut').onclick = () => { ED.cw = Math.max(8, ED.cw / 1.25); edLayout(); };
  $('edBars').onchange = () => { const c = edClip(); if (c) { c.bars = +$('edBars').value; renderGrid(); save(); } edLayout(); };
  $('edUndo').onclick = () => { const c = edClip(); const u = ED.undo.pop(); if (c && u != null) { c.notes = JSON.parse(u); renderGrid(); drawEd(); save(); } };
  $('edClear').onclick = () => { const c = edClip(); if (!c) return; if (!confirm('¿Vaciar el clip?')) return; snapshot(); if (sel.t === 4) delete S.scenes[sel.s].clips.loop; else c.notes = []; renderGrid(); edLayout(); save(); };
  $('edCopy').onclick = () => { const c = edClip(); if (c) { clipboard = { t: sel.t, c: JSON.parse(JSON.stringify(c)) }; toast('Clip copiado'); } };
  $('edPaste').onclick = () => { if (!clipboard) return toast('No hay nada copiado'); if (clipboard.t !== sel.t && (clipboard.t === 0 || sel.t === 0 || sel.t === 4 || clipboard.t === 4)) return toast('Ese clip es de otro tipo de pista'); snapshot(); S.scenes[sel.s].clips[TR[sel.t].id] = JSON.parse(JSON.stringify(clipboard.c)); renderGrid(); edLayout(); save(); };

  /* ============ vista GENERAR ============ */
  function fillGen() {
    $('gStyle').replaceChildren(...DH.STYLES.map(s => new Option(s.name, s.id))); $('gStyle').value = S.style;
    $('gRoot').replaceChildren(...DH.NOTA.map((n, i) => new Option(n, i))); $('gRoot').value = S.root;
    $('gScale').replaceChildren(...DH.SCALES.map((s, i) => new Option(s.name, i))); $('gScale').value = S.scale;
    $('gProg').replaceChildren(new Option('La del estilo', ''), ...DH.PROGS.map((p, i) => new Option(p.name, i))); $('gProg').value = S.prog == null ? '' : S.prog;
    $('gDens').value = S.dens; $('gSeed').value = S.seed; $('gGroove').checked = S.useGrooves; $('gSounds').checked = S.sounds; updGen();
  }
  function updGen() {
    const st = DH.STYLES.find(s => s.id === $('gStyle').value) || DH.STYLES[0];
    $('gRef').textContent = 'Inspirado en: ' + st.ref + ' · ' + st.bpm + ' BPM · bajo «' + st.bassPreset + '»' + (st.synth ? ' · sinte «' + st.synth[1] + '»' : '') + (st.keys ? ' · teclas «' + st.keys[1] + '»' : '');
    const n = DH.grooves.list.filter(g => g.kind === 'groove').length; $('gGroove').disabled = !n; $('gGrooveN').textContent = n ? '(' + n + ' grooves cargados)' : '(carga el zip de MIDIs en Sonidos)';
  }
  function readGen() { S.style = $('gStyle').value; S.root = +$('gRoot').value; S.scale = +$('gScale').value; S.prog = $('gProg').value === '' ? null : +$('gProg').value; S.dens = +$('gDens').value; S.seed = +$('gSeed').value || 1; S.useGrooves = $('gGroove').checked; S.sounds = $('gSounds').checked; }
  $('gStyle').onchange = () => { const st = DH.STYLES.find(s => s.id === $('gStyle').value); $('gScale').value = st.scale; updGen(); };
  $('gDice').onclick = () => { $('gSeed').value = Math.floor(Math.random() * 99999) + 1; };
  function genOpts(sec) { return { style: S.style, root: S.root, scale: S.scale, prog: S.prog, seed: S.seed, dens: S.dens, useGrooves: S.useGrooves && DH.grooves.list.length > 0, bpm: S.bpm, sec }; }
  function applyStyleSounds() {
    const st = DH.STYLES.find(s => s.id === S.style); if (!st) return; setBpm(st.bpm);
    if (HAS_BH) { S.bass.preset = bhPresetIdx(st.bassPreset); S.bass.vals = null; if (bassNode) bassNode.bank(0, bassVals()); }
    if (st.synth) S.synth.preset = synthIdx(st.synth[1]); if (st.keys) S.keys.preset = synthIdx(st.keys[1]); applySynths(); fillSounds();
  }
  $('gSong').onclick = () => {
    readGen(); const has = S.scenes.some(sc => ['drums', 'bass', 'synth', 'keys'].some(k => sc.clips[k]));
    if (has && !confirm('Se sustituyen las escenas de la canción (los loops grabados se conservan). ¿Seguir?')) return;
    if (S.sounds) applyStyleSounds();
    const scenes = DH.gen.song(genOpts());
    if (scenes.grooveSong) { setBpm(scenes.grooveSong.bpm); toast('Grooves de «' + scenes.grooveSong.song + '» (' + scenes.grooveSong.bpm + ' BPM)'); }
    scenes.forEach((g, i) => { if (!S.scenes[i]) S.scenes[i] = { name: g.name, reps: 1, clips: {} }; const sc = S.scenes[i]; sc.name = g.name; sc.reps = g.name === 'Intro' || g.name === 'Final' ? 1 : 2; for (const k of ['drums', 'bass', 'synth', 'keys']) { if (g.clips[k]) sc.clips[k] = g.clips[k]; else delete sc.clips[k]; } });
    sel = { s: 1, t: 0 }; renderGrid(); save(); if (!scenes.grooveSong) toast('Canción generada: ' + scenes.length + ' escenas · ' + (DH.STYLES.find(s => s.id === S.style) || {}).name); show('escenas');
  };
  function genClip(s, t) {
    if (t === 4) return false; const sc = S.scenes[s], sec = DH.SECTIONS.includes(sc.name) ? sc.name : 'Verso', cur = clipOf(s, t);
    const o = genOpts(sec); o.bars = cur ? cur.bars : (sec === 'Intro' || sec === 'Final' ? 2 : 4); o.seed = S.seed + s * 13 + t;
    const g = DH.gen.clip(TR[t].id, o); if (g.notes.length) sc.clips[TR[t].id] = { notes: g.notes, bars: o.bars, src: g.src }; else delete sc.clips[TR[t].id]; return true;
  }
  $('gScene').onclick = () => { readGen(); for (let t = 0; t < 4; t++) genClip(sel.s, t); renderGrid(); save(); toast('Escena «' + S.scenes[sel.s].name + '» generada'); };
  $('gClip').onclick = () => { readGen(); if (!genClip(sel.s, sel.t)) return toast('La columna Loop es para audio grabado'); renderGrid(); save(); toast(TR[sel.t].name + ' de «' + S.scenes[sel.s].name + '» generado'); };

  /* ============ vista MEZCLA ============ */
  const FXP = {
    drums: { 'Seco': {}, 'Sala': { rev: 0.25 }, 'Doktor': { drive: 0.3, rev: 0.15 }, 'Casete': { drive: 0.15 }, 'EBM seco': { drive: 0.2, rev: 0 } },
    bass: { 'Seco': {}, 'Hooky': { chorus: 0.5 }, 'Gallup flanger': { chorus: 0.5, drive: 0.1 }, 'Adams drive': { drive: 0.45 }, 'Dub gótico': { dly: 0.35 }, 'EBM': { drive: 0.35 }, 'Cold wave': { chorus: 0.3, rev: 0.2 }, 'Darkwave pluck': { chorus: 0.5, dly: 0.2 } },
    synth: { 'Seco': {}, 'Juno I': { chorus: 0.6 }, 'Juno II': { chorus: 0.7 }, 'Solina ensemble': { chorus: 0.9 }, 'Espacio Hannett': { dly: 0.3, rev: 0.4 }, 'Disintegration': { chorus: 0.6, rev: 0.6 }, 'Casete soviético': { drive: 0.15, chorus: 0.3 } },
    loop: { 'Seco': {}, 'Chorus': { chorus: 0.5 }, 'Delay': { dly: 0.3 }, 'Reverb': { rev: 0.35 }, 'Drive': { drive: 0.35 } }
  };
  FXP.keys = FXP.synth;
  function renderStrips() {
    const w = $('strips'); w.replaceChildren();
    TR.forEach((tr, i) => {
      const s = S.tracks[i], d = document.createElement('div'); d.className = 'card strip';
      d.innerHTML = '<h4><span style="color:' + tr.col + '">' + tr.name + '</span><small class="hint" data-k="volv"></small></h4>' +
        '<input type="range" min="-40" max="6" step="0.5" data-k="vol"><div class="ms"><button data-k="mute" class="m">M</button><button data-k="solo" class="s">S</button></div>' +
        '<div class="kv"><span>Pan</span></div><input type="range" min="-1" max="1" step="0.05" data-k="pan">' +
        '<div class="kv"><span>Efecto</span></div><select data-k="fx">' + Object.keys(FXP[tr.id]).map(k => '<option>' + k + '</option>').join('') + '</select>' +
        '<div class="kv"><span>Delay</span></div><input type="range" min="0" max="1" step="0.05" data-k="dly">' +
        '<div class="kv"><span>Reverb</span></div><input type="range" min="0" max="1" step="0.05" data-k="rev">' +
        '<div class="kv"><span>Drive</span></div><input type="range" min="0" max="1" step="0.05" data-k="drive">' +
        '<div class="kv"><span>Chorus</span></div><input type="range" min="0" max="1" step="0.05" data-k="chorus">';
      const upd = () => { d.querySelectorAll('[data-k]').forEach(el => { const k = el.dataset.k; if (k === 'volv') el.textContent = (s.vol > 0 ? '+' : '') + s.vol + ' dB'; else if (k === 'mute' || k === 'solo') el.classList.toggle('on', !!s[k]); else el.value = s[k]; }); };
      d.querySelectorAll('input,select').forEach(el => { el.oninput = el.onchange = () => { const k = el.dataset.k; if (k === 'fx') { s.fx = el.value; Object.assign(s, { chorus: 0, drive: 0 }, FXP[tr.id][el.value]); } else s[k] = +el.value; if (G) G.apply(S, S.bpm); upd(); save(); }; });
      d.querySelectorAll('button').forEach(el => { el.onclick = () => { const k = el.dataset.k; s[k] = !s[k]; if (G) G.apply(S, S.bpm); upd(); save(); }; });
      upd(); w.appendChild(d);
    });
    const m = S.master; $('mVol').value = m.vol; $('mComp').value = m.comp; $('mDiv').value = m.div; $('mFb').value = m.fb; $('mRev').value = m.rev; $('mTape').checked = m.tape;
  }
  [['mVol', 'vol'], ['mComp', 'comp'], ['mDiv', 'div'], ['mFb', 'fb'], ['mRev', 'rev']].forEach(([id, k]) => { $(id).oninput = $(id).onchange = () => { S.master[k] = +$(id).value; if (G) G.apply(S, S.bpm); save(); }; });
  $('mTape').onchange = () => { S.master.tape = $('mTape').checked; if (G) G.apply(S, S.bpm); save(); };

  /* ============ vista SONIDOS ============ */
  let packEntries = [];   // [[nombre, Blob]]
  function fillSounds() {
    $('dSrc').value = S.drums.src; $('dQual').value = S.drums.quality; $('dRoom').value = S.drums.room;
    // kits por pieza
    const k = $('kits'); k.replaceChildren();
    for (const p of DH.PIECES) {
      const avail = DH.BD_KITS[p.id].filter(kit => !packBd || packBd.maps[kit + ' ' + DH.BD_MAPNAME[p.id] + ' Close']);
      const l = document.createElement('label'); l.className = 'sm'; l.style.flex = '1 1 110px'; l.textContent = p.name; const s = document.createElement('select');
      (avail.length ? avail : DH.BD_KITS[p.id]).forEach(x => s.appendChild(new Option(x, x))); s.value = S.drums.kit[p.id] || s.options[0].value; S.drums.kit[p.id] = s.value;
      s.disabled = !(packBd && Object.keys(packBd.maps).length); s.onchange = () => { S.drums.kit[p.id] = s.value; if (drums) { syncDrums(drums); drums.prepare(p.notes).catch(() => {}); } save(); };
      l.appendChild(s); k.appendChild(l);
    }
    const tb = $('pieces'); tb.innerHTML = '<tr><td></td><td>Vol (dB)</td><td>Tono</td><td>Pan</td><td>M</td></tr>';
    DH.PIECES.forEach((p, i) => {
      const s = S.drums.piece[i], tr = document.createElement('tr');
      tr.innerHTML = '<td>' + p.name + '</td><td><input type="range" min="-24" max="12" step="0.5" data-k="vol"></td><td><input type="range" min="-12" max="12" step="0.5" data-k="pitch"></td><td><input type="range" min="-1" max="1" step="0.05" data-k="pan"></td><td><input type="checkbox" data-k="mute"></td>';
      tr.querySelectorAll('input').forEach(el => { const kk = el.dataset.k; if (el.type === 'checkbox') el.checked = s[kk]; else el.value = s[kk]; el.oninput = el.onchange = () => { s[kk] = el.type === 'checkbox' ? el.checked : +el.value; if (drums) syncDrums(drums); save(); }; el.ondblclick = () => { if (el.type !== 'checkbox') { s[kk] = 0; el.value = 0; if (drums) syncDrums(drums); save(); } }; });
      tb.appendChild(tr);
    });
    // bajo
    const bp = $('bPreset'); bp.replaceChildren();
    if (HAS_BH) {
      const g1 = document.createElement('optgroup'), g2 = document.createElement('optgroup'); g1.label = 'Sintetizados'; g2.label = 'Bajo eléctrico real';
      BH.PRESETS.forEach((p, i) => (p.v[0] >= BH.FIRST_REAL ? g2 : g1).appendChild(new Option(p.name, i))); bp.append(g2, g1); bp.value = S.bass.preset;
      const bc = $('bCtrls'); bc.replaceChildren(); const vals = bassVals();
      [['tone', 'Tono'], ['decay', 'Decay'], ['char', 'Carácter'], ['sub', 'Sub'], ['drive', 'Saturación'], ['comp', 'Compresión'], ['glide', 'Glide']].forEach(([id, name]) => {
        const i = BH.P[id], pr = BH.PARAMS[i], l = document.createElement('label'); l.textContent = name; const r = document.createElement('input'); r.type = 'range'; r.min = pr.min; r.max = pr.max; r.step = 0.01; r.value = vals[i];
        r.oninput = () => { vals[i] = +r.value; if (bassNode) bassNode.set(0, i, vals[i]); save(); }; l.appendChild(r); bc.appendChild(l);
      });
    } else bp.appendChild(new Option('BassHead no disponible', 0));
    for (const [sid, cid, key] of [['sPreset', 'sCtrls', 'synth'], ['kPreset', 'kCtrls', 'keys']]) {
      const s = $(sid); s.replaceChildren(...DH.SYNTH_PRESETS.map((p, i) => new Option(p.name, i))); s.value = S[key].preset;
      const c = $(cid); c.replaceChildren();
      [['cut', 'Brillo', 0.25, 2.5], ['atk', 'Ataque', 0.2, 4], ['rel', 'Suelta', 0.2, 4]].forEach(([k, n, a, b]) => { const l = document.createElement('label'); l.textContent = n; const r = document.createElement('input'); r.type = 'range'; r.min = a; r.max = b; r.step = 0.05; r.value = S[key][k]; r.oninput = () => { S[key][k] = +r.value; applySynths(); save(); }; l.appendChild(r); c.appendChild(l); });
    }
    $('lBars').value = S.loopIn.bars; $('lLat').value = S.loopIn.lat; $('lCount').checked = S.loopIn.count;
    packInfo();
  }
  $('bPreset').onchange = () => { if (!HAS_BH) return; S.bass.preset = +$('bPreset').value; S.bass.vals = null; if (bassNode) bassNode.bank(0, bassVals()); fillSounds(); save(); };
  $('sPreset').onchange = () => { S.synth.preset = +$('sPreset').value; applySynths(); save(); };
  $('kPreset').onchange = () => { S.keys.preset = +$('kPreset').value; applySynths(); save(); };
  $('dSrc').onchange = async () => { S.drums.src = $('dSrc').value; if (S.drums.src === 'bd' && !packEntries.length) toast('Carga antes los zips del paquete de Bedroom Drummer'); if (drums) { syncDrums(drums); if (S.drums.src === 'bd') prepPack(); } save(); };
  $('dQual').onchange = () => { S.drums.quality = $('dQual').value; if (drums) { syncDrums(drums); drums.cache.clear(); if (S.drums.src === 'bd') prepPack(); } save(); };
  $('dRoom').oninput = () => { S.drums.room = +$('dRoom').value; if (drums) syncDrums(drums); save(); };
  ['lBars', 'lLat'].forEach(id => $(id).onchange = () => { S.loopIn.bars = +$('lBars').value; S.loopIn.lat = +$('lLat').value; save(); });
  $('lCount').onchange = () => { S.loopIn.count = $('lCount').checked; save(); };
  $('lIn').onchange = () => { S.loopIn.dev = $('lIn').value; save(); };
  $('lPerm').onclick = async () => {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); } catch (e) { toast('Sin permiso para el micrófono: ' + e.message); }
    const ds = await navigator.mediaDevices.enumerateDevices(); const sel2 = $('lIn'); sel2.replaceChildren(new Option('Entrada por defecto', ''));
    ds.filter(d => d.kind === 'audioinput').forEach(d => sel2.appendChild(new Option(d.label || 'Entrada ' + d.deviceId.slice(0, 6), d.deviceId))); sel2.value = S.loopIn.dev;
    const pm = ds.find(d => d.kind === 'audioinput' && /pocket|sonicake/i.test(d.label)); if (pm && !S.loopIn.dev) { sel2.value = pm.deviceId; S.loopIn.dev = pm.deviceId; toast('Pocket Master encontrado'); save(); }
  };
  function packInfo() {
    const z = packEntries.length, bd = packBd; const kits = bd ? new Set(Object.keys(bd.maps).map(m => m.split(' ')[0])).size : 0;
    $('packInfo').innerHTML = z ? '<b>Paquete cargado:</b> ' + z + ' zips · ' + (bd ? Object.keys(bd.maps).length + ' mapas de ' + kits + ' kits · ' + bd.oneshots.length + ' one-shots · ' : '') + DH.grooves.list.length + ' MIDIs. Muestras preparadas: ' + (drums ? drums.cache.size : 0) + '.' :
      'Los sonidos de Bedroom Drummer son tuyos y no van en la app (el portal es público): cárgalos una vez desde los zips de tu repositorio privado <b>sampledhead-recursos</b> (carpeta bedroom-drummer/audio: los BedroomDrummer_FLAC_*.zip y BedroomDrummer_MidiFiles.zip). Se guardan en este dispositivo.';
  }
  async function loadPackFromDb() {
    try { const ks = (await dbKeys('packs')) || []; packEntries = []; for (const k of ks) { const b = await dbGet('packs', k); if (b) packEntries.push([k, b]); } } catch (e) { console.warn('[DarkHead] paquetes', e); }
    if (packEntries.length) await indexPack();
  }
  async function indexPack() {
    const bar = $('packBar'); step('indexar paquete ' + packEntries.length);
    const bd = packBd = await DH.indexPack(packEntries, (k, n) => { bar.style.width = (k / n * 100) + '%'; });
    if (drums) { drums.bd = bd; drums.cache.clear(); syncDrums(drums); }
    DH.grooves.list = [];
    for (const m of bd.midis) {
      try { const u8 = await DH.zip.read(bd.zips[m.zip].blob, m.entry), mid = DH.midi.parse(u8), info = DH.grooves.parseName(m.name); const end = mid.notes.reduce((a, n) => Math.max(a, n.t + n.d), 0);
        DH.grooves.list.push(Object.assign(info, { name: m.name.split('/').pop(), ts: mid.ts, kind: /fill/i.test(m.name) ? 'fill' : 'groove', notes: mid.notes.map(n => ({ t: n.t, d: n.d, p: n.p, v: n.v })), bars: Math.max(1, Math.ceil(end / 4 - 0.01)) })); } catch (e) { console.warn('[DarkHead] MIDI', m.name, e); }
    }
    bar.style.width = '100%'; setTimeout(() => bar.style.width = '0', 800); step('paquete: ' + Object.keys(bd.maps).length + ' mapas, ' + DH.grooves.list.length + ' MIDIs');
    fillSounds(); updGen();
  }
  let packBd = null;
  $('packIn').onchange = async () => {
    const fs = [...$('packIn').files]; $('packIn').value = ''; if (!fs.length) return;
    try {
      for (const f of fs) { await dbPut('packs', f.name, f); const i = packEntries.findIndex(e => e[0] === f.name); if (i >= 0) packEntries[i] = [f.name, f]; else packEntries.push([f.name, f]); }
      toast(fs.length + ' zip(s) guardados en este dispositivo'); await indexPack();
      if (drums && drums.hasPack()) { S.drums.src = 'bd'; $('dSrc').value = 'bd'; syncDrums(drums); prepPack(); save(); }
    } catch (e) { reportError('cargar paquete', e); }
  };
  $('packDel').onclick = async () => { if (!packEntries.length || !confirm('¿Borrar de este dispositivo los zips de Bedroom Drummer? (Siguen en tu repositorio.)')) return; for (const [k] of packEntries) await dbDel('packs', k); packEntries = []; packBd = null; DH.grooves.list = []; if (drums) { drums.bd = null; drums.cache.clear(); } S.drums.src = 'synth'; fillSounds(); updGen(); save(); };
  async function prepPack() {
    await ensureAudio(); if (!drums.hasPack()) return toast('Carga antes los zips del paquete');
    const bar = $('packBar'); const n = await drums.prepare(null, (d, t) => { bar.style.width = (d / t * 100) + '%'; }); bar.style.width = '0'; packInfo(); toast('Batería lista (' + drums.cache.size + ' muestras)');
  }
  $('packPrep').onclick = () => prepPack().catch(e => reportError('preparar sonidos', e));

  /* ============ grabar un loop (columna Loop) ============ */
  let recOn = false, recLoop = null;
  const RECPROC = 'class R extends AudioWorkletProcessor{process(i){const x=i[0];if(x&&x.length){this.port.postMessage({f:currentFrame,ch:x.map(c=>c.slice())});}return true}}registerProcessor("dh-rec",R);';
  async function startLoopRec() {
    await ensureAudio(); const s = sel.s;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: S.loopIn.dev ? { exact: S.loopIn.dev } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });
    if (!startLoopRec.mod) { const u = URL.createObjectURL(new Blob([RECPROC], { type: 'application/javascript' })); startLoopRec.mod = actx.audioWorklet.addModule(u).catch(() => actx.audioWorklet.addModule('data:text/javascript;base64,' + btoa(RECPROC))); }
    await startLoopRec.mod;
    const src = actx.createMediaStreamSource(stream), node = new AudioWorkletNode(actx, 'dh-rec', { numberOfInputs: 1, numberOfOutputs: 0 }); src.connect(node);
    const chunks = []; node.port.onmessage = e => chunks.push(e.data);
    const bars = S.loopIn.bars; let startB;
    if (!T.playing) {   // arranca la escena con un compás de claqueta
      const pre = S.loopIn.count ? 4 : 0; T.t0 = actx.currentTime + 0.1 + pre * spb(); T.sched = -pre; T.playing = true; T.play = TR.map((_, t) => t !== 4 && clipOf(s, t) ? { s, start: 0 } : null); T.q = TR.map(() => null);
      clearInterval(T.timer); T.timer = setInterval(tick, 25); $('play').classList.add('on'); startB = 0;
      for (let i = 0; i < pre; i++) click(timeOf(-pre + i), i === 0);
    } else startB = nextBar(beatOf(actx.currentTime));
    const endB = startB + bars * 4; recLoop = { stream, node, src, chunks, s, startB, endB };
    toast('Grabando ' + bars + ' compás(es) en «' + S.scenes[s].name + '»…'); $('rec').classList.add('on');
    const wait = () => { if (!recLoop) return; if (actx.currentTime > timeOf(endB) + 0.4 + (actx.outputLatency || 0)) finishLoopRec(); else setTimeout(wait, 50); }; wait();
  }
  function click(t, acc) { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = acc ? 1600 : 1000; g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.06); }
  function cancelLoopRec() { if (!recLoop) return; recLoop.stream.getTracks().forEach(t => t.stop()); recLoop.src.disconnect(); recLoop = null; $('rec').classList.toggle('on', recOn); }
  function finishLoopRec() {
    const R = recLoop; recLoop = null; R.stream.getTracks().forEach(t => t.stop()); R.src.disconnect();
    const sr = actx.sampleRate, lat = (actx.outputLatency || 0) + (actx.baseLatency || 0) + S.loopIn.lat / 1000;
    const f0 = Math.round((timeOf(R.startB) + lat) * sr), n = Math.round((R.endB - R.startB) * spb() * sr), C = Math.min(2, R.chunks[0] ? R.chunks[0].ch.length : 1);
    const ch = Array.from({ length: C }, () => new Float32Array(n));
    for (const c of R.chunks) { const o = c.f - f0; for (let k = 0; k < C; k++) { const x = c.ch[k] || c.ch[0]; for (let i = 0; i < x.length; i++) { const j = o + i; if (j >= 0 && j < n) ch[k][j] = x[i]; } } }
    let pk = 0; for (const x of ch) for (const v of x) pk = Math.max(pk, Math.abs(v));
    const id = 'a' + Date.now().toString(36); AUDIO[id] = { sr, ch }; S.scenes[R.s].clips.loop = { audio: id, bars: (R.endB - R.startB) / 4, name: 'Loop' };
    if (T.playing) T.q[4] = { s: R.s, at: R.endB + Math.ceil((actx.currentTime - timeOf(R.endB)) / spb() / 4 + 1e-6) * 4 };
    $('rec').classList.toggle('on', recOn); renderGrid(); save();
    toast(pk < 0.003 ? 'Grabado, pero casi sin señal: revisa la entrada' : 'Loop grabado (' + (R.endB - R.startB) / 4 + ' compases)');
  }
  $('rec').onclick = async () => {
    if (sel.t === 4) { if (recLoop) return cancelLoopRec(); try { await startLoopRec(); } catch (e) { toast('No se pudo grabar: ' + e.message); console.error(e); } return; }
    recOn = !recOn; $('rec').classList.toggle('on', recOn); toast(recOn ? 'Grabar notas: lo que toques en Pads entra en el clip' : 'Grabación de notas apagada');
  };

  /* ============ exportar ============ */
  function arrangement(onlyScene) {   // [{s, start, len}] en negras
    const out = []; let b = 0;
    const list = onlyScene != null ? [onlyScene] : S.scenes.map((_, s) => s).filter(s => TR.some((_, t) => clipOf(s, t)));
    for (const s of list) { const len = sceneBeats(s), reps = onlyScene != null ? 2 : (S.scenes[s].reps || 1); out.push({ s, start: b, len: len * reps }); b += len * reps; }
    return { parts: out, beats: b };
  }
  function notesOver(t, A) {   // notas de una pista a lo largo del arreglo
    const out = [];
    for (const p of A.parts) { const c = clipOf(p.s, t); if (!c || t === 4) continue; const L = clipBeats(c); for (let k = 0; k * L < p.len; k++) for (const n of c.notes || []) { const tb = k * L + n.t; if (tb < p.len && n.t < L) out.push({ t: p.start + tb, d: Math.min(n.d, p.len - tb), p: n.p, v: n.v }); } }
    return out;
  }
  function midiBlob(A) { const tr = [{ name: 'Batería (mapa Bedroom Drummer)', ch: 9 }, { name: 'Bajo', ch: 0 }, { name: 'Sinte', ch: 1 }, { name: 'Teclas', ch: 2 }].map((x, t) => Object.assign(x, { notes: notesOver(t, A) })).filter(x => x.notes.length); return new Blob([DH.midi.write(tr, S.bpm)], { type: 'audio/midi' }); }
  async function render(A, only) {
    await ensureAudio(); if (S.drums.src === 'bd' && drums.hasPack()) await drums.prepare([...new Set(notesOver(0, A).map(n => n.p))]);
    const sr = 44100, secs = A.beats * spb() + 3, oc = new OfflineAudioContext(2, Math.ceil(secs * sr), sr);
    const g = buildGraph(oc), e = makeEngines(oc, g); e.d.bd = drums.bd; e.d.cache = drums.cache; syncDrums(e.d); e.d.decode = async () => null;
    const s1 = e.s1, s2 = e.s2; s1.setPreset(S.synth.preset); Object.assign(s1, { cut: S.synth.cut, atk: S.synth.atk, rel: S.synth.rel }); s2.setPreset(S.keys.preset); Object.assign(s2, { cut: S.keys.cut, atk: S.keys.atk, rel: S.keys.rel });
    const st = JSON.parse(JSON.stringify(S)); if (only != null) st.tracks.forEach((t, i) => { t.mute = i !== only; t.solo = false; }); g.apply(st, S.bpm);
    const t0 = 0.05, tm = b => t0 + b * spb(), eng = { drums: e.d, synth: s1, keys: s2, bassNode: null, bassFallback: null };
    for (let t = 0; t < 4; t++) { if (only != null && only !== t) continue; if (t === 1) continue; for (const n of notesOver(t, A)) fire(t, n, tm(n.t), n.d * spb(), eng); }
    if (only == null || only === 1) {
      const bn = notesOver(1, A);
      if (bn.length) {
        if (HAS_BH && BH.isReady()) { const ev = []; bn.forEach((n, i) => { ev.push({ t: tm(n.t), on: true, b: 0, note: n.p, vel: n.v, idx: 100 + (i % 400) }, { t: tm(n.t) + n.d * spb() * 0.97, on: false, note: n.p, idx: 100 + (i % 400) }); });
          const x = BH.render({ sr, frames: Math.ceil(secs * sr), bpm: S.bpm, banks: { 0: bassVals() }, events: ev }); const b = oc.createBuffer(1, x.length, sr); b.copyToChannel(x, 0); const s = oc.createBufferSource(); s.buffer = b; s.connect(g.tracks[1].in); s.start(0); }
        else { const fb = new DH.Synth(oc, g.tracks[1].in); fb.setPreset(synthIdx('Lead Odyssey')); bn.forEach(n => fb.noteOn(n.p, n.v, tm(n.t), n.d * spb(), g.tracks[1].in)); }
      }
    }
    if (only == null || only === 4) for (const p of A.parts) { const c = clipOf(p.s, 4); if (!c || !c.audio || !AUDIO[c.audio]) continue; const L = clipBeats(c), b = audioBuffer(oc, c.audio); for (let k = 0; k * L < p.len; k++) { const s = oc.createBufferSource(); s.buffer = b; s.connect(g.tracks[4].in); s.start(tm(p.start + k * L), 0, Math.min(L, p.len - k * L) * spb()); } }
    const out = await oc.startRendering(), L = out.getChannelData(0), R2 = out.getChannelData(1);
    let pk = 0; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R2[i]));
    if (pk > 0.891) { const k = 0.891 / pk; for (let i = 0; i < L.length; i++) { L[i] *= k; R2[i] *= k; } step('exportar: bajado ' + (20 * Math.log10(k)).toFixed(1) + ' dB para no recortar'); }
    return [L, R2];
  }
  function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  const fname = () => (S.name || 'DarkHead').replace(/[^\wáéíóúñÁÉÍÓÚÑ .-]+/g, '').trim().replace(/\s+/g, '_') || 'DarkHead';
  async function busy(msg, fn) { toast(msg); try { await fn(); } catch (e) { reportError(msg, e); } }
  $('eMidiSong').onclick = () => { const A = arrangement(); if (!A.parts.length) return toast('No hay nada que exportar'); dl(midiBlob(A), fname() + '.mid'); };
  $('eMidiScene').onclick = () => dl(midiBlob(arrangement(sel.s)), fname() + '_' + S.scenes[sel.s].name.replace(/\s+/g, '_') + '.mid');
  $('eWavSong').onclick = () => busy('Creando el WAV de la canción…', async () => { const A = arrangement(); if (!A.parts.length) return toast('No hay nada que exportar'); dl(DH.wav(await render(A), 44100), fname() + '.wav'); toast('WAV listo'); });
  $('eWavScene').onclick = () => busy('Creando el WAV de la escena…', async () => { dl(DH.wav(await render(arrangement(sel.s)), 44100), fname() + '_' + S.scenes[sel.s].name.replace(/\s+/g, '_') + '.wav'); toast('WAV listo'); });
  $('eStems').onclick = () => busy('Creando las pistas sueltas (una a una)…', async () => {
    const A = arrangement(); if (!A.parts.length) return toast('No hay nada que exportar'); const files = [];
    for (let t = 0; t < TR.length; t++) { if (t < 4 ? !notesOver(t, A).length : !A.parts.some(p => clipOf(p.s, 4))) continue; const w = DH.wav(await render(A, t), 44100); files.push({ name: fname() + '/' + (t + 1) + '_' + TR[t].name + '.wav', data: new Uint8Array(await w.arrayBuffer()) }); }
    files.push({ name: fname() + '/' + fname() + '.mid', data: new Uint8Array(await midiBlob(A).arrayBuffer()) });
    files.push({ name: fname() + '/LEEME.txt', data: new TextEncoder().encode('DarkHead ' + VERSION + ' · ' + S.bpm + ' BPM · ' + DH.NOTA[S.root] + ' ' + DH.SCALES[S.scale].name + '\n\nArrastra los WAV a Ableton Live (empiezan todos en el compás 1, con ' + S.bpm + ' BPM).\nEl MIDI lleva la batería con el mapa de notas de Bedroom Drummer: en una pista MIDI con el plugin Bedroom Drummer suena igual (canal 10).\nEscenas: ' + A.parts.map(p => S.scenes[p.s].name + ' ×' + Math.round(p.len / sceneBeats(p.s))).join(', ') + '\n') });
    dl(DH.zip.make(files), fname() + '_pistas.zip'); toast('Pistas listas');
  });

  /* ============ proyectos ============ */
  let saveT = 0;
  function save() { clearTimeout(saveT); saveT = setTimeout(() => { dbPut('projects', '__auto__', { S, AUDIO, ts: Date.now() }).catch(e => console.warn('[DarkHead] autoguardado', e)); }, 800); }
  function loadState(o) { const d = newState(); S = Object.assign(d, o.S || o); S.drums = Object.assign(d.drums, S.drums); S.master = Object.assign(d.master, S.master); S.loopIn = Object.assign(d.loopIn, S.loopIn); AUDIO = o.AUDIO || {}; bufCache.clear(); sel = { s: Math.min(1, S.scenes.length - 1), t: 0 }; applyAll(); }
  function applyAll() { $('bpm').value = S.bpm; if (G) G.apply(S, S.bpm); if (drums) syncDrums(drums); applySynths(); if (bassNode && HAS_BH) bassNode.bank(0, bassVals()); fillGen(); fillSounds(); renderStrips(); renderGrid(); renderPads(); }
  $('mNew').onclick = () => { if (!confirm('¿Proyecto nuevo? Lo que no hayas guardado en «Mis proyectos» se pierde.')) return; stopAll(); S = newState(); AUDIO = {}; bufCache.clear(); sel = { s: 1, t: 0 }; applyAll(); save(); };
  $('mSave').onclick = async () => { const n = prompt('Nombre del proyecto:', S.name || 'Sin título'); if (!n) return; S.name = n; try { await dbPut('projects', 'p:' + n, { S, AUDIO, ts: Date.now() }); toast('Guardado en «Mis proyectos»'); save(); } catch (e) { reportError('guardar', e); } };
  $('mOpen').onclick = async () => {
    const ks = ((await dbKeys('projects')) || []).filter(k => String(k).startsWith('p:'));
    dialog('<h2>Mis proyectos</h2><div class="plist">' + (ks.length ? ks.map(k => '<button class="btn" data-k="' + esc(k) + '"><span>' + esc(k.slice(2)) + '</span><span>Abrir</span></button>').join('') : '<p class="hint">Aún no hay proyectos guardados.</p>') + '</div><div class="row"><button class="btn" id="plClose">Cerrar</button></div>');
    $('plClose').onclick = closeDlg;
    $('dlgIn').querySelectorAll('[data-k]').forEach(b => b.onclick = async () => { const o = await dbGet('projects', b.dataset.k); if (o) { stopAll(); loadState(o); save(); toast('Abierto: ' + b.dataset.k.slice(2)); } closeDlg(); });
  };
  const pcm16 = x => { const b = new Int16Array(x.length); for (let i = 0; i < x.length; i++) b[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); let s = ''; const u = new Uint8Array(b.buffer); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const unpcm = s => { const t = atob(s), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); const b = new Int16Array(u.buffer), x = new Float32Array(b.length); for (let i = 0; i < b.length; i++) x[i] = b[i] / 32768; return x; };
  $('mDl').onclick = () => { const A = {}; for (const k in AUDIO) A[k] = { sr: AUDIO[k].sr, ch: AUDIO[k].ch.map(pcm16) }; dl(new Blob([JSON.stringify({ darkhead: 1, version: VERSION, S, AUDIO16: A })], { type: 'application/json' }), fname() + '.darkhead'); };
  $('openFileIn').onchange = async () => { const f = $('openFileIn').files[0]; $('openFileIn').value = ''; if (!f) return; try { const o = JSON.parse(await f.text()); const A = {}; for (const k in o.AUDIO16 || {}) A[k] = { sr: o.AUDIO16[k].sr, ch: o.AUDIO16[k].ch.map(unpcm) }; stopAll(); loadState({ S: o.S, AUDIO: A }); save(); toast('Proyecto abierto'); } catch (e) { reportError('abrir archivo', e); } };
  async function audioToLoop(buf, name) {
    const s = sel.s, ch = []; for (let i = 0; i < Math.min(2, buf.numberOfChannels); i++) ch.push(buf.getChannelData(i).slice());
    const id = 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1e3); AUDIO[id] = { sr: buf.sampleRate, ch };
    const bars = Math.max(1, Math.round(buf.duration / spb() / 4)); S.scenes[s].clips.loop = { audio: id, bars, name: (name || 'Audio').slice(0, 24) };
    renderGrid(); save(); toast('Audio en Loop de «' + S.scenes[s].name + '» (' + bars + ' compases a ' + S.bpm + ' BPM' + (Math.abs(buf.duration - bars * 4 * spb()) > 0.08 ? '; no cuadra exacto con el tempo' : '') + ')');
  }
  $('impIn').onchange = async () => { const f = $('impIn').files[0]; $('impIn').value = ''; if (!f) return; try { await ensureAudio(); const b = await actx.decodeAudioData(await f.arrayBuffer()); await audioToLoop(b, f.name.replace(/\.[^.]+$/, '')); } catch (e) { reportError('importar audio', e); } };

  /* ============ menú común, diálogos y vistas ============ */
  let curView = 'escenas';
  function show(v) { curView = v; document.querySelectorAll('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v)); document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); if (v === 'editar') { if (sel.t !== 4) edClip(true); edLayout(); } if (v === 'pads') { $('padTrack').value = padT = Math.min(sel.t, 3); renderPads(); } if (v === 'mezcla') renderStrips(); if (v === 'generar') updGen(); }
  document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => show(b.dataset.v));
  let toastT = 0; function toast(m) { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => t.style.display = 'none', 3200); }
  function dialog(html) { $('dlgIn').innerHTML = html; $('dlg').classList.add('on'); }
  function closeDlg() { $('dlg').classList.remove('on'); }
  $('dlg').onclick = e => { if (e.target === $('dlg')) closeDlg(); };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function guide() {
    dialog('<h2>DarkHead · guía rápida</h2><ol style="padding-left:18px;line-height:1.5">' +
      '<li><b>Generar</b>: elige estilo (post-punk, cold wave, darkwave, EBM, gótico, punk…), tonalidad y escala, y pulsa «Generar canción completa».</li>' +
      '<li><b>Escenas</b>: toca el nombre de una escena para lanzarla (entra al empezar el compás). Toca un clip para elegirlo; otra vez, para lanzarlo solo; dos toques, para editarlo. «▶ Canción» toca las escenas en orden.</li>' +
      '<li><b>Pads</b>: toca en directo la pista elegida. Con ● y la música sonando, lo que toques se graba en el clip.</li>' +
      '<li><b>Editar</b>: rejilla de notas del clip elegido (pellizco para ampliar).</li>' +
      '<li><b>Loop</b>: elige una casilla de la columna Loop y pulsa ● para grabar bajo o guitarra (Pocket Master por USB).</li>' +
      '<li><b>Sonidos</b>: batería sintética o tu Bedroom Drummer (carga los zips una vez), bajo con el motor de BassHead (sintes y bajo eléctrico real), sintes y teclas.</li>' +
      '<li><b>Exportar</b> (☰): MIDI, WAV y pistas sueltas para Ableton. El MIDI de la batería usa el mapa de notas de Bedroom Drummer.</li></ol>' +
      '<p class="hint">Versión ' + VERSION + ' · primera versión de pruebas.</p><div class="row"><button class="btn pri" id="gdOk">Entendido</button></div>');
    $('gdOk').onclick = closeDlg;
  }
  $('hGuide').onclick = guide;
  function sceneItem() { return (async () => { const ch = await render(arrangement(sel.s)); const b = new AudioBuffer({ numberOfChannels: 2, length: ch[0].length, sampleRate: 44100 }); b.copyToChannel(ch[0], 0); b.copyToChannel(ch[1], 1); return [{ name: 'DarkHead · ' + S.scenes[sel.s].name, kind: 'loop', audio: b, bpm: S.bpm }]; })(); }
  function setupMenu() {
    if (window.SH && SH.ui && SH.ui.menu) {
      SH.ui.menu({
        me: 'darkhead', name: 'DarkHead', version: VERSION, button: '#menuBtn',
        proyecto: [{ click: '#mNew', icon: '＋' }, { click: '#mSave', icon: '💾', pri: true }, { click: '#mOpen', icon: '📂' }, { click: '#mDl', icon: '⬇' }, { click: '#mOpenFile', icon: '📄' }],
        importar: [{ click: '#mImp', icon: '🎸' }, { label: 'Paquete de Bedroom Drummer (zips)…', icon: '🥁', run: () => $('packIn').click() }],
        exportar: [{ click: '#eStems', icon: '🎛', pri: true }, { click: '#eMidiSong', icon: '♫' }, { click: '#eMidiScene', icon: '♫' }, { click: '#eWavSong', icon: '🔊' }, { click: '#eWavScene', icon: '🔊' }],
        apps: { kinds: ['loop'], provide: sceneItem, accept: async items => { await ensureAudio(); for (const it of items) { let b = it.audio; if (!b && it.wav) b = await actx.decodeAudioData(it.wav.slice(0)); if (b) await audioToLoop(b, it.name); } return true; } },
        ajustes: [{ label: 'Sonidos y entradas', icon: '🔊', run: () => show('sonidos') }],
        guide, report: () => reportDl()
      });
    } else $('menuBtn').onclick = () => { dialog('<h2>Menú</h2><div class="plist">' + ['mNew', 'mSave', 'mOpen', 'mDl', 'eStems', 'eMidiSong', 'eWavSong', 'hGuide'].map(id => '<button class="btn" data-id="' + id + '"><span>' + $(id).textContent + '</span></button>').join('') + '</div>'); $('dlgIn').querySelectorAll('[data-id]').forEach(b => b.onclick = () => { closeDlg(); $(b.dataset.id).click(); }); };
  }

  /* ============ cabecera ============ */
  $('play').onclick = () => { if (T.playing) stopAll(); else launchScene(sel.s); };
  $('stop').onclick = stopAll;
  $('bpm').onchange = () => setBpm($('bpm').value);
  ['rep1', 'rep2'].forEach(id => $(id).onclick = () => reportDl());
  $('ver1').textContent = $('ver2').textContent = 'DarkHead ' + VERSION;
  $('padTrack').replaceChildren(...TR.slice(0, 4).map((t, i) => new Option(t.name, i)));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && actx && actx.state === 'suspended') actx.resume().catch(() => {}); });

  /* ============ arranque ============ */
  (async () => {
    step('inicio ' + VERSION);
    try { const o = await dbGet('projects', '__auto__'); if (o && o.S) loadState(o); else applyAll(); } catch (e) { console.warn('[DarkHead] estado', e); applyAll(); }
    setupMenu(); uiLoop();
    loadPackFromDb().catch(e => console.warn(e));
    if (!S.scenes.some(sc => Object.keys(sc.clips).length)) setTimeout(() => toast('Empieza en «Generar»: elige un estilo y pulsa «Generar canción completa»'), 600);
  })();
  window.DarkHead = { get G() { return G; }, get S() { return S; }, get T() { return T; }, get drums() { return drums; }, get actx() { return actx; }, ensureAudio, launchScene, stopAll, render, arrangement, midiBlob, show, renderGrid, genClip, VERSION };
})();
