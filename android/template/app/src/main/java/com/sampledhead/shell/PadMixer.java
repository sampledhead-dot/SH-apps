package com.sampledhead.shell;

import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Mezclador de muestras para tocar pads con poco retraso (27.01.4). Java puro, sin nada de Android, para poder probarlo en el ordenador.
 *
 * Diseño tomado de Arc (github.com/n-drobyshevski/Arc, licencia MIT, © 2026 Nick Drobyshevski): una sola salida abierta mientras se
 * toca, muestras ya en memoria (un toque no lee ni descodifica nada) y la mezcla hecha aquí mismo. El hilo de audio no reserva memoria
 * ni espera a nadie: las órdenes llegan por una cola sin bloqueos y cada voz trae ya su muestra.
 *
 * Tiempo: «frames escritos». Una voz pide empezar en el frame {@code round(cuando × frecuencia)}; si ese frame ya pasó, suena en el
 * siguiente bloque. La web calcula el «cuando» con el reloj de este mismo mezclador ({@link #clock()}), así el looper no depende del
 * reloj del audio web, que se atrasa con cada corte.
 */
public final class PadMixer {
    /** Una muestra: 1 o 2 canales de float y su frecuencia. Inmutable una vez publicada. */
    public static final class Sample {
        final float[][] ch; final int frames; final float rate;
        public Sample(float[][] ch, float rate) { this.ch = ch; this.frames = ch[0].length; this.rate = rate; }
    }

    static final class Voice {
        int id, grp; Sample s; double pos, step, srcEnd; float gain, gl, gr;
        long start, end, stopAt = Long.MAX_VALUE; int fadeEnd, fadeStop, attack; boolean done, loop; double loopStart;
        boolean flt; float b0, b1, b2, a1, a2, x1L, x2L, y1L, y2L, x1R, x2R, y1R, y2R;   // 27.01.9: paso bajo del pad (como el BiquadFilter de la web)
    }

    static final int MAXV = 24;
    final int rate;
    private final ConcurrentLinkedQueue<Object[]> cmds = new ConcurrentLinkedQueue<>();
    private final Voice[] act = new Voice[MAXV + 8];
    private int nAct = 0, nextId = 1;
    private float[] mixL = new float[0], mixR = new float[0];
    /** Frames ya mezclados (lo que va por delante del altavoz). Lo escribe solo el hilo de audio. */
    volatile long written = 0;
    volatile long lastNanos = 0;
    public volatile int voices = 0;
    float master = 1f;

    public PadMixer(int rate) { this.rate = rate; }

    /** Segundos del reloj del mezclador ahora (frames escritos + lo que ha pasado desde el último bloque, como mucho un bloque). */
    public double clock(long nowNanos, int burst) {
        long w = written, t = lastNanos;
        double extra = t == 0 ? 0 : Math.min((double) burst / rate, Math.max(0, (nowNanos - t) / 1e9));
        return w / (double) rate + extra;
    }

    /** Programa una voz. Devuelve su número (para pararla). Se llama desde el hilo de JavaScript. */
    public int play(Sample s, double when, double gain, double rateMul, double startSec, double lenSec, int grp) {
        return play(s, when, gain, rateMul, startSec, lenSec, grp, 1f, 1f, false, 0);
    }

    /** 27.01.6: con ganancia por canal (panorama), bucle (de startSec al final de la muestra, hasta que se pare o acabe lenSec) y
     *  ataque en segundos (CrazyHead abre cada golpe en 2 ms). */
    public int play(Sample s, double when, double gain, double rateMul, double startSec, double lenSec, int grp, float gl, float gr, boolean loop, double attackSec) {
        return play(s, when, gain, rateMul, startSec, lenSec, grp, gl, gr, loop, attackSec, 0, 0);
    }

    /** 27.01.9: con paso bajo (cutHz > 0; qDb como el Q en dB del BiquadFilter «lowpass» de Web Audio). */
    public synchronized int play(Sample s, double when, double gain, double rateMul, double startSec, double lenSec, int grp, float gl, float gr, boolean loop, double attackSec, double cutHz, double qDb) {
        if (s == null || s.frames < 2 || !(gain > 0) || !(rateMul > 0)) return 0;
        Voice v = new Voice();
        v.id = nextId++; if (nextId >= 1 << 24) nextId = 1;   // 27.01.10: 24 bits (PadEngine marca la salida en los de arriba)
        v.s = s; v.grp = grp; v.gain = (float) gain; v.gl = gl; v.gr = gr; v.loop = loop; v.attack = (int) Math.max(0, Math.round(attackSec * rate));
        v.step = rateMul * s.rate / rate;
        v.pos = Math.max(0, Math.min(s.frames - 2, startSec * s.rate));
        v.srcEnd = s.frames - 1; v.loopStart = v.pos;
        v.start = when > 0 ? Math.round(when * rate) : -1;   // -1: en cuanto se pueda
        long len = Math.max(1, Math.round(lenSec * rate));
        v.end = len;                                          // relativo al inicio; se fija al empezar
        v.fadeEnd = Math.min((int) (len / 2), Math.round(rate * 0.012f));
        v.fadeStop = Math.round(rate * 0.025f);
        if (cutHz > 0) lowpass(v, Math.min(cutHz, rate * 0.45), qDb, rate);
        cmds.add(new Object[]{ "p", v });
        return v.id;
    }

    /** Para una voz con un apagado de 25 ms, ahora ({@code when} ≤ 0) o en ese segundo del reloj. */
    public void stop(int id, double when) { if (id > 0) cmds.add(new Object[]{ "s", id, when > 0 ? Math.round(when * rate) : -1L }); }
    public void stopAll() { cmds.add(new Object[]{ "a" }); }

    /** Mezcla {@code n} frames estéreo en {@code out} (16 bits intercalados). Solo desde el hilo de audio. */
    public void render(short[] out, int n) {
        mix(n);
        if (streamMix(n)) for (int i = 0; i < n; i++) { out[2 * i] = s16(clipF(mixL[i] * master) + stL[i]); out[2 * i + 1] = s16(clipF(mixR[i] * master) + stR[i]); }
        else for (int i = 0; i < n; i++) { out[2 * i] = clip(mixL[i] * master); out[2 * i + 1] = clip(mixR[i] * master); }
        written += n; lastNanos = System.nanoTime();
    }

    /** Lo mismo en float (para salidas en PCM_FLOAT). */
    public void renderF(float[] out, int n) {
        mix(n);
        if (streamMix(n)) for (int i = 0; i < n; i++) { out[2 * i] = hard(clipF(mixL[i] * master) + stL[i]); out[2 * i + 1] = hard(clipF(mixR[i] * master) + stR[i]); }
        else for (int i = 0; i < n; i++) { out[2 * i] = clipF(mixL[i] * master); out[2 * i + 1] = clipF(mixR[i] * master); }
        written += n; lastNanos = System.nanoTime();
    }

    /** 27.01.10: audio ya mezclado de la web (el «puente» de DarkHead), que se suma después del limitador de los pads: ya viene
     *  masterizado, solo se recorta en ±1. */
    volatile PadStream stream;
    private float[] stL = new float[256], stR = new float[256];
    private boolean streamMix(int n) {
        PadStream s = stream; if (s == null) return false;
        if (stL.length < n) { stL = new float[n]; stR = new float[n]; }
        return s.mix(stL, stR, n, written);
    }
    static float hard(float x) { return x > 1f ? 1f : x < -1f ? -1f : x; }
    static short s16(float x) { return (short) Math.round(hard(x) * 32767f); }

    private void mix(int n) {
        if (mixL.length < n) { mixL = new float[n]; mixR = new float[n]; }
        final long w0 = written;
        Object[] c;
        while ((c = cmds.poll()) != null) {
            String k = (String) c[0];
            if (k.equals("p")) {
                Voice v = (Voice) c[1];
                if (v.start < w0) v.start = w0;
                v.end = v.start + v.end;
                // monofónico (bajo): la nota anterior se corta donde empieza esta; si ya hay otra programada después, esta acaba ahí
                if (v.grp > 0) for (int i = 0; i < nAct; i++) { Voice o = act[i]; if (o.grp != v.grp) continue;
                    if (o.start <= v.start) { if (o.stopAt > v.start) o.stopAt = v.start; } else if (v.stopAt > o.start) v.stopAt = o.start; }
                int live = 0, old = -1;
                for (int i = 0; i < nAct; i++) if (act[i].stopAt == Long.MAX_VALUE) { live++; if (old < 0 || act[i].start < act[old].start) old = i; }
                if (live >= MAXV && old >= 0) { act[old].stopAt = w0; act[old].fadeStop = Math.round(rate * 0.01f); }   // tope: la más antigua se apaga en 10 ms
                if (nAct == act.length) { int o = 0; for (int i = 1; i < nAct; i++) if (act[i].start < act[o].start) o = i; act[o] = act[--nAct]; }
                act[nAct++] = v;
            } else if (k.equals("s")) {
                int id = (Integer) c[1]; long at = (Long) c[2]; if (at < w0) at = w0;
                for (int i = 0; i < nAct; i++) if (act[i].id == id && act[i].stopAt > at) act[i].stopAt = at;
            } else if (k.equals("a")) {
                for (int i = 0; i < nAct; i++) if (act[i].stopAt > w0) { act[i].stopAt = w0; act[i].fadeStop = Math.round(rate * 0.01f); }
            }
        }
        for (int i = 0; i < n; i++) { mixL[i] = 0; mixR[i] = 0; }
        for (int vi = 0; vi < nAct; vi++) {
            Voice v = act[vi];
            if (v.start >= w0 + n) continue;
            final float[] L = v.s.ch[0], R = v.s.ch.length > 1 ? v.s.ch[1] : v.s.ch[0];
            int k = (int) Math.max(0, v.start - w0);
            for (; k < n; k++) {
                long f = w0 + k;
                if (v.pos >= v.srcEnd) { if (v.loop && v.srcEnd - v.loopStart > 4) v.pos = v.loopStart + (v.pos - v.srcEnd); else { v.done = true; break; } }
                if (f >= v.end) { v.done = true; break; }
                float env = 1f;
                long toEnd = v.end - f; if (toEnd < v.fadeEnd) env = toEnd / (float) v.fadeEnd;
                if (v.attack > 0) { long a0 = f - v.start; if (a0 < v.attack) env *= a0 / (float) v.attack; }
                if (f >= v.stopAt) { long d = f - v.stopAt; if (d >= v.fadeStop) { v.done = true; break; } env *= 1f - d / (float) v.fadeStop; }
                int i0 = (int) v.pos; float fr = (float) (v.pos - i0);
                float a = L[i0] + (L[i0 + 1] - L[i0]) * fr, b = R == L ? a : R[i0] + (R[i0 + 1] - R[i0]) * fr;
                if (v.flt) {
                    float y = v.b0 * a + v.b1 * v.x1L + v.b2 * v.x2L - v.a1 * v.y1L - v.a2 * v.y2L; v.x2L = v.x1L; v.x1L = a; v.y2L = v.y1L; v.y1L = y; a = y;
                    if (R == L) b = a; else { float z = v.b0 * b + v.b1 * v.x1R + v.b2 * v.x2R - v.a1 * v.y1R - v.a2 * v.y2R; v.x2R = v.x1R; v.x1R = b; v.y2R = v.y1R; v.y1R = z; b = z; }
                }
                float g = v.gain * env;
                mixL[k] += a * g * v.gl; mixR[k] += b * g * v.gr;
                v.pos += v.step;
            }
        }
        compact();
        voices = nAct;
    }

    /** Coeficientes del paso bajo de Web Audio (especificación: alpha = sin(w0) / (2·10^(Q/20))). */
    static void lowpass(Voice v, double f, double qDb, int rate) {
        double w0 = 2 * Math.PI * f / rate, c = Math.cos(w0), al = Math.sin(w0) / (2 * Math.pow(10, qDb / 20)), a0 = 1 + al;
        v.b0 = (float) ((1 - c) / 2 / a0); v.b1 = (float) ((1 - c) / a0); v.b2 = v.b0; v.a1 = (float) (-2 * c / a0); v.a2 = (float) ((1 - al) / a0); v.flt = true;
    }

    private void compact() { int j = 0; for (int i = 0; i < nAct; i++) if (!act[i].done) act[j++] = act[i]; for (int i = j; i < nAct; i++) act[i] = null; nAct = j; }

    /** El mismo limitador suave que la web (1,5·x − 0,5·x³). */
    static float clipF(float x) { if (x > 1f) x = 1f; else if (x < -1f) x = -1f; return 1.5f * x - 0.5f * x * x * x; }
    static short clip(float x) { if (x > 1f) x = 1f; else if (x < -1f) x = -1f; float y = 1.5f * x - 0.5f * x * x * x; return (short) Math.round(y * 32767f); }
}
