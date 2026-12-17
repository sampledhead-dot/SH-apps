#!/usr/bin/env python3
"""BassHead: paquete de bajo real (basshead-bajos.bin) a partir de las muestras originales de OMB2 (Samsara Cycle Audio).

Recurso común de Sampled Head: repositorio privado sampledhead-dot/sampledhead-recursos, carpeta bajo-real-omb2/
(zip `DarkHead_BajoReal_OMB2_muestras_originales.zip` y `mapa_bajo_real_OMB2.json`). Ficha: claude/RECURSO_Bajo_real_OMB2.md.
Decisión del usuario (17-12-2026): las muestras van dentro de BassHead en todas las plataformas.

Uso: python3 build_bajos.py <carpeta con OMB2_*.wav> <mapa_bajo_real_OMB2.json>  → basshead-bajos.bin (junto a este script)

Mismo procesado que DarkHead (scripts/construir.py del recurso): centrado, recorte del silencio inicial (deja 1 ms), fundidos,
igualado de brillo con el filtro de inclinación del mapa y de nivel entre zonas. Las notas no se generan: el motor transporta
la zona más cercana (como el plugin original). Se guardan a 32 kHz (el bajo no tiene nada por encima de 16 kHz) y las notas
largas se cortan a 3 s: ~4 MB en total.

Formato (little endian): 'BHB1', u32 frecuencia, u32 instrumentos; por instrumento: u32 modelo, u32 zonas; por zona:
f32 raíz (nota MIDI con decimales), u32 variantes (la principal y sus alternancias); por variante: u32 inicio, u32 longitud
(en muestras desde el comienzo de los datos). Después, los datos (int16).
"""
import sys, os, json, struct, wave, numpy as np, soxr

SRC, MAPA = sys.argv[1], sys.argv[2]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'basshead-bajos.bin')
SR_IN, SR = 44100, 32000
M = json.load(open(MAPA, encoding='utf-8'))
IDX = {}
for f in os.listdir(SRC):
    if f.startswith('OMB2_') and f.endswith('.wav'): IDX[f.split('_')[1]] = f

# modelo del motor (core/basshead.h, enum Model) ← instrumento del recurso
INSTR = [(4, 'Dedo'), (5, 'Pua Larga'), (6, 'Pua Corta'), (7, 'Pua Brillante'), (8, 'Medio'), (9, 'Apagado'), (10, 'Sub'), (11, 'Sub Apagado')]
LARGO = {'Dedo', 'Pua Larga', 'Pua Brillante', 'Medio', 'Sub'}
# slap (funk) y pop: no están en el mapa de DarkHead; raíces medidas (indice_muestras_originales_OMB2.csv)
# El slap empieza alto y baja al apagarse: la raíz es un término medio entre el golpe (20–100 ms) y la cola (medidas con YIN).
# Slap06 (Mi1) empieza 50 cents alto: se deja fuera y Mi1 es Slap07.
SLAP = [('Slap07', 28.00, []), ('Slap02', 33.45, []), ('Slap01', 36.08, ['Slap03']), ('Slap04', 43.32, []), ('Slap05', 48.42, [])]
POP = [('Pop01', 43.06, [])]

def ld(p):
    w = wave.open(os.path.join(SRC, IDX[p])); assert w.getnchannels() == 1 and w.getsampwidth() == 2
    x = np.frombuffer(w.readframes(w.getnframes()), '<i2') / 32768.0; return x - x.mean(), w.getframerate()

def prep(p, largo):
    x, sr = ld(p)
    if sr != SR_IN: x = soxr.resample(x, sr, SR_IN, 'VHQ')
    on = int(np.argmax(np.abs(x) > 0.02 * np.abs(x).max())); x = x[max(0, on - 44):].copy()
    x[:44] *= 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 44))
    if largo and len(x) > 3 * SR_IN:
        x = x[:3 * SR_IN].copy(); f = int(0.25 * SR_IN)
    else:
        f = min(len(x) // 4, 2205)
    x[-f:] *= np.cos(np.linspace(0, np.pi / 2, f))
    return x

def brillo(x, root):
    seg = x[:13230]; sp = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))); fr = np.fft.rfftfreq(len(seg), 1 / SR_IN)
    return (sp * fr).sum() / sp.sum() / (440 * 2 ** ((root - 69) / 12))

def tilt(x, root, a):
    if abs(a) < 1e-6: return x
    f0 = 440 * 2 ** ((root - 69) / 12); n0 = len(x); n = n0 + SR_IN; X = np.fft.rfft(x, n); fr = np.fft.rfftfreq(n, 1 / SR_IN)
    g = np.minimum((np.maximum(fr, f0) / (4 * f0)) ** a, 4.0); return np.fft.irfft(X * g, n)[:n0]

def rms300(x): return float(np.sqrt((x[:13230] ** 2).mean()))

def instrumento(zdefs, largo, igualar_brillo):
    """zdefs: [(preset, raíz, alternancias, inclinación | None)] → zonas [(raíz, [arrays])] al mismo nivel"""
    zonas = []
    for p, root, alts, a in zdefs:
        xs = [prep(q, largo) for q in [p] + alts]
        zonas.append([root, xs, a])
    if igualar_brillo and len(zonas) > 1:          # como construir.py: 75 % de la diferencia hacia la mediana
        b = [brillo(z[1][0], z[0]) for z in zonas]; tgt = float(np.median(b))
        for z, bz in zip(zonas, b):
            obj = bz * (tgt / bz) ** 0.75; lo, hi = -1.5, 1.5
            for _ in range(30):
                a = (lo + hi) / 2
                if brillo(tilt(z[1][0], z[0], a), z[0]) < obj: lo = a
                else: hi = a
            z[2] = a
    for z in zonas: z[1] = [tilt(x, z[0], z[2] or 0) for x in z[1]]
    ref = float(np.median([rms300(z[1][0]) for z in zonas]))
    for z in zonas: z[1] = [x * ref / rms300(x) for x in z[1]]
    return zonas

def nivel(zonas, rms_db=-14.0, pico=0.89):
    g = 10 ** (rms_db / 20) / float(np.median([rms300(z[1][0]) for z in zonas]))
    pk = max(np.abs(x).max() for z in zonas for x in z[1]) * g
    if pk > pico: g *= pico / pk
    for z in zonas: z[1] = [x * g for x in z[1]]
    return zonas

todos = []
for model, nom in INSTR:
    zd = [(z['preset'], z['raiz'], z['alternancias'], z['inclinacion']) for z in M[nom]['zonas']]
    todos.append((model, nivel(instrumento(zd, nom in LARGO, False)), nom))
slap = nivel(instrumento([(p, r, a, None) for p, r, a in SLAP], False, True))
todos.append((12, slap, 'Slap'))
pop = instrumento([(p, r, a, 0.0) for p, r, a in POP], False, False)
g = rms300(slap[0][1][0]) / rms300(pop[0][1][0]) * 1.1
pop[0][1] = [x * g for x in pop[0][1]]; pk = np.abs(pop[0][1][0]).max()
if pk > 0.89: pop[0][1] = [x * 0.89 / pk for x in pop[0][1]]
todos.append((100, pop, 'Pop'))

head = bytearray(b'BHB1' + struct.pack('<II', SR, len(todos))); data = []; pos = 0; resumen = []
for model, zonas, nom in todos:
    head += struct.pack('<II', model, len(zonas)); tot = 0
    for root, xs, a in zonas:
        head += struct.pack('<fI', float(root), len(xs))
        for x in xs:
            y = soxr.resample(x, SR_IN, SR, 'VHQ')
            q = np.clip(np.round(y * 32767), -32768, 32767).astype('<i2')
            head += struct.pack('<II', pos, len(q)); data.append(q); pos += len(q); tot += len(q)
    resumen.append('%-13s modelo %3d  %d zonas  %.1f s' % (nom, model, len(zonas), tot / SR))
if len(head) % 2: head += b'\0'
open(OUT, 'wb').write(bytes(head) + b''.join(d.tobytes() for d in data))
print('\n'.join(resumen)); print(OUT, os.path.getsize(OUT) // 1024, 'KB')
