"""BassHead web (SH-apps/basshead): arranca, toca los 4 bancos en el AudioWorklet (se graba la salida), cambia mandos y
preset, guarda el estado, exporta WAV (16 y 64), abre en móvil (360×800 y 412×915) sin desbordar y con las pestañas de
abajo; sin errores de página. Capturas en /tmp/bh_web_*.png."""
import os, sys, zipfile, io, struct
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
URL = "file://" + os.path.abspath(os.path.join(HERE, "..", "..", "..", "basshead", "index.html"))
fails = []; errs = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1280, "height": 860}, accept_downloads=True)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.goto(URL); pg.wait_for_function("window.BassHeadApp && BH.isReady()", timeout=20000)
    print("== escritorio ==")
    # tocar: grabar la salida del worklet con un MediaStream → analizador
    r = pg.evaluate("""async () => { const A = BassHeadApp; await A.ensureAudio(); const ctx = A.node.context, an = ctx.createAnalyser(); an.fftSize = 2048; A.node.connect(an);
      const out = []; for (let b = 0; b < 4; b++) { A.showBank(b); await A.padDown(b, 0, 't'); await new Promise(r => setTimeout(r, 300));
        const d = new Float32Array(2048); an.getFloatTimeDomainData(d); let pk = 0; for (const v of d) pk = Math.max(pk, Math.abs(v)); out.push(pk); A.padUp('t'); await new Promise(r => setTimeout(r, 150)); }
      return { pk: out, snd: A.node.sounding, sr: ctx.sampleRate }; }""")
    check(all(p > 0.05 for p in r["pk"]), "los 4 bancos suenan en tiempo real: %s" % [round(p, 3) for p in r["pk"]])
    pg.wait_for_timeout(200)
    pads = pg.evaluate("[...document.querySelectorAll('.pad')].map(e => e.querySelector('.nn').textContent)")
    check(len(pads) == 16 and pads[12] == "D1", "pads del banco D con nota (pad 1 abajo a la izquierda = D1, como en el VST): %s" % pads[12:])
    pg.evaluate("BassHeadApp.showBank(0)")
    pg.select_option("#preset", "1")
    v = pg.evaluate("[BassHeadApp.banks[0][BH.P.tone], BassHeadApp.presetOf[0], BassHeadApp.banks[0][BH.P.scale]]")
    check(abs(v[0] - 0.55) < 1e-6 and v[1] == 1, "preset «Moog G-funk» cargado en A")
    # mando: arrastrar «Tono»
    kn = pg.locator(".knob").first; bb = kn.bounding_box()
    pg.mouse.move(bb["x"] + 29, bb["y"] + 29); pg.mouse.down(); pg.mouse.move(bb["x"] + 29, bb["y"] - 20, steps=5); pg.mouse.up()
    v2 = pg.evaluate("BassHeadApp.banks[0][BH.P.tone]")
    check(v2 > 0.6, "arrastrar el mando sube el tono (%.2f)" % v2)
    pg.select_option("[aria-label='Escala']", "7")
    st = pg.evaluate("BassHeadApp.stateText()")
    check(st.startswith("basshead 1\nb 0 1 ") and len(st.strip().split("\n")) == 5, "estado en texto como Melodee")
    pg.wait_for_timeout(500)
    pg.reload(); pg.wait_for_function("window.BassHeadApp && BH.isReady()", timeout=20000)
    check(pg.evaluate("Math.round(BassHeadApp.banks[0][BH.P.scale])") == 7 and pg.evaluate("BassHeadApp.presetOf[0]") == 1, "el sonido se recupera al volver a abrir")
    pg.screenshot(path="/tmp/bh_web_desktop.png")
    with pg.expect_download() as d: pg.click("#wavBtn")
    z = zipfile.ZipFile(d.value.path()); names = z.namelist()
    w = z.read(names[0]); n = struct.unpack("<I", w[40:44])[0] // 2; sr = struct.unpack("<I", w[24:28])[0]
    check(len(names) == 16 and all(x.endswith(".wav") for x in names) and sr == 48000 and n > 48000, "WAV del banco: 16 archivos, 48 kHz, %d muestras el primero (%s)" % (n, names[0]))
    with pg.expect_download(timeout=60000) as d: pg.click("#wavAllBtn")
    z2 = zipfile.ZipFile(d.value.path()); check(len(z2.namelist()) == 64 and len({x.split('/')[0] for x in z2.namelist()}) == 4, "los 4 bancos: 64 WAV en 4 carpetas")
    with pg.expect_download() as d: pg.click("#saveBtn")
    txt = open(d.value.path()).read(); check(txt.startswith("basshead 1"), "guardar sonido (.basshead)")
    with pg.expect_download() as d: pg.click("#reportBtn")
    rep = open(d.value.path()).read(); check("INFORME DE ERROR — BassHead" in rep and "Cronología" in rep and "AudioWorklet" in rep, "informe .txt")
    print("== móvil ==")
    for W, H in ((360, 800), (412, 915)):
        m = br.new_context(viewport={"width": W, "height": H}, is_mobile=True, has_touch=True, device_scale_factor=2)
        p2 = m.new_page(); p2.on("pageerror", lambda e: errs.append(str(e))); p2.goto(URL); p2.wait_for_function("window.BassHeadApp", timeout=20000)
        sw = p2.evaluate("document.documentElement.scrollWidth")
        check(sw <= W, "%dx%d: sin desplazamiento horizontal (%d)" % (W, H, sw))
        p2.screenshot(path="/tmp/bh_web_m%d_pads.png" % W)
        p2.click("nav.bottom button[data-v=ctrlView]"); p2.wait_for_timeout(100)
        check(p2.is_visible("#ctrlView") and not p2.is_visible("#padsView"), "%d: pestaña Sonido" % W)
        sw = p2.evaluate("document.documentElement.scrollWidth"); check(sw <= W, "%d: mandos sin desbordar (%d)" % (W, sw))
        p2.screenshot(path="/tmp/bh_web_m%d_ctrl.png" % W, full_page=True)
        p2.click("nav.bottom button[data-v=expView]"); p2.wait_for_timeout(100)
        check(p2.is_visible("#wavBtn"), "%d: pestaña Exportar" % W)
        small = p2.evaluate("[...document.querySelectorAll('button,select')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 35).map(e => e.id || e.textContent).slice(0, 5)")
        check(not small, "%d: botones de 36 px o más: %s" % (W, small))
        p2.screenshot(path="/tmp/bh_web_m%d_exp.png" % W, full_page=True)
        m.close()
    br.close()
check(not errs, "sin errores de página: %s" % errs[:3])
print("\nFALLOS: %d" % len(fails) if fails else "\nTODO BIEN"); sys.exit(1 if fails else 0)
