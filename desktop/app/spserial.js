/* spserial.js — puerto serie de la SP-404MKII leído desde el proceso principal (apps-v26.12.24).
 *
 * Por qué: en el programa de Mac, Web Serial (la capa de Chrome) no vacía el puerto lo bastante deprisa y la SP da por
 * perdidos mensajes enteros de 20 KB (informes del usuario del 04-12-2026, iMac 2015 con macOS 12). La app oficial de
 * Roland (SP-404MKII 4.05, JUCE) usa el mismo /dev/cu.usbmodem… pero con un hilo que lee sin parar: open(O_RDWR|O_NOCTTY),
 * TIOCEXCL, termios en crudo (cfmakeraw, CLOCAL|CREAD|CS8, VMIN = 0, VTIME = 0), 230400 baudios con IOSSIOSPEED y read()
 * de 512 bytes en bucle. Aquí: termios con stty (crudo, VMIN 0, VTIME 1) y fs.read() de hasta 64 KB en bucle en el
 * hilo de E/S de Node, sin pasar por el renderizador hasta que el dato ya está leído.
 * Sin módulos nativos. Solo Mac (y Linux para las pruebas); en Windows se sigue usando Web Serial. */
'use strict';
const fs = require('fs');
const { execFile } = require('child_process');

const VID = 1410, PID = 743;          // 0x0582:0x02E7
const BAUD = '230400';                // el de la app de Roland (en USB CDC no limita la velocidad)

function run(cmd, args) {
  return new Promise((res, rej) => execFile(cmd, args, { timeout: 8000, maxBuffer: 16 << 20 }, (e, out, err) => e ? rej(new Error((err || e.message || '').toString().trim())) : res(String(out))));
}

/* Rutas candidatas. En Mac, ioreg dice qué /dev/cu.* es de la SP (por su vendedor y producto USB). */
async function list() {
  const found = [];
  if (process.platform === 'darwin') {
    try {
      const out = await run('/usr/sbin/ioreg', ['-r', '-l', '-w0', '-c', 'IOUSBHostDevice']);
      for (const blk of out.split(/\n(?=\+-o )/)) {
        const v = /"idVendor" = (\d+)/.exec(blk), p = /"idProduct" = (\d+)/.exec(blk);
        const sp = v && p && +v[1] === VID && +p[1] === PID;
        const re = /"IOCalloutDevice" = "([^"]+)"/g; let m;
        while ((m = re.exec(blk))) found.push({ path: m[1], sp: !!sp, name: (/"USB Product Name" = "([^"]*)"/.exec(blk) || [])[1] || '' });
      }
    } catch (e) { /* sin ioreg: se mira /dev */ }
    if (!found.length) try { fs.readdirSync('/dev').filter(n => /^cu\.usbmodem/.test(n)).forEach(n => found.push({ path: '/dev/' + n, sp: false, name: '' })); } catch (e) { }
  } else if (process.platform === 'linux') {
    try { fs.readdirSync('/dev').filter(n => /^ttyACM\d+$/.test(n)).forEach(n => found.push({ path: '/dev/' + n, sp: false, name: '' })); } catch (e) { }
  }
  return found.sort((a, b) => (b.sp - a.sp));
}

/* Abre el puerto. onData(Buffer) se llama con cada lectura; onClose(motivo) si el puerto se pierde. */
async function open(path, onData, onClose, log) {
  if (!/^\/dev\/(cu\.|tty)[\w.\-]+$/.test(path) && !(process.platform === 'linux' && /^\/dev\/pts\/\d+$/.test(path))) throw new Error('Ruta de puerto no válida: ' + path);
  const fd = fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_NOCTTY);
  try {
    await run('stty', [process.platform === 'darwin' ? '-f' : '-F', path, BAUD, 'raw', '-echo', 'clocal', 'cread', 'cs8', '-cstopb', '-parenb',
      '-crtscts', '-ixon', '-ixoff', '-hupcl', 'min', '0', 'time', '1']);
  } catch (e) { try { fs.closeSync(fd); } catch (x) { } throw new Error('No se pudo preparar el puerto ' + path + ': ' + e.message); }
  let alive = true, reading = false, closedCb = null, total = 0, reads = 0;
  const buf = Buffer.allocUnsafe(1 << 16);
  const finish = () => { if (closedCb) { const f = closedCb; closedCb = null; try { fs.closeSync(fd); } catch (e) { } f(); } };
  const loop = () => {
    if (!alive) { reading = false; return finish(); }
    reading = true;
    fs.read(fd, buf, 0, buf.length, null, (err, n) => {
      if (!alive) { reading = false; return finish(); }
      if (err) {
        if (err.code === 'EAGAIN' || err.code === 'EINTR') return setImmediate(loop);
        alive = false; reading = false; try { fs.closeSync(fd); } catch (e) { }
        if (onClose) onClose('Se ha cortado la conexión: ' + err.message);
        return;
      }
      if (n > 0) { total += n; reads++; onData(Buffer.from(buf.subarray(0, n))); }
      loop();
    });
  };
  loop();
  let wq = Promise.resolve();
  return {
    path,
    stats: () => ({ total, reads }),
    write(u8) {
      const b = Buffer.from(u8);
      const p = wq.then(() => new Promise((res, rej) => {
        let off = 0;
        const go = () => fs.write(fd, b, off, b.length - off, null, (e, n) => {
          if (e) { if (e.code === 'EAGAIN' || e.code === 'EINTR') return setTimeout(go, 1); return rej(e); }
          off += n; if (off < b.length) go(); else res();
        });
        if (!alive) return rej(new Error('Puerto cerrado')); go();
      }));
      wq = p.catch(() => { });
      return p;
    },
    close() {
      if (!alive) return Promise.resolve();
      alive = false;
      return new Promise(res => { closedCb = res; if (!reading) finish(); setTimeout(() => { if (closedCb) finish(); }, 1500); });
    }
  };
}

/* IPC: un puerto por id; los datos van a la página que lo abrió. */
function ipc(handle, log) {
  const ports = new Map();
  handle('sh:sp:list', async () => list());
  handle('sh:sp:open', async (wc, id, path) => {
    if (ports.has(id)) throw new Error('Puerto ya abierto');
    const p = await open(String(path), b => { if (!wc.isDestroyed()) wc.send('sh:sp:data', id, b); },
      why => { ports.delete(id); if (!wc.isDestroyed()) wc.send('sh:sp:closed', id, why); }, log);
    ports.set(id, p);
    wc.once('destroyed', () => { const q = ports.get(id); if (q) { ports.delete(id); q.close(); } });
    if (log) try { log('info', 'SP: puerto nativo abierto ' + path); } catch (e) { }
    return { path: p.path };
  });
  handle('sh:sp:write', async (wc, id, u8) => { const p = ports.get(id); if (!p) throw new Error('El puerto de la SP no está abierto'); await p.write(u8); return true; });
  handle('sh:sp:close', async (wc, id) => { const p = ports.get(id); if (p) { ports.delete(id); await p.close(); } return true; });
}

module.exports = { list, open, ipc };
