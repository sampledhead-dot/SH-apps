#!/usr/bin/env python3
# Genera darkhead/darkhead-standalone.html: DarkHead en un solo archivo (con BassHead y su bajo real, sh-core e iconos dentro).
# Uso: python3 scripts/build_darkhead_standalone.py   (desde la raíz del repo SH-apps)
import base64, re, os
D = 'darkhead'
def uri(p): return 'data:image/png;base64,' + base64.b64encode(open(p, 'rb').read()).decode()
html = open(os.path.join(D, 'index.html'), encoding='utf-8').read()
def inline(src):
    p = os.path.normpath(os.path.join(D, src)); js = open(p, encoding='utf-8').read()
    return '<script>\n' + js.replace('</script', '<\\/script') + '\n</script>'
# el bajo real de BassHead va dentro (BH.BAJOS_B64), antes de basshead.js
html = html.replace('<script src="../basshead/basshead.js"></script>', inline('../basshead/basshead-bajos.js') + '\n' + inline('../basshead/basshead.js'))
for s in ['../sh-core/sh-core.js', 'dh-core.js', 'dh-gen.js', 'darkhead.js']:
    html = html.replace('<script src="%s"></script>' % s, inline(s))
html = html.replace('<link rel="icon" href="icon-192.png">', '<link rel="icon" href="%s">' % uri(os.path.join(D, 'icon-192.png')))
html = re.sub(r'\s*<link rel="manifest"[^>]*>', '', html)
assert '<script src=' not in html, 'queda algún script sin incrustar'
open(os.path.join(D, 'darkhead-standalone.html'), 'w', encoding='utf-8').write(html)
print('darkhead-standalone.html', len(html) // 1024, 'KB')
