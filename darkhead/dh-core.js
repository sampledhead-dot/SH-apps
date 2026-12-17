/* DarkHead — núcleo de sonido (Sampled Head).
 * DH.zip     lector de zip (STORED y DEFLATE) sobre un Blob, sin cargarlo entero
 * DH.midi    leer y escribir MIDI
 * DH.wav     escribir WAV
 * DH.Drums   batería: sintética incluida o Bedroom Drummer (paquetes FLAC del usuario), mapa de notas de Bedroom Drummer
 * DH.Synth   sinte polifónico (cuerdas, pads, leads, secuencias, campanas FM, órgano, piano)
 * DH.fx      chorus/flanger, drive, delay al tempo, reverb
 */
(function (G) {
  'use strict';
  const DH = G.DH = G.DH || {};

  /* ======================= utilidades ======================= */
  DH.rng = function (seed) { let a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
  DH.NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  DH.NOTA = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  DH.noteName = m => DH.NOTA[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  DH.mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  /* ======================= ZIP ======================= */
  DH.zip = {
    // lee el directorio central: [{name, method, csize, size, lho}] sin leer el resto del archivo
    async list(blob) {
      const tailN = Math.min(blob.size, 65557 + 22);
      const tail = new DataView(await blob.slice(blob.size - tailN).arrayBuffer());
      let eocd = -1;
      for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      if (eocd < 0) throw new Error('No es un zip válido');
      let cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true), n = tail.getUint16(eocd + 10, true);
      if (cdOff === 0xffffffff || n === 0xffff) {   // ZIP64
        const loc = eocd - 20;
        if (loc >= 0 && tail.getUint32(loc, true) === 0x07064b50) {
          const z64 = Number(tail.getBigUint64(loc + 8, true));
          const r = new DataView(await blob.slice(z64, z64 + 56).arrayBuffer());
          n = Number(r.getBigUint64(32, true)); cdSize = Number(r.getBigUint64(40, true)); cdOff = Number(r.getBigUint64(48, true));
        }
      }
      const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer()), dec = new TextDecoder();
      const out = []; let p = 0;
      for (let k = 0; k < n && p + 46 <= cd.byteLength; k++) {
        if (cd.getUint32(p, true) !== 0x02014b50) break;
        const method = cd.getUint16(p + 10, true); let csize = cd.getUint32(p + 20, true), size = cd.getUint32(p + 24, true);
        const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true); let lho = cd.getUint32(p + 42, true);
        const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nl));
        if (csize === 0xffffffff || size === 0xffffffff || lho === 0xffffffff) {   // extra ZIP64
          let q = p + 46 + nl; const qe = q + xl;
          while (q + 4 <= qe) {
            const id = cd.getUint16(q, true), sz = cd.getUint16(q + 2, true); let r = q + 4;
            if (id === 1) { if (size === 0xffffffff) { size = Number(cd.getBigUint64(r, true)); r += 8; } if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(r, true)); r += 8; } if (lho === 0xffffffff) { lho = Number(cd.getBigUint64(r, true)); } }
            q += 4 + sz;
          }
        }
        out.push({ name, method, csize, size, lho });
        p += 46 + nl + xl + cl;
      }
      return out;
    },
    async read(blob, e) {   // → Uint8Array con el contenido
      const h = new DataView(await blob.slice(e.lho, e.lho + 30).arrayBuffer());
      const start = e.lho + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const raw = blob.slice(start, start + e.csize);
      if (e.method === 0) return new Uint8Array(await raw.arrayBuffer());
      if (e.method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador no sabe descomprimir zip (DecompressionStream)');
        const s = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(s).arrayBuffer());
      }
      throw new Error('Compresión de zip no admitida: ' + e.method);
    },
    // escribir zip STORED (para exportar pistas)
    make(files) {   // [{name, data:Uint8Array}] → Blob
      const enc = new TextEncoder(), parts = [], cds = []; let off = 0;
      const crcT = DH.zip._crcT || (DH.zip._crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })());
      const crc = d => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = crcT[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      for (const f of files) {
        const nm = enc.encode(f.name), c = crc(f.data), lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint32(14, c, true); lh.setUint32(18, f.data.length, true); lh.setUint32(22, f.data.length, true); lh.setUint16(26, nm.length, true);
        parts.push(lh.buffer, nm, f.data);
        const ch = new DataView(new ArrayBuffer(46));
        ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint32(16, c, true); ch.setUint32(20, f.data.length, true); ch.setUint32(24, f.data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
        cds.push(ch.buffer, nm); off += 30 + nm.length + f.data.length;
      }
      const cdSize = cds.reduce((s, b) => s + (b.byteLength || b.length), 0), e = new DataView(new ArrayBuffer(22));
      e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
      return new Blob(parts.concat(cds, [e.buffer]), { type: 'application/zip' });
    }
  };
  DH.csv = function (text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0]) rows.push(row); row = []; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    const h = rows.shift() || [];
    return rows.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
  };

  /* ======================= MIDI ======================= */
  DH.midi = {
    parse(u8) {   // → {ppq, tempo(bpm|null), ts:[n,d], notes:[{t,d,p,v,ch}] en negras}
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let p = 0;
      const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u8[p + i]); return s; };
      if (str(4) !== 'MThd') throw new Error('No es MIDI');
      const hl = dv.getUint32(4), ntr = dv.getUint16(10), div = dv.getUint16(12); p = 8 + hl;
      const ppq = div & 0x8000 ? 480 : div; const notes = []; let tempo = null, ts = [4, 4];
      for (let tr = 0; tr < ntr && p < u8.length; tr++) {
        if (str(4) !== 'MTrk') break;
        const len = dv.getUint32(p + 4); let q = p + 8; const end = q + len; let t = 0, run = 0; const open = {};
        const vlq = () => { let v = 0, b; do { b = u8[q++]; v = (v << 7) | (b & 127); } while (b & 128 && q < end); return v; };
        while (q < end) {
          t += vlq(); let st = u8[q];
          if (st & 128) q++; else st = run;
          const ty = st & 0xf0, ch = st & 15;
          if (st === 0xff) { const mt = u8[q++], ml = vlq(); if (mt === 0x51 && tempo == null) tempo = 60e6 / ((u8[q] << 16) | (u8[q + 1] << 8) | u8[q + 2]); if (mt === 0x58) ts = [u8[q], 1 << u8[q + 1]]; q += ml; continue; }
          if (st === 0xf0 || st === 0xf7) { q += vlq(); continue; }
          run = st;
          if (ty === 0x90 || ty === 0x80) {
            const n = u8[q++], v = u8[q++], key = ch * 128 + n;
            if (ty === 0x90 && v > 0) { if (open[key]) { const o = open[key]; o.d = Math.max(1, t - o.t); } open[key] = { t, p: n, v, ch }; notes.push(open[key]); }
            else if (open[key]) { open[key].d = Math.max(1, t - open[key].t); delete open[key]; }
          } else if (ty === 0xc0 || ty === 0xd0) q += 1; else q += 2;
        }
        p = end;
      }
      return { ppq, tempo, ts, notes: notes.map(n => ({ t: n.t / ppq, d: (n.d || ppq / 4) / ppq, p: n.p, v: n.v / 127, ch: n.ch })).sort((a, b) => a.t - b.t) };
    },
    // tracks: [{name, ch, notes:[{t,d,p,v}] en negras}] → Uint8Array (tipo 1, 480 PPQ)
    write(tracks, bpm, ts) {
      const PPQ = 480, out = [];
      const u32 = v => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255], u16 = v => [v >> 8 & 255, v & 255];
      const vlq = v => { const b = [v & 127]; while ((v >>= 7)) b.unshift(128 | (v & 127)); return b; };
      const chunk = (id, data) => { out.push(...[...id].map(c => c.charCodeAt(0)), ...u32(data.length), ...data); };
      chunk('MThd', [...u16(1), ...u16(tracks.length + 1), ...u16(PPQ)]);
      const us = Math.round(60e6 / bpm), ts0 = ts || [4, 4];
      chunk('MTrk', [0, 0xff, 0x51, 3, us >> 16 & 255, us >> 8 & 255, us & 255, 0, 0xff, 0x58, 4, ts0[0], Math.log2(ts0[1]), 24, 8, 0, 0xff, 0x2f, 0]);
      for (const tr of tracks) {
        const ev = []; const name = new TextEncoder().encode(tr.name || '');
        for (const n of tr.notes) {
          const a = Math.max(0, Math.round(n.t * PPQ)), b = Math.max(a + 1, Math.round((n.t + n.d) * PPQ)), v = Math.max(1, Math.min(127, Math.round(n.v * 127)));
          ev.push([a, 1, 0x90 | tr.ch, n.p, v], [b, 0, 0x80 | tr.ch, n.p, 0]);
        }
        ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
        const d = [0, 0xff, 0x03, ...vlq(name.length), ...name]; let last = 0;
        for (const e of ev) { d.push(...vlq(e[0] - last), e[2], e[3], e[4]); last = e[0]; }
        d.push(0, 0xff, 0x2f, 0); chunk('MTrk', d);
      }
      return new Uint8Array(out);
    }
  };

  /* ======================= WAV ======================= */
  DH.wav = function (chs, sr) {   // [Float32Array…] → Blob WAV 24 bits
    const n = chs[0].length, C = chs.length, buf = new ArrayBuffer(44 + n * C * 3), dv = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * C * 3, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, C, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * C * 3, true); dv.setUint16(32, C * 3, true); dv.setUint16(34, 24, true); w(36, 'data'); dv.setUint32(40, n * C * 3, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) { let v = Math.max(-1, Math.min(1, chs[c][i])) * 8388607 | 0; dv.setUint8(o, v & 255); dv.setUint8(o + 1, v >> 8 & 255); dv.setUint8(o + 2, v >> 16 & 255); o += 3; }
    return new Blob([buf], { type: 'audio/wav' });
  };

  /* ======================= Batería ======================= */
  // Las 12 piezas de Bedroom Drummer (mismo orden que su ventana) y el mapa de notas del plugin (no es General MIDI).
  DH.PIECES = [
    { id: 'kick', name: 'Bombo', notes: [36] },
    { id: 'snare', name: 'Caja', notes: [35, 38] },
    { id: 'tom', name: 'Tom', notes: [45] },
    { id: 'floor', name: 'Floor', notes: [51] },
    { id: 'rim', name: 'Rim', notes: [42] },
    { id: 'stick', name: 'Baqueta', notes: [97] },
    { id: 'crashl', name: 'Crash L', notes: [73, 74, 75] },
    { id: 'crashr', name: 'Crash R', notes: [78, 79, 80] },
    { id: 'hatc', name: 'Hat cerrado', notes: [55, 57, 58, 59, 60] },
    { id: 'hato', name: 'Hat abierto', notes: [65, 66, 68, 70] },
    { id: 'ride', name: 'Ride', notes: [83, 84, 85, 86, 87] },
    { id: 'tamb', name: 'Pandereta', notes: [91, 92, 93] }
  ];
  // Notas que usan los MIDIs de Bedroom Drummer sin muestra directa (por confirmar de oído): 81 marca corcheas, 82 negras.
  DH.ALIAS = { 81: 83, 82: 86 };
  DH.NOTE_NAMES = { 35: 'Caja buzz', 36: 'Bombo', 38: 'Caja', 42: 'Rim', 45: 'Tom', 51: 'Floor', 55: 'Hat pedal', 57: 'Hat cerrado', 58: 'Hat cerrado borde', 59: 'Hat semicerrado', 60: 'Hat semicerrado borde', 65: 'Hat semiabierto', 66: 'Hat semiabierto borde', 68: 'Hat abierto', 70: 'Hat abierto borde', 73: 'Crash L', 74: 'Crash L borde', 75: 'Crash L choke', 78: 'Crash R', 79: 'Crash R borde', 80: 'Crash R choke', 83: 'Ride', 84: 'Ride zona 2', 85: 'Ride crash', 86: 'Campana', 87: 'Ride choke', 91: 'Pandereta', 92: 'Pandereta mano', 93: 'Pandereta reversa', 97: 'Baqueta', 81: 'Ride (81)', 82: 'Campana (82)' };
  // Filas del editor de batería (de abajo arriba se leen al revés en pantalla)
  DH.DRUM_ROWS = [36, 38, 35, 42, 45, 51, 57, 59, 55, 65, 68, 73, 78, 83, 86, 91, 97];
  // Pads de batería (pad 1 abajo a la izquierda)
  DH.DRUM_PADS = [36, 38, 42, 35, 45, 51, 55, 97, 57, 59, 65, 68, 73, 78, 83, 86];
  DH.pieceOfNote = function (n) { n = DH.ALIAS[n] || n; return DH.PIECES.findIndex(p => p.notes.includes(n)); };
  // Kits de Bedroom Drummer por pieza (como los 8 desplegables del plugin)
  DH.BD_KITS = {
    kick: ['Bedroom', 'Edgy', 'Garage', 'Midnight', 'Snappy', 'Sticky'],
    snare: ['Bedroom', 'Edgy', 'FAT', 'Garage', 'Midnight', 'Snappy', 'Sticky', 'Surf'],
    rim: ['Bedroom', 'Edgy', 'FAT', 'Garage', 'Midnight', 'Snappy', 'Sticky', 'Surf'],
    tom: ['Bedroom', 'Edgy', 'Garage', 'Sticky'], floor: ['Bedroom', 'Edgy', 'Garage', 'Sticky'],
    hatc: ['Bedroom', 'Garage'], hato: ['Bedroom', 'Garage'], crashl: ['Bedroom', 'Garage'], crashr: ['Bedroom', 'Garage'], ride: ['Bedroom', 'Garage'],
    tamb: ['Bedroom'], stick: ['Bedroom']
  };
  DH.BD_MAPNAME = { kick: 'Kick', snare: 'Snare', rim: 'Rim', tom: 'Tom', floor: 'Floor', hatc: 'Hat Closed', hato: 'Hat', crashl: 'Crash L', crashr: 'Crash R', ride: 'Ride', tamb: 'Tambourine', stick: 'Drumstick' };

  // ---- batería sintética incluida (se genera al arrancar; suena sin paquetes)
  function synthHit(sr, note) {
    const n = DH.ALIAS[note] || note; const R = DH.rng(note * 7919 + 13);
    const len = s => new Float32Array(Math.ceil(s * sr));
    const noise = () => R() * 2 - 1;
    const metal = (x, dec, hp, amp) => {   // 6 cuadradas inarmónicas (como una 808) → paso alto
      const fr = [205.3, 304.4, 369.6, 522.7, 540, 800].map(f => f * 1.7); let y1 = 0, x1 = 0; const a = Math.exp(-2 * Math.PI * hp / sr);
      for (let i = 0; i < x.length; i++) { const t = i / sr; let s = 0; for (const f of fr) s += (Math.sin(2 * Math.PI * f * t) > 0 ? 1 : -1); s = s / 6 * 0.6 + noise() * 0.4; const y = a * (y1 + s - x1); x1 = s; y1 = y; x[i] += y * amp * Math.exp(-t / dec); }
    };
    const tone = (x, f0, f1, pdec, dec, amp) => { let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / sr, f = f1 + (f0 - f1) * Math.exp(-t / pdec); ph += 2 * Math.PI * f / sr; x[i] += Math.sin(ph) * amp * Math.exp(-t / dec); } };
    const nz = (x, dec, lp, hp, amp, d0) => { let l = 0, h = 0, px = 0; const al = 1 - Math.exp(-2 * Math.PI * lp / sr), ah = Math.exp(-2 * Math.PI * hp / sr); for (let i = 0; i < x.length; i++) { const t = i / sr - (d0 || 0); if (t < 0) continue; l += al * (noise() - l); const y = ah * (h + l - px); px = l; h = y; x[i] += y * amp * Math.exp(-t / dec); } };
    let x;
    switch (n) {
      case 36: x = len(0.6); tone(x, 160, 48, 0.035, 0.32, 1); nz(x, 0.006, 6000, 800, 0.35); break;
      case 38: x = len(0.45); tone(x, 240, 185, 0.02, 0.09, 0.6); nz(x, 0.16, 9000, 1200, 0.9); break;
      case 35: x = len(0.9); nz(x, 0.45, 7000, 900, 0.6); tone(x, 200, 185, 0.02, 0.2, 0.25); break;
      case 42: x = len(0.12); tone(x, 1700, 1500, 0.004, 0.012, 0.8); nz(x, 0.008, 9000, 2500, 0.5); break;
      case 45: x = len(0.7); tone(x, 190, 120, 0.05, 0.3, 0.9); nz(x, 0.01, 5000, 400, 0.2); break;
      case 51: x = len(0.9); tone(x, 130, 82, 0.06, 0.42, 0.95); nz(x, 0.01, 4000, 300, 0.2); break;
      case 55: x = len(0.12); metal(x, 0.025, 6500, 0.6); break;
      case 57: case 58: x = len(0.15); metal(x, n === 58 ? 0.05 : 0.04, 7000, 0.9); break;
      case 59: case 60: x = len(0.3); metal(x, 0.1, 6500, 0.85); break;
      case 65: case 66: x = len(0.6); metal(x, 0.25, 6000, 0.8); break;
      case 68: case 70: x = len(1.0); metal(x, 0.45, 5500, 0.85); break;
      case 73: case 74: case 78: case 79: case 85: x = len(2.6); metal(x, 0.9, 3500, 0.55); nz(x, 1.1, 12000, 3000, 0.5); break;
      case 75: case 80: case 87: x = len(0.25); metal(x, 0.06, 3500, 0.55); nz(x, 0.06, 12000, 3000, 0.4); break;
      case 83: case 84: x = len(1.8); metal(x, 0.8, 5000, 0.35); tone(x, 2600, 2600, 1, 0.6, 0.08); nz(x, 0.5, 14000, 6000, 0.15); break;
      case 86: x = len(1.6); tone(x, 2300, 2300, 1, 0.7, 0.4); tone(x, 3450, 3450, 1, 0.4, 0.2); metal(x, 0.3, 5000, 0.2); break;
      case 91: case 92: case 93: x = len(0.35); nz(x, 0.06, 14000, 6000, 0.9); nz(x, 0.05, 14000, 6000, 0.6, 0.03); break;
      case 97: x = len(0.08); tone(x, 2500, 2200, 0.003, 0.01, 0.6); nz(x, 0.006, 9000, 3000, 0.5); break;
      default: return null;
    }
    let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v)); const g = pk > 0 ? 0.8 / pk : 1; for (let i = 0; i < x.length; i++) x[i] *= g;
    const f = Math.min(x.length, Math.round(0.004 * sr)); for (let i = 0; i < f; i++) x[x.length - 1 - i] *= i / f;
    return x;
  }

  class Drums {
    constructor(ctx, out) {
      this.ctx = ctx; this.out = out; this.synth = {}; this.src = 'synth';
      this.kit = {}; for (const p of DH.PIECES) this.kit[p.id] = DH.BD_KITS[p.id][0];
      this.room = 0.35; this.quality = 'normal';
      this.piece = DH.PIECES.map(() => ({ vol: 0, pitch: 0, pan: 0, mute: false }));
      this.chan = DH.PIECES.map(() => { const g = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null; if (p) { g.connect(p); p.connect(out); } else g.connect(out); return { g, p }; });
      this.bd = null;        // índice del paquete: { maps: {mapName: [{note, vlo, vhi, rr, zip, entry}]}, zips: {name: {blob, entries}} }
      this.cache = new Map(); this.loading = new Map(); this.rrc = {}; this.choke = [];
      this.applyMix();
      const sr = ctx.sampleRate;
      for (const n of Object.keys(DH.NOTE_NAMES).map(Number)) { const x = synthHit(sr, n); if (x) { const b = ctx.createBuffer(1, x.length, sr); b.copyToChannel(x, 0); this.synth[n] = b; } }
    }
    applyMix() { this.piece.forEach((s, i) => { const c = this.chan[i]; c.g.gain.value = s.mute ? 0 : Math.pow(10, s.vol / 20); if (c.p) c.p.pan.value = s.pan; }); }
    hasPack() { return !!(this.bd && Object.keys(this.bd.maps).length); }
    // ---- Bedroom Drummer: elegir las muestras de una pieza
    mapsFor(pid) { const k = this.kit[pid], base = k + ' ' + DH.BD_MAPNAME[pid]; return { close: base + ' Close', room: base + ' RVRB' }; }
    layersFor(rows) {   // reduce capas de velocidad según la calidad
      const byVel = new Map(); for (const r of rows) { const k = r.vlo + '-' + r.vhi; if (!byVel.has(k)) byVel.set(k, []); byVel.get(k).push(r); }
      const L = [...byVel.values()].sort((a, b) => a[0].vlo - b[0].vlo);
      const nL = this.quality === 'ligera' ? 3 : this.quality === 'completa' ? L.length : 6, nRR = this.quality === 'ligera' ? 1 : this.quality === 'completa' ? 5 : 2;
      const pick = []; for (let i = 0; i < Math.min(nL, L.length); i++) pick.push(L[Math.round(i * (L.length - 1) / Math.max(1, Math.min(nL, L.length) - 1))]);
      return [...new Set(pick)].map(g => ({ vlo: g[0].vlo, vhi: g[0].vhi, rrs: g.sort((a, b) => a.rr - b.rr).slice(0, nRR) }));
    }
    sel(mapName, note) {
      if (!this.bd) return null; const rows = (this.bd.maps[mapName] || []).filter(r => r.lo <= note && note <= r.hi); if (!rows.length) return null;
      const key = mapName + '|' + note + '|' + this.quality; if (!this.bd.selc) this.bd.selc = {};
      return this.bd.selc[key] || (this.bd.selc[key] = this.layersFor(rows));
    }
    async decode(row) {
      const id = row.zip + '/' + row.file; if (this.cache.has(id)) return this.cache.get(id);
      if (this.loading.has(id)) return this.loading.get(id);
      const p = (async () => {
        const z = this.bd.zips[row.zip]; if (!z) throw new Error('Falta el zip ' + row.zip);
        const u8 = await DH.zip.read(z.blob, z.entries[row.file]);
        const buf = await this.ctx.decodeAudioData(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
        this.cache.set(id, buf); this.loading.delete(id); return buf;
      })();
      this.loading.set(id, p); p.catch(() => this.loading.delete(id)); return p;
    }
    // descodifica lo que hace falta para las notas dadas (o todas las del kit)
    async prepare(notes, onProg) {
      if (this.src !== 'bd' || !this.hasPack()) return 0;
      const want = []; const ns = notes ? [...new Set(notes.map(n => DH.ALIAS[n] || n))] : DH.PIECES.flatMap(p => p.notes);
      for (const n of ns) {
        const pi = DH.pieceOfNote(n); if (pi < 0) continue; const m = this.mapsFor(DH.PIECES[pi].id);
        for (const mn of this.room > 0.01 ? [m.close, m.room] : [m.close]) { const s = this.sel(mn, n); if (s) for (const L of s) for (const r of L.rrs) want.push(r); }
      }
      let done = 0; const todo = want.filter(r => !this.cache.has(r.zip + '/' + r.file));
      const workers = Array.from({ length: 3 }, async () => { while (todo.length) { const r = todo.shift(); try { await this.decode(r); } catch (e) { console.warn('[DarkHead] muestra', r.file, e); } done++; if (onProg) onProg(done, done + todo.length); } });
      await Promise.all(workers); return done;
    }
    bufFor(mapName, note, vel) {
      const s = this.sel(mapName, note); if (!s || !s.length) return null;
      const v = vel * 127; let L = s.find(l => v >= l.vlo && v <= l.vhi);
      if (!L) L = s.reduce((a, b) => Math.abs((b.vlo + b.vhi) / 2 - v) < Math.abs((a.vlo + a.vhi) / 2 - v) ? b : a);
      const k = mapName + note; this.rrc[k] = ((this.rrc[k] || 0) + 1) % L.rrs.length; const r = L.rrs[this.rrc[k]];
      const b = this.cache.get(r.zip + '/' + r.file); if (!b) this.decode(r).catch(() => {}); return b || null;
    }
    // toca una nota a la hora t; dest opcional (para exportar)
    hit(note, vel, t, ctxOut) {
      const n = DH.ALIAS[note] || note, pi = DH.pieceOfNote(n); if (pi < 0) return;
      const ps = this.piece[pi]; if (ps.mute) return;
      const ctx = this.ctx, chan = this.chan[pi];
      // choke de los hats: un hat corta al anterior
      if (pi === 8 || pi === 9) { for (const c of this.choke) try { c.g.gain.setTargetAtTime(0, t, 0.012); c.s.stop(t + 0.1); } catch (e) {} this.choke = []; }
      if ((n === 75 || n === 80 || n === 87) && this.lastCym) { try { this.lastCym.g.gain.setTargetAtTime(0, t, 0.02); } catch (e) {} }
      const rate = Math.pow(2, ps.pitch / 12), list = [];
      if (this.src === 'bd' && this.hasPack()) {
        const m = this.mapsFor(DH.PIECES[pi].id), bc = this.bufFor(m.close, n, vel);
        if (bc) list.push([bc, 1]);
        if (this.room > 0.01) { const br = this.bufFor(m.room, n, vel); if (br) list.push([br, this.room * 1.4]); }
        if (!list.length && this.synth[n]) list.push([this.synth[n], vel]);   // aún descodificando: suena la sintética
      } else if (this.synth[n]) list.push([this.synth[n], 0.2 + 0.8 * vel]);
      for (const [b, gv] of list) {
        const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
        const g = ctx.createGain(); g.gain.value = gv * (this.src === 'bd' ? 1 : 1); s.connect(g); g.connect(ctxOut ? ctxOut[pi] : chan.g);
        s.start(Math.max(t, ctx.currentTime)); const o = { s, g };
        if (pi === 8 || pi === 9) this.choke.push(o);
        if (pi === 6 || pi === 7 || pi === 10) this.lastCym = o;
      }
    }
    async index(zipBlobs, onProg) { const bd = await DH.indexPack(zipBlobs, onProg); this.bd = bd; this.cache.clear(); return bd; }
  }
  // índice del paquete a partir de los zips guardados (no necesita audio)
  DH.indexPack = async function (zipBlobs, onProg) {
      const bd = { maps: {}, zips: {}, oneshots: [], midis: [] };
      let k = 0;
      for (const [name, blob] of zipBlobs) {
        k++; if (onProg) onProg(k, zipBlobs.length, name);
        let entries; try { entries = await DH.zip.list(blob); } catch (e) { console.warn('[DarkHead] zip', name, e); continue; }
        const byName = {}; for (const e of entries) byName[e.name] = e;
        bd.zips[name] = { blob, entries: byName };
        for (const e of entries) {
          if (/indice_.*\.csv$/i.test(e.name)) {
            const rows = DH.csv(new TextDecoder().decode(await DH.zip.read(blob, e)));
            for (const r of rows) {
              if (!r.archivo) continue;
              const row = { file: r.archivo, zip: name, lo: +r.nota_baja, hi: +r.nota_alta, root: +r.nota, vlo: +r.vel_baja, vhi: +r.vel_alta, rr: +r.rr || 1 };
              if (r.archivo.startsWith('Bedroom Oneshots')) bd.oneshots.push(Object.assign(row, { name: r.mapa }));
              else (bd.maps[r.mapa] || (bd.maps[r.mapa] = [])).push(row);
            }
          } else if (/\.midi?$/i.test(e.name) && !/__MACOSX/.test(e.name)) bd.midis.push({ zip: name, entry: e, name: e.name });
        }
      }
      return bd;
  };
  DH.Drums = Drums;

  /* ======================= efectos ======================= */
  DH.fx = {
    // chorus / flanger estéreo (dos líneas moduladas en contrafase)
    chorus(ctx) {
      const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2);
      const dl = [ctx.createDelay(0.1), ctx.createDelay(0.1)], lfo = ctx.createOscillator(), dep = [ctx.createGain(), ctx.createGain()], fb = [ctx.createGain(), ctx.createGain()];
      inp.connect(dry); dry.connect(out); inp.connect(dl[0]); inp.connect(dl[1]);
      lfo.connect(dep[0]); lfo.connect(dep[1]); dep[0].connect(dl[0].delayTime); dep[1].connect(dl[1].delayTime);
      dl.forEach((d, i) => { d.connect(fb[i]); fb[i].connect(d); d.connect(mg, 0, i); });
      mg.connect(wet); wet.connect(out); lfo.start();
      const o = { input: inp, output: out };
      o.set = (mix, rate, depth, base, feedback) => {
        const t = ctx.currentTime; wet.gain.setTargetAtTime(mix, t, 0.02); dry.gain.setTargetAtTime(1 - mix * 0.45, t, 0.02);
        lfo.frequency.setTargetAtTime(rate || 0.6, t, 0.02); const b = base || 0.007, d = (depth == null ? 0.5 : depth) * b * 0.8;
        dl[0].delayTime.value = b; dl[1].delayTime.value = b * 1.13; dep[0].gain.value = d; dep[1].gain.value = -d;
        fb[0].gain.value = fb[1].gain.value = feedback || 0;
      };
      o.set(0); return o;
    },
    drive(ctx) {
      const inp = ctx.createGain(), sh = ctx.createWaveShaper(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
      inp.connect(dry); dry.connect(out); inp.connect(sh); sh.connect(wet); wet.connect(out);
      const o = { input: inp, output: out };
      o.set = amt => { const k = 1 + amt * 20, c = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); } sh.curve = c; wet.gain.value = amt > 0 ? Math.min(1, amt * 1.6) * 0.7 : 0; dry.gain.value = 1 - Math.min(0.6, amt); };
      o.set(0); return o;
    },
    delay(ctx) {   // ping-pong con filtro en la realimentación
      const inp = ctx.createGain(), out = ctx.createGain(), mg = ctx.createChannelMerger(2), l = ctx.createDelay(4), r = ctx.createDelay(4), fb = ctx.createGain(), lp = ctx.createBiquadFilter(), hp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 3200; hp.type = 'highpass'; hp.frequency.value = 180;
      inp.connect(hp); hp.connect(l); l.connect(lp); lp.connect(r); r.connect(fb); fb.connect(l);
      l.connect(mg, 0, 0); r.connect(mg, 0, 1); mg.connect(out);
      const o = { input: inp, output: out };
      o.set = (sec, feed, tone) => { l.delayTime.value = sec; r.delayTime.value = sec; fb.gain.value = Math.min(0.92, feed); lp.frequency.value = tone || 3200; };
      o.set(0.375, 0.35); return o;
    },
    reverb(ctx) {
      const inp = ctx.createGain(), cv = ctx.createConvolver(), out = ctx.createGain(), pre = ctx.createDelay(0.2);
      inp.connect(pre); pre.connect(cv); cv.connect(out); pre.delayTime.value = 0.02;
      const o = { input: inp, output: out };
      o.set = (secs, damp) => {
        const sr = ctx.sampleRate, n = Math.floor(sr * secs), b = ctx.createBuffer(2, n, sr), R = DH.rng(99);
        for (let c = 0; c < 2; c++) { const x = b.getChannelData(c); let lp = 0; const a = Math.exp(-2 * Math.PI * (damp || 5000) / sr);
          for (let i = 0; i < n; i++) { const t = i / n; lp = a * lp + (1 - a) * (R() * 2 - 1); x[i] = lp * Math.pow(1 - t, 2.2) * (i < sr * 0.004 ? i / (sr * 0.004) : 1); } }
        cv.buffer = b;
      };
      o.set(2.6); return o;
    }
  };

  /* ======================= sinte polifónico ======================= */
  // Presets (nombres de la investigación de DarkHead; sonidos aproximados con síntesis propia)
  DH.SYNTH_PRESETS = [
    { name: 'Cuerdas Omni', role: 'cuerdas', o: [['sawtooth', 0, 0, 0.5], ['sawtooth', 0, 9, 0.5]], f: ['lowpass', 2600, 0.6, 0.2, 0.2], fe: [0.4, 1, 0.8, 1.2], ae: [0.35, 0.5, 0.85, 1.2], ch: [0.7, 0.5, 0.9, 0.006], oct: 0 },
    { name: 'Solina Ensemble', role: 'cuerdas', o: [['sawtooth', 0, -6, 0.45], ['sawtooth', 0, 6, 0.45], ['sawtooth', 12, 0, 0.2]], f: ['lowpass', 3800, 0.4, 0, 0], fe: [0.1, 1, 1, 1], ae: [0.25, 0.4, 0.9, 0.9], ch: [0.9, 0.9, 1, 0.005], oct: 0 },
    { name: 'Pad Disintegration', role: 'pad', o: [['sawtooth', 0, -8, 0.4], ['square', 0, 7, 0.3], ['triangle', -12, 0, 0.3]], f: ['lowpass', 1500, 2, 0.4, 0.3], fe: [1.2, 1.5, 0.6, 2], ae: [0.9, 1, 0.85, 2.2], ch: [0.8, 0.35, 0.8, 0.008], oct: 0 },
    { name: 'Juno Pad Frío', role: 'pad', o: [['sawtooth', 0, 0, 0.5], ['square', -12, 0, 0.35]], f: ['lowpass', 1900, 3, 0.3, 0.3], fe: [0.6, 1.2, 0.5, 1], ae: [0.5, 0.8, 0.8, 1.5], ch: [0.75, 0.5, 0.7, 0.006], oct: 0 },
    { name: 'Juno Brass', role: 'cuerdas', o: [['sawtooth', 0, 0, 0.6], ['sawtooth', 0, 4, 0.4]], f: ['lowpass', 900, 2, 2.2, 0.3], fe: [0.08, 0.4, 0.4, 0.4], ae: [0.05, 0.3, 0.8, 0.4], ch: [0.6, 0.5, 0.7, 0.006], oct: 0 },
    { name: 'Lead Transcendent', role: 'lead', o: [['square', 0, 0, 0.6], ['square', 0, 7, 0.35]], f: ['lowpass', 2400, 4, 0.8, 0.5], fe: [0.01, 0.4, 0.5, 0.3], ae: [0.01, 0.2, 0.75, 0.35], ch: [0.25, 0.4, 0.5, 0.006], oct: 0, mono: true, glide: 0.04 },
    { name: 'Lead Odyssey', role: 'lead', o: [['sawtooth', 0, 0, 0.6], ['sawtooth', 12, -5, 0.25]], f: ['lowpass', 1600, 8, 1.6, 0.5], fe: [0.005, 0.3, 0.35, 0.3], ae: [0.005, 0.2, 0.7, 0.25], ch: [0.15, 0.5, 0.4, 0.006], oct: 0, mono: true, glide: 0.06 },
    { name: 'Secuencia MS-20', role: 'secuencia', o: [['sawtooth', 0, 0, 0.7], ['square', -12, 0, 0.3]], f: ['lowpass', 500, 10, 3.2, 0.7], fe: [0.001, 0.18, 0, 0.1], ae: [0.001, 0.22, 0.1, 0.08], ch: [0, 0, 0, 0], oct: 0 },
    { name: 'Secuencia SH-101', role: 'secuencia', o: [['square', 0, 0, 0.55], ['square', -12, 0, 0.45]], f: ['lowpass', 700, 6, 2.4, 0.6], fe: [0.001, 0.15, 0.1, 0.1], ae: [0.001, 0.15, 0.3, 0.08], ch: [0.15, 0.4, 0.4, 0.006], oct: 0 },
    { name: 'Campana DX', role: 'campanas', fm: { ratio: 3.5, index: 6, dec: 0.6 }, o: [['sine', 0, 0, 0.8]], f: ['lowpass', 9000, 0.5, 0, 0], fe: [0, 1, 1, 1], ae: [0.002, 1.6, 0, 1.4], ch: [0.4, 0.3, 0.6, 0.007], oct: 0 },
    { name: 'Órgano Frío', role: 'organo', org: [1, 0.6, 0.45, 0.2, 0.15], o: [], f: ['lowpass', 5000, 0.5, 0, 0], fe: [0, 1, 1, 1], ae: [0.01, 0.1, 1, 0.08], ch: [0.55, 6.5, 0.35, 0.003], oct: 0 },
    { name: 'Piano Casete', role: 'piano', o: [['triangle', 0, 0, 0.7], ['sawtooth', 0, 3, 0.15], ['sine', 12, 0, 0.2]], f: ['lowpass', 2600, 0.7, 1.2, 0.5], fe: [0.001, 0.8, 0, 0.5], ae: [0.002, 1.8, 0, 0.6], ch: [0.35, 0.8, 0.25, 0.012], oct: 0 },
    { name: 'Coro Vocal', role: 'pad', vox: true, o: [['sawtooth', 0, -5, 0.5], ['sawtooth', 0, 5, 0.5]], f: ['bandpass', 800, 3, 0.2, 0], fe: [0.5, 1, 0.8, 1], ae: [0.6, 0.6, 0.85, 1.4], ch: [0.8, 0.4, 0.8, 0.007], oct: 0 },
    { name: 'Arpegio Frío', role: 'arpegio', o: [['sawtooth', 0, 0, 0.5], ['square', 0, 5, 0.3]], f: ['lowpass', 1200, 5, 2, 0.5], fe: [0.001, 0.25, 0.2, 0.15], ae: [0.002, 0.3, 0.35, 0.2], ch: [0.6, 0.5, 0.7, 0.006], oct: 0 },
    { name: 'Ruido Industrial', role: 'ruido', noise: 1, o: [['square', 0, 0, 0.2]], f: ['bandpass', 1400, 6, 2, 0], fe: [0.01, 0.4, 0.2, 0.5], ae: [0.01, 0.5, 0.3, 0.5], ch: [0.2, 0.3, 0.4, 0.004], oct: 0 }
  ];
  let NOISE = null;
  function noiseBuf(ctx) { if (NOISE && NOISE.sampleRate === ctx.sampleRate && NOISE._ctx === ctx) return NOISE; const n = ctx.sampleRate * 2, b = ctx.createBuffer(1, n, ctx.sampleRate), x = b.getChannelData(0), R = DH.rng(7); for (let i = 0; i < n; i++) x[i] = R() * 2 - 1; b._ctx = ctx; NOISE = b; return b; }
  const ORGW = new WeakMap();
  class Synth {
    constructor(ctx, out) { this.ctx = ctx; this.out = out; this.voices = new Map(); this.p = DH.SYNTH_PRESETS[0]; this.cut = 1; this.atk = 1; this.rel = 1; this.monoV = null; }
    setPreset(k) { this.p = DH.SYNTH_PRESETS[k] || DH.SYNTH_PRESETS[0]; }
    noteOn(note, vel, t, dur, dest) {
      const ctx = this.ctx, P = this.p, f0 = DH.mtof(note + 12 * (P.oct || 0)); t = Math.max(t, ctx.currentTime);
      let fromF = 0;
      if (P.mono && !dest && this.monoV && this.monoV.end > t - 0.01) {   // monofónico: la nota nueva corta la anterior y hace glide desde ella
        const pv = this.monoV; fromF = DH.mtof(pv.note + 12 * (P.oct || 0));
        try { pv.amp.gain.cancelScheduledValues(t); pv.amp.gain.setTargetAtTime(0, t, 0.006); } catch (e) {}
      }
      const vg = ctx.createGain(), flt = ctx.createBiquadFilter(), amp = ctx.createGain();
      flt.type = P.f[0]; flt.Q.value = P.f[2]; const cut = Math.min(18000, P.f[1] * this.cut * (1 + (P.f[4] || 0) * (note - 60) / 24) * (0.6 + 0.4 * vel));
      const env = P.f[3] || 0, fe = P.fe, ae = P.ae.slice(); ae[0] *= this.atk; ae[3] *= this.rel;
      flt.frequency.setValueAtTime(cut, t); if (env > 0) { flt.frequency.linearRampToValueAtTime(Math.min(18000, cut * (1 + env * 4)), t + fe[0] + 0.001); flt.frequency.setTargetAtTime(Math.min(18000, cut * (1 + env * 4 * fe[2])), t + fe[0], fe[1] / 3 + 0.001); }
      vg.gain.value = 0.22 * (0.35 + 0.65 * vel);
      const oscs = [];
      if (P.org) {
        let w = ORGW.get(ctx); if (!w) { const re = new Float32Array(10), im = new Float32Array(10); [0, 1, 2, 3, 4].forEach((h, i) => { im[[1, 2, 3, 4, 8][i]] = P.org[i]; }); w = ctx.createPeriodicWave(re, im); ORGW.set(ctx, w); }
        const o = ctx.createOscillator(); o.setPeriodicWave(w); o.frequency.value = f0; o.connect(flt); oscs.push({ o, m: 1 });
      }
      for (const [type, semi, cents, lvl] of P.o) {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f0 * Math.pow(2, semi / 12); o.detune.value = cents;
        g.gain.value = lvl; o.connect(g);
        if (P.fm) { const m = ctx.createOscillator(), mg = ctx.createGain(); m.frequency.value = f0 * P.fm.ratio; mg.gain.setValueAtTime(f0 * P.fm.index, t); mg.gain.setTargetAtTime(f0 * P.fm.index * 0.08, t, P.fm.dec / 3); m.connect(mg); mg.connect(o.frequency); m.start(t); oscs.push({ o: m, m: P.fm.ratio, fm: true }); }
        g.connect(flt); oscs.push({ o, m: Math.pow(2, semi / 12) });
      }
      if (P.noise) { const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx); s.loop = true; const g = ctx.createGain(); g.gain.value = P.noise * 0.6; s.connect(g); g.connect(flt); oscs.push({ o: s, m: 1, noise: true }); }
      flt.connect(amp); amp.connect(vg); vg.connect(dest || this.out);
      amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(1, t + ae[0] + 0.002); amp.gain.setTargetAtTime(ae[2], t + ae[0] + 0.002, ae[1] / 3 + 0.001);
      if (fromF && P.glide) oscs.forEach(o => { if (o.noise) return; const tf = f0 * o.m; o.o.frequency.setValueAtTime(fromF * o.m, t); o.o.frequency.setTargetAtTime(tf, t, P.glide); });
      oscs.forEach(o => { try { o.o.start(t); } catch (e) {} });
      const v = { oscs, amp, flt, ae, end: t + dur, note };
      if (dur < 29) this.release(v, t + dur);   // las notas «sostenidas» (pads) las suelta quien las tocó
      if (P.mono && !dest) this.monoV = v;
      return v;
    }
    release(v, t) {
      v.end = t; const r = v.ae[3];
      try { v.amp.gain.cancelScheduledValues(t); v.amp.gain.setTargetAtTime(0, t, r / 4 + 0.003); } catch (e) {}
      v.oscs.forEach(o => { try { o.o.stop(t + r * 1.6 + 0.05); } catch (e) {} });
    }
    allOff() { this.monoV = null; }
  }
  DH.Synth = Synth;
})(typeof window !== 'undefined' ? window : globalThis);
