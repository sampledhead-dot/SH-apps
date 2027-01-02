/*
 * sh_pads.c — motor de sonido nativo de Sampled Head por AAudio (27.01.8; puente de audio de la web en 27.01.10).
 *
 * Por qué: en el Redmi del usuario (MediaTek, HyperOS) AudioTrack nunca consigue la salida rápida: cae al mezclador normal con
 * 2052 frames de margen y 88 ms de retraso. AAudio puede pedir el modo EXCLUSIVO (MMAP), que escribe casi directo en el búfer del
 * hardware y se salta el mezclador; si el teléfono no lo da, el modo compartido de baja latencia. La parte Java (PadEngine) prueba
 * esto primero y, si no mejora, se queda con AudioTrack como antes.
 *
 * Es la misma mezcla que PadMixer.java (voces con tono, tramo, bucle, panorama, ataque, fundidos de 12/25 ms, grupo monofónico,
 * tope de 24 voces y el limitador suave de la web), diseño de Arc (github.com/n-drobyshevski/Arc, MIT). Las órdenes llegan por una
 * cola sin bloqueos; el hilo de audio no reserva ni libera memoria: las muestras que ya no se usan vuelven por otra cola y se liberan
 * en el hilo de JavaScript. Margen: dos ráfagas y una más por cada corte (como el LatencyTuner de Oboe).
 */
#ifndef SH_HOST_TEST
#include <jni.h>
#endif
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <math.h>
#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif
#include <pthread.h>
#include <time.h>
#include <unistd.h>
#ifndef SH_HOST_TEST
#include <aaudio/AAudio.h>
#include <android/log.h>
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, "SampledHead", __VA_ARGS__)
#else
#include "aaudio_fake.h"
#define LOGW(...) fprintf(stderr, __VA_ARGS__)
#endif

#define MAXV 24
#define VCAP (MAXV + 8)
#define QCAP 2048
#define SLOTS 4096

typedef struct { float *ch[2]; int nch, frames; float rate; } Sample;

typedef struct {
    int id, grp, done, loop, attack, fadeEnd, fadeStop;
    Sample *s; double pos, step, srcEnd, loopStart;
    float gain, gl, gr; int64_t start, end, stopAt;
    int flt; float b0, b1, b2, a1, a2, z[8];   /* 27.01.9: paso bajo del pad (como el BiquadFilter de la web); z = x1,x2,y1,y2 por canal */
} Voice;

enum { C_PLAY = 1, C_STOP, C_ALL, C_RELEASE };
typedef struct { int type, id; Voice v; int64_t at; Sample *s; } Cmd;

typedef struct {
    Cmd q[QCAP]; atomic_uint qh, qt;                 /* órdenes: JS → audio */
    Sample *g[QCAP]; atomic_uint gh, gt;             /* muestras para liberar: audio → JS */
    Sample *slots[SLOTS];
    Voice act[VCAP]; int nAct;
    Sample *pend[64]; int nPend;                     /* muestras soltadas que aún suenan */
    float *mix; int mixCap;
    atomic_llong written; atomic_llong lastNanos;
    int rate, burst, nextId;
    AAudioStream *st; int exclusive, lowLat, isFloat, wantExclusive;
    atomic_int xruns, cbs, dead, paused, reopening, voices;
    double latency; int bufSize, cap;
} Eng;

static Eng E;
static pthread_mutex_t LK = PTHREAD_MUTEX_INITIALIZER;

static int64_t nowNanos(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (int64_t) t.tv_sec * 1000000000LL + t.tv_nsec; }
static float clipf(float x) { if (x > 1.f) x = 1.f; else if (x < -1.f) x = -1.f; return 1.5f * x - 0.5f * x * x * x; }

/* ---- colas ---- */
static int qpush(const Cmd *c) {
    unsigned h = atomic_load_explicit(&E.qh, memory_order_relaxed), t = atomic_load_explicit(&E.qt, memory_order_acquire);
    if (h - t >= QCAP) return 0;
    E.q[h % QCAP] = *c; atomic_store_explicit(&E.qh, h + 1, memory_order_release); return 1;
}
static int qpop(Cmd *c) {
    unsigned t = atomic_load_explicit(&E.qt, memory_order_relaxed), h = atomic_load_explicit(&E.qh, memory_order_acquire);
    if (t == h) return 0;
    *c = E.q[t % QCAP]; atomic_store_explicit(&E.qt, t + 1, memory_order_release); return 1;
}
static void gpush(Sample *s) {
    unsigned h = atomic_load_explicit(&E.gh, memory_order_relaxed), t = atomic_load_explicit(&E.gt, memory_order_acquire);
    if (h - t >= QCAP) return;   /* no debería pasar: se pierde (fuga pequeña) antes que bloquear el audio */
    E.g[h % QCAP] = s; atomic_store_explicit(&E.gh, h + 1, memory_order_release);
}
static void gfree(void) {   /* hilo de JS */
    for (;;) {
        unsigned t = atomic_load_explicit(&E.gt, memory_order_relaxed), h = atomic_load_explicit(&E.gh, memory_order_acquire);
        if (t == h) return;
        Sample *s = E.g[t % QCAP]; atomic_store_explicit(&E.gt, t + 1, memory_order_release);
        if (s) { free(s->ch[0]); if (s->nch > 1) free(s->ch[1]); free(s); }
    }
}

/* ---- mezcla (hilo de audio) ---- */
static void compact(void) { int j = 0; for (int i = 0; i < E.nAct; i++) if (!E.act[i].done) E.act[j++] = E.act[i]; E.nAct = j; }

static void takeCmds(int64_t w0, int n) {
    Cmd c;
    while (qpop(&c)) {
        if (c.type == C_PLAY) {
            Voice v = c.v;
            if (v.start < w0) v.start = w0;
            v.end = v.start + v.end;
            for (int i = 0; i < E.nAct; i++) {   /* monofónico: la anterior acaba donde empieza esta; si hay otra después, esta acaba ahí */
                Voice *o = &E.act[i]; if (!v.grp || o->grp != v.grp) continue;
                if (o->start <= v.start) { if (o->stopAt > v.start) o->stopAt = v.start; } else if (v.stopAt > o->start) v.stopAt = o->start;
            }
            int live = 0, old = -1;
            for (int i = 0; i < E.nAct; i++) if (E.act[i].stopAt == INT64_MAX) { live++; if (old < 0 || E.act[i].start < E.act[old].start) old = i; }
            if (live >= MAXV && old >= 0) { E.act[old].stopAt = w0; E.act[old].fadeStop = E.rate / 100; }
            if (E.nAct == VCAP) { int o = 0; for (int i = 1; i < E.nAct; i++) if (E.act[i].start < E.act[o].start) o = i; E.act[o] = E.act[--E.nAct]; }
            E.act[E.nAct++] = v;
        } else if (c.type == C_STOP) {
            int64_t at = c.at < w0 ? w0 : c.at;
            for (int i = 0; i < E.nAct; i++) if (E.act[i].id == c.id && E.act[i].stopAt > at) E.act[i].stopAt = at;
        } else if (c.type == C_ALL) {
            for (int i = 0; i < E.nAct; i++) if (E.act[i].stopAt > w0) { E.act[i].stopAt = w0; E.act[i].fadeStop = E.rate / 100; }
        } else if (c.type == C_RELEASE) {
            for (int i = 0; i < E.nAct; i++) if (E.act[i].s == c.s && E.act[i].stopAt > w0) { E.act[i].stopAt = w0; E.act[i].fadeStop = E.rate / 100; }
            if (E.nPend < 64) E.pend[E.nPend++] = c.s; else gpush(c.s);
        }
    }
    (void) n;
}

/* ---- 27.01.10: «puente»: audio ya mezclado de la web (DarkHead), igual que PadStream.java ----
 * Un escritor (JavaScript, sFeed) y un lector (audio, sMix). Margen «target»: no empieza hasta tenerlo; si se queda sin datos se apaga
 * en ese bloque, crece 20 ms y vuelve a esperar; lee hasta ±0,4 % más deprisa o más despacio para volver al margen; si se acumula
 * demasiado, salta al margen con un fundido de 128 frames. El anillo (2^18 frames, 2 MB) se reserva la primera vez y no se suelta. */
#define SCAP (1 << 18)
#define SXF 128
typedef struct {
    float *buf; atomic_int srcRate, target, maxTarget, under, drops, over, active, gen, gainU;
    atomic_llong wpos, rposV, openPos;
    atomic_uint seq; double stPos, stCtx;            /* sello de la web (seqlock) */
    atomic_uint mseq; double mixCtx, mixClk;         /* qué hora de la web se mezcla y a qué hora del reloj (seqlock) */
    double rpos, xfFrom, avg; int xf, fade, fadeN, primed, seenGen; float g;   /* hilo de audio */
    float *tmp; int tmpCap;
} Stream;
static Stream S;
static float hardf(float x) { return x > 1.f ? 1.f : x < -1.f ? -1.f : x; }
static float sAt(double pos, int ch) {
    int64_t i0 = (int64_t) pos; float fr = (float) (pos - (double) i0);
    int a = (int) (i0 % SCAP) * 2 + ch, b = (int) ((i0 + 1) % SCAP) * 2 + ch;
    return S.buf[a] + (S.buf[b] - S.buf[a]) * fr;
}
static void sPublish(void) { double lo = S.xf > 0 && S.xfFrom < S.rpos ? S.xfFrom : S.rpos; int64_t v = (int64_t) lo - 2; atomic_store_explicit(&S.rposV, v < 0 ? 0 : v, memory_order_release); }
/* suma al bloque ya limitado «out» (n frames intercalados); w0 = frames ya sacados */
static void sMix(float *out, int n, int64_t w0) {
    if (!atomic_load_explicit(&S.active, memory_order_acquire) || !S.buf) return;
    int gen = atomic_load_explicit(&S.gen, memory_order_acquire);
    int64_t w = atomic_load_explicit(&S.wpos, memory_order_acquire);
    if (gen != S.seenGen) { S.seenGen = gen; S.rpos = (double) atomic_load(&S.openPos); S.xf = 0; S.primed = 0; S.g = atomic_load(&S.gainU) / 1e6f; }
    const int src = atomic_load(&S.srcRate), tg = atomic_load(&S.target);
    const double base = (double) src / E.rate;
    double avail = (double) w - S.rpos;
    if (!S.primed) {
        if (avail < tg + 2) { sPublish(); return; }
        S.primed = 1; S.fade = 0; S.fadeN = E.rate / 200 > 0 ? E.rate / 200 : 1; S.avg = avail;
    }
    double hi = tg + (src * .15 > tg ? src * .15 : tg);
    if (avail > hi) { S.xfFrom = S.rpos; S.xf = SXF; S.rpos = (double) (w - tg); avail = tg; S.avg = tg; atomic_fetch_add(&S.drops, 1); }
    S.avg += (avail - S.avg) * .02;
    double err = (S.avg - tg) / (tg > 1 ? tg : 1), adj = err * .004;
    if (adj > .004) adj = .004; else if (adj < -.004) adj = -.004;
    double st = base * (1 + adj);
    int m = n, out0 = 0;
    if (avail < st * n + 2) { m = (int) ((avail - 2) / st); if (m < 0) m = 0; out0 = 1; }
    unsigned q = atomic_load_explicit(&S.seq, memory_order_acquire);
    if (!(q & 1)) { double sp = S.stPos, sc = S.stCtx; if (atomic_load_explicit(&S.seq, memory_order_acquire) == q) {
        atomic_fetch_add_explicit(&S.mseq, 1, memory_order_acq_rel); S.mixCtx = sc + (S.rpos - sp) / src; S.mixClk = (double) w0 / E.rate; atomic_fetch_add_explicit(&S.mseq, 1, memory_order_acq_rel); } }
    const float gt = atomic_load(&S.gainU) / 1e6f;
    for (int i = 0; i < m; i++) {
        float l = sAt(S.rpos, 0), r = sAt(S.rpos, 1);
        if (S.xf > 0) { float k = (float) S.xf / SXF; l = l * (1 - k) + sAt(S.xfFrom, 0) * k; r = r * (1 - k) + sAt(S.xfFrom, 1) * k; S.xfFrom += st; S.xf--; }
        S.g += (gt - S.g) * .002f;
        float e = S.g;
        if (S.fade < S.fadeN) { e *= (float) S.fade / S.fadeN; S.fade++; }
        if (out0) e *= 1.f - (float) i / (m > 0 ? m : 1);
        out[2 * i] = hardf(out[2 * i] + l * e); out[2 * i + 1] = hardf(out[2 * i + 1] + r * e);
        S.rpos += st;
    }
    if (out0) { S.primed = 0; S.xf = 0; atomic_fetch_add(&S.under, 1); int t2 = tg + src / 50, mx = atomic_load(&S.maxTarget); atomic_store(&S.target, t2 < mx ? t2 : mx); }
    sPublish();
}
static int sOpen(int srcRate, int targetFrames) {
    if (!S.buf) { float *b = (float *) calloc((size_t) SCAP * 2, sizeof(float)); if (!b) return 0; S.buf = b; }
    int src = srcRate > 0 ? srcRate : (E.rate > 0 ? E.rate : 48000), tg = targetFrames < 256 ? 256 : targetFrames > SCAP / 2 ? SCAP / 2 : targetFrames;
    atomic_store(&S.srcRate, src); atomic_store(&S.target, tg); atomic_store(&S.maxTarget, SCAP / 2 > tg ? SCAP / 2 : tg);
    atomic_store(&S.under, 0); atomic_store(&S.drops, 0); atomic_store(&S.over, 0);
    if (!atomic_load(&S.active)) atomic_store(&S.gainU, 1000000);
    atomic_store(&S.openPos, atomic_load(&S.wpos)); atomic_store_explicit(&S.rposV, atomic_load(&S.wpos), memory_order_release);   /* lo que hubiera ya no cuenta */
    atomic_fetch_add_explicit(&S.gen, 1, memory_order_acq_rel);
    atomic_store_explicit(&S.active, 1, memory_order_release);
    return 1;
}
static int sFeed(const float *x, int frames, double ctxT) {
    if (!atomic_load_explicit(&S.active, memory_order_acquire) || !S.buf) return -2;
    int64_t w = atomic_load_explicit(&S.wpos, memory_order_relaxed), r = atomic_load_explicit(&S.rposV, memory_order_acquire);
    if (frames <= 0) return (int) (w - r);
    if (w + frames - r > SCAP) { atomic_fetch_add(&S.over, 1); return -1; }
    int p = (int) (w % SCAP), first = frames < SCAP - p ? frames : SCAP - p;
    memcpy(S.buf + 2 * p, x, sizeof(float) * 2 * (size_t) first);
    if (first < frames) memcpy(S.buf, x + 2 * first, sizeof(float) * 2 * (size_t) (frames - first));
    if (ctxT >= 0) { atomic_fetch_add_explicit(&S.seq, 1, memory_order_acq_rel); S.stPos = (double) w; S.stCtx = ctxT; atomic_fetch_add_explicit(&S.seq, 1, memory_order_acq_rel); }
    atomic_store_explicit(&S.wpos, w + frames, memory_order_release);
    return (int) (w + frames - r);
}
static void sInfo(char *buf, size_t len) {
    double mc = -1, mk = 0;
    for (int k = 0; k < 4; k++) { unsigned q = atomic_load_explicit(&S.mseq, memory_order_acquire); if (q & 1) continue; double a = S.mixCtx, b = S.mixClk; if (atomic_load_explicit(&S.mseq, memory_order_acquire) == q) { mc = a; mk = b; break; } }
    int64_t f = atomic_load(&S.wpos) - atomic_load(&S.rposV) - 2; if (f < 0) f = 0;
    snprintf(buf, len, "\"on\":%s,\"fill\":%lld,\"target\":%d,\"primed\":%s,\"under\":%d,\"drops\":%d,\"over\":%d,\"src\":%d,\"sctx\":%.5f,\"sclk\":%.5f",
             atomic_load(&S.active) ? "true" : "false", (long long) f, atomic_load(&S.target), S.primed ? "true" : "false", atomic_load(&S.under), atomic_load(&S.drops), atomic_load(&S.over),
             atomic_load(&S.srcRate), mc, mk);
}

static void mixBlock(float *out, int n) {   /* n frames estéreo intercalados */
    const int64_t w0 = atomic_load_explicit(&E.written, memory_order_relaxed);
    takeCmds(w0, n);
    memset(out, 0, sizeof(float) * 2 * n);
    for (int vi = 0; vi < E.nAct; vi++) {
        Voice *v = &E.act[vi];
        if (v->start >= w0 + n) continue;
        const float *L = v->s->ch[0], *R = v->s->nch > 1 ? v->s->ch[1] : L;
        int k = (int) (v->start - w0); if (k < 0) k = 0;
        for (; k < n; k++) {
            int64_t f = w0 + k;
            if (v->pos >= v->srcEnd) { if (v->loop && v->srcEnd - v->loopStart > 4) v->pos = v->loopStart + (v->pos - v->srcEnd); else { v->done = 1; break; } }
            if (f >= v->end) { v->done = 1; break; }
            float env = 1.f;
            int64_t toEnd = v->end - f; if (toEnd < v->fadeEnd) env = (float) toEnd / (float) v->fadeEnd;
            if (v->attack > 0) { int64_t a0 = f - v->start; if (a0 < v->attack) env *= (float) a0 / (float) v->attack; }
            if (f >= v->stopAt) { int64_t d = f - v->stopAt; if (d >= v->fadeStop) { v->done = 1; break; } env *= 1.f - (float) d / (float) v->fadeStop; }
            int i0 = (int) v->pos; float fr = (float) (v->pos - i0);
            float a = L[i0] + (L[i0 + 1] - L[i0]) * fr, b = R == L ? a : R[i0] + (R[i0 + 1] - R[i0]) * fr;
            if (v->flt) {
                float *z = v->z, y = v->b0 * a + v->b1 * z[0] + v->b2 * z[1] - v->a1 * z[2] - v->a2 * z[3]; z[1] = z[0]; z[0] = a; z[3] = z[2]; z[2] = y; a = y;
                if (R == L) b = a; else { float q = v->b0 * b + v->b1 * z[4] + v->b2 * z[5] - v->a1 * z[6] - v->a2 * z[7]; z[5] = z[4]; z[4] = b; z[7] = z[6]; z[6] = q; b = q; }
            }
            float g = v->gain * env;
            out[2 * k] += a * g * v->gl; out[2 * k + 1] += b * g * v->gr;
            v->pos += v->step;
        }
    }
    compact();
    for (int p = 0; p < E.nPend;) {   /* muestras soltadas: se liberan cuando ya no suenan */
        int used = 0; for (int i = 0; i < E.nAct; i++) if (E.act[i].s == E.pend[p]) { used = 1; break; }
        if (!used) { gpush(E.pend[p]); E.pend[p] = E.pend[--E.nPend]; } else p++;
    }
    for (int i = 0; i < 2 * n; i++) out[i] = clipf(out[i]);
    sMix(out, n, w0);   /* 27.01.10: el puente, ya masterizado: después del limitador de los pads */
    atomic_store_explicit(&E.voices, E.nAct, memory_order_relaxed);
    atomic_store_explicit(&E.written, w0 + n, memory_order_release);
    atomic_store_explicit(&E.lastNanos, nowNanos(), memory_order_release);
}

/* ---- AAudio ---- */
static void startStream(void);
static aaudio_data_callback_result_t cb(AAudioStream *st, void *user, void *data, int32_t n) {
    (void) user;
    atomic_fetch_add(&E.cbs, 1);
    if (atomic_load(&E.paused)) { memset(data, 0, (size_t) n * 2 * (E.isFloat ? 4 : 2)); return AAUDIO_CALLBACK_RESULT_CONTINUE; }
    int done = 0;
    while (done < n) {
        int k = n - done; if (k > E.mixCap) k = E.mixCap;
        mixBlock(E.mix, k);
        if (E.isFloat) memcpy((float *) data + 2 * done, E.mix, sizeof(float) * 2 * k);
        else { int16_t *o = (int16_t *) data + 2 * done; for (int i = 0; i < 2 * k; i++) o[i] = (int16_t) lrintf(E.mix[i] * 32767.f); }
        done += k;
    }
    int x = AAudioStream_getXRunCount(st);   /* cortes: una ráfaga más de margen (LatencyTuner de Oboe) */
    if (x > atomic_load(&E.xruns)) {
        atomic_store(&E.xruns, x);
        int sz = AAudioStream_getBufferSizeInFrames(st);
        if (sz + E.burst <= E.cap) { int r = AAudioStream_setBufferSizeInFrames(st, sz + E.burst); if (r > 0) E.bufSize = r; }
    }
    return AAUDIO_CALLBACK_RESULT_CONTINUE;
}
static void *reopen(void *a) {
    (void) a;
    usleep(200000);
    pthread_mutex_lock(&LK);
    if (E.st) { AAudioStream_close(E.st); E.st = NULL; }
    startStream();
    atomic_store(&E.reopening, 0);
    pthread_mutex_unlock(&LK);
    return NULL;
}
static void errcb(AAudioStream *st, void *user, aaudio_result_t err) {   /* p. ej. se conectan auriculares: abrir otra vez en otro hilo */
    (void) st; (void) user;
    LOGW("SHPads AAudio error %d", (int) err);
    if (err == AAUDIO_ERROR_DISCONNECTED && !atomic_exchange(&E.reopening, 1)) { pthread_t t; if (pthread_create(&t, NULL, reopen, NULL) == 0) pthread_detach(t); else atomic_store(&E.dead, 1); }
    else if (err != AAUDIO_ERROR_DISCONNECTED) atomic_store(&E.dead, 1);
}
static void startStream(void) {
    AAudioStreamBuilder *b = NULL;
    if (AAudio_createStreamBuilder(&b) != AAUDIO_OK) { atomic_store(&E.dead, 1); return; }
    AAudioStreamBuilder_setDirection(b, AAUDIO_DIRECTION_OUTPUT);
    AAudioStreamBuilder_setPerformanceMode(b, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setSharingMode(b, E.wantExclusive ? AAUDIO_SHARING_MODE_EXCLUSIVE : AAUDIO_SHARING_MODE_SHARED);
    AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_FLOAT);
    AAudioStreamBuilder_setChannelCount(b, 2);
    if (E.rate > 0) AAudioStreamBuilder_setSampleRate(b, E.rate);
    AAudioStreamBuilder_setUsage(b, AAUDIO_USAGE_GAME);
    AAudioStreamBuilder_setContentType(b, AAUDIO_CONTENT_TYPE_MUSIC);
    AAudioStreamBuilder_setDataCallback(b, cb, NULL);
    AAudioStreamBuilder_setErrorCallback(b, errcb, NULL);
    AAudioStream *st = NULL;
    aaudio_result_t r = AAudioStreamBuilder_openStream(b, &st);
    AAudioStreamBuilder_delete(b);
    if (r != AAUDIO_OK || !st) { LOGW("SHPads AAudio open %d", (int) r); atomic_store(&E.dead, 1); return; }
    int rate = AAudioStream_getSampleRate(st);
    if (E.rate > 0 && rate != E.rate) { AAudioStream_close(st); atomic_store(&E.dead, 1); return; }   /* el reloj no puede cambiar de frecuencia */
    E.rate = rate;
    E.exclusive = AAudioStream_getSharingMode(st) == AAUDIO_SHARING_MODE_EXCLUSIVE;
    E.lowLat = AAudioStream_getPerformanceMode(st) == AAUDIO_PERFORMANCE_MODE_LOW_LATENCY;
    E.isFloat = AAudioStream_getFormat(st) == AAUDIO_FORMAT_PCM_FLOAT;
    E.burst = AAudioStream_getFramesPerBurst(st); if (E.burst <= 0) E.burst = 192;
    E.cap = AAudioStream_getBufferCapacityInFrames(st);
    int want = E.burst * 2; if (want > E.cap) want = E.cap;
    int got = AAudioStream_setBufferSizeInFrames(st, want); E.bufSize = got > 0 ? got : AAudioStream_getBufferSizeInFrames(st);
    int need = E.cap > 4096 ? E.cap : 4096;
    if (E.mixCap < need) { float *m = (float *) realloc(E.mix, sizeof(float) * 2 * need); if (!m) { AAudioStream_close(st); atomic_store(&E.dead, 1); return; } E.mix = m; E.mixCap = need; }
    atomic_store(&E.xruns, AAudioStream_getXRunCount(st));
    E.st = st; E.latency = 0;
    if (AAudioStream_requestStart(st) != AAUDIO_OK) { AAudioStream_close(st); E.st = NULL; atomic_store(&E.dead, 1); return; }
    atomic_store(&E.dead, 0);
}

/* ---- API para Java (todas desde el hilo de JavaScript, salvo info/clock que también valen) ---- */
#define JF(name) Java_com_sampledhead_shell_PadEngine_##name

JNIEXPORT jboolean JNICALL JF(nOpen)(JNIEnv *env, jclass c, jint rate, jboolean exclusive) {
    (void) env; (void) c;
    pthread_mutex_lock(&LK);
    if (E.st) { pthread_mutex_unlock(&LK); return JNI_TRUE; }
    E.rate = rate > 0 ? rate : 0; E.wantExclusive = exclusive ? 1 : 0; if (!E.nextId) E.nextId = 1;
    atomic_store(&E.paused, 0);
    startStream();
    jboolean ok = E.st != NULL;
    pthread_mutex_unlock(&LK);
    return ok;
}
JNIEXPORT void JNICALL JF(nClose)(JNIEnv *env, jclass c) {
    (void) env; (void) c;
    pthread_mutex_lock(&LK);
    if (E.st) { AAudioStream_requestStop(E.st); AAudioStream_close(E.st); E.st = NULL; }
    /* sin audio ya no hay hilo que mezcle: se vacía todo aquí */
    Cmd cm; while (qpop(&cm)) {}
    E.nAct = 0; for (int i = 0; i < E.nPend; i++) gpush(E.pend[i]); E.nPend = 0;
    for (int i = 0; i < SLOTS; i++) if (E.slots[i]) { gpush(E.slots[i]); E.slots[i] = NULL; gfree(); }   /* 27.01.10: otra app puede abrirlo después */
    atomic_store(&S.active, 0);
    pthread_mutex_unlock(&LK);
    gfree();
}
JNIEXPORT void JNICALL JF(nPause)(JNIEnv *env, jclass c, jboolean p) {
    (void) env; (void) c;
    if (p) { Cmd cm = { .type = C_ALL }; pthread_mutex_lock(&LK); qpush(&cm); atomic_store(&E.paused, 1); if (E.st) AAudioStream_requestPause(E.st); pthread_mutex_unlock(&LK); }
    else { pthread_mutex_lock(&LK); atomic_store(&E.paused, 0); if (E.st) AAudioStream_requestStart(E.st); pthread_mutex_unlock(&LK); }
}
static int loadSample(int slot, const float *a, const float *b, int n, float rate) {
    gfree();
    if (slot < 0 || slot >= SLOTS || !a || n < 2) return 0;
    Sample *s = (Sample *) calloc(1, sizeof(Sample)); if (!s) return 0;
    s->nch = b ? 2 : 1; s->frames = n; s->rate = rate > 0 ? rate : 48000.f;
    for (int k = 0; k < s->nch; k++) {
        s->ch[k] = (float *) malloc(sizeof(float) * (size_t) n);
        if (!s->ch[k]) { free(s->ch[0]); free(s); return 0; }
        memcpy(s->ch[k], k ? b : a, sizeof(float) * (size_t) n);
    }
    pthread_mutex_lock(&LK);
    Sample *old = E.slots[slot]; E.slots[slot] = s;
    if (old) { Cmd cm = { .type = C_RELEASE, .s = old }; if (!E.st || !qpush(&cm)) gpush(old); }
    pthread_mutex_unlock(&LK);
    return 1;
}
#ifndef SH_HOST_TEST
JNIEXPORT jboolean JNICALL JF(nLoad)(JNIEnv *env, jclass c, jint slot, jfloatArray a, jfloatArray b, jfloat rate) {
    (void) c;
    if (!a) return JNI_FALSE;
    int n = (*env)->GetArrayLength(env, a); if (n < 2) return JNI_FALSE;
    float *A = (*env)->GetFloatArrayElements(env, a, NULL), *B = b ? (*env)->GetFloatArrayElements(env, b, NULL) : NULL;
    int ok = A ? loadSample(slot, A, B, n, rate) : 0;
    if (A) (*env)->ReleaseFloatArrayElements(env, a, A, JNI_ABORT);
    if (B) (*env)->ReleaseFloatArrayElements(env, b, B, JNI_ABORT);
    return ok ? JNI_TRUE : JNI_FALSE;
}
#endif
JNIEXPORT jboolean JNICALL JF(nHas)(JNIEnv *env, jclass c, jint slot) { (void) env; (void) c; return slot >= 0 && slot < SLOTS && E.slots[slot] ? JNI_TRUE : JNI_FALSE; }
JNIEXPORT void JNICALL JF(nDrop)(JNIEnv *env, jclass c, jint slot) {
    (void) env; (void) c;
    gfree();
    if (slot < 0 || slot >= SLOTS) return;
    pthread_mutex_lock(&LK);
    Sample *old = E.slots[slot]; E.slots[slot] = NULL;
    if (old) { Cmd cm = { .type = C_RELEASE, .s = old }; if (!E.st || !qpush(&cm)) gpush(old); }
    pthread_mutex_unlock(&LK);
    if (!E.st) gfree();
}
static int playImpl(int slot, double when, double gain, double rateMul, double startSec, double lenSec, int grp, double gl, double gr, int loop, double attackSec, double cutHz, double qDb) {
    if (slot < 0 || slot >= SLOTS || !(gain > 0) || !(rateMul > 0)) return 0;
    pthread_mutex_lock(&LK);
    Sample *s = E.slots[slot];
    if (!s || !E.st || atomic_load(&E.paused) || s->frames < 2) { pthread_mutex_unlock(&LK); return 0; }
    Cmd cm; memset(&cm, 0, sizeof cm); cm.type = C_PLAY;
    Voice *v = &cm.v;
    v->id = E.nextId++; if (E.nextId >= (1 << 24)) E.nextId = 1;   /* 27.01.10: 24 bits (PadEngine marca la salida arriba) */
    v->s = s; v->grp = grp; v->gain = (float) gain; v->gl = (float) gl; v->gr = (float) gr; v->loop = loop ? 1 : 0;
    v->attack = attackSec > 0 ? (int) lround(attackSec * E.rate) : 0;
    v->step = rateMul * s->rate / E.rate;
    double p = startSec * s->rate; if (p < 0) p = 0; if (p > s->frames - 2) p = s->frames - 2; v->pos = p; v->loopStart = p;
    v->srcEnd = s->frames - 1;
    v->start = when > 0 ? llround(when * E.rate) : -1;
    int64_t len = llround(lenSec * E.rate); if (len < 1) len = 1; v->end = len;
    v->fadeEnd = (int) (len / 2 < E.rate * 12 / 1000 ? len / 2 : E.rate * 12 / 1000);
    v->fadeStop = E.rate * 25 / 1000; v->stopAt = INT64_MAX;
    if (cutHz > 0) {   /* paso bajo de Web Audio: alpha = sin(w0) / (2·10^(Q/20)) */
        double f = cutHz < E.rate * .45 ? cutHz : E.rate * .45, w0 = 2 * M_PI * f / E.rate, cs = cos(w0), al = sin(w0) / (2 * pow(10, qDb / 20)), a0 = 1 + al;
        v->b0 = (float) ((1 - cs) / 2 / a0); v->b1 = (float) ((1 - cs) / a0); v->b2 = v->b0; v->a1 = (float) (-2 * cs / a0); v->a2 = (float) ((1 - al) / a0); v->flt = 1;
    }
    int id = qpush(&cm) ? v->id : 0;
    pthread_mutex_unlock(&LK);
    return id;
}
JNIEXPORT jint JNICALL JF(nPlay)(JNIEnv *env, jclass c, jint slot, jdouble when, jdouble gain, jdouble rateMul, jdouble startSec, jdouble lenSec, jint grp, jdouble gl, jdouble gr, jboolean loop, jdouble attackSec) {
    (void) env; (void) c; return playImpl(slot, when, gain, rateMul, startSec, lenSec, grp, gl, gr, loop ? 1 : 0, attackSec, 0, 0);
}
JNIEXPORT jint JNICALL JF(nPlay3)(JNIEnv *env, jclass c, jint slot, jdouble when, jdouble gain, jdouble rateMul, jdouble startSec, jdouble lenSec, jint grp, jdouble gl, jdouble gr, jboolean loop, jdouble attackSec, jdouble cutHz, jdouble qDb) {
    (void) env; (void) c; return playImpl(slot, when, gain, rateMul, startSec, lenSec, grp, gl, gr, loop ? 1 : 0, attackSec, cutHz, qDb);
}
JNIEXPORT void JNICALL JF(nStop)(JNIEnv *env, jclass c, jint id, jdouble when) {
    (void) env; (void) c;
    if (id <= 0) return;
    Cmd cm = { .type = C_STOP, .id = id, .at = when > 0 ? llround(when * E.rate) : -1 };
    pthread_mutex_lock(&LK); qpush(&cm); pthread_mutex_unlock(&LK);
}
JNIEXPORT void JNICALL JF(nStopAll)(JNIEnv *env, jclass c) {
    (void) env; (void) c;
    Cmd cm = { .type = C_ALL }; pthread_mutex_lock(&LK); qpush(&cm); pthread_mutex_unlock(&LK);
}
static double clockNow(void) {
    int64_t w = atomic_load_explicit(&E.written, memory_order_acquire), t = atomic_load_explicit(&E.lastNanos, memory_order_acquire);
    if (E.rate <= 0) return 0;
    double extra = t == 0 ? 0 : (double) (nowNanos() - t) / 1e9, lim = (double) (E.burst > 0 ? E.burst : 256) / E.rate;
    if (extra < 0) extra = 0;
    if (extra > lim) extra = lim;
    return (double) w / E.rate + extra;
}
JNIEXPORT jdouble JNICALL JF(nClock)(JNIEnv *env, jclass c) { (void) env; (void) c; return clockNow(); }
static void infoStr(char *buf, size_t len) {
    pthread_mutex_lock(&LK);
    if (E.st) {   /* retraso: lo escrito menos lo que ya suena (marca de tiempo del hardware) */
        int64_t fp = 0, tn = 0;
        if (AAudioStream_getTimestamp(E.st, CLOCK_MONOTONIC, &fp, &tn) == AAUDIO_OK && tn > 0) {
            double played = fp + (double) (nowNanos() - tn) * E.rate / 1e9;
            double l = ((double) atomic_load(&E.written) - played) / E.rate;
            if (l > 0 && l < .5) E.latency = E.latency == 0 ? l : E.latency * .7 + l * .3;
        }
        E.bufSize = AAudioStream_getBufferSizeInFrames(E.st);
    }
    snprintf(buf, len, "\"aaudio\":true,\"exclusive\":%s,\"lowLatency\":%s,\"float\":%s,\"rate\":%d,\"burst\":%d,\"buffer\":%d,\"capacity\":%d,\"under\":%d,\"lat\":%.4f,\"voices\":%d,\"dead\":%s,\"callbacks\":%d",
             E.exclusive ? "true" : "false", E.lowLat ? "true" : "false", E.isFloat ? "true" : "false", E.st ? E.rate : 0, E.burst, E.bufSize, E.cap,
             atomic_load(&E.xruns), E.latency, atomic_load(&E.voices), (atomic_load(&E.dead) && !atomic_load(&E.reopening)) ? "true" : "false", atomic_load(&E.cbs));
    pthread_mutex_unlock(&LK);
}
#ifndef SH_HOST_TEST
JNIEXPORT jstring JNICALL JF(nInfo)(JNIEnv *env, jclass c) {
    (void) c; char buf[400]; infoStr(buf, sizeof buf);
    return (*env)->NewStringUTF(env, buf);
}
#endif

/* 27.01.10: el puente (ver sMix) */
JNIEXPORT jboolean JNICALL JF(nSOpen)(JNIEnv *env, jclass c, jint srcRate, jint target) { (void) env; (void) c; return sOpen(srcRate, target) ? JNI_TRUE : JNI_FALSE; }
JNIEXPORT void JNICALL JF(nSClose)(JNIEnv *env, jclass c) { (void) env; (void) c; atomic_store(&S.active, 0); }
JNIEXPORT void JNICALL JF(nSGain)(JNIEnv *env, jclass c, jdouble g) { (void) env; (void) c; double v = g < 0 ? 0 : g > 1 ? 1 : g; atomic_store(&S.gainU, (int) lround(v * 1e6)); }
#ifndef SH_HOST_TEST
JNIEXPORT jint JNICALL JF(nSFeed)(JNIEnv *env, jclass c, jfloatArray x, jint frames, jdouble ctxT) {
    (void) c;
    if (!x || frames <= 0) return sFeed(NULL, 0, -1);
    jsize n = (*env)->GetArrayLength(env, x); if (frames * 2 > n) frames = n / 2;
    float *p = (float *) (*env)->GetPrimitiveArrayCritical(env, x, NULL); if (!p) return -2;
    int r = sFeed(p, frames, ctxT);
    (*env)->ReleasePrimitiveArrayCritical(env, x, p, JNI_ABORT);
    return r;
}
JNIEXPORT jstring JNICALL JF(nSInfo)(JNIEnv *env, jclass c) { (void) c; char buf[300]; sInfo(buf, sizeof buf); return (*env)->NewStringUTF(env, buf); }
#endif

#ifdef SH_HOST_TEST
/* ganchos para la prueba en el ordenador */
void sh_test_render(int n) { float *o = (float *) malloc(sizeof(float) * 2 * n); cb(E.st, NULL, o, n); free(o); }
float *sh_test_render_keep(int n) { float *o = (float *) malloc(sizeof(float) * 2 * n); cb(E.st, NULL, o, n); return o; }
const char *sh_test_info(char *buf, int len) { infoStr(buf, (size_t) len); return buf; }
Eng *sh_test_eng(void) { return &E; }
int sh_test_load(int slot, const float *a, const float *b, int n, float rate) { return loadSample(slot, a, b, n, rate); }
double sh_test_clock(void) { return clockNow(); }
int sh_test_sopen(int src, int target) { return sOpen(src, target); }
int sh_test_sfeed(const float *x, int frames, double ctxT) { return sFeed(x, frames, ctxT); }
void sh_test_sgain(double g) { atomic_store(&S.gainU, (int) lround(g * 1e6)); }
const char *sh_test_sinfo(char *buf, int len) { sInfo(buf, (size_t) len); return buf; }
#endif
