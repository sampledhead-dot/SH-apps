/* mpccard.js — la tarjeta de la MPC Sample en modo «SD Card Access» (firmware de Akai), apps-v26.12.34 (MPC-Head).
 * Con el firmware original, la MPC Sample no tiene servidor de archivos por USB-C (eso es de Melodee): en Project ›
 * SD Card Access la microSD aparece en el ordenador como un disco USB. Aquí se buscan los discos montados que tienen la
 * carpeta «MPC-Sample» en la raíz (Mac: /Volumes/*; Windows: unidades A:–Z:; Linux: /media/<usuario>/*, /run/media/…, /mnt/*)
 * y la app puede listar, leer y escribir dentro de ellos (y solo dentro). Escribir nunca sustituye: si el nombre existe, da error.
 * Sin módulos nativos. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const roots = new Set();

// la tarjeta de la MPC: con la carpeta «MPC-Sample» (firmware de Akai) o «Melodee» (26.12.53: una tarjeta solo con Melodee, en un lector)
function isCard(dir) {
  for (const f of ['MPC-Sample', 'Melodee']) { try { if (fs.statSync(path.join(dir, f)).isDirectory()) return true; } catch (e) { } }
  return false;
}
function candidates() {
  const out = [];
  const sub = d => { try { return fs.readdirSync(d).map(n => path.join(d, n)); } catch (e) { return []; } };
  if (process.platform === 'darwin') out.push(...sub('/Volumes'));
  else if (process.platform === 'win32') for (let c = 65; c <= 90; c++) out.push(String.fromCharCode(c) + ':\\');
  else { const u = os.userInfo().username; out.push(...sub('/media/' + u), ...sub('/run/media/' + u), ...sub('/media'), ...sub('/mnt')); }
  if (process.env.SH_MPC_CARD) out.push(process.env.SH_MPC_CARD);       // pruebas
  return out;
}
async function find() {
  const found = [];
  for (const d of candidates()) {
    if (!isCard(d)) continue;
    let free = null; try { const s = fs.statfsSync ? fs.statfsSync(d) : null; if (s) free = s.bavail * s.bsize; } catch (e) { }
    roots.add(path.resolve(d));
    found.push({ root: path.resolve(d), name: path.basename(d) || d, free });
  }
  return found;
}
function inside(root, rel) {
  const r = path.resolve(String(root));
  if (!roots.has(r)) throw new Error('Esa carpeta no es la tarjeta de la MPC');
  const p = path.resolve(r, String(rel || '').replace(/^[\\/]+/, ''));
  if (p !== r && !p.startsWith(r + path.sep)) throw new Error('Ruta fuera de la tarjeta');
  return p;
}
function list(root, rel) {
  const p = inside(root, rel);
  return fs.readdirSync(p, { withFileTypes: true }).filter(e => !e.name.startsWith('.')).map(e => ({ name: e.name, dir: e.isDirectory() }));
}
function read(root, rel) { return new Uint8Array(fs.readFileSync(inside(root, rel))); }
function write(root, rel, bytes) {
  const p = inside(root, rel);
  if (fs.existsSync(p)) throw new Error('Ya existe en la tarjeta: ' + rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from(bytes));
  return true;
}
/* 26.12.53: cambiar el nombre de un archivo o carpeta de la tarjeta (proyectos de MPC-Head). Nunca sustituye: si el nombre nuevo
   existe, da error; y nunca sale de la tarjeta. */
function rename(root, from, to) {
  const a = inside(root, from), b = inside(root, to);
  if (!fs.existsSync(a)) throw new Error('No está en la tarjeta: ' + from);
  if (fs.existsSync(b) && a.toLowerCase() !== b.toLowerCase()) throw new Error('Ya existe en la tarjeta: ' + to);
  fs.renameSync(a, b);
  return true;
}
function exists(root, rel) { try { return fs.existsSync(inside(root, rel)); } catch (e) { return false; } }
function ipc(handle) {
  handle('sh:mpc:find', () => find());
  handle('sh:mpc:list', (wc, root, rel) => list(root, rel));
  handle('sh:mpc:read', (wc, root, rel) => read(root, rel));
  handle('sh:mpc:write', (wc, root, rel, bytes) => write(root, rel, bytes));
  handle('sh:mpc:exists', (wc, root, rel) => exists(root, rel));
  handle('sh:mpc:rename', (wc, root, from, to) => rename(root, from, to));
}
module.exports = { find, list, read, write, exists, rename, ipc };
