"""(Necesita sampledhead-app junto a SH-apps.) SampledHead App 26.12.57 · BassHead como bajo: suena en tiempo real (bajo y generador), exporta el kit de bajo (bakeBass
offline con BassHead), los presets clásicos siguen (sintetizador), un kit antiguo (bh:null) sigue con el sintetizador."""
import http.server, threading, functools, os
from playwright.sync_api import sync_playwright
ROOT = os.environ.get("SHAPP", "/home/claude/vr/sampledhead-app")
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(H.func):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
fails = []; errs = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    for W, Hh in ((1280, 860), (360, 800)):
        ctx = br.new_context(viewport={"width": W, "height": Hh}, service_workers="block")
        pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://127.0.0.1:8765/index.html"); pg.wait_for_timeout(3500)
        pg.evaluate("showTab(2)"); pg.wait_for_timeout(300)
        r = pg.evaluate("""async () => ({ bh: !!BP.bh, k: BP.bh && BP.bh.k, mode: document.getElementById('basspanel').classList.contains('bhm'),
            btns: document.querySelectorAll('#bbh button').length, on: [...document.querySelectorAll('#bbh button.on')].map(b => b.textContent) })""")
        print("== %dx%d ==" % (W, Hh))
        check(r["bh"] and r["k"] == 0 and r["mode"] and r["btns"] == 34 and r["on"] == ["Moog redondo"], "BassHead de serie (Moog redondo), 34 presets: %s" % r)
        if W == 1280:
            # tiempo real: tocar el pad 1 del bajo y medir en el analizador del osciloscopio
            pk = pg.evaluate("""async () => { await ctx.resume(); bHit(0); await new Promise(r => setTimeout(r, 450)); const d = new Float32Array(2048); bAn.getFloatTimeDomainData(d); bRel(0);
              let p = 0; for (const v of d) p = Math.max(p, Math.abs(v)); return p; }""")
            check(pk > 0.05, "el pad del bajo suena con BassHead en tiempo real (pico %.3f)" % pk)
            it = pg.evaluate("""async () => { const it = await bakeBass(); return it.map(x => { let p = 0; const d = new DataView(x.data.buffer); for (let i = 44; i < x.data.length - 1; i += 2) p = Math.max(p, Math.abs(d.getInt16(i, true))); return [x.base, x.frames, p]; }); }""")
            check(len(it) == 16 and all(x[2] > 2000 for x in it), "exportar el kit de bajo (bakeBass offline con BassHead): 16 notas con sonido: %s" % [x[2] for x in it[:4]])
            # cambiar un ajuste de BassHead
            pg.select_option("#bhk select[aria-label='BassHead Bajo']", "1")
            check(pg.evaluate("Math.round(BP.bh.v[BH.P.model])") == 1, "elegir el bajo Rhodes en los ajustes")
            # generador: render offline con bajo
            g = pg.evaluate("""async () => { try { gGenerate('b'); const r = await gRender({ only: 'b', N: gLb() }); const b = r.buf; const d = b.getChannelData ? b.getChannelData(0) : b; let p = 0; for (const v of d) p = Math.max(p, Math.abs(v)); return [d.length, p] } catch (e) { return 'err ' + e.message } }""")
            check(isinstance(g, list) and g[1] > 0.05, "el generador renderiza el bajo con BassHead (offline): %s" % g)
            # preset clásico → sintetizador
            pg.evaluate("document.querySelector('#bpre button').click()"); pg.wait_for_timeout(150)
            r2 = pg.evaluate("({ bh: BP.bh, mode: document.getElementById('basspanel').classList.contains('bhm') })")
            check(r2["bh"] is None and not r2["mode"], "un preset clásico vuelve al sintetizador")
            it2 = pg.evaluate("""async () => { const it = await bakeBass(); return it.length }""")
            check(it2 == 16, "el sintetizador sigue exportando")
            pg.evaluate("document.querySelectorAll('#bbh button')[3].click()"); pg.wait_for_timeout(150)
            check(pg.evaluate("BP.bh && BP.bh.k") == 3, "volver a BassHead (Rhodes grave)")
            pg.screenshot(path="/tmp/shapp_bass.png", full_page=False)
        else:
            sw = pg.evaluate("document.documentElement.scrollWidth"); check(sw <= W, "360: sin desbordar (%d)" % sw)
            pg.evaluate("document.getElementById('bhsec').scrollIntoView()"); pg.wait_for_timeout(200)
            pg.screenshot(path="/tmp/shapp_bass_m.png")
        ctx.close()
    br.close()
srv.shutdown()
check(not errs, "sin errores de página: %s" % errs[:3])
print("\nFALLOS: %d" % len(fails) if fails else "\nTODO BIEN")
