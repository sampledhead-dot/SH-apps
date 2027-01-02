package com.sampledhead.shell;

/**
 * 27.01.10 — «puente»: audio ya mezclado que llega de la web por trozos (pensado para DarkHead: toda la canción con su cadena de pista
 * y su masterización) y sale por la salida nativa, que no se corta como la del WebView.
 *
 * La web escribe trozos (frames estéreo intercalados, float) desde el hilo de JavaScript; el hilo de audio los lee. Entre los dos hay
 * un margen («target», en frames): la lectura no empieza hasta que hay ese margen, y si un día se queda sin datos (la pantalla se
 * atascó más que el margen) se apaga en ese bloque, el margen crece 20 ms y vuelve a esperar. Como la web llega a golpes y los dos
 * relojes no van exactamente a la par, se lee un poco más deprisa o más despacio (como mucho ±0,4 %, inaudible) para volver al margen;
 * si se acumula demasiado (después de una pausa larga de la pantalla), se salta hasta el margen con un fundido corto.
 *
 * Un escritor (JavaScript) y un lector (audio). La misma cuenta está en C en sh_pads.c (stream*), para la salida AAudio.
 */
final class PadStream {
    static final int XF = 128;                 // frames del fundido al saltar
    final int rate;                            // frecuencia de la salida
    final int srcRate;                         // frecuencia de lo que manda la web
    final int cap;                             // frames que caben
    final int maxTarget;
    private final float[] buf;
    private volatile long wpos = 0;            // frames escritos (hilo de JavaScript)
    private volatile long rposV = 0;           // hasta dónde ya no hace falta lo escrito (para el escritor)
    private double rpos = 0, xfFrom = 0, avg = -1;
    private int xf = 0, fade = 0, fadeN = 1;
    private boolean primed = false;
    private float g = 1f;
    volatile float gain = 1f;                  // 0…1, con un deslizamiento de ~10 ms
    volatile int target;                       // margen en frames de la fuente
    volatile int under = 0, drops = 0, over = 0;
    private volatile double[] stamp = null;    // {frame de la fuente, hora del AudioContext de ese frame}
    volatile double mixCtx = -1, mixClk = 0;   // qué hora del AudioContext se está mezclando, y a qué hora del reloj nativo

    PadStream(int outRate, int srcRate, int targetFrames, int capFrames) {
        rate = outRate > 0 ? outRate : 48000; this.srcRate = srcRate > 0 ? srcRate : rate;
        cap = Math.max(4096, Math.min(1 << 19, capFrames));
        target = Math.max(256, Math.min(cap / 2, targetFrames));
        maxTarget = Math.max(target, cap / 2);
        buf = new float[cap * 2];
    }

    /** Desde JavaScript: {@code frames} frames intercalados L R L R… ctxT = hora del AudioContext del primero (o &lt; 0). Devuelve lo que
     *  hay en espera (frames) o -1 si no cabe (la salida no está leyendo: en pausa). */
    synchronized int write(float[] x, int frames, double ctxT) {
        long w = wpos, r = rposV;
        if (frames <= 0) return (int) (w - r);
        if (w + frames - r > cap) { over++; return -1; }
        int p = (int) (w % cap), first = Math.min(frames, cap - p);
        System.arraycopy(x, 0, buf, p * 2, first * 2);
        if (first < frames) System.arraycopy(x, first * 2, buf, 0, (frames - first) * 2);
        if (ctxT >= 0) stamp = new double[]{ w, ctxT };
        wpos = w + frames;
        return (int) (wpos - r);
    }

    int fill() { return (int) Math.max(0, wpos - rposV - 2); }
    private volatile boolean skipReq = false;
    boolean primed() { return primed; }

    private float at(double pos, int ch) {
        long i0 = (long) pos; float fr = (float) (pos - i0);
        int a = (int) (i0 % cap) * 2 + ch, b = (int) ((i0 + 1) % cap) * 2 + ch;
        return buf[a] + (buf[b] - buf[a]) * fr;
    }

    /** Desde el hilo de audio: escribe {@code n} frames en L y R (sustituye). clk = frames ya sacados por la salida. Devuelve false si
     *  todo es silencio. */
    boolean mix(float[] L, float[] R, int n, long clk) {
        if (skipReq) { skipReq = false; rpos = wpos; xf = 0; primed = false; }
        long w = wpos; double avail = w - rpos;
        final double base = (double) srcRate / rate;
        if (!primed) {
            if (avail < target + 2) { for (int i = 0; i < n; i++) { L[i] = 0; R[i] = 0; } publish(); return false; }
            primed = true; fade = 0; fadeN = Math.max(1, rate / 200); avg = avail;   // 5 ms de entrada
        }
        if (avail > target + Math.max(srcRate * 0.15, target)) {   // demasiado atrasado: al margen, con un fundido
            xfFrom = rpos; xf = XF; rpos = w - target; avail = target; avg = target; drops++;
        }
        avg += (avail - avg) * 0.02;
        double err = (avg - target) / Math.max(1, target);
        double st = base * (1 + Math.max(-0.004, Math.min(0.004, err * 0.004)));
        double need = st * n + 2;
        int m = n; boolean out = false;
        if (avail < need) { m = Math.max(0, (int) ((avail - 2) / st)); out = true; }   // se queda sin datos en este bloque
        double[] sp = stamp;
        if (sp != null) { mixCtx = sp[1] + (rpos - sp[0]) / srcRate; mixClk = clk / (double) rate; }
        final float gt = gain;
        for (int i = 0; i < m; i++) {
            float l = at(rpos, 0), r = at(rpos, 1);
            if (xf > 0) { float k = xf / (float) XF; l = l * (1 - k) + at(xfFrom, 0) * k; r = r * (1 - k) + at(xfFrom, 1) * k; xfFrom += st; xf--; }
            g += (gt - g) * 0.002f;
            float e = g;
            if (fade < fadeN) { e *= fade / (float) fadeN; fade++; }
            if (out) e *= 1f - i / (float) Math.max(1, m);   // apagado hasta donde llega
            L[i] = l * e; R[i] = r * e;
            rpos += st;
        }
        for (int i = m; i < n; i++) { L[i] = 0; R[i] = 0; }
        if (out) { primed = false; under++; xf = 0; target = Math.min(maxTarget, target + srcRate / 50); }   // +20 ms de margen
        publish();
        return m > 0;
    }

    private void publish() { double lo = xf > 0 ? Math.min(rpos, xfFrom) : rpos; rposV = Math.max(0, (long) lo - 2); }

    /** Al volver de una pausa: descarta lo que esperaba (ya es viejo); lo hace el hilo de audio en el bloque siguiente. */
    void skipAll() { skipReq = true; }

    String json() {
        return "\"fill\":" + fill() + ",\"target\":" + target + ",\"primed\":" + primed + ",\"under\":" + under + ",\"drops\":" + drops + ",\"over\":" + over
            + ",\"src\":" + srcRate + ",\"sctx\":" + String.format(java.util.Locale.ROOT, "%.5f", mixCtx) + ",\"sclk\":" + String.format(java.util.Locale.ROOT, "%.5f", mixClk);
    }
}
