package com.sampledhead.shell;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTimestamp;
import android.media.AudioTrack;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.ConcurrentHashMap;

/**
 * «SHPads»: salida de sonido nativa de baja latencia para apps que se tocan con los dedos (27.01.4; la usa Pop!Pads).
 * El audio web del WebView se cortaba en un Redmi con cualquier tamaño de bloque (15 cortes por minuto con 1024 y sin micro), así que
 * los pads, el teclado, el looper y el click salen por aquí y la web solo hace los efectos y el micro.
 *
 * Basado en el diseño de Arc (github.com/n-drobyshevski/Arc, licencia MIT, © 2026 Nick Drobyshevski, LiveAudio.kt): AudioTrack en
 * PERFORMANCE_MODE_LOW_LATENCY a la frecuencia del teléfono, dos ráfagas de margen en el camino rápido, hilo con prioridad de audio y
 * una ráfaga más cada vez que la salida se queda sin datos.
 *
 * No hace nada hasta que la web llama a open(): las apps que no lo usan no abren ninguna salida.
 */
public class PadEngine {
    /* 27.01.8: motor en C por AAudio (sh_pads.c). En el Redmi del usuario AudioTrack nunca da la salida rápida (88 ms); AAudio puede dar
       el modo EXCLUSIVO (MMAP), que se salta el mezclador. Si la librería no carga o AAudio no mejora, AudioTrack como antes. */
    static final boolean LIB;
    static { boolean ok = false; try { System.loadLibrary("shpads"); ok = true; } catch (Throwable e) { android.util.Log.w("SampledHead", "SHPads: sin librería nativa: " + e); } LIB = ok; }
    static native boolean nOpen(int rate, boolean exclusive);
    static native void nClose();
    static native void nPause(boolean p);
    static native boolean nLoad(int slot, float[] a, float[] b, float rate);
    static native boolean nHas(int slot);
    static native void nDrop(int slot);
    static native int nPlay(int slot, double when, double gain, double rate, double start, double len, int grp, double gl, double gr, boolean loop, double attack);
    static native int nPlay3(int slot, double when, double gain, double rate, double start, double len, int grp, double gl, double gr, boolean loop, double attack, double cut, double q);
    static native void nStop(int id, double when);
    static native void nStopAll();
    static native double nClock();
    static native String nInfo();
    static native boolean nSOpen(int srcRate, int target);          // 27.01.10: puente (audio ya mezclado de la web)
    static native int nSFeed(float[] x, int frames, double ctxT);
    static native void nSGain(double g);
    static native void nSClose();
    static native String nSInfo();
    private volatile boolean aa = false;   // true: suena por AAudio
    private static volatile PadEngine aaOwner = null;   // el motor C es uno por proceso: en la app única, solo una app a la vez
    /* 27.01.10 (app única): AAudio pasa a la app que está delante. Al cambiar de salida, «gen» sube (la web vuelve a pasar sus muestras),
       los números de voz llevan la salida en los bits de arriba (una orden vieja no para una voz nueva) y el reloj sigue seguido. */
    private static final Object HAND = new Object();
    private static volatile int aaGood = 0;            // 1: AAudio da salida rápida/exclusiva en este teléfono; -1: solo normal; 0: sin saber
    private static volatile PadEngine want = null;     // la app que está delante
    private volatile int gen = 0;
    private volatile double cOff = 0;                  // reloj seguido al cambiar de salida
    private volatile int openRate = 48000, openBurst = 256;
    private volatile int sSrc = 0, sTarget = 0;        // el puente, para abrirlo otra vez en la salida nueva
    private volatile PadStream jStream;
    private volatile double sGain = 1;
    private volatile String aaMode = "";
    private final Context ctx;
    private final ConcurrentHashMap<Integer, PadMixer.Sample> slots = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, float[][]> uploads = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, Float> upRate = new ConcurrentHashMap<>();
    private volatile AudioTrack track;
    private volatile PadMixer mixer;
    private volatile Thread thread;
    private volatile boolean running, paused;
    private volatile int burst = 256, underruns = 0;
    private volatile double latency = 0;
    private volatile boolean fast = false, dead = false;

    public PadEngine(Context c) { ctx = c.getApplicationContext(); }

    private volatile boolean opening = false, isFloat = false;
    private volatile int minFrames = 0;
    private volatile String tries = "";

    /** Abre la salida en otro hilo (crear una salida de audio tarda décimas y la web no debe esperar). La web mira info() hasta que
     *  «rate» deja de ser 0. 27.01.5: en un Redmi la salida rápida no se concedía con 16 bits/juego; se prueban varias y, si ninguna
     *  es rápida, se queda la normal con el margen más pequeño que aguante (la web decide si le compensa por su retraso). */
    @JavascriptInterface public synchronized String open() {
        if (track != null || aa || opening) return info();
        opening = true; dead = false;
        Thread th = new Thread(() -> { try { doOpen(); } catch (Throwable e) { android.util.Log.w("SampledHead", "SHPads.open: " + e); tries += " error:" + e; } opening = false; }, "sh-pads-open");
        th.setDaemon(true); th.start();
        return info();
    }

    private AudioTrack build(int rate, int enc, int usage, int bytes) {
        return new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(new AudioFormat.Builder().setEncoding(enc).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            .setBufferSizeInBytes(bytes)
            .build();
    }

    private void doOpen() {
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        int rate = 48000, b = 256;
        try { rate = Integer.parseInt(am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)); } catch (Throwable ignored) {}
        try { b = Integer.parseInt(am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)); } catch (Throwable ignored) {}
        if (b <= 0) b = 256;
        openRate = rate; openBurst = b;
        StringBuilder tr0 = new StringBuilder();
        synchronized (HAND) {
            // 27.01.10: si otra app (que ya no está delante) tiene AAudio y aquí da salida rápida, se lo pasa a esta
            PadEngine o = aaOwner;
            if (o != null && o != this && want == this && aaGood > 0) o.demote();
            boolean mine; synchronized (PadEngine.class) { mine = aaOwner == null || aaOwner == this; if (mine) aaOwner = this; }
            if (!mine) tr0.append("aaudio:otra-app ");
            if (mine && tryAAudio(rate, b, tr0)) return;
        }
        openTrack(rate, b, tr0);
    }

    /** AAudio (sh_pads.c): se queda si da el modo exclusivo o el compartido rápido. Con HAND. */
    private boolean tryAAudio(int rate, int b, StringBuilder tr0) {
        if (!LIB || aaGood < 0 || ctx.getSharedPreferences("sh.pads", 0).getBoolean("noAAudio", false)) {
            synchronized (PadEngine.class) { if (aaOwner == this) aaOwner = null; }
            if (aaGood < 0) tr0.append("aaudio:normal ");
            return false;
        }
        try {
            if (nOpen(rate, true)) {
                String j = nInfo();
                boolean ex = j.contains("\"exclusive\":true"), ll = j.contains("\"lowLatency\":true");
                if (ex || ll) {
                    aaGood = 1;
                    aaMode = ex ? "exclusivo (MMAP)" : "compartido rápido"; tries = (tr0.toString() + "aaudio:" + aaMode).trim();
                    synchronized (this) { aa = true; fast = true; burst = b; }
                    if (sSrc > 0) { nSOpen(sSrc, sTarget); nSGain(sGain); }
                    return true;
                }
                aaGood = -1; nClose(); tr0.append("aaudio:normal ");
            } else tr0.append("aaudio:no ");
        } catch (Throwable e) { tr0.append("aaudio:error "); android.util.Log.w("SampledHead", "SHPads AAudio: " + e); }
        synchronized (PadEngine.class) { if (aaOwner == this) aaOwner = null; }
        return false;
    }

    /** AudioTrack: el primero de cuatro formatos que dé la salida rápida, o la primera normal con el margen que aguantó la otra vez. */
    private boolean openTrack(int rate, int b, StringBuilder tr) {
        // formato, uso y nombre para el informe; el primero que dé la salida rápida se queda
        int[][] opts = { { AudioFormat.ENCODING_PCM_FLOAT, AudioAttributes.USAGE_GAME }, { AudioFormat.ENCODING_PCM_16BIT, AudioAttributes.USAGE_GAME },
                         { AudioFormat.ENCODING_PCM_16BIT, AudioAttributes.USAGE_MEDIA }, { AudioFormat.ENCODING_PCM_FLOAT, AudioAttributes.USAGE_MEDIA } };
        String[] names = { "float/juego", "16/juego", "16/medios", "float/medios" };
        AudioTrack got = null; boolean gotFast = false, gotFloat = false;
        for (int k = 0; k < opts.length && !gotFast; k++) {
            int enc = opts[k][0], bps = enc == AudioFormat.ENCODING_PCM_FLOAT ? 8 : 4;
            int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, enc);
            if (min <= 0) { tr.append(names[k]).append(":no ").append(' '); continue; }
            AudioTrack t = null;
            try { t = build(rate, enc, opts[k][1], Math.max(min, b * bps * 8)); } catch (Throwable e) { tr.append(names[k]).append(":error "); continue; }
            if (t.getState() != AudioTrack.STATE_INITIALIZED) { t.release(); tr.append(names[k]).append(":no "); continue; }
            boolean f = t.getPerformanceMode() == AudioTrack.PERFORMANCE_MODE_LOW_LATENCY;
            tr.append(names[k]).append(f ? ":rápida " : ":normal ");
            if (f) { if (got != null) got.release(); got = t; gotFast = true; gotFloat = enc == AudioFormat.ENCODING_PCM_FLOAT; }
            else if (got == null) { got = t; gotFloat = enc == AudioFormat.ENCODING_PCM_FLOAT; }   // la primera normal, por si ninguna es rápida
            else t.release();
        }
        tries = tr.toString().trim();
        if (got == null) return false;
        final AudioTrack t = got;
        int bps = gotFloat ? 8 : 4, minF = Math.max(1, AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, gotFloat ? AudioFormat.ENCODING_PCM_FLOAT : AudioFormat.ENCODING_PCM_16BIT) / bps);
        int learned = ctx.getSharedPreferences("sh.pads", 0).getInt("buf" + rate + "_" + b, 0);   // 27.01.8: el margen que aguantó la otra vez
        t.setBufferSizeInFrames(gotFast ? b * 2 : Math.max(b * 2, learned > 0 ? learned : minF));   // normal: lo mínimo que pide el teléfono; si se corta, crece
        minFrames = minF;
        PadMixer m = new PadMixer(t.getSampleRate());
        PadStream js = sSrc > 0 ? new PadStream(m.rate, sSrc, sTarget, Math.max(sTarget * 4, m.rate * 2)) : null;
        if (js != null) js.gain = (float) sGain;
        m.stream = js;
        synchronized (this) {
            fast = gotFast; isFloat = gotFloat;
            burst = b; underruns = 0; latency = 0;
            mixer = m; jStream = js;
            track = t; running = true; paused = false;
        }
        t.play();
        Thread th = new Thread(this::run, "sh-pads-audio");
        th.setDaemon(true); thread = th; th.start();
        return true;
    }

    private void stopTrack() {
        running = false; Thread th = thread; thread = null;
        if (th != null && th != Thread.currentThread()) try { th.join(300); } catch (InterruptedException ignored) {}
        AudioTrack t = track; track = null; mixer = null; jStream = null;
        if (t != null) try { t.pause(); t.flush(); t.release(); } catch (Throwable ignored) {}
        slots.clear();
    }

    /** 27.01.10: suelta AAudio para la app que pasa delante y sigue sonando por AudioTrack. Con HAND. */
    private synchronized void demote() {
        if (!aa) { synchronized (PadEngine.class) { if (aaOwner == this) aaOwner = null; } return; }
        double before = clock();
        StringBuilder tr = new StringBuilder("aaudio:cedido ");
        aa = false;                       // desde aquí los golpes van a la salida nueva (sin muestras hasta que la web las pase)
        gen++;
        openTrack(openRate, openBurst, tr);
        PadMixer m = mixer; if (m != null) cOff = before - m.clock(System.nanoTime(), burst);
        try { nClose(); } catch (Throwable ignored) {}
        synchronized (PadEngine.class) { if (aaOwner == this) aaOwner = null; }
        android.util.Log.i("SampledHead", "SHPads: AAudio cedido a la app de delante");
    }

    /** 27.01.10: la app que pasa delante se queda con AAudio (si aquí da salida rápida). Con HAND. */
    private synchronized void promote() {
        if (aa || track == null || dead || aaGood < 0) return;
        synchronized (PadEngine.class) { if (aaOwner != null && aaOwner != this) return; aaOwner = this; }
        StringBuilder tr = new StringBuilder();
        double before = clock();
        int g0 = gen; gen++;              // la web vuelve a pasar las muestras
        if (tryAAudio(openRate, openBurst, tr)) { cOff = before - nClock(); tries = tries + " (al pasar delante)"; stopTrack(); }
        else gen = g0;                    // sigue con AudioTrack, no hace falta volver a pasar nada
    }

    /** 27.01.10 (app única): la app que se pone delante. Si AAudio da salida rápida en este teléfono, pasa a ella. */
    public static void front(PadEngine f) {
        want = f;
        if (f == null || !LIB || aaGood < 0) return;
        Thread th = new Thread(() -> {
            synchronized (HAND) {
                PadEngine o = aaOwner;
                if (o == f || f.track == null) return;   // ya lo tiene, o no usa el sonido nativo (o se está abriendo: lo pedirá al abrir)
                if (o != null) o.demote();
                f.promote();
            }
        }, "sh-pads-front");
        th.setDaemon(true); th.start();
    }

    @JavascriptInterface public synchronized void close() {
        if (aa) { try { nClose(); } catch (Throwable ignored) {} aa = false; }
        synchronized (PadEngine.class) { if (aaOwner == this) aaOwner = null; }
        running = false; Thread th = thread; thread = null;
        if (th != null) try { th.join(300); } catch (InterruptedException ignored) {}
        AudioTrack t = track; track = null; jStream = null; sSrc = 0;
        if (t != null) try { t.pause(); t.flush(); t.release(); } catch (Throwable ignored) {}
    }

    /** Al ocultar la app: deja de escribir y suelta el altavoz; el reloj se queda quieto hasta resume(). */
    @JavascriptInterface public void pause() { if (aa) { nPause(true); return; } PadMixer m = mixer; if (m != null) m.stopAll(); paused = true; AudioTrack t = track; if (t != null) try { t.pause(); } catch (Throwable ignored) {} }
    @JavascriptInterface public void resume() {
        if (aa) { nPause(false); if (sSrc > 0) nSOpen(sSrc, sTarget); return; }   // 27.01.10: el puente empieza de cero (lo que esperaba ya es viejo)
        PadStream js = jStream; if (js != null) js.skipAll();
        AudioTrack t = track; if (t != null) try { t.play(); } catch (Throwable ignored) {} paused = false;
    }

    // ---- muestras: float32 en base64, por trozos (como Pocket Jam Station) ----
    @JavascriptInterface public void begin(int slot, int channels, int frames, float rate) {
        if (frames <= 1 || channels < 1) return;
        uploads.put(slot, new float[Math.min(2, channels)][frames]); upRate.put(slot, rate);
    }
    @JavascriptInterface public void chunk(int slot, int channel, int offset, String b64) {
        float[][] u = uploads.get(slot); if (u == null || channel >= u.length) return;
        byte[] by = Base64.decode(b64, Base64.DEFAULT);
        java.nio.FloatBuffer fb = ByteBuffer.wrap(by).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        int n = Math.min(fb.remaining(), u[channel].length - offset); if (n > 0) fb.get(u[channel], offset, n);
    }
    @JavascriptInterface public boolean done(int slot) {
        float[][] u = uploads.remove(slot); Float r = upRate.remove(slot); if (u == null) return false;
        if (aa) return nLoad(slot, u[0], u.length > 1 ? u[1] : null, r == null ? 48000f : r);
        slots.put(slot, new PadMixer.Sample(u, r == null ? 48000f : r)); return true;
    }
    @JavascriptInterface public boolean has(int slot) { return aa ? nHas(slot) : slots.containsKey(slot); }
    @JavascriptInterface public void drop(int slot) { if (aa) nDrop(slot); else slots.remove(slot); }

    // ---- tocar ----
    /** when: segundos del reloj de clock() (≤ 0: ahora). len: segundos que suena (ya con el tono). grp > 0: monofónico (bajo). */
    private int tag(int id) { return id <= 0 ? id : ((gen & 0x3f) << 24) | (id & 0xffffff); }
    private int untag(int v) { if (v <= 0 || ((v >>> 24) & 0x3f) != (gen & 0x3f)) return -1; return v & 0xffffff; }
    private double w(double when) { return when > 0 ? Math.max(1e-6, when - cOff) : 0; }
    @JavascriptInterface public int play(int slot, double when, double gain, double rate, double start, double len, int grp) {
        if (aa) return tag(nPlay(slot, w(when), gain, rate, start, len, grp, 1, 1, false, 0));
        PadMixer m = mixer; PadMixer.Sample s = slots.get(slot); if (m == null || s == null || paused) return 0;
        return tag(m.play(s, w(when), gain, rate, start, len, grp));
    }
    /** 27.01.6 (todas las apps): gl/gr = ganancia de cada lado; loop = repetir hasta que se pare; attack en segundos. */
    @JavascriptInterface public int play2(int slot, double when, double gain, double rate, double start, double len, int grp, double gl, double gr, boolean loop, double attack) {
        if (aa) return tag(nPlay(slot, w(when), gain, rate, start, loop ? 1e5 : len, grp, gl, gr, loop, attack));
        PadMixer m = mixer; PadMixer.Sample s = slots.get(slot); if (m == null || s == null || paused) return 0;
        return tag(m.play(s, w(when), gain, rate, start, len, grp, (float) gl, (float) gr, loop, attack));
    }
    /** 27.01.9: como play2 y con el paso bajo del pad (cut en Hz, 0 = sin filtro; q en dB, como Web Audio). */
    @JavascriptInterface public int play3(int slot, double when, double gain, double rate, double start, double len, int grp, double gl, double gr, boolean loop, double attack, double cut, double q) {
        if (aa) return tag(nPlay3(slot, w(when), gain, rate, start, loop ? 1e5 : len, grp, gl, gr, loop, attack, cut, q));
        PadMixer m = mixer; PadMixer.Sample s = slots.get(slot); if (m == null || s == null || paused) return 0;
        return tag(m.play(s, w(when), gain, rate, start, len, grp, (float) gl, (float) gr, loop, attack, cut, q));
    }
    @JavascriptInterface public void stop(int voice, double when) { int id = untag(voice); if (id < 0) return; if (aa) { nStop(id, w(when)); return; } PadMixer m = mixer; if (m != null) m.stop(id, w(when)); }
    @JavascriptInterface public void stopAll() { if (aa) { nStopAll(); return; } PadMixer m = mixer; if (m != null) m.stopAll(); }
    @JavascriptInterface public double clock() { if (aa) return nClock() + cOff; PadMixer m = mixer; return m == null ? 0 : m.clock(System.nanoTime(), burst) + cOff; }
    /** 27.01.10: cambia cuando esta app pasa de una salida a otra (app única): la web tiene que volver a pasar sus muestras. */
    @JavascriptInterface public int gen() { return gen; }

    // ---- 27.01.10: puente — audio ya mezclado de la web (DarkHead: la canción entera con sus efectos) por la salida nativa ----
    /** srcRate: frecuencia del AudioContext; targetMs: margen inicial (crece 20 ms con cada corte). */
    @JavascriptInterface public boolean sopen(int srcRate, int targetMs) {
        int src = srcRate > 0 ? srcRate : openRate, tg = Math.max(256, (int) Math.round(src * Math.max(20, Math.min(2000, targetMs)) / 1000.0));
        sSrc = src; sTarget = tg;
        if (aa) { boolean ok = nSOpen(src, tg); nSGain(sGain); return ok; }
        PadMixer m = mixer; if (m == null) return false;
        PadStream js = new PadStream(m.rate, src, tg, Math.max(tg * 4, m.rate * 2)); js.gain = (float) sGain;
        jStream = js; m.stream = js; return true;
    }
    /** Un trozo: float32 intercalados L R L R… en base64 (frames = los que son); ctxT = hora del AudioContext del primero.
     *  Devuelve lo que hay en espera (frames), -1 si no cabe o -2 si el puente no está abierto. */
    @JavascriptInterface public int sfeed(String b64, int frames, double ctxT) {
        if (sSrc <= 0 || frames <= 0) return -2;
        byte[] by = Base64.decode(b64, Base64.DEFAULT);
        int n = Math.min(frames, by.length / 8); if (n <= 0) return -2;
        float[] x = new float[n * 2];
        ByteBuffer.wrap(by).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(x, 0, n * 2);
        if (aa) return nSFeed(x, n, ctxT);
        PadStream js = jStream; return js == null ? -2 : js.write(x, n, ctxT);
    }
    /** Volumen del puente (0…1, con un deslizamiento de ~10 ms). */
    @JavascriptInterface public void sgain(double g) { sGain = Math.max(0, Math.min(1, g)); if (aa) nSGain(sGain); else { PadStream js = jStream; if (js != null) js.gain = (float) sGain; } }
    @JavascriptInterface public void sclose() { sSrc = 0; if (aa) nSClose(); PadMixer m = mixer; if (m != null) m.stream = null; jStream = null; }
    /** {on, fill, target, primed, under, drops, over, src, sctx, sclk}: sctx = hora del AudioContext que se está mezclando cuando el reloj
     *  de clock() marcaba sclk (para colocar a la vez los golpes que van directos). */
    @JavascriptInterface public String sinfo() {
        if (sSrc <= 0) return "{\"on\":false}";
        String j;
        if (aa) j = nSInfo(); else { PadStream js = jStream; if (js == null) return "{\"on\":false}"; j = "\"on\":true," + js.json(); }
        // sclk en el reloj de clock() (con el salto al cambiar de salida)
        int k = j.indexOf("\"sclk\":");
        if (k >= 0) { try { double v = Double.parseDouble(j.substring(k + 7).replaceAll("[^0-9.eE+-].*$", "")); j = j.substring(0, k) + "\"sclk\":" + String.format(java.util.Locale.ROOT, "%.5f", v + cOff); } catch (Throwable ignored) {} }
        return "{" + j + "}";
    }

    @JavascriptInterface public String info() {
        if (aa) return "{" + nInfo() + ",\"opening\":false,\"fast\":true,\"gen\":" + gen + ",\"mode\":\"" + aaMode + "\",\"tries\":\"" + tries.replace("\"", "'") + "\",\"clock\":" + String.format(java.util.Locale.ROOT, "%.4f", clock()) + "}";
        PadMixer m = mixer; AudioTrack t = track;
        int buf = 0; try { if (t != null) buf = t.getBufferSizeInFrames(); } catch (Throwable ignored) {}
        return "{\"opening\":" + opening + ",\"tries\":\"" + tries.replace("\"", "'").replace("\\", "/") + "\",\"float\":" + isFloat + ",\"rate\":" + (m == null ? 0 : m.rate) + ",\"burst\":" + burst + ",\"buffer\":" + buf + ",\"fast\":" + fast
            + ",\"aaudio\":false,\"gen\":" + gen + ",\"dead\":" + dead + ",\"under\":" + underruns + ",\"lat\":" + String.format(java.util.Locale.ROOT, "%.4f", latency)
            + ",\"voices\":" + (m == null ? 0 : m.voices) + ",\"clock\":" + String.format(java.util.Locale.ROOT, "%.4f", clock()) + "}";
    }

    private void run() {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
        final AudioTrack t = track; final PadMixer m = mixer; final int b = burst;
        final boolean fl = isFloat;
        short[] out = fl ? null : new short[b * 2];
        float[] outF = fl ? new float[b * 2] : null;
        AudioTimestamp ts = new AudioTimestamp();
        int seen = 0; long lastLat = 0, lastTune = System.nanoTime(); int floor = 0;
        final String key = "buf" + m.rate + "_" + b;
        try {
            while (running) {
                if (paused) { try { Thread.sleep(20); } catch (InterruptedException e) { break; } continue; }
                int wr;
                if (fl) { m.renderF(outF, b); wr = t.write(outF, 0, outF.length, AudioTrack.WRITE_BLOCKING); }
                else { m.render(out, b); wr = t.write(out, 0, out.length, AudioTrack.WRITE_BLOCKING); }
                if (wr < 0) break;
                int u = t.getUnderrunCount();
                long now = System.nanoTime();
                if (u > seen) {   // la salida se quedó sin datos: una ráfaga más de margen, si cabe, y ya no se baja de ahí
                    seen = u; underruns = u;
                    int size = t.getBufferSizeInFrames();
                    if (size + b <= t.getBufferCapacityInFrames()) { t.setBufferSizeInFrames(size + b); size += b; }
                    floor = size; lastTune = now;
                    ctx.getSharedPreferences("sh.pads", 0).edit().putInt(key, size).apply();
                } else if (!fast && now - lastTune > 15_000_000_000L) {
                    // 27.01.8: salida normal: tras 15 s sin cortes, una ráfaga menos (como mucho hasta 2 ráfagas o el último que se cortó)
                    lastTune = now;
                    int size = t.getBufferSizeInFrames(), lo = Math.max(b * 2, floor);
                    if (size - b >= lo) t.setBufferSizeInFrames(size - b);
                    else if (floor == 0) floor = size;
                    ctx.getSharedPreferences("sh.pads", 0).edit().putInt(key, t.getBufferSizeInFrames()).apply();
                }
                if (now - lastLat > 250_000_000L) {   // lo que va por delante del altavoz (para colocar los golpes del looper)
                    lastLat = now;
                    if (t.getTimestamp(ts)) {
                        double played = ts.framePosition + (now - ts.nanoTime) * m.rate / 1e9;
                        double l = (m.written - played) / m.rate;
                        if (l > 0 && l < 0.5) latency = latency == 0 ? l : latency * 0.8 + l * 0.2;
                    }
                }
            }
        } catch (Throwable e) {
            android.util.Log.w("SampledHead", "SHPads: " + e);
        }
        if (running) dead = true;   // se paró sin que nadie lo pidiera: la web vuelve a su audio
    }
}
