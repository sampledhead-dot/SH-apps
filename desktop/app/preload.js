/* preload.js — da a la página la API «shDesktop» que usa sh-core.js (carpeta compartida, abrir apps, modelos y
 * motor local). Solo expone funciones concretas; la página no tiene acceso libre a los archivos. */
'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// window.prompt(): Electron no lo admite (devolvía nada y «Guardar…»/«Exportar…» no hacían nada). Se pide al proceso
// principal, que abre un cuadro propio y responde cuando se cierra (como prompt, la página espera).
contextBridge.exposeInMainWorld('__shPrompt', (m, d) => ipcRenderer.sendSync('sh:prompt', m == null ? '' : String(m), d == null ? '' : String(d)));
const promptFix = 'window.prompt=function(m,d){try{return window.__shPrompt(m,d)}catch(e){return null}};';
try { if (contextBridge.executeInMainWorld) contextBridge.executeInMainWorld({ func: () => { window.prompt = (m, d) => { try { return window.__shPrompt(m, d); } catch (e) { return null; } }; } }); else webFrame.executeJavaScript(promptFix); }
catch (e) { try { webFrame.executeJavaScript(promptFix); } catch (x) {} }

const prog = new Map();     // id de petición → función de progreso
ipcRenderer.on('sh:progress', (e, id, p) => { const f = prog.get(id); if (f) try { f(p); } catch (x) {} });
const arrive = new Map();   // buzón → [funciones]
ipcRenderer.on('sh:arrive', (e, me) => (arrive.get(me) || []).forEach(f => { try { f(); } catch (x) {} }));
let n = 0;
function withProg(fn, cb) {
  const id = 'p' + (++n) + '-' + Date.now();
  if (cb) prog.set(id, cb);
  return fn(id).finally(() => prog.delete(id));
}

// 26.12.24: puerto serie de la SP-404MKII leído en el proceso principal (Mac), como la app de Roland
const spData = new Map(), spClosed = new Map();
ipcRenderer.on('sh:sp:data', (e, id, b) => { const f = spData.get(id); if (f) try { f(b); } catch (x) {} });
ipcRenderer.on('sh:sp:closed', (e, id, why) => { const f = spClosed.get(id); spData.delete(id); spClosed.delete(id); if (f) try { f(why); } catch (x) {} });
let spN = 0;
const spSerial = (process.platform === 'darwin' || process.platform === 'linux') ? {
  list: () => ipcRenderer.invoke('sh:sp:list'),
  open: (path, onData, onClosed) => {
    const id = 'sp' + (++spN) + '-' + Date.now();
    spData.set(id, onData); spClosed.set(id, onClosed);
    return ipcRenderer.invoke('sh:sp:open', id, path).then(r => ({ id, path: r.path }), e => { spData.delete(id); spClosed.delete(id); throw e; });
  },
  write: (id, u8) => ipcRenderer.invoke('sh:sp:write', id, u8),
  close: id => { spData.delete(id); spClosed.delete(id); return ipcRenderer.invoke('sh:sp:close', id); }
} : null;

const mpcCard = {      // apps-v26.12.34: la tarjeta de la MPC Sample en «SD Card Access» (firmware de Akai)
  find: () => ipcRenderer.invoke('sh:mpc:find'),
  list: (root, rel) => ipcRenderer.invoke('sh:mpc:list', root, rel),
  read: (root, rel) => ipcRenderer.invoke('sh:mpc:read', root, rel),
  write: (root, rel, bytes) => ipcRenderer.invoke('sh:mpc:write', root, rel, bytes),
  exists: (root, rel) => ipcRenderer.invoke('sh:mpc:exists', root, rel),
  rename: (root, from, to) => ipcRenderer.invoke('sh:mpc:rename', root, from, to)      // 26.12.53: cambiar el nombre de proyectos
};

// 26.12.90: paquetes UDP para Ableton Link (el protocolo va en la página; aquí, solo la red local y la hora de llegada)
let udpCb = null; ipcRenderer.on('sh:udp:msg', (e, m) => { if (udpCb) try { udpCb(m); } catch (x) {} });
const udp = { open: cb => { udpCb = cb; return ipcRenderer.invoke('sh:udp:open'); }, send: (from, host, port, u8) => ipcRenderer.send('sh:udp:send', from, host, port, u8), close: () => { udpCb = null; return ipcRenderer.invoke('sh:udp:close'); }, now: () => ipcRenderer.invoke('sh:udp:now') };

contextBridge.exposeInMainWorld('shDesktop', {
  spSerial, mpcCard, udp,
  platform: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : process.platform,
  info: () => ipcRenderer.invoke('sh:info'),
  openFolder: () => ipcRenderer.invoke('sh:folder'),
  openApp: id => ipcRenderer.invoke('sh:open', id),
  bridge: {
    put: (to, items) => ipcRenderer.invoke('sh:bridge:put', to, items),
    list: me => ipcRenderer.invoke('sh:bridge:list', me),
    remove: (me, ids) => ipcRenderer.invoke('sh:bridge:remove', me, ids),
    onArrive: (me, cb) => { if (!arrive.has(me)) arrive.set(me, []); arrive.get(me).push(cb); ipcRenderer.invoke('sh:bridge:watch', me); }
  },
  models: {
    get: (url, name, cb) => withProg(id => ipcRenderer.invoke('sh:models:get', url, name, id), cb),
    has: (url, name) => ipcRenderer.invoke('sh:models:has', url, name)
  },
  backup: { pending: () => ipcRenderer.invoke('sh:backup:pending') },
  // 1.7.0: HTTP hacia Melodee (MPC Sample por USB-C); solo melodee.local y 192.168.155.1
  net: { req: (method, url, bytes) => ipcRenderer.invoke('sh:net', method, url, bytes) },
  // 1.8.0: audio desde YouTube, SoundCloud, Bandcamp… con yt-dlp (se instala solo la primera vez)
  busy: on => ipcRenderer.invoke('sh:busy', !!on),   // 26.12.82: que el ordenador no entre en suspensión durante un trabajo largo
  sysAudio: () => ipcRenderer.invoke('sh:sysaudio:info'),   // 26.12.29: ¿se puede grabar el sonido del ordenador?
  media: { get: (url, cb) => withProg(id => ipcRenderer.invoke('sh:media:get', url, id), cb), info: () => ipcRenderer.invoke('sh:media:info') },
  // 26.12.95: Google Drive: ajustes comunes a todas las apps del programa y entrada por el navegador del ordenador
  cloud: { cfg: o => ipcRenderer.invoke('sh:cloud:cfg', o), token: (ask, bad) => ipcRenderer.invoke('sh:cloud:token', ask, bad), out: () => ipcRenderer.invoke('sh:cloud:out') },
  engine: {
    status: () => ipcRenderer.invoke('sh:engine:status'),
    install: (parts, cb) => withProg(id => ipcRenderer.invoke('sh:engine:install', parts, id), cb),
    run: (task, input, params, cb) => withProg(id => ipcRenderer.invoke('sh:engine:run', id, task, input, params), cb),
    setToken: tok => ipcRenderer.invoke('sh:engine:token', tok)
  }
});
