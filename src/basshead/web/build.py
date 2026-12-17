#!/usr/bin/env python3
"""Genera basshead.js (versión web de BassHead) desde core/basshead.h y basshead.wasm (compilado aquí con clang).
Uso: python3 src/basshead/web/build.py  → src/basshead/web/basshead.js (+ copia en SH-apps/basshead/ si existe)."""
import re, json, base64, os, subprocess, shutil
HERE = os.path.dirname(os.path.abspath(__file__)); CORE = os.path.join(HERE, '..', 'core')
H = open(os.path.join(CORE, 'basshead.h'), encoding='utf-8').read()
subprocess.run(['clang', '--target=wasm32', '-O2', '-nostdlib', '-fno-exceptions', '-fno-rtti', '-ffast-math', '-Wl,--no-entry', '-Wl,--export-dynamic',
                '-Wl,--allow-undefined', '-Wl,--strip-all', '-o', os.path.join(HERE, 'basshead.wasm'), os.path.join(CORE, 'basshead_wasm.cpp')], check=True)
def arr(name):
    m = re.search(name + r'\s*(?:\[[^\]]*\])+\s*=\s*\{(.*?)\};', H, re.S); return m.group(1)
pinfo = re.findall(r'\{"(\w+)", "([^"]+)", ([^,]+), ([^,]+), ([^,]+), ([^}]+)\}', arr(r'static const ParamInfo PINFO'))
ENUM = [x.split('=')[0].strip() for x in re.search(r'enum Model \{([^}]*)\}', H).group(1).split(',')]
NM = {'NMODELS': ENUM.index('NMODELS'), 'NSCALES': 10}
def num(x):
    x = x.strip().replace('f', '') if not x.strip().startswith('N') else x.strip()
    for k, v in NM.items(): x = x.replace(k, str(v))
    return eval(x)
params = [{'id': a, 'name': b, 'min': num(c), 'max': num(d), 'def': num(e), 'steps': num(f)} for a, b, c, d, e, f in pinfo]
MODELS = [m.replace('Pua', 'Púa') for m in re.findall(r'"([^"]+)"', arr(r'MODEL_NAMES'))]
REAL = ENUM.index('DEDO')
SCN = re.findall(r'"([^"]+)"', arr(r'SCALE_NAMES'))
steps = [[int(v) for v in g.split(',') if int(v) >= 0] for g in re.findall(r'\{([-\d, ]+)\}', arr(r'static const int SCALE_STEPS'))]
ACC = {'Menor pentatonica': 'Menor pentatónica', 'Dorica': 'Dórica', 'Mayor pentatonica': 'Mayor pentatónica', 'Menor armonica': 'Menor armónica', 'Cromatica': 'Cromática'}
scales = [{'name': ACC.get(n, n), 'steps': s} for n, s in zip(SCN, steps)]
pre = []
for name, vals in re.findall(r'\{"([^"]+)",\s*\{([^}]*)\}\}', arr(r'static const Preset PRESETS')):
    v = [ENUM.index(x.strip()) if x.strip() in ENUM else num(x) for x in vals.split(',')]
    pre.append({'name': name.replace('electrico', 'eléctrico').replace('pua', 'púa'), 'v': v})
bp = [int(x) for x in arr(r'static const int BANK_PRESET').split(',')]
bs = [[int(y) for y in g.split(',')] for g in re.findall(r'\{([\d, ]+)\}', arr(r'static const int BANK_SCALE'))]
wr = re.findall(r'"([^"]+)"', arr(r'WAHRATE_NAMES'))
T = {'NBANKS': 4, 'NP': len(params), 'PARAMS': params, 'P': {p['id']: i for i, p in enumerate(params)}, 'MODELS': MODELS, 'SCALES': scales, 'PRESETS': pre,
     'BANK_PRESET': bp, 'FIRST_REAL': REAL, 'BANK_SCALE': bs, 'WAHRATES': wr, 'ROOTS': ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
     'LABELS': ['Bajo', 'Escala', 'Raíz', 'Octava', 'Modo', 'Tono', 'Decay', 'Carácter', 'Sub', 'Saturación', 'Tipo', 'Compresión', 'Wah', 'Ritmo',
                'Profundidad', 'Resonancia', 'Volumen', 'Glide'],
     'PAGES': [['SONIDO', ['model', 'tone', 'char']], ['NOTAS', ['scale', 'root', 'oct']], ['TOCAR', ['mode', 'decay', 'glide']],
               ['SATURACIÓN', ['drive', 'sattype', 'comp']], ['WAH', ['wah', 'wahrate', 'wahdepth']], ['SALIDA', ['sub', 'wahres', 'level']]]}
assert len(params) == 18 and len(pre) == 34 and len(scales) == 10 and len(MODELS) == 13, (len(params), len(pre), len(scales), len(MODELS))
src = open(os.path.join(HERE, 'basshead.src.js'), encoding='utf-8').read()
wasm = base64.b64encode(open(os.path.join(HERE, 'basshead.wasm'), 'rb').read()).decode()
out = src.replace('/*TABLES*/null', json.dumps(T, ensure_ascii=False)).replace("/*WASM*/''", "'" + wasm + "'")
open(os.path.join(HERE, 'basshead.js'), 'w', encoding='utf-8').write(out)
# 1.2.0: el bajo real en su propio archivo (se carga aparte; la versión de un solo archivo lo lleva dentro)
baj = base64.b64encode(open(os.path.join(CORE, 'bajos', 'basshead-bajos.bin'), 'rb').read()).decode()
open(os.path.join(HERE, 'basshead-bajos.js'), 'w').write("/* BassHead: bajo real (muestras de OMB2, Samsara Cycle Audio), generado por build.py desde core/bajos/basshead-bajos.bin */\n"
    "(function (G) { (G.BH = G.BH || {}).BAJOS_B64 = '" + baj + "'; })(typeof self !== 'undefined' ? self : globalThis);\n")
for dst in [os.path.join(HERE, '..', '..', '..', 'basshead'), os.path.join(HERE, '..', '..', '..', '..', 'sampledhead-app', 'basshead'),
            os.path.join(HERE, '..', '..', '..', '..', 'vr', 'sampledhead-app', 'basshead')]:
    if os.path.isdir(dst):
        # SampledHead App no lleva el bajo real en su repositorio (lo carga del portal): solo el motor
        for f in (('basshead.js', 'basshead-bajos.js') if 'sampledhead-app' not in dst else ('basshead.js',)): shutil.copy(os.path.join(HERE, f), os.path.join(dst, f))
        print('copiado a', os.path.normpath(dst))
print('basshead.js', len(out), 'bytes;', len(params), 'parámetros,', len(pre), 'presets')
