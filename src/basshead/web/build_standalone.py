#!/usr/bin/env python3
"""BassHead web en un solo archivo (para abrirlo sin servidor, también desde el disco): basshead/basshead-standalone.html."""
import os, re
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..')
h = open(os.path.join(R, 'basshead', 'index.html'), encoding='utf-8').read()
# 1.2.0: el bajo real dentro, antes del motor (BH.BAJOS_B64)
h = h.replace('<script src="basshead.js"></script>', '<script src="basshead-bajos.js"></script>\n<script src="basshead.js"></script>', 1)
for src, path in (('basshead-bajos.js', os.path.join(R, 'basshead', 'basshead-bajos.js')), ('basshead.js', os.path.join(R, 'basshead', 'basshead.js')), ('../sh-core/sh-core.js', os.path.join(R, 'sh-core', 'sh-core.js'))):
    js = open(path, encoding='utf-8').read().replace('</script', '<\\/script')
    h = h.replace('<script src="%s"></script>' % src, '<script>\n' + js + '\n</script>')
open(os.path.join(R, 'basshead', 'basshead-standalone.html'), 'w', encoding='utf-8').write(h)
print('basshead-standalone.html', len(h) // 1024, 'KB')
