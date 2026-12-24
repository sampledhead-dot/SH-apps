#!/usr/bin/env node
/* Copia sh-core.js a cada app. Uso: node sh-core/sync.js [carpeta-que-contiene-los-repos]
 * Por defecto busca los repos junto a SH-apps (../sampledhead-app, ../FuzzHead, …). */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const src = path.join(__dirname, 'sh-core.js');
const REPOS = ['sampledhead-app', 'sampledhead-editor', 'CrazyHead', 'FuzzHead', 'spb-head', 'Sampledhead-tuner', 'Tono-Pad', 'Chuleta-beat', 'GlitchHead', 'sp-live-head', 'mpc-head', 'darkhead'];
const cloud = fs.readFileSync(path.join(__dirname, 'sh-cloud.js'), 'utf8');
const code = fs.readFileSync(src, 'utf8') + '\n' + cloud;   // 1.9.0: Google Drive va al final del mismo archivo
const low = r => [r, r.toLowerCase()].find(x => fs.existsSync(path.join(root, x))) || r;
for (const r of REPOS) {
  const dir = path.join(root, low(r));
  if (!fs.existsSync(dir)) { console.log('  –  ' + r + ' (no está)'); continue; }
  fs.writeFileSync(path.join(dir, 'sh-core.js'), code);
  console.log('  ✔  ' + r + '/sh-core.js');
}
// PocketHead, Pop!Pads y el portal no llevan sh-core: solo la parte de Google Drive
for (const r of ['pockethead', 'poppads']) { const dir = path.join(root, low(r)); if (fs.existsSync(dir)) { fs.writeFileSync(path.join(dir, 'sh-cloud.js'), cloud); console.log('  ✔  ' + r + '/sh-cloud.js'); } }
fs.writeFileSync(path.join(__dirname, '..', 'sh-cloud.js'), cloud); console.log('  ✔  portal/sh-cloud.js');
