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
NM = {'NMODELS': 4, 'NSCALES': 10}
def num(x):
    x = x.strip().replace('f', '') if not x.strip().startswith('N') else x.strip()
    for k, v in NM.items(): x = x.replace(k, str(v))
    return eval(x)
params = [{'id': a, 'name': b, 'min': num(c), 'max': num(d), 'def': num(e), 'steps': num(f)} for a, b, c, d, e, f in pinfo]
MODELS = re.findall(r'"([^"]+)"', arr(r'MODEL_NAMES'))
SCN = re.findall(r'"([^"]+)"', arr(r'SCALE_NAMES'))
steps = [[int(v) for v in g.split(',') if int(v) >= 0] for g in re.findall(r'\{([-\d, ]+)\}', arr(r'static const int SCALE_STEPS'))]
ACC = {'Menor pentatonica': 'Menor pentatónica', 'Dorica': 'Dórica', 'Mayor pentatonica': 'Mayor pentatónica', 'Menor armonica': 'Menor armónica', 'Cromatica': 'Cromática'}
scales = [{'name': ACC.get(n, n), 'steps': s} for n, s in zip(SCN, steps)]
pre = []
for name, vals in re.findall(r'\{"([^"]+)",\s*\{([^}]*)\}\}', arr(r'static const Preset PRESETS')):
    v = [num(x.replace('MOOG', '0').replace('RHODES', '1').replace('REESE', '2').replace('FM', '3')) for x in vals.split(',')]
    pre.append({'name': name.replace('electrico', 'eléctrico'), 'v': v})
bp = [int(x) for x in arr(r'static const int BANK_PRESET').split(',')]
bs = [[int(y) for y in g.split(',')] for g in re.findall(r'\{([\d, ]+)\}', arr(r'static const int BANK_SCALE'))]
wr = re.findall(r'"([^"]+)"', arr(r'WAHRATE_NAMES'))
T = {'NBANKS': 4, 'NP': len(params), 'PARAMS': params, 'P': {p['id']: i for i, p in enumerate(params)}, 'MODELS': MODELS, 'SCALES': scales, 'PRESETS': pre,
     'BANK_PRESET': bp, 'BANK_SCALE': bs, 'WAHRATES': wr, 'ROOTS': ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
     'LABELS': ['Bajo', 'Escala', 'Raíz', 'Octava', 'Modo', 'Tono', 'Decay', 'Carácter', 'Sub', 'Saturación', 'Tipo', 'Compresión', 'Wah', 'Ritmo',
                'Profundidad', 'Resonancia', 'Volumen', 'Glide'],
     'PAGES': [['SONIDO', ['model', 'tone', 'char']], ['NOTAS', ['scale', 'root', 'oct']], ['TOCAR', ['mode', 'decay', 'glide']],
               ['SATURACIÓN', ['drive', 'sattype', 'comp']], ['WAH', ['wah', 'wahrate', 'wahdepth']], ['SALIDA', ['sub', 'wahres', 'level']]]}
assert len(params) == 18 and len(pre) == 12 and len(scales) == 10, (len(params), len(pre), len(scales))
src = open(os.path.join(HERE, 'basshead.src.js'), encoding='utf-8').read()
wasm = base64.b64encode(open(os.path.join(HERE, 'basshead.wasm'), 'rb').read()).decode()
out = src.replace('/*TABLES*/null', json.dumps(T, ensure_ascii=False)).replace("/*WASM*/''", "'" + wasm + "'")
open(os.path.join(HERE, 'basshead.js'), 'w', encoding='utf-8').write(out)
for dst in [os.path.join(HERE, '..', '..', '..', 'basshead'), os.path.join(HERE, '..', '..', '..', '..', 'sampledhead-app', 'basshead')]:
    if os.path.isdir(dst): shutil.copy(os.path.join(HERE, 'basshead.js'), os.path.join(dst, 'basshead.js')); print('copiado a', os.path.normpath(dst))
print('basshead.js', len(out), 'bytes;', len(params), 'parámetros,', len(pre), 'presets')
