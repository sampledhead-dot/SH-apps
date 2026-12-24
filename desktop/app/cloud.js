/* cloud.js — entrar en Google Drive desde los programas de Windows y Mac (lo usa sh-cloud.js por shDesktop.cloud).
 *
 * Google no deja entrar en ventanas incrustadas: se abre el navegador del ordenador y vuelve a un servidor que solo escucha
 * en este mismo ordenador (127.0.0.1) mientras dura la entrada. Dos caminos:
 *  - Con la clave de escritorio dentro (google.json, la pone GitHub Actions desde el secreto SH_GOOGLE_DESKTOP_SECRET):
 *    código + PKCE. Se entra una sola vez; el permiso se renueva solo y se guarda cifrado (safeStorage).
 *  - Sin ella: la página SH-apps/drive.html da un permiso de una hora y, al caducar, hay que tocar «Conectar» otra vez.
 * Solo se pide drive.file: los archivos que crean las propias apps. */
'use strict';
const { app, net, shell, safeStorage } = require('electron');
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const SCOPE = 'https://www.googleapis.com/auth/drive.file', PAGE = process.env.SH_DRIVE_PAGE || 'https://sampledhead-dot.github.io/SH-apps/drive.html';
const AUTH = process.env.SH_DRIVE_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth', TOKEN = process.env.SH_DRIVE_TOKEN || 'https://oauth2.googleapis.com/token';
const CLIENT = '656045340604-8lsuai1uc73vrqb2iltqd598v0t0cjr4.apps.googleusercontent.com';
let KEY = ''; try { KEY = require('./google.json').key || ''; } catch (e) {}
let log = () => {}, cur = null, wait = null;      // cur: permiso en uso { t, x } · wait: entrada en marcha
const F = () => path.join(app.getPath('userData'), 'nube.json');
const read = () => { try { return JSON.parse(fs.readFileSync(F(), 'utf8')); } catch (e) { return {}; } };
const save = o => { const f = F(); fs.writeFileSync(f + '.tmp', JSON.stringify(Object.assign(read(), o))); fs.renameSync(f + '.tmp', f); };
const lock = s => { try { return s && safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : ''; } catch (e) { return ''; } };
const open = s => { try { return s ? safeStorage.decryptString(Buffer.from(s, 'base64')) : ''; } catch (e) { return ''; } };
const FIELDS = ['on', 'mode', 'exp', 'email', 'acct', 'quota'];
function cfg(o) { if (o && typeof o === 'object') { const c = {}; FIELDS.forEach(k => { if (k in o) c[k] = o[k]; }); save({ cfg: Object.assign(read().cfg || {}, c) }); } return read().cfg || null; }

async function post(params) {
  const r = await net.fetch(TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
  let j = {}; try { j = await r.json(); } catch (e) {} return { ok: r.ok, j };
}
let mem = '';      // si el sistema no puede cifrar, el permiso largo solo vive mientras el programa está abierto
async function renew() {
  const rt = mem || open(read().rt); if (!KEY || !rt) return null; const r = await post({ client_id: CLIENT, client_secret: KEY, grant_type: 'refresh_token', refresh_token: rt });
  if (r.ok && r.j.access_token) return (cur = { t: r.j.access_token, x: Date.now() + (r.j.expires_in || 3600) * 1000 }).t;
  if (r.j.error === 'invalid_grant') { mem = ''; save({ rt: '' }); log('aviso', 'Google Drive: hay que volver a entrar'); } else throw new Error('Google: ' + (r.j.error || 'sin respuesta')); return null;
}
const HTML = (t, p, js) => '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>SampledHead</title><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1b1712;color:#f3efe9;font:16px/1.5 system-ui,sans-serif;text-align:center"><main style="padding:24px;max-width:420px"><h1 id="t" style="font-size:20px">' + t + '</h1><p id="p">' + p + '</p></main>' + (js ? '<script>' + js + '</script>' : '') + '</body></html>';
function login(hint) {
  if (wait) wait.end(null);      // se volvió a pulsar «Conectar»: vale la última
  return new Promise((ok, ko) => {
    const n = crypto.randomBytes(16).toString('hex'), ver = crypto.randomBytes(48).toString('base64url'); let over = false, port = 0;
    const end = (v, e) => { if (over) return; over = true; clearTimeout(tm); if (wait === me) wait = null; setTimeout(() => { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }, 800); e ? ko(e) : ok(v); }, me = { end };
    const srv = http.createServer((q, r) => {
      const u = new URL(q.url, 'http://127.0.0.1'), send = (c, h) => { r.writeHead(c, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); r.end(h); };
      if ((q.headers.host || '') !== '127.0.0.1:' + port) return send(403, '');
      if (q.method === 'GET' && u.pathname === '/listo') return send(200, HTML('Conectando…', '', 'var h=location.hash.slice(1);history.replaceState(null,"","/listo");fetch("/permiso",{method:"POST",body:h}).then(function(r){t.textContent=r.ok?"Conectado":"No se ha conectado";p.textContent=r.ok?"Ya puedes volver a SampledHead y cerrar esta pestaña.":"Vuelve a pulsar «Conectar» en SampledHead."})'));
      if (q.method === 'POST' && u.pathname === '/permiso') { let b = ''; q.on('data', d => { b += d; if (b.length > 8192) q.destroy(); }); q.on('end', () => { const f = new URLSearchParams(b), t = f.get('t'), x = +f.get('x'); if (f.get('n') !== n || !t || !(x > Date.now())) return send(400, ''); send(200, ''); cur = { t, x }; end(t); }); return; }
      if (KEY && q.method === 'GET' && u.pathname === '/' && u.searchParams.get('state')) {
        if (u.searchParams.get('state') !== n) return send(400, HTML('Enlace no válido', 'Vuelve a pulsar «Conectar» en SampledHead.'));
        const code = u.searchParams.get('code'); if (!code) { send(200, HTML('No se ha conectado', 'Puedes cerrar esta pestaña.')); return end(null); }
        if (!(u.searchParams.get('scope') || '').split(' ').includes(SCOPE)) { send(200, HTML('Falta un permiso', 'En la página de Google hay que dejar marcada la casilla de Google Drive. Las apps solo ven los archivos que crean ellas. Vuelve a pulsar «Conectar» en SampledHead.')); return end(null); }
        post({ client_id: CLIENT, client_secret: KEY, grant_type: 'authorization_code', code, code_verifier: ver, redirect_uri: 'http://127.0.0.1:' + port + '/' }).then(z => {
          if (!z.ok || !z.j.access_token) throw new Error('Google: ' + (z.j.error_description || z.j.error || 'sin respuesta'));
          if (z.j.refresh_token) { const c = lock(z.j.refresh_token); mem = c ? '' : z.j.refresh_token; save({ rt: c }); } cur = { t: z.j.access_token, x: Date.now() + (z.j.expires_in || 3600) * 1000 };
          send(200, HTML('Conectado', 'Ya puedes volver a SampledHead y cerrar esta pestaña.')); end(cur.t);
        }).catch(e => { send(200, HTML('No se ha conectado', 'Vuelve a pulsar «Conectar» en SampledHead.')); end(null, e); }); return;
      }
      send(404, '');
    });
    const tm = setTimeout(() => end(null), 300000); wait = me;
    srv.on('error', e => end(null, e));
    srv.listen(0, '127.0.0.1', () => {
      port = srv.address().port; const h = hint ? { login_hint: hint } : {}; log('paso', 'Google Drive: entrada en el navegador' + (KEY ? '' : ' (permiso de una hora)'));
      shell.openExternal(KEY ? AUTH + '?' + new URLSearchParams(Object.assign({ client_id: CLIENT, redirect_uri: 'http://127.0.0.1:' + port + '/', response_type: 'code', scope: SCOPE, state: n, code_challenge: crypto.createHash('sha256').update(ver).digest('base64url'), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' }, h))
        : PAGE + '?' + new URLSearchParams(Object.assign({ go: 'desk', port: String(port), n }, hint ? { hint } : {}))).catch(e => end(null, e));
    });
  });
}
let going = null;
async function token(ask, bad) {
  if (cur && cur.t !== bad && cur.x > Date.now() + 60000) return cur.t; cur = null;
  if (!going) going = renew().finally(() => { going = null; });
  let t = null; try { t = await going; } catch (e) { log('aviso', 'Google Drive: ' + e.message); if (!ask) return null; }
  return t || (ask ? login((read().cfg || {}).email) : null);
}
async function out() { cur = null; mem = ''; save({ rt: '' }); return true; }
function ipc(h, l) { log = l || log; h('sh:cloud:cfg', (wc, o) => cfg(o)); h('sh:cloud:token', (wc, ask, bad) => token(!!ask, String(bad || ''))); h('sh:cloud:out', () => out()); }
module.exports = { ipc, token, cfg, out };
