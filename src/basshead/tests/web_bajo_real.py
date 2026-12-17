"""BassHead web 1.2.0, bajo real: en index.html (carga basshead-bajos.js al lado) y en basshead-standalone.html (lo lleva
dentro), desde file://. Comprueba que se carga, que suena en el AudioWorklet con un preset de bajo real, que el render
sin tiempo real afina y que el selector de presets tiene los dos grupos. Sin errores de página."""
import os, math
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.abspath(os.path.join(HERE, "..", "..", "..", "basshead"))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    for page in ("index.html", "basshead-standalone.html"):
        print("==", page, "==")
        errs = []
        pg = br.new_page(viewport={"width": 1280, "height": 860})
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        pg.goto("file://" + os.path.join(BASE, page)); pg.wait_for_function("window.BassHeadApp && BH.isReady()", timeout=30000)
        check(pg.evaluate("BH.hasBajos()"), "bajo real cargado")
        check(pg.evaluate("BH.PRESETS.length") == 34 and pg.evaluate("BH.MODELS.length") == 13, "34 presets y 13 bajos")
        groups = pg.evaluate("[...document.querySelectorAll('#preset optgroup')].map(g => [g.label, g.children.length])")
        check(len(groups) == 2 and groups[0][1] == 12 and groups[1][1] == 22, "selector con dos grupos: %s" % groups)
        # tiempo real: preset «Funk slap y pop» (16) en A, tocar dos pads (raíz y pop)
        pg.select_option("#preset", "16")
        r = pg.evaluate("""async () => { const A = BassHeadApp; await A.ensureAudio(); const ctx = A.node.context, an = ctx.createAnalyser(); an.fftSize = 2048; A.node.connect(an);
          const out = []; A.showBank(0); for (const pad of [0, 5]) { await A.padDown(0, pad, 't'); await new Promise(r => setTimeout(r, 120));
            const d = new Float32Array(2048); an.getFloatTimeDomainData(d); let pk = 0; for (const v of d) pk = Math.max(pk, Math.abs(v)); out.push(pk); A.padUp('t'); await new Promise(r => setTimeout(r, 300)); }
          return out; }""")
        check(all(p > 0.05 for p in r), "«Funk slap y pop» suena en tiempo real (slap y pop): %s" % [round(p, 3) for p in r])
        # sin tiempo real: «Jazz dedo» en Mi2 (82,4 Hz), afinación por cruces por cero ascendentes
        f = pg.evaluate("""() => { const v = BH.applyPreset(BH.defaults(0), 23); const x = BH.render({ sr: 48000, frames: 48000, banks: { 0: v },
            events: [{ t: 0, on: true, b: 0, note: 40, vel: 0.9, idx: 1 }] });
          // autocorrelación normalizada entre 0,7 y 1,4 veces la nota (como el YIN de la prueba en C++)
          const st = 4800, W = 9600; let best = 0, bl = 0; const lo = Math.floor(48000 / (82.41 * 1.4)), hi = Math.ceil(48000 / (82.41 * 0.7));
          for (let l = lo; l <= hi; l++) { let s = 0, a = 0, b = 0; for (let i = st; i < st + W; i++) { s += x[i] * x[i + l]; a += x[i] * x[i]; b += x[i + l] * x[i + l]; }
            const r = s / Math.sqrt(a * b + 1e-12); if (r > best) { best = r; bl = l; } }
          const r = l => { let s = 0, a = 0, b = 0; for (let i = st; i < st + W; i++) { s += x[i] * x[i + l]; a += x[i] * x[i]; b += x[i + l] * x[i + l]; } return s / Math.sqrt(a * b + 1e-12); };
          const y0 = r(bl - 1), y1 = r(bl), y2 = r(bl + 1), off = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2);
          return 48000 / (bl + off); }""")
        cents = 1200 * math.log2(f / 82.41) if f > 0 else 9999
        check(abs(cents) < 25, "«Jazz dedo» en Mi2 afinado: %.1f Hz (%+.0f cents)" % (f, cents))
        check(not errs, "sin errores de página %s" % errs[:3])
        pg.close()
    br.close()
print("\nTODO BIEN" if not fails else "\nFALLOS: %d" % len(fails))
