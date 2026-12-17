/* DarkHead — generadores (batería, bajo, sinte y teclas) por estilo, y canción completa por escenas.
 * Notas en negras: {t, d, p, v}. Batería con el mapa de notas de Bedroom Drummer (DH.PIECES).
 * Los estilos son aproximaciones inspiradas en bandas (patrón, registro, sonido), no copias. */
(function (G) {
  'use strict';
  const DH = G.DH;

  DH.SCALES = [
    { name: 'Menor natural', st: [0, 2, 3, 5, 7, 8, 10] },
    { name: 'Frigio', st: [0, 1, 3, 5, 7, 8, 10] },
    { name: 'Dórico', st: [0, 2, 3, 5, 7, 9, 10] },
    { name: 'Menor armónica', st: [0, 2, 3, 5, 7, 8, 11] },
    { name: 'Pentatónica menor', st: [0, 3, 5, 7, 10], harm: 0 }
  ];
  DH.PROGS = [
    { name: 'i – VI – VII', d: [0, 5, 6, 6] }, { name: 'i – iv', d: [0, 0, 3, 3] }, { name: 'i – bII (frigio)', d: [0, 0, 1, 1] },
    { name: 'i – bVII – VI', d: [0, 6, 5, 5] }, { name: 'Pedal en la tónica', d: [0, 0, 0, 0] }, { name: 'Dos acordes: i – VI', d: [0, 5, 0, 5] },
    { name: 'i – VI – III – VII', d: [0, 5, 2, 6] }, { name: 'i – iv – v', d: [0, 3, 4, 4] }, { name: 'i – IV (dórico)', d: [0, 0, 3, 3] }, { name: 'i – v – VI – iv', d: [0, 4, 5, 3] }
  ];
  // patrones de batería: 16 pasos por compás; x acento, o normal, . fantasma
  const DP = {
    jd: { 36: 'x-------x-x-----', 38: '----x-------x---', 57: 'o-o-o-o-o-o-o-o-', 51: '--------------o-' },
    cure: { 36: 'x-----x-x-------', 38: '----x-------x---', 57: 'o.o.o.o.o.o.o.o.' },
    gothic: { 36: 'x---x---x---x---', 38: '----x-------x---', 57: 'o.o.o.o.o.o.o.o.', 91: '----o-------o---' },
    motorik: { 36: 'x---x-x-x---x-x-', 38: '----x-------x---', 57: 'o-o-o-o-o-o-o-o-' },
    coldwave: { 36: 'x-------x-------', 42: '------------x---', 65: '--o---o---o---o-' },
    darkclub: { 36: 'x---x---x---x---', 38: '----x-------x---', 68: '--o---o---o---o-', 57: '.-..-..-.-..-..-' },
    ebm: { 36: 'x---x---x---x---', 38: '----x-------x---', 57: '.o.o.o.o.o.o.o.o', 42: '-------o-------o' },
    punk: { 36: 'x-------x-x-----', 38: '----x-------x---', 58: 'x-x-x-x-x-x-x-x-' },
    deathrock: { 36: 'x-------x-------', 38: '--------x-------', 51: 'o-o-o-o-o-o-o-o-', 45: '---o-------o----' },
    onedrop: { 36: '--------x-------', 42: '--------x-------', 57: 'o-o-o-o-o-o-o-o-', 68: '--------------o-' },
    siniestro: { 36: 'x-----x-x-----x-', 38: '----x-------x---', 57: 'o-o-o-o-o-o-o---', 68: '--------------o-' },
    bauhaus: { 36: 'x--x------x-----', 42: '----x-------x---', 51: '------o-------o-', 57: 'o---o---o---o---' }
  };
  DH.STYLES = [
    { id: 'mcr', name: 'Post-punk Manchester', ref: 'Joy Division, primeros New Order', bpm: 140, scale: 0, progs: [0, 5, 3], drum: 'jd', bass: 'hook', bassV: 'gallup', bassPreset: 'Post punk púa', synth: ['lead', 'Lead Transcendent'], keys: ['cuerdas', 'Cuerdas Omni'] },
    { id: 'cure', name: 'The Cure oscuro', ref: 'The Cure (Seventeen Seconds, Faith, Pornography)', bpm: 128, scale: 0, progs: [5, 3, 9], drum: 'cure', bass: 'gallup', bassPreset: 'Post punk fuzz', synth: ['piano', 'Piano Casete'], keys: ['pad', 'Pad Disintegration'] },
    { id: 'goth', name: 'Gothic rock', ref: 'The Sisters of Mercy, Fields of the Nephilim', bpm: 132, scale: 3, progs: [0, 3, 9], drum: 'gothic', bass: 'adams', bassPreset: 'Post punk corcheas', synth: ['organo', 'Órgano Frío'], keys: ['cuerdas', 'Cuerdas Omni'] },
    { id: 'bauhaus', name: 'Dub gótico', ref: 'Bauhaus, Siouxsie and the Banshees', bpm: 108, scale: 1, progs: [2, 4], drum: 'bauhaus', bass: 'dub', bassPreset: 'Dub profundo', synth: ['ruido', 'Ruido Industrial'], keys: ['pad', 'Coro Vocal'] },
    { id: 'cold', name: 'Cold wave', ref: 'Lebanon Hanover, Mica, Asylum Party', bpm: 118, scale: 0, progs: [5, 1, 4], drum: 'coldwave', bass: 'coldwave', bassPreset: 'Post punk púa', synth: ['lead', 'Lead Transcendent'], keys: ['pad', 'Juno Pad Frío'] },
    { id: 'molchat', name: 'Darkwave ruso', ref: 'Molchat Doma, Ploho, Motorama', bpm: 128, scale: 0, progs: [6, 0, 3], drum: 'cure', bass: 'molchat', bassPreset: 'Post punk púa', synth: ['campanas', 'Campana DX'], keys: ['pad', 'Juno Pad Frío'] },
    { id: 'club', name: 'Darkwave club', ref: 'She Wants Revenge, Boy Harsher, Drab Majesty', bpm: 120, scale: 0, progs: [0, 3, 6], drum: 'darkclub', bass: 'darkclub', bassPreset: 'Moog seco', synth: ['secuencia', 'Secuencia MS-20'], keys: ['cuerdas', 'Solina Ensemble'] },
    { id: 'ebm', name: 'EBM', ref: 'DAF, Nitzer Ebb, Front 242', bpm: 122, scale: 1, progs: [4, 2], drum: 'ebm', bass: 'ebm', bassPreset: 'Reese corto', synth: ['secuencia', 'Secuencia SH-101'], keys: ['organo', 'Juno Brass'] },
    { id: 'siniestro', name: 'Siniestro 82 / Movida', ref: 'Parálisis Permanente, Gabinete Caligari, Alaska y los Pegamoides', bpm: 150, scale: 0, progs: [3, 0, 6], drum: 'siniestro', bass: 'siniestro', bassPreset: 'Post punk corcheas', synth: ['lead', 'Lead Odyssey'], keys: ['organo', 'Órgano Frío'] },
    { id: 'death', name: 'Deathrock', ref: 'Christian Death, 45 Grave, Kælan Mikla', bpm: 150, scale: 1, progs: [2, 4], drum: 'deathrock', bass: 'deathrock', bassPreset: 'Post punk fuzz', synth: ['ruido', 'Ruido Industrial'], keys: ['cuerdas', 'Cuerdas Omni'] },
    { id: 'punk', name: 'Punk', ref: 'Ramones, Sex Pistols, Eskorbuto', bpm: 176, scale: 4, progs: [7, 1], drum: 'punk', bass: 'punk', bassPreset: 'Post punk corcheas', synth: null, keys: null },
    { id: 'sumo', name: 'Dub punk', ref: 'Sumo, The Clash, The Ruts', bpm: 84, scale: 2, progs: [8, 1], drum: 'onedrop', bass: 'onedrop', bassPreset: 'Dub profundo', synth: ['organo', 'Órgano Frío'], keys: ['piano', 'Piano Casete'] }
  ];
  DH.SECTIONS = ['Intro', 'Verso', 'Estribillo', 'Verso 2', 'Puente', 'Estribillo 2', 'Final'];

  const vel = c => c === 'x' ? 1 : c === 'o' ? 0.78 : c === '.' ? 0.38 : 0;
  // ---------------- armonía
  function chordOf(sc, root, deg) {   // → notas de la tríada (en semitonos sobre root, sin octava fija) y la raíz
    const S = DH.SCALES[sc], st = S.st.length === 7 ? S.st : DH.SCALES[0].st;
    const at = k => st[k % 7] + 12 * Math.floor(k / 7);
    return { root: root + at(deg), tri: [at(deg), at(deg + 2), at(deg + 4), at(deg + 6)].map(x => root + x) };
  }
  const inRange = (n, lo, hi) => { while (n < lo) n += 12; while (n > hi) n -= 12; return n; };
  function scaleNotes(sc, root, lo, hi) { const st = DH.SCALES[sc].st, out = []; for (let n = lo; n <= hi; n++) if (st.includes(((n - root) % 12 + 12) % 12)) out.push(n); return out; }

  // ---------------- batería
  function drumBar(style, sec, R, dens, fill, first) {
    const pat = DP[style.drum] || DP.jd, out = [], hum = () => (R() - 0.5) * 0.08;
    const soft = sec === 'Intro' || sec === 'Final', big = /Estribillo/.test(sec), bridge = sec === 'Puente';
    for (const k in pat) {
      let n = +k; const s = pat[k];
      if (soft && (n === 38 || n === 42) && style.drum !== 'coldwave') continue;
      if (bridge && (n === 57 || n === 58)) n = 83;            // puente: ride
      if (big && n === 57 && style.drum !== 'ebm') n = 59;     // estribillo: hat semiabierto
      for (let i = 0; i < 16; i++) { const v = vel(s[i]); if (v) out.push({ t: i / 4, d: 0.25, p: n, v: Math.min(1, Math.max(0.15, v + hum())) }); }
    }
    // fantasmas en la caja y bombos extra según la densidad
    if (!soft && dens > 0.35) for (let i = 0; i < 16; i++) { if (i % 4 === 0) continue; if (R() < (dens - 0.35) * 0.25 && !out.some(n => n.p === 38 && n.t === i / 4)) out.push({ t: i / 4, d: 0.25, p: 38, v: 0.25 + R() * 0.12 }); }
    if (dens > 0.6 && R() < dens - 0.4) out.push({ t: 3.5 + (R() < 0.5 ? 0 : 0.25), d: 0.25, p: 36, v: 0.7 });
    if (first && (big || sec === 'Verso 2')) { out.push({ t: 0, d: 0.5, p: R() < 0.5 ? 73 : 78, v: 0.95 }); }
    if (fill) {   // relleno en el último tiempo (o dos)
      const from = dens > 0.6 ? 2 : 3; for (let i = out.length - 1; i >= 0; i--) if (out[i].t >= from && out[i].p !== 36) out.splice(i, 1);
      const seq = style.drum === 'deathrock' || style.drum === 'jd' ? [45, 45, 51, 51] : R() < 0.5 ? [38, 38, 45, 51] : [38, 38, 38, 38];
      for (let i = from * 4; i < 16; i++) out.push({ t: i / 4, d: 0.25, p: seq[i % 4], v: 0.55 + 0.45 * (i - from * 4) / (16 - from * 4) });
    }
    return out;
  }
  // ---------------- bajo
  function bassBar(kind, ch, next, sc, root, R, motif, sec) {
    const r = inRange(ch.root, 28, 39), f5 = r + 7, oc = r + 12, out = [];
    const N = (s, len, p, v) => out.push({ t: s / 4, d: len / 4 * 0.92, p, v: v == null ? 0.82 : v });
    const nr = next ? inRange(next.root, 28, 39) : r;
    switch (kind) {
      case 'adams': case 'motorik': case 'punk':
        for (let i = 0; i < 8; i++) N(i * 2, 2, r, i % 2 ? 0.72 : 0.95); break;
      case 'gallup':
        for (let i = 0; i < 8; i++) N(i * 2, 2, i === 3 || i === 7 ? oc : (i === 5 && R() < 0.5 ? f5 : r), i % 2 ? 0.75 : 0.95); break;
      case 'hook': {   // melodía aguda (octava alta) que se repite y responde
        const sn = scaleNotes(sc, root, r + 10, r + 26), pick = k => sn[Math.max(0, Math.min(sn.length - 1, k))];
        const b0 = Math.max(0, sn.findIndex(n => ((n - ch.root) % 12 + 12) % 12 === 0));
        motif.forEach(([s, len, k]) => N(s, len, pick(b0 + k), s % 4 ? 0.78 : 0.95)); break;
      }
      case 'molchat':
        for (let i = 0; i < 6; i++) N(i * 2, 2, r, i % 2 ? 0.75 : 0.95);
        N(12, 2, R() < 0.5 ? f5 : r + 10, 0.9); N(14, 2, nr === r ? oc : nr + (nr > r ? -1 : 1), 0.85); break;
      case 'ebm':
        for (let i = 0; i < 16; i++) { if (i % 4 === 0) continue; N(i, 1, i % 4 === 2 ? oc : r, i % 4 === 2 ? 0.95 : 0.75); } break;
      case 'dub':
        N(0, 6, r, 0.95); N(8, 3, r + (R() < 0.5 ? 7 : 10), 0.8); N(12, 2, r + 3, 0.75); break;
      case 'coldwave':
        N(0, 8, r, 0.85); N(8, 8, R() < 0.5 ? r + 3 : r + 7, 0.75); break;
      case 'siniestro':
        for (let i = 0; i < 6; i++) N(i * 2, 2, r, i % 2 ? 0.75 : 0.95);
        N(12, 1, r + 3, 0.85); N(13, 1, r + 5, 0.85); N(14, 1, r + 7, 0.9); N(15, 1, r + 10, 0.85); break;
      case 'deathrock':
        for (let i = 0; i < 8; i++) N(i * 2, 2, i % 4 === 3 ? r + 1 : r, i % 2 ? 0.75 : 0.95); break;
      case 'onedrop':
        N(2, 1, r, 0.9); N(6, 2, r + 7, 0.8); N(8, 1, r, 0.95); N(11, 1, r + 3, 0.75); N(14, 1, r + 10, 0.8); break;
      case 'darkclub':
        for (let i = 0; i < 8; i++) N(i * 2, 1.5, i % 2 ? oc : r, i % 2 ? 0.8 : 0.95); break;
      default: for (let i = 0; i < 8; i++) N(i * 2, 2, r);
    }
    if (sec === 'Intro' || sec === 'Final') { const keep = out.filter(n => n.t % 1 === 0); return keep.length ? keep : out; }
    return out;
  }
  function hookMotif(R) {   // [paso, duración, grado relativo]
    const shapes = [[[0, 2, 0], [2, 2, 1], [4, 2, 2], [6, 2, 4], [8, 4, 3], [12, 2, 2], [14, 2, 1]], [[0, 4, 4], [4, 2, 3], [6, 2, 2], [8, 6, 0], [14, 2, 1]], [[0, 2, 2], [2, 2, 2], [4, 2, 4], [6, 2, 2], [8, 2, 1], [10, 2, 0], [12, 4, -1]]];
    return shapes[Math.floor(R() * shapes.length)];
  }
  // ---------------- sinte y teclas
  let lastVoicing = null;
  function voice(tri, lo, n) { const t = tri.slice(0, n).map(x => inRange(x, lo, lo + 11)).sort((a, b) => a - b); if (lastVoicing) { /* conducción de voces sencilla */ const c = lastVoicing.reduce((a, b) => a + b, 0) / lastVoicing.length; const m = t.reduce((a, b) => a + b, 0) / t.length; if (m - c > 6) t[t.length - 1] -= 12; if (c - m > 6) t[0] += 12; t.sort((a, b) => a - b); } lastVoicing = t; return t; }
  function partBar(role, ch, sc, root, R, motif, sec, bar) {
    const out = [], N = (s, len, p, v) => out.push({ t: s / 4, d: len / 4, p, v: v == null ? 0.75 : v });
    switch (role) {
      case 'cuerdas': voice(ch.tri, 55, 3).forEach(p => N(0, 16, p, 0.7)); break;
      case 'pad': voice(ch.tri, 53, 4).forEach(p => N(0, 16, p, 0.65)); break;
      case 'organo': { const v = voice(ch.tri, 55, 3); if (/Estribillo|Verso/.test(sec) && R() < 0.6) { for (let b = 0; b < 4; b++) v.forEach(p => N(b * 4 + 2, 1.5, p, 0.7)); } else v.forEach(p => N(0, 16, p, 0.6)); break; }
      case 'lead': { if (sec === 'Intro' && bar % 2) break; const sn = scaleNotes(sc, root, 67, 86); const b0 = Math.max(0, sn.findIndex(n => n % 12 === ch.root % 12)); motif.forEach(([s, len, k]) => N(s, len, sn[Math.max(0, Math.min(sn.length - 1, b0 + k))], 0.8)); break; }
      case 'secuencia': { const r = inRange(ch.root, 45, 56), pat = [0, 12, 7, 12, 0, 12, 3, 10]; for (let i = 0; i < 16; i++) N(i, 0.9, r + pat[i % 8], i % 4 === 0 ? 0.9 : 0.7); break; }
      case 'arpegio': { const v = voice(ch.tri, 60, 3), seq = [0, 1, 2, 1]; for (let i = 0; i < 8; i++) N(i * 2, 2, v[seq[i % 4]], 0.72); break; }
      case 'campanas': { const v = ch.tri.map(x => inRange(x, 76, 88)); for (let i = 0; i < 8; i++) if (R() < 0.3 || i === 0) N(i * 2, 4, v[Math.floor(R() * v.length)], 0.6 + R() * 0.3); break; }
      case 'piano': { const v = voice(ch.tri, 60, 3); N(0, 4, v[0], 0.7); if (R() < 0.7) N(6, 2, v[2], 0.6); N(8, 6, v[1], 0.65); break; }
      case 'ruido': if (bar % 2 === 0) N(0, 28, inRange(ch.root, 48, 59), 0.55); break;
    }
    return out;
  }
  // ---------------- grooves del paquete (MIDIs de Bedroom Drummer)
  DH.grooves = {
    list: [],   // {name, bpm, song, part, kind:'groove'|'fill', notes, bars}
    parseName(n) { const b = n.split('/').pop().replace(/\.midi?$/i, ''); const m = b.match(/^(\d+)\s*bpm\s*(.*)$/i); const bpm = m ? +m[1] : 0, rest = m ? m[2] : b; const pm = rest.match(/(.*?)\s+(Intro|Verse|Pre|Chorus|Bridge|Outro|Fill|FULL|Post|Solo)\b.*$/i); return { bpm, song: pm ? pm[1].trim() : rest, part: pm ? pm[2].toLowerCase() : '' }; },
    // solo grooves de 4/4 por partes (los FULL son canciones enteras y los 3.4 van en 3/4); si se da una canción, sus partes primero
    usable(kind) { return this.list.filter(g => g.kind === (kind || 'groove') && g.part !== 'full' && !/\b3\.4\b/.test(g.name) && (!g.ts || g.ts[0] === 4) && g.bars <= 16); },
    song(bpm, R) { const L = this.usable(); const near = L.filter(g => Math.abs(g.bpm - bpm) <= 8); const P = near.length ? near : L.slice().sort((a, b) => Math.abs(a.bpm - bpm) - Math.abs(b.bpm - bpm)).slice(0, 12); if (!P.length) return null; const songs = [...new Set(P.map(g => g.song))]; const ok = songs.filter(s => L.some(g => g.song === s && g.part === 'chorus') && L.some(g => g.song === s && g.part === 'verse')); const pool = ok.length ? ok : songs; const s = pool[Math.floor(R() * pool.length)]; return { song: s, bpm: (L.find(g => g.song === s) || {}).bpm || bpm }; },
    pick(bpm, part, R, kind, song) {
      let L = this.usable(kind); if (!L.length) return null;
      if (song) { const S2 = L.filter(g => g.song === song); if (S2.length) L = S2; }
      const want = { Intro: ['intro', 'verse'], Verso: ['verse'], 'Verso 2': ['verse', 'pre'], Estribillo: ['chorus'], 'Estribillo 2': ['chorus'], Puente: ['bridge', 'pre', 'post'], Final: ['outro', 'chorus'] }[part] || ['verse'];
      const near = L.filter(g => Math.abs(g.bpm - bpm) <= 8); const pool = near.length ? near : L.slice().sort((a, b) => Math.abs(a.bpm - bpm) - Math.abs(b.bpm - bpm)).slice(0, 12);
      const byPart = pool.filter(g => want.includes(g.part)); const P = byPart.length ? byPart : pool;
      return P[Math.floor(R() * P.length)];
    }
  };
  function fromGroove(g, bars) {   // recorta/repite el groove a la longitud del clip
    const len = bars * 4, gl = Math.max(1, Math.round(g.bars)) * 4, out = [];
    for (let off = 0; off < len; off += gl) for (const n of g.notes) { const t = n.t + off; if (t < len) out.push({ t, d: Math.min(n.d, 0.5), p: n.p, v: n.v }); }
    return out;
  }

  // ---------------- clip de una pista
  DH.gen = {
    clip(track, o) {   // o: {style, sec, bars, root, scale, prog, seed, dens, useGrooves, bpm}
      const st = DH.STYLES.find(s => s.id === o.style) || DH.STYLES[0], R = DH.rng((o.seed || 1) * 977 + track.length * 31 + DH.SECTIONS.indexOf(o.sec) * 7);
      const prog = DH.PROGS[o.prog != null ? o.prog : st.progs[0]].d, bars = o.bars || 4, notes = [];
      const chords = []; for (let b = 0; b < bars; b++) chords.push(chordOf(o.scale, o.root, prog[b % prog.length]));
      lastVoicing = null;
      if (track === 'drums') {
        if (o.useGrooves && DH.grooves.list.length) {
          const g = DH.grooves.pick(o.bpm || st.bpm, o.sec, R, 'groove', o.grooveSong); if (g) { const n = fromGroove(g, bars); n.src = g.name; return { notes: n, src: g.name }; }
        }
        for (let b = 0; b < bars; b++) drumBar(st, o.sec, R, o.dens == null ? 0.5 : o.dens, b === bars - 1 && bars > 1 && o.sec !== 'Final', b === 0).forEach(n => notes.push(Object.assign(n, { t: n.t + b * 4 })));
      } else if (track === 'bass') {
        const kind = (o.sec === 'Verso' || o.sec === 'Verso 2') && st.bassV ? st.bassV : st.bass, motif = hookMotif(R);
        for (let b = 0; b < bars; b++) bassBar(kind, chords[b], chords[b + 1] || chords[0], o.scale, o.root, R, motif, o.sec).forEach(n => notes.push(Object.assign(n, { t: n.t + b * 4 })));
      } else {
        const role = (track === 'synth' ? st.synth : st.keys); if (!role) return { notes: [] };
        if (track === 'synth' && (o.sec === 'Verso' || o.sec === 'Verso 2') && role[0] === 'lead' && R() < 0.5) return { notes: [] };
        const motif = hookMotif(R);
        for (let b = 0; b < bars; b++) partBar(role[0], chords[b], o.scale, o.root, R, motif, o.sec, b).forEach(n => notes.push(Object.assign(n, { t: n.t + b * 4 })));
      }
      return { notes };
    },
    // canción entera: una escena por sección
    song(o) {
      const st = DH.STYLES.find(s => s.id === o.style) || DH.STYLES[0], scenes = [];
      const secs = o.sections || DH.SECTIONS, R = DH.rng(o.seed || 1);
      if (o.useGrooves && DH.grooves.list.length && !o.grooveSong) { const gs = DH.grooves.song(o.bpm || st.bpm, R); if (gs) { o = Object.assign({}, o, { grooveSong: gs.song, bpm: gs.bpm }); scenes.grooveSong = gs; } }
      const progMain = o.prog != null ? o.prog : st.progs[0], progB = st.progs[1] != null ? st.progs[1] : progMain, progBr = st.progs[2] != null ? st.progs[2] : progB;
      for (const sec of secs) {
        const bars = sec === 'Intro' || sec === 'Final' ? 2 : 4;
        const prog = /Estribillo/.test(sec) ? progB : sec === 'Puente' ? progBr : progMain;
        const c = {}, base = Object.assign({}, o, { sec, bars, prog, seed: (o.seed || 1) + Math.floor(R() * 1000) });
        for (const tr of ['drums', 'bass', 'synth', 'keys']) {
          if (sec === 'Intro' && tr === 'synth') { c[tr] = null; continue; }
          const g = DH.gen.clip(tr, base); c[tr] = g.notes.length ? { notes: g.notes, bars, src: g.src } : null;
        }
        scenes.push({ name: sec, clips: c });
      }
      return scenes;
    },
    chordOf, scaleNotes
  };
})(typeof window !== 'undefined' ? window : globalThis);
