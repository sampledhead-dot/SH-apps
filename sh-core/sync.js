#!/usr/bin/env node
/* Copia sh-core.js a cada app. Uso: node sh-core/sync.js [carpeta-que-contiene-los-repos]
 * Por defecto busca los repos junto a SH-apps (../sampledhead-app, ../FuzzHead, …). */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const src = path.join(__dirname, 'sh-core.js');
const REPOS = ['sampledhead-app', 'sampledhead-editor', 'CrazyHead', 'FuzzHead', 'spb-head', 'Sampledhead-tuner', 'Tono-Pad', 'Chuleta-beat', 'GlitchHead', 'sp-live-head', 'mpc-head', 'darkhead'];
const cloud = fs.readFileSync(path.join(__dirname, 'sh-cloud.js'), 'utf8');
const move = fs.readFileSync(path.join(__dirname, 'sh-move.js'), 'utf8');
const code = fs.readFileSync(src, 'utf8') + '\n' + cloud + '\n' + move;   // 1.9.0: Google Drive va al final del mismo archivo · 1.10.0: y los sets de Ableton Move (SH.move)
const low = r => [r, r.toLowerCase()].find(x => fs.existsSync(path.join(root, x))) || r;
// 27.01.10: SH_SKIP=darkhead node sh-core/sync.js … deja fuera esas apps (p. ej. cuando otro chat está trabajando en ellas)
const SKIP = new Set((process.env.SH_SKIP || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
const skip = r => { if (!SKIP.has(r.toLowerCase())) return false; console.log('  ·  ' + r + ' (se deja como está: SH_SKIP)'); return true; };
for (const r of REPOS) {
  if (skip(r)) continue;
  const dir = path.join(root, low(r));
  if (!fs.existsSync(dir)) { console.log('  –  ' + r + ' (no está)'); continue; }
  fs.writeFileSync(path.join(dir, 'sh-core.js'), code);
  console.log('  ✔  ' + r + '/sh-core.js');
}
// el audio va dentro del index.html, antes de los demás scripts: hay apps que lo abren al cargar
// 27.01.6: dentro del mismo bloque va sh-pads.js (SHNat, el sonido nativo de la app de Android)
const au = '<!-- sh-audio -->\n<script>\n' + fs.readFileSync(path.join(__dirname, 'sh-audio.js'), 'utf8').trim() + '\n' + fs.readFileSync(path.join(__dirname, 'sh-pads.js'), 'utf8').trim() + '\n</script>\n<!-- /sh-audio -->';
for (const [r, ...F] of [['sampledhead-app', 'index.html'], ['tono-pad', 'index.html'], ['spb-head', 'index.html'], ['sampledhead-editor', 'index.html'], ['crazyhead', 'index.html'], ['pockethead', 'index.html'], ['sp-live-head', 'index.html'], ['mpc-head', 'index.html'], ['sampledhead-tuner', 'index.html'], ['fuzzhead', 'web/index.template.html', 'index.html'], ['glitchhead', 'web/index.template.html', 'index.html'], ['poppads', 'index.html'], ['darkhead', 'index.html']]) for (const f of F) { if (SKIP.has(r)) break;
  const p = [r, { 'tono-pad': 'Tono-Pad', crazyhead: 'CrazyHead', fuzzhead: 'FuzzHead', glitchhead: 'GlitchHead', 'sampledhead-tuner': 'Sampledhead-tuner' }[r] || r].map(x => path.join(root, x, f)).find(fs.existsSync); if (!p) { console.log('  –  ' + r + '/' + f + ' (no está)'); continue; }
  const s = fs.readFileSync(p, 'utf8'), q = /<!-- sh-audio -->[\s\S]*?<!-- \/sh-audio -->/, i = s.search(/<script\b/); fs.writeFileSync(p, q.test(s) ? s.replace(q, () => au) : s.slice(0, i) + au + '\n' + s.slice(i)); console.log('  ✔  ' + r + '/' + f + ' (audio)');
}
// PocketHead, Pop!Pads y el portal no llevan sh-core: solo la parte de Google Drive
for (const r of ['pockethead', 'poppads']) { const dir = path.join(root, low(r)); if (fs.existsSync(dir)) { fs.writeFileSync(path.join(dir, 'sh-cloud.js'), cloud); console.log('  ✔  ' + r + '/sh-cloud.js'); } }
fs.writeFileSync(path.join(__dirname, '..', 'sh-cloud.js'), cloud); console.log('  ✔  portal/sh-cloud.js');
