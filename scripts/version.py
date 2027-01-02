#!/usr/bin/env python3
"""Versión común de Sampled Head (desde 26.12.0, 01-12-2026).

Todas las apps (web, escritorio, plataforma, Android y portal) llevan el MISMO número: AA.MM.N
(año, mes y la entrega número N de ese mes). Cada vez que se publica algo en cualquiera de ellas,
el número avanza en todas. Los plugins (VST y MPC Sample) siguen con su propio número: se instalan aparte
y cambiarlo sin cambios dentro obligaría a reinstalarlos.

Uso:
  python3 scripts/version.py            → enseña la versión actual y la siguiente
  python3 scripts/version.py --next     → pone la siguiente (26.12.0 → 26.12.1; mes nuevo → 27.01.0…)
  python3 scripts/version.py 26.12.3    → pone esa
  opciones: --base <carpeta con los repos clonados uno al lado de otro> (por defecto, la carpeta de encima de SH-apps)

Cambia los números en cada repo; no hace commits (los hace quien publica, con su HOJA y su push).
"""
import datetime, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SH = os.path.dirname(HERE)
APPS = os.path.join(SH, 'desktop', 'apps.json')

# (repo de GitHub, archivo, expresión con el número en el grupo 1). Si una expresión deja de encontrar nada, se avisa.
V = r'([0-9][0-9.]*)'
RULES = [
    ('sampledhead-app', 'index.html', r"const APP_VERSION='" + V + "'"),
    ('sampledhead-app', 'sw.js', r"'sampledhead-v" + V + "'"),
    ('sampledhead-app', 'transcriptor/transcriptor.js', r"const VERSION = '" + V + "'"),
    ('Tono-Pad', 'index.html', r"TP\.VERSION = 'v" + V + "'"),
    ('Tono-Pad', 'sw.js', r"'tonopad-v" + V + r"-c\d+'"),
    ('spb-head', 'app.js', r"const VERSION = 'v" + V + "'"),
    ('spb-head', 'index.html', r"VERSION:'v" + V + "'"),
    ('spb-head', 'sw.js', r"'spb-app-v" + V + "'"),
    ('sampledhead-editor', 'index.html', r"VER='" + V + "'"),
    ('sampledhead-editor', 'index.html', r'id="gverE">' + V + '<'),
    ('sampledhead-editor', 'sw.js', r"'shed-" + V + "'"),
    ('CrazyHead', 'index.html', r"const VER='" + V + "'"),
    ('CrazyHead', 'sw.js', r"'crazyhead-v" + V + "'"),
    ('Chuleta-beat', 'index.html', r"version:'" + V + "'"),
    ('Chuleta-beat', 'index.html', r'<p class="off"><b>Versión ' + V + '</b>'),
    ('Chuleta-beat', 'sw.js', r"'chuleta-beat-v" + V + r"-c\d+'"),
    ('pockethead', 'index.html', r"VERSION='v" + V + "'"),
    ('pockethead', 'sw.js', r"'pockethead-v" + V + "'"),
    ('sp-live-head', 'js/core.js', r"version: '" + V + "'"),
    ('sp-live-head', 'sw.js', r"'splivehead-v" + V + "'"),
    ('mpc-head', 'js/core.js', r"version: '" + V + "'"),
    ('mpc-head', 'sw.js', r"'mpchead-v" + V + "'"),
    ('Sampledhead-tuner', 'index.html', r"VER='" + V + "'"),
    ('Sampledhead-tuner', 'sw.js', r"'sampledhead-tuner-v" + V + r"-c\d+'"),
    ('FuzzHead', 'web/index.template.html', r"APP_VERSION = '" + V + "'"),
    ('GlitchHead', 'web/index.template.html', r"APP_VERSION = '" + V + "'"),
    ('GlitchHead', 'sw.js', r"'glitchhead-v" + V + r"-c\d+'"),
    ('poppads', 'index.html', r"APP_VERSION='" + V + "'"),
    ('poppads', 'index.html', r'id="ver">v' + V + '<'),
    ('poppads', 'sw.js', r"'poppads-v" + V + "'"),
    ('SH-apps', 'app.js', r'const VERSION = "v' + V + '"'),
    ('SH-apps', 'sw.js', r"sampledhead-portal-v" + V),
    ('darkhead', 'darkhead.js', r"const VERSION = '" + V + "'"),
]
BUILD = {'FuzzHead': ['node', 'build_web.js'], 'GlitchHead': ['node', 'build_web.js'], 'SH-apps': ['python3', 'scripts/build_standalone.py'], 'darkhead': ['python3', 'tools/build_standalone.py']}


def current():
    return json.load(open(APPS, encoding='utf-8'))['wrapperVersion']


def following(v):
    t = datetime.date.today(); yy, mm = t.year % 100, t.month
    try: a, b, c = (int(x) for x in v.split('.'))
    except ValueError: a = b = c = 0
    return f'{yy}.{mm:02d}.{c + 1}' if (a, b) == (yy, mm) else f'{yy}.{mm:02d}.0'


def find_repo(base, name):
    for d in os.listdir(base):
        if d.lower() == name.lower() and os.path.isdir(os.path.join(base, d)): return os.path.join(base, d)
    alias = {'tono-pad': ['tono-pad'], 'sampledhead-tuner': ['tuner', 'sampledhead-tuner'], 'sh-apps': ['sh-apps']}
    for d in alias.get(name.lower(), []):
        if os.path.isdir(os.path.join(base, d)): return os.path.join(base, d)
    return None


def main(argv):
    base = os.path.dirname(SH)
    if '--base' in argv: i = argv.index('--base'); base = argv[i + 1]; del argv[i:i + 2]
    skip = set()   # 27.01.10: --skip darkhead (cuando otro chat está trabajando en ese repositorio)
    while '--skip' in argv: i = argv.index('--skip'); skip |= {x.strip().lower() for x in argv[i + 1].split(',')}; del argv[i:i + 2]
    cur = current()
    if not argv: print(f'Versión común: {cur} · siguiente: {following(cur)}'); return 0
    new = following(cur) if argv[0] == '--next' else argv[0]
    if not re.fullmatch(r'\d{2}\.\d{2}\.\d+', new): print('Formato: AA.MM.N, p. ej. 26.12.1'); return 2
    # escritorio, plataforma y Android
    s = open(APPS, encoding='utf-8').read()
    for k in ('wrapperVersion', 'suiteVersion', 'androidVersion'):
        s = re.sub(r'("' + k + r'": *")[^"]*(")', r'\g<1>' + new + r'\g<2>', s)
    open(APPS, 'w', encoding='utf-8').write(s)
    print(f'{cur} → {new}\n  SH-apps/desktop/apps.json')
    touched, bad = set(), []
    for repo, f, rx in RULES:
        if repo.lower() in skip: print(f'  {repo}: se deja como está (--skip)'); continue
        d = find_repo(base, repo)
        if not d: bad.append(f'{repo}: no está clonado en {base}'); continue
        p = os.path.join(d, f)
        if not os.path.exists(p): bad.append(f'{repo}/{f}: no existe'); continue
        t = open(p, encoding='utf-8').read()
        n = [0]
        def sub(m):
            n[0] += 1; return m.group(0)[:m.start(1) - m.start(0)] + new + m.group(0)[m.end(1) - m.start(0):]
        t2 = re.sub(rx, sub, t)
        if not n[0]: bad.append(f'{repo}/{f}: no encuentro {rx}'); continue
        open(p, 'w', encoding='utf-8').write(t2); touched.add(repo); print(f'  {repo}/{f} ({n[0]})')
    for repo, cmd in BUILD.items():
        d = find_repo(base, repo)
        if d and repo in touched: subprocess.run(cmd, cwd=d, check=False, stdout=subprocess.DEVNULL)
    if bad: print('AVISOS:\n  ' + '\n  '.join(bad)); return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
