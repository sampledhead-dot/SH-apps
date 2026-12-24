/* shared.js — lo que comparten todas las apps de escritorio de Sampled Head (proceso principal).
 *
 * Carpeta común: Documentos/SampledHead/
 *   Bandeja/<app>/<id>.json + <id>.wav   lo que una app manda a otra (sh-core SH.bridge)
 *   Modelos/                              modelos de IA descargados una sola vez (sh-core SH.models)
 *   Motor/                                motor local de IA en Python (uv, PyTorch, GPU)
 *   apps.json                             dónde está instalada cada app (para abrirla desde otra)
 */
'use strict';
const { app, ipcMain, net, shell, BrowserWindow, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');

let ROOT = '', BANDEJA = '', MODELOS = '', MOTOR = '';
let CFG = null, log = () => {}, step = () => {}, OPTS = {};

function ensureDirs() {
  ROOT = process.env.SH_SHARED_DIR || path.join(app.getPath('documents'), 'SampledHead');
  BANDEJA = path.join(ROOT, 'Bandeja'); MODELOS = path.join(ROOT, 'Modelos'); MOTOR = path.join(ROOT, 'Motor');
  for (const d of [ROOT, BANDEJA, MODELOS, MOTOR]) fs.mkdirSync(d, { recursive: true });
  const leeme = path.join(ROOT, 'LEEME.txt');
  if (!fs.existsSync(leeme)) fs.writeFileSync(leeme,
    'Carpeta compartida de las apps de Sampled Head (Windows y Mac).\r\n\r\n' +
    'Bandeja  - lo que una app envía a otra con «Enviar a…». Se vacía al recogerlo.\r\n' +
    'Modelos  - modelos de IA. Se descargan una vez y los usan todas las apps.\r\n' +
    'Motor    - motor local de IA (Python). Se puede borrar: se vuelve a instalar al pedirlo.\r\n' +
    'apps.json - dónde está instalada cada app, para poder abrirla desde otra.\r\n', 'utf8');
}
const safe = s => String(s || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'x';
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const toAB = buf => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

/* ---------------- Trabajos largos (Transcriptor): el ordenador no entra en suspensión; la pantalla sí se puede apagar ---------------- */
const BUSY = new Set(); let blocker = null;
function setBusy(wc, on) {
  if (on && !BUSY.has(wc.id)) { const id = wc.id, off = () => setBusy({ id }, false); BUSY.add(id); wc.once('destroyed', off); wc.once('render-process-gone', off); wc.once('did-navigate', off); }
  else if (!on) BUSY.delete(wc.id);
  if (BUSY.size && blocker == null) { blocker = powerSaveBlocker.start('prevent-app-suspension'); step('Trabajo largo: sin suspensión'); }
  else if (!BUSY.size && blocker != null) { powerSaveBlocker.stop(blocker); blocker = null; step('Trabajo largo terminado'); }
  return BUSY.size > 0;
}

/* ---------------- Registro de apps instaladas ---------------- */
function registerSelf() {
  if (OPTS.register) { try { OPTS.register(path.join(ROOT, 'apps.json')); } catch (e) {} return; }   // la plataforma registra todas sus apps
  const f = path.join(ROOT, 'apps.json'), reg = readJson(f, {});
  let target = process.execPath;
  if (process.platform === 'darwin') { const m = target.match(/^(.*?\.app)\//); if (m) target = m[1]; }
  if (!app.isPackaged) return;                  // en desarrollo no se registra
  reg[CFG.id] = { exe: target, name: CFG.productName, version: CFG.wrapperVersion, ts: Date.now() };
  try { fs.writeFileSync(f, JSON.stringify(reg, null, 1)); } catch (e) { log('aviso', 'apps.json: ' + e.message); }
}
function openApp(id, wc) {
  if (OPTS.openApp) { const r = OPTS.openApp(id, wc); if (r) return true; }
  if (id === (OPTS.appOf ? OPTS.appOf(wc) : CFG.id)) return true;
  const reg = readJson(path.join(ROOT, 'apps.json'), {}), a = reg[id];
  if (!a || !a.exe || !fs.existsSync(a.exe)) return false;
  const args = a.args || [];
  try {
    if (process.platform === 'darwin') spawn('open', [a.exe].concat(args.length ? ['--args'].concat(args) : []), { detached: true, stdio: 'ignore' }).unref();
    else spawn(a.exe, args, { detached: true, stdio: 'ignore' }).unref();
    step('Abriendo ' + id + ' (' + a.exe + ')');
    return true;
  } catch (e) { log('aviso', 'no se pudo abrir ' + id + ': ' + e.message); return false; }
}

/* ---------------- Bandeja en disco ---------------- */
function boxDir(id) { const d = path.join(BANDEJA, safe(id)); fs.mkdirSync(d, { recursive: true }); return d; }
function bridgePut(to, items) {
  const d = boxDir(to);
  for (const it of items || []) {
    const id = safe(it.id || Date.now().toString(36)), meta = Object.assign({}, it);
    if (it.wav) { fs.writeFileSync(path.join(d, id + '.wav'), Buffer.from(it.wav)); meta.wav = id + '.wav'; }
    fs.writeFileSync(path.join(d, id + '.tmp'), JSON.stringify(meta));
    fs.renameSync(path.join(d, id + '.tmp'), path.join(d, id + '.json'));     // aparece de golpe, nunca a medias
  }
  return (items || []).length;
}
function bridgeList(me) {
  const d = boxDir(me), out = [];
  for (const f of fs.readdirSync(d).filter(x => x.endsWith('.json')).sort()) {
    const m = readJson(path.join(d, f), null); if (!m) continue;
    if (typeof m.wav === 'string') { const wf = path.join(d, m.wav); m.wav = fs.existsSync(wf) ? toAB(fs.readFileSync(wf)) : null; }
    out.push(m);
  }
  return out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
}
function bridgeRemove(me, ids) {
  const d = boxDir(me);
  for (const f of fs.readdirSync(d)) {
    const id = f.replace(/\.(json|wav|tmp)$/, '');
    if (!ids || ids.map(safe).includes(id)) { try { fs.unlinkSync(path.join(d, f)); } catch (e) {} }
  }
  return true;
}
const watchers = new Map();
function bridgeWatch(wc, me) {
  const key = wc.id + ':' + me; if (watchers.has(key)) return;
  let t = null;
  try {
    const w = fs.watch(boxDir(me), () => { clearTimeout(t); t = setTimeout(() => { if (!wc.isDestroyed()) wc.send('sh:arrive', me); }, 300); });
    watchers.set(key, w); wc.once('destroyed', () => { try { w.close(); } catch (e) {} watchers.delete(key); });
  } catch (e) { log('aviso', 'vigilar bandeja: ' + e.message); }
}

/* ---------------- Modelos compartidos ---------------- */
function modelFile(url, name) { return path.join(MODELOS, safe(name || url.split('/').pop())); }
async function download(url, file, onProg) {
  const r = await net.fetch(url); if (!r.ok) throw new Error('Descarga fallida (' + r.status + '): ' + url);
  const total = +r.headers.get('content-length') || 0, tmp = file + '.part', out = fs.createWriteStream(tmp);
  const rd = r.body.getReader(); let got = 0, last = 0;
  try {
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
      got += value.length; if (Date.now() - last > 250) { last = Date.now(); onProg && onProg({ frac: total ? got / total : 0, bytes: got, total }); }
    }
  } finally { await new Promise(res => out.end(res)); }
  fs.renameSync(tmp, file); onProg && onProg({ frac: 1, bytes: got, total: got });
  return file;
}
async function modelGet(wc, url, name, reqId) {
  const f = modelFile(url, name);
  if (!fs.existsSync(f)) { step('Descargando modelo ' + path.basename(f)); await download(url, f, p => { if (!wc.isDestroyed()) wc.send('sh:progress', reqId, p); }); }
  return toAB(fs.readFileSync(f));
}


/* ---------------- 1.8.0: audio desde YouTube, SoundCloud, Bandcamp… (yt-dlp) ----------------
   El ejecutable oficial de yt-dlp se descarga la primera vez a Motor/yt-dlp y se actualiza solo (como mucho una vez al día,
   y siempre que una descarga falle). Para YouTube hace falta un motor de JavaScript: se usa el Node que lleva el propio
   programa (ELECTRON_RUN_AS_NODE=1 → node 24). Se baja solo el audio original (m4a/opus), sin convertir: la página lo decodifica. */
const YT = { busy: null, checked: 0 };
const YTNAME = process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : (process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux');
const YTBIN = () => path.join(MOTOR, 'yt-dlp', YTNAME);
function ytExec(args, opts) {
  return new Promise(res => {
    const p = spawn(YTBIN(), args, { windowsHide: true, env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }) });
    let out = '', err = ''; p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');   // con «--encoding utf-8»: en Windows escribía en cp1252 y ’ “ – salían como �
    p.stdout.on('data', d => { out += d; if (opts && opts.onOut) opts.onOut(String(d)); });
    p.stderr.on('data', d => { err += d; if (opts && opts.onErr) opts.onErr(String(d)); });
    if (opts && opts.proc) opts.proc(p);
    p.on('error', e => res({ code: -1, out, err: err + e.message }));
    p.on('close', code => res({ code, out, err }));
  });
}
async function ytEnsure(send, force) {
  const bin = YTBIN();
  if (!fs.existsSync(bin)) {
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    send({ frac: 0, text: 'Instalando yt-dlp (solo la primera vez)…' });
    await download('https://github.com/yt-dlp/yt-dlp/releases/latest/download/' + YTNAME, bin, p => send({ frac: p.frac * 0.3, text: 'Instalando yt-dlp… ' + Math.round(p.frac * 100) + ' %' }));
    if (process.platform !== 'win32') fs.chmodSync(bin, 0o755);
    step('yt-dlp instalado'); YT.checked = Date.now(); return;
  }
  if (force || Date.now() - YT.checked > 864e5) {      // actualizar (canal estable) una vez al día o tras un fallo
    YT.checked = Date.now(); send({ frac: 0.02, text: 'Buscando actualización de yt-dlp…' });
    const r = await ytExec(['-U']); step('yt-dlp -U: ' + (r.out + r.err).trim().split('\n').pop());
  }
}
async function mediaGet(url, send) {
  let u; try { u = new URL(url); } catch (e) { throw new Error('El enlace no es válido'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Solo enlaces http(s)');
  if (/(^|\.)spotify\.com$/i.test(u.hostname)) throw new Error('Spotify no deja bajar su audio (está protegido)');
  if (YT.busy) throw new Error('Ya hay una descarga en marcha');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sh-media-'));
  YT.busy = true;
  try {
    let tries = 0;
    for (;;) {
      await ytEnsure(send, tries > 0);
      send({ frac: 0.32, text: 'Buscando el audio…' });
      const args = ['--ignore-config', '--encoding', 'utf-8', '--no-playlist', '--no-mtime', '--no-js-runtimes', '--js-runtimes', 'node:' + process.execPath,
        '-f', 'bestaudio[ext=m4a]/bestaudio[acodec=opus]/bestaudio/best', '--max-filesize', '300M', '--newline', '--progress',
        '--progress-template', 'download:[sh] %(progress._percent_str)s', '-o', path.join(tmp, 'audio.%(ext)s'),
        '--print', 'after_move:[sh-file]%(filepath)s', '--print', 'after_move:[sh-title]%(title)s', '--print', 'after_move:[sh-dur]%(duration)s', url];
      let last = 0;
      const r = await ytExec(args, { onOut: t => { const m = /\[sh\]\s*([\d.]+)%/.exec(t); if (m && Date.now() - last > 200) { last = Date.now(); send({ frac: 0.35 + 0.6 * (+m[1] / 100), text: 'Descargando… ' + Math.round(+m[1]) + ' %' }); } } });
      const file = (/\[sh-file\](.*)/.exec(r.out) || [])[1], title = ((/\[sh-title\](.*)/.exec(r.out) || [])[1] || '').trim();
      if (r.code === 0 && file && fs.existsSync(file.trim())) {
        const f = file.trim(), buf = fs.readFileSync(f), ext = path.extname(f).slice(1).toLowerCase();
        step('Audio de ' + u.hostname + ': ' + (title || '?') + ' (' + ext + ', ' + Math.round(buf.length / 1024) + ' kB)');
        send({ frac: 1, text: 'Listo' });
        return { name: (title || u.hostname).slice(0, 120), ext, size: buf.length, data: toAB(buf) };
      }
      const why = (r.err.split('\n').filter(l => /ERROR/.test(l)).pop() || r.err.trim().split('\n').pop() || 'código ' + r.code).replace(/^ERROR:\s*/, '');
      step('yt-dlp falló (' + u.hostname + '): ' + why.slice(0, 300));
      if (tries++ === 0 && !/Unsupported URL|Private video|Sign in|not available|members-only|DRM/i.test(why)) { send({ frac: 0.3, text: 'Falló; actualizando yt-dlp y reintentando…' }); continue; }
      throw new Error(/Unsupported URL/i.test(why) ? 'Esta web no está entre las que admite yt-dlp' : /Sign in|confirm your age|members-only|Private/i.test(why) ? 'Ese audio pide iniciar sesión o es privado' : 'No se pudo bajar: ' + why.slice(0, 160));
    }
  } finally { YT.busy = null; try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } }
}

/* ---------------- Motor local de IA ---------------- */
const ENG = { proc: null, port: 0, starting: null, lastErr: '' };
const isWin = process.platform === 'win32', isMac = process.platform === 'darwin';
const UV = () => path.join(MOTOR, 'uv', isWin ? 'uv.exe' : 'uv');
const PY = () => path.join(MOTOR, 'venv', isWin ? 'Scripts' : 'bin', isWin ? 'python.exe' : 'python');
const STATE = () => path.join(MOTOR, 'estado.json');
const SRC = path.join(__dirname, 'engine');

function siteDir() {
  const v = path.join(MOTOR, 'venv');
  if (isWin) return path.join(v, 'Lib', 'site-packages');
  try { const lib = path.join(v, 'lib'), py = fs.readdirSync(lib).find(d => /^python3/.test(d)); return py ? path.join(lib, py, 'site-packages') : ''; } catch (e) { return ''; }
}
function detectParts() {   // lo que de verdad hay instalado (por si estado.json no está al día)
  const sp = siteDir(), has = m => { try { return !!sp && fs.existsSync(path.join(sp, m)); } catch (e) { return false; } };
  const out = [];
  if (has('audio_separator')) out.push('separar');
  if (has('faster_whisper')) out.push('letra');
  if (has('muscriptor')) out.push('notas');
  if (has('sam_audio') && (has('sam_audio_infer') || fs.existsSync(path.join(MOTOR, 'venv', isWin ? 'Scripts' : 'bin', isWin ? 'sam-audio-infer.exe' : 'sam-audio-infer')))) out.push('sam');
  return out;
}
function engineStatus() {
  const st = readJson(STATE(), {}), inst = fs.existsSync(PY());
  return { available: isWin || isMac || !!process.env.SH_TEST_ENGINE, installed: inst, parts: inst ? detectParts() : [], gpu: st.gpu || '?', running: !!(ENG.proc && ENG.port),
    folder: MOTOR, error: ENG.lastErr || st.error || '', torch: st.torch || '' };
}
function run(cmd, args, opts, onLine) {
  return new Promise((ok, ko) => {
    const p = spawn(cmd, args, Object.assign({ windowsHide: true }, opts || {}));
    let tail = '';
    const take = d => { const s = d.toString(); tail = (tail + s).slice(-4000); s.split(/\r?\n/).forEach(l => { if (l.trim()) { log('motor', l.slice(0, 300)); onLine && onLine(l); } }); };
    p.stdout.on('data', take); p.stderr.on('data', take);
    p.on('error', ko); p.on('close', c => c === 0 ? ok(tail) : ko(new Error(cmd.split(/[\\/]/).pop() + ' terminó con código ' + c + '\n' + tail.slice(-1500))));
  });
}
function hasNvidia() { return new Promise(res => execFile(isWin ? 'nvidia-smi.exe' : 'nvidia-smi', ['-L'], { windowsHide: true }, (e, out) => res(!e && /GPU/.test(out || '')))); }

async function getUv(prog) {
  if (fs.existsSync(UV())) return UV();
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const asset = isWin ? 'uv-' + arch + '-pc-windows-msvc.zip' : 'uv-' + arch + '-apple-darwin.tar.gz';
  const url = 'https://github.com/astral-sh/uv/releases/latest/download/' + asset, dir = path.join(MOTOR, 'uv'), arc = path.join(MOTOR, asset);
  fs.mkdirSync(dir, { recursive: true });
  prog({ stage: 'Descargando el instalador (uv)', frac: 0.02 });
  await download(url, arc);
  if (isWin) await run('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -Force -LiteralPath "' + arc + '" -DestinationPath "' + dir + '"']);
  else await run('tar', ['-xzf', arc, '-C', dir, '--strip-components=1']);
  try { fs.unlinkSync(arc); } catch (e) {}
  if (!fs.existsSync(UV())) { const f = findFile(dir, isWin ? 'uv.exe' : 'uv'); if (f) fs.copyFileSync(f, UV()); }
  if (!isWin) fs.chmodSync(UV(), 0o755);
  return UV();
}
function findFile(dir, name) { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isDirectory()) { const r = findFile(p, name); if (r) return r; } else if (f === name) return p; } return null; }

/* Git: SAM Audio y sus dependencias se instalan desde GitHub. En Windows, si no hay Git, se baja MinGit (portátil). */
function which(cmd) { return new Promise(res => execFile(isWin ? 'where' : 'which', [cmd], { windowsHide: true }, (e, out) => res(!e && String(out || '').trim() ? String(out).trim().split(/\r?\n/)[0] : ''))); }
async function getGit(prog) {
  const own = path.join(MOTOR, 'git', 'cmd', 'git.exe');
  if (isWin && fs.existsSync(own)) return path.dirname(own);
  const sys = await which('git'); if (sys) return path.dirname(sys);
  if (!isWin) throw new Error('Falta Git. En Mac se instala con «xcode-select --install» en el Terminal (o desde git-scm.com) y luego se vuelve a pulsar Instalar.');
  prog({ stage: 'Descargando Git portátil (MinGit)', frac: 0.3 });
  const r = await net.fetch('https://api.github.com/repos/git-for-windows/git/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
  const rel = await r.json(), a = (rel.assets || []).find(x => /^MinGit-[\d.]+-64-bit\.zip$/.test(x.name));
  if (!a) throw new Error('No se encontró MinGit en GitHub');
  const zip = path.join(MOTOR, a.name), dir = path.join(MOTOR, 'git');
  await download(a.browser_download_url, zip); fs.mkdirSync(dir, { recursive: true });
  await run('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -Force -LiteralPath "' + zip + '" -DestinationPath "' + dir + '"']);
  try { fs.unlinkSync(zip); } catch (e) {}
  return path.dirname(own);
}

/* Partes que se pueden instalar. 'base' siempre. */
const PARTS = {
  base: { label: 'Base (PyTorch y audio)', pkgs: ['numpy<2.3', 'soundfile', 'mido'] },
  separar: { label: 'Separación (BS-RoFormer, Mel-RoFormer, htdemucs)', pkgs: ['audio-separator'] },
  letra: { label: 'Letra (Whisper large-v3)', pkgs: ['faster-whisper'] },
  notas: { label: 'Notas (MuScriptor)', pkgs: ['muscriptor'] },
  sam: { label: 'Instrumentos por texto (SAM Audio)', pkgs: ['sam-audio-infer', 'git+https://github.com/facebookresearch/sam-audio.git'], needsGit: true }
};
async function engineInstall(parts, prog) {
  ENG.lastErr = '';
  const st = readJson(STATE(), {}); st.parts = st.parts || [];
  const want = ['base'].concat((parts && parts.length ? parts : ['separar', 'letra', 'notas', 'sam']).filter(p => PARTS[p]));
  try {
    const uv = await getUv(prog), env = Object.assign({}, process.env, { UV_CACHE_DIR: path.join(MOTOR, 'cache'), UV_PYTHON_INSTALL_DIR: path.join(MOTOR, 'python') });
    if (!fs.existsSync(PY())) {
      prog({ stage: 'Instalando Python 3.11', frac: 0.06 });
      await run(uv, ['python', 'install', '3.11'], { env });
      await run(uv, ['venv', '--python', '3.11', path.join(MOTOR, 'venv')], { env });
    }
    const pip = (args, label, frac) => { prog({ stage: label, frac }); return run(uv, ['pip', 'install', '--python', PY()].concat(args), { env }, l => prog({ stage: label, frac, line: l.slice(0, 160) })); };
    if (!st.torch) {
      const nv = isWin && await hasNvidia();
      st.gpu = isMac ? (process.arch === 'arm64' ? 'Apple (Metal)' : 'CPU (Mac Intel)') : nv ? 'NVIDIA (CUDA)' : 'CPU';
      await pip(nv ? ['torch', 'torchaudio', '--index-url', 'https://download.pytorch.org/whl/cu126'] : ['torch', 'torchaudio'], 'Instalando PyTorch (' + st.gpu + ')', 0.12);
      st.torch = 'ok'; fs.writeFileSync(STATE(), JSON.stringify(st, null, 1));
    }
    let i = 0;
    for (const p of want) {
      i++; const P = PARTS[p], frac = 0.3 + 0.65 * i / want.length;
      if (st.parts.includes(p) && p !== 'base') continue;
      try {
        let pkgs = P.pkgs.slice();
        if (p === 'separar' && st.gpu === 'NVIDIA (CUDA)') pkgs = ['audio-separator[gpu]'];
        if (p === 'separar' && st.gpu !== 'NVIDIA (CUDA)') pkgs = ['audio-separator[cpu]'];
        if (P.needsGit) { const g = await getGit(prog); env.PATH = g + path.delimiter + (env.PATH || env.Path || ''); if (isWin) env.Path = env.PATH; }
        await pip(pkgs, 'Instalando ' + P.label, frac);
        if (!st.parts.includes(p)) st.parts.push(p);
      } catch (e) {
        const msg = P.label + ': ' + e.message.split('\n')[0];
        st.error = msg; ENG.lastErr = msg; log('error', msg);
        if (p === 'base') throw e;
      }
      fs.writeFileSync(STATE(), JSON.stringify(st, null, 1));
    }
    fs.copyFileSync(path.join(SRC, 'server.py'), path.join(MOTOR, 'server.py'));
    st.installedAt = new Date().toISOString(); if (!ENG.lastErr) delete st.error;
    fs.writeFileSync(STATE(), JSON.stringify(st, null, 1));
    prog({ stage: 'Listo', frac: 1 });
    return engineStatus();
  } catch (e) { ENG.lastErr = e.message.split('\n')[0]; st.error = ENG.lastErr; try { fs.writeFileSync(STATE(), JSON.stringify(st, null, 1)); } catch (x) {} throw e; }
}
function engineStart() {
  if (ENG.proc && ENG.port) return Promise.resolve(ENG.port);
  if (ENG.starting) return ENG.starting;
  if (!fs.existsSync(PY())) return Promise.reject(new Error('El motor local no está instalado'));
  fs.copyFileSync(path.join(SRC, 'server.py'), path.join(MOTOR, 'server.py'));     // siempre la versión del programa
  ENG.starting = new Promise((ok, ko) => {
    const env = Object.assign({}, process.env, { SH_MODELS: MODELOS, HF_HOME: path.join(MODELOS, 'huggingface'), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' });
    const tok = readJson(path.join(MOTOR, 'ajustes.json'), {}).hfToken; if (tok) env.HF_TOKEN = tok;
    const p = spawn(PY(), [path.join(MOTOR, 'server.py'), '--port', '0'], { env, windowsHide: true, cwd: MOTOR });
    ENG.proc = p; let done = false;
    const onOut = d => d.toString().split(/\r?\n/).forEach(l => {
      if (!l.trim()) return; log('motor', l.slice(0, 300));
      const m = l.match(/^SH_ENGINE_PORT (\d+)/); if (m && !done) { done = true; ENG.port = +m[1]; ENG.starting = null; step('Motor local en el puerto ' + ENG.port); ok(ENG.port); }
    });
    p.stdout.on('data', onOut); p.stderr.on('data', onOut);
    p.on('error', e => { if (!done) { done = true; ENG.starting = null; ko(e); } });
    p.on('close', c => { ENG.proc = null; ENG.port = 0; ENG.starting = null; if (!done) { done = true; ko(new Error('El motor se cerró al arrancar (código ' + c + ')')); } });
    setTimeout(() => { if (!done) { done = true; ENG.starting = null; ko(new Error('El motor no arrancó en 120 s')); } }, 120000);
  });
  return ENG.starting;
}
async function engineCall(pathq, body) {
  const port = await engineStart();
  const r = await net.fetch('http://127.0.0.1:' + port + pathq, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status)); return j;
}
async function engineRun(wc, reqId, task, input, params) {
  const jid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), dir = path.join(MOTOR, 'trabajos', jid);
  fs.mkdirSync(dir, { recursive: true });
  let inPath = input && input.path;
  if (input && input.wav) { inPath = path.join(dir, 'entrada.wav'); fs.writeFileSync(inPath, Buffer.from(input.wav)); }
  const send = p => { if (!wc.isDestroyed()) wc.send('sh:progress', reqId, p); };
  send({ stage: 'Arrancando el motor local', frac: 0 });
  const j = await engineCall('/run', { task, input: inPath, out_dir: dir, params: params || {} });
  for (;;) {
    await new Promise(r => setTimeout(r, 700));
    const s = await engineCall('/job/' + j.id);
    send({ stage: s.stage || '', frac: s.progress || 0 });
    if (s.status === 'error') throw new Error(s.error || 'Error del motor');
    if (s.status === 'done') {
      const files = (s.result.files || []).map(f => ({ name: f.name, stem: f.stem || '', wav: fs.existsSync(f.path) ? toAB(fs.readFileSync(f.path)) : null }));
      if (!params || !params.keep) setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }, 60000);
      return { files, data: s.result.data || {}, device: s.device || '' };
    }
  }
}

/* ---------------- 1.7.0: HTTP hacia Melodee (MPC Sample por USB-C) ----------------
   La página no puede llamarla (http sin CORS); lo hace el programa. Solo melodee.local y 192.168.155.1. */
function localHttp(method, url, bytes) {
  return new Promise(resolve => {
    let u; try { u = new URL(url); } catch (e) { return resolve({ status: -1, text: 'dirección no válida' }); }
    if (u.protocol !== 'http:' || !['melodee.local', '192.168.155.1'].includes(u.hostname.toLowerCase())) return resolve({ status: -1, text: 'dirección no permitida' });
    const body = bytes ? Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes) : null, post = String(method).toUpperCase() === 'POST';
    // GET /file (bajar un archivo de la tarjeta, MPC-Head): más tiempo y la respuesta en bytes
    const long = u.pathname === '/file' || post;
    const req = require('http').request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: post ? 'POST' : 'GET', timeout: long ? 30000 : 4000,
      // X-Melodee: 1 → Melodee 0.10.8+ rechaza lo que no lo lleva («403 Not from Melodee's page»); su página lo manda en todo
      headers: post ? { 'X-Melodee': '1', 'Content-Type': 'application/octet-stream', 'Content-Length': body ? body.length : 0 } : { 'X-Melodee': '1' } }, res => {
      const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => { const t = Buffer.concat(parts); resolve(u.pathname === '/file' ? { status: res.statusCode, text: res.statusCode === 200 ? '' : t.toString('utf8'), bytes: new Uint8Array(t) } : { status: res.statusCode, text: t.toString('utf8') }); });
    });
    req.on('timeout', () => { req.destroy(new Error('sin respuesta')); });
    req.on('error', e => resolve({ status: -1, text: e.message }));
    if (body) req.write(body); req.end();
  });
}

/* ---------------- Conexión con la página (IPC) ---------------- */
// apps-v1.8.1: cuadro para window.prompt() (Electron no lo trae). La respuesta va por event.returnValue al cerrarlo.
function askName(e, msg, def) {
  let done = false;
  const reply = v => { if (done) return; done = true; e.returnValue = v; };
  try {
    const parent = BrowserWindow.fromWebContents(e.sender);
    const w = new BrowserWindow({ parent: parent || undefined, modal: !!parent, width: 460, height: 210, resizable: false, minimizable: false, maximizable: false,
      show: false, title: 'Sampled Head', backgroundColor: '#1d1a17', autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, javascript: true } });
    w.setMenu && w.setMenu(null);
    const html = '<!doctype html><meta charset="utf-8"><title>…</title><body style="margin:0;background:#1d1a17;color:#f3efe9;font:15px system-ui,sans-serif">'
      + '<form id="f" style="padding:18px"><label id="l" style="display:block;margin-bottom:10px;line-height:1.35"></label>'
      + '<input id="i" style="width:100%;box-sizing:border-box;padding:9px;border-radius:8px;border:1px solid #555;background:#0f0d0b;color:#f3efe9;font:inherit">'
      + '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px"><button type="button" id="c" style="padding:8px 16px;border-radius:8px;border:0;background:#3a352f;color:#f3efe9;font:inherit">Cancelar</button>'
      + '<button style="padding:8px 16px;border-radius:8px;border:0;background:#d9600b;color:#fff;font:inherit">Aceptar</button></div></form><script>'
      + 'l.textContent=' + JSON.stringify(String(msg || '')) + ';i.value=' + JSON.stringify(String(def || '')) + ';i.focus();i.select();'
      + 'f.onsubmit=ev=>{ev.preventDefault();document.title="OK:"+i.value};c.onclick=()=>{document.title="NO:"};'
      + 'addEventListener("keydown",ev=>{if(ev.key==="Escape")document.title="NO:"});</script>';
    w.webContents.on('page-title-updated', (ev, t) => {
      if (t.startsWith('OK:')) { reply(t.slice(3)); w.close(); } else if (t.startsWith('NO:')) { reply(null); w.close(); }
    });
    w.on('closed', () => reply(null));
    w.once('ready-to-show', () => w.show());
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  } catch (err) { if (log) log('error', 'prompt: ' + err.message); reply(null); }
}

function setup(opts) {
  CFG = opts.cfg; log = opts.log; step = opts.step; OPTS = opts;
  ensureDirs(); registerSelf();
  const h = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => fn(e.sender, ...a));
  h('sh:busy', (wc, on) => setBusy(wc, on));
  ipcMain.on('sh:prompt', (e, msg, def) => askName(e, msg, def));
  h('sh:sysaudio:info', () => sysAudioInfo());   // 26.12.29   // apps-v1.8.1: window.prompt() de las páginas
  h('sh:info', wc => ({ appId: OPTS.appOf ? OPTS.appOf(wc) : CFG.id, platform: process.platform, folder: ROOT, version: CFG.wrapperVersion, suite: !!OPTS.appOf }));
  h('sh:udp:open', wc => udpOpen(wc, log)); h('sh:udp:close', wc => udpClose(wc.id)); h('sh:udp:now', () => hnow()); ipcMain.on('sh:udp:send', (e, from, host, port, u8) => udpSend(e.sender.id, String(from || ''), String(host), port | 0, u8));   // Ableton Link
  h('sh:bridge:put', (wc, to, items) => bridgePut(to, items));
  h('sh:net', (wc, method, url, bytes) => localHttp(method, url, bytes));
  h('sh:media:get', (wc, url, reqId) => mediaGet(url, p => { if (!wc.isDestroyed()) wc.send('sh:progress', reqId, p); }));
  h('sh:media:info', () => ({ installed: fs.existsSync(YTBIN()), bin: YTNAME }));
  h('sh:bridge:list', (wc, me) => bridgeList(me));
  h('sh:bridge:remove', (wc, me, ids) => bridgeRemove(me, ids));
  h('sh:bridge:watch', (wc, me) => bridgeWatch(wc, me));
  h('sh:open', (wc, id) => openApp(id, wc));
  h('sh:models:get', (wc, url, name, reqId) => modelGet(wc, url, name, reqId));
  h('sh:models:has', (wc, url, name) => fs.existsSync(modelFile(url, name)));
  h('sh:engine:status', () => engineStatus());
  h('sh:engine:install', (wc, parts, reqId) => engineInstall(parts, p => { if (!wc.isDestroyed()) wc.send('sh:progress', reqId, p); }));
  h('sh:engine:run', (wc, reqId, task, input, params) => engineRun(wc, reqId, task, input, params));
  h('sh:engine:token', (wc, tok) => { const f = path.join(MOTOR, 'ajustes.json'), a = readJson(f, {}); a.hfToken = String(tok || '').trim(); fs.writeFileSync(f, JSON.stringify(a)); if (ENG.proc) { ENG.proc.kill(); } return true; });
  h('sh:folder', () => { shell.openPath(ROOT); return ROOT; });
  if (process.platform === 'darwin' || process.platform === 'linux') require('./spserial').ipc(h, log);   // apps-v26.12.24: SP-404MKII sin Web Serial
  require('./cloud').ipc(h, log);   // 26.12.95: Google Drive
  require('./mpccard').ipc(h);   // apps-v26.12.34: tarjeta de la MPC Sample en SD Card Access (MPC-Head)
  h('sh:backup:pending', wc => OPTS.pendingBackup ? OPTS.pendingBackup(OPTS.appOf ? OPTS.appOf(wc) : CFG.id) : null);
  app.on('before-quit', () => { if (ENG.proc) try { ENG.proc.kill(); } catch (e) {} });
}

// ---- Puerto serie USB (Web Serial) — apps-v1.7.1 ----
// Electron no trae el selector de puertos de Chrome: sin esto, navigator.serial.requestPort() falla al momento con
// «No port selected by the user». Elegimos nosotros el puerto pedido por los filtros de la web (TonoPad: la Roland
// SP-404MKII, 0582:02E7) y, si aún no ha aparecido, esperamos unos segundos a que se conecte.
function idIs(v, want) {         // Electron da el id en decimal («1410»); por si acaso, también en hexadecimal («0582»)
  if (v == null || v === '') return false;
  const t = String(v).trim().replace(/^0x/i, '');
  return parseInt(t, 10) === want || parseInt(t, 16) === want;
}
/* 26.12.29: grabar el sonido del ordenador (lo que suene: otra app, una web…) con getDisplayMedia.
 * Windows: audio «loopback» del sistema. macOS 13 o más: loopback de ScreenCaptureKit (pide el permiso de «Grabación de pantalla»).
 * macOS 12 (el iMac del usuario): el sistema no lo permite; hace falta un dispositivo virtual (BlackHole) y grabar de esa entrada.
 * Linux: loopback de PulseAudio/PipeWire si Chromium lo da. */
function sysAudioInfo() {
  const os = require('os');
  if (process.platform === 'darwin') {
    const maj = +String(process.getSystemVersion ? process.getSystemVersion() : os.release()).split('.')[0];
    const v = process.getSystemVersion ? maj : (maj >= 22 ? 13 : 12);   // Darwin 22 = macOS 13
    return v >= 13 ? { ok: true, how: 'mac', v } : { ok: false, how: 'blackhole', v };
  }
  return { ok: true, how: process.platform === 'win32' ? 'win' : 'linux' };
}
function sysAudio(ses, isInternal, log) {
  const { desktopCapturer } = require('electron');
  try {
    ses.setDisplayMediaRequestHandler((req, cb) => {
      const inf = sysAudioInfo();
      if (!isInternal(String(req.securityOrigin || (req.frame && req.frame.url) || '')) || !inf.ok) { log('aviso', 'Sonido del ordenador no disponible (' + inf.how + ')'); cb({}); return; }
      desktopCapturer.getSources({ types: ['screen'] }).then(src => {
        if (!src.length) { cb({}); return; }
        log('info', 'Grabando el sonido del ordenador (' + inf.how + ')');
        cb({ video: src[0], audio: 'loopback' });
      }).catch(e => { log('error', 'desktopCapturer: ' + e.message); cb({}); });
    }, { useSystemPicker: false });
  } catch (e) { log('aviso', 'setDisplayMediaRequestHandler: ' + e.message); }
}
function serial(ses, isInternal, log) {
  log = log || (() => {});
  const wanted = new WeakMap();   // webContents → filtros de la última petición
  ses.on('select-serial-port', (event, portList, wc, callback) => {
    event.preventDefault();
    const filters = wanted.get(wc) || [{ usbVendorId: 0x0582, usbProductId: 0x02e7 }];
    const match = p => filters.some(f => (f.usbVendorId == null || idIs(p.vendorId, f.usbVendorId)) && (f.usbProductId == null || idIs(p.productId, f.usbProductId))) || /SP-?404/i.test(p.displayName || '');
    const desc = l => l.map(p => (p.displayName || p.portName || '?') + ' [' + p.vendorId + ':' + p.productId + ']').join(', ') || 'ninguno';
    log('info', 'Puerto serie pedido; disponibles: ' + desc(portList));
    let port = portList.find(match);
    if (port) { log('info', 'Puerto serie elegido: ' + (port.displayName || port.portName)); callback(port.portId); return; }
    let done = false;
    const finish = id => { if (done) return; done = true; ses.removeListener('serial-port-added', onAdd); clearTimeout(t); callback(id || ''); };
    const onAdd = (e, p) => { log('info', 'Puerto serie nuevo: ' + desc([p])); if (match(p)) finish(p.portId); };
    ses.on('serial-port-added', onAdd);
    const t = setTimeout(() => { log('aviso', 'No aparece el puerto serie pedido (' + JSON.stringify(filters) + ')'); finish(''); }, 6000);
  });
  ses.setDevicePermissionHandler(d => (d.deviceType === 'serial' || d.deviceType === 'usb') && isInternal(String(d.origin || '')));
  return { want: (wc, filters) => wanted.set(wc, filters) };
}

/* ---- 26.12.90: UDP para Ableton Link. Solo el grupo de Link y direcciones de la red local ---- */
const LINK_GROUP = '224.76.78.75', LINK_PORT = 20808, udpBy = new Map(), hnow = () => Number(process.hrtime.bigint()) / 1e6;
const lanIp = h => /^(10\.|192\.168\.|169\.254\.|127\.|172\.(1[6-9]|2\d|3[01])\.)\d/.test(h) && require('net').isIPv4(h);
function udpClose(id) { const u = udpBy.get(id); if (!u) return; udpBy.delete(id); for (const s of [u.multi, ...u.uni.values()]) try { s.close(); } catch (e) {} }
async function udpOpen(wc, log) {
  const dgram = require('dgram'), id = wc.id; udpClose(id); const u = { multi: null, uni: new Map() }, out = []; udpBy.set(id, u); wc.once('destroyed', () => udpClose(id));
  const listen = (s, mine) => { s.on('message', (d, r) => { const t = hnow(); if (udpBy.get(id) === u && !wc.isDestroyed()) wc.send('sh:udp:msg', { host: r.address, port: r.port, mine, data: new Uint8Array(d), t }); }); s.on('error', e => log && log('aviso', 'link: ' + e.message)); };
  const bind = (s, port, addr) => new Promise((ok, no) => { s.once('error', no); s.bind({ port, address: addr, exclusive: false }, () => { s.removeListener('error', no); ok(); }); });
  const ips = [...new Set(Object.values(os.networkInterfaces()).flat().filter(a => a && (a.family === 'IPv4' || a.family === 4) && !a.internal).map(a => a.address))];
  u.multi = dgram.createSocket({ type: 'udp4', reuseAddr: true }); listen(u.multi, ''); await bind(u.multi, LINK_PORT); try { u.multi.setMulticastLoopback(true); } catch (e) {}
  for (const ip of ips.length ? ips : ['127.0.0.1']) try { u.multi.addMembership(LINK_GROUP, ip); const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }); listen(s, ip); await bind(s, 0, ip); s.setMulticastInterface(ip); s.setMulticastTTL(2); s.setMulticastLoopback(true); u.uni.set(ip, s); out.push({ ip, port: s.address().port }); } catch (e) { if (log) log('aviso', 'link ' + ip + ': ' + e.message); }
  if (log) log('paso', 'Link: red abierta en ' + out.map(x => x.ip).join(', ')); return out;
}
function udpSend(id, from, host, port, data) { const u = udpBy.get(id); if (!u || !(port > 0 && port < 65536) || !(host === LINK_GROUP && port === LINK_PORT || lanIp(host)) || !data || data.length > 1400) return; for (const [ip, s] of u.uni) if (!from || from === ip) try { s.send(Buffer.from(data), port, host, () => {}); } catch (e) {} }
const udp = { open: udpOpen, send: udpSend, close: udpClose, now: hnow };

module.exports = { udp, mediaGet, serial, sysAudio, sysAudioInfo, setup, paths: () => ({ ROOT, BANDEJA, MODELOS, MOTOR }), engineStatus, download, run, readJson };
