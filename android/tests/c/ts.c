#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include "../../template/app/src/main/cpp/sh_pads.c"
int FAKE_EXCL = 1, FAKE_BURST = 96, FAKE_RATE = 48000; AAudioStream FAKE_ST; int64_t FAKE_NOW_FP;
static int fails = 0; static void ok(const char *n, int c) { printf("%s %s\n", c ? "✔" : "✘", n); if (!c) fails++; }
/* la web: seno de 441 Hz a 48 kHz, trozos de 1024 con la hora del AudioContext */
static double ph = 0; static long srcFrames = 0;
static void feed(int n) { float *x = malloc(sizeof(float) * 2 * n); for (int i = 0; i < n; i++) { float v = .5f * (float) sin(ph); ph += 2 * M_PI * 441 / 48000; x[2*i] = v; x[2*i+1] = -v; }
  sh_test_sfeed(x, n, srcFrames / 48000.0); srcFrames += n; free(x); }
int main(void) {
  ok("abre", JF(nOpen)(NULL, NULL, 48000, 1));
  ok("puente abierto (target 4800 = 100 ms)", sh_test_sopen(48000, 4800));
  /* 1) espera al margen: silencio hasta tener 4800 */
  feed(1024); feed(1024); float *o = sh_test_render_keep(96); ok("espera al margen (silencio)", o[0] == 0 && o[190] == 0); free(o);
  feed(1024); feed(1024); feed(1024);   /* 5120 ≥ 4800 */
  /* 2) continuidad con llegada a golpes: 96 frames por bloque, la web manda 1024 cada ~10,7 bloques con retrasos de ±3 bloques */
  int blocks = 0, jumps = 0, zeros = 0; float prev = 0; int started = 0; double nextFeed = 0; srand(1);
  float *all = malloc(sizeof(float) * 2 * 96 * 20000); long nout = 0;
  for (int b = 0; b < 15000; b++) {   /* 30 s */
    double t = b * 96.0;   /* frames de salida */
    while (nextFeed <= t) { feed(1024); static long kk = 0; kk++; nextFeed = kk * 1024.0 + ((rand() % 7) - 3) * 96; }   /* a golpes: ±3 bloques alrededor de su hora */
    o = sh_test_render_keep(96); memcpy(all + 2 * nout, o, sizeof(float) * 2 * 96); nout += 96; free(o); blocks++;
  }
  for (long i = 1; i < nout; i++) { float v = all[2*i]; if (v != 0) started = 1; if (started) { if (fabsf(v - prev) > .04f) jumps++; if (v == 0 && prev == 0) zeros++; } prev = v; }
  char inf[400]; sh_test_sinfo(inf, sizeof inf); printf("   %s\n", inf);
  ok("30 s con llegada a golpes: sin saltos ni huecos", jumps == 0 && zeros < 4 && atomic_load(&S.under) == 0);
  /* 3) la web se para 300 ms (más que el margen): se apaga sin chasquido, el margen crece y vuelve */
  int u0 = atomic_load(&S.under), tg0 = atomic_load(&S.target);
  long n0 = nout; for (int b = 0; b < 160; b++) { o = sh_test_render_keep(96); memcpy(all + 2 * nout, o, sizeof(float) * 2 * 96); nout += 96; free(o); }   /* 320 ms sin datos */
  int bigjump = 0; prev = all[2 * (n0 - 1)]; for (long i = n0; i < nout; i++) { float v = all[2*i]; if (fabsf(v - prev) > .05f) bigjump++; prev = v; }
  ok("sin datos: se apaga con fundido (sin chasquido)", bigjump == 0 && atomic_load(&S.under) == u0 + 1);
  ok("el margen crece 20 ms", atomic_load(&S.target) == tg0 + 960);
  /* llega todo de golpe (los 300 ms atascados) y sigue normal */
  for (int k = 0; k < 15; k++) feed(1024);
  int d0 = atomic_load(&S.drops); nextFeed = blocks * 96.0;
  for (int b = 0; b < 3000; b++) { double t = (blocks + b) * 96.0; while (nextFeed <= t) { feed(1024); nextFeed += 1024; } free(sh_test_render_keep(96)); }
  sh_test_sinfo(inf, sizeof inf); printf("   %s\n", inf);
  int fill = (int) (atomic_load(&S.wpos) - (long long) S.rpos);
  ok("tras el atasco vuelve cerca del margen (salta o acelera)", fill < atomic_load(&S.target) + 1500 && (atomic_load(&S.drops) > d0 || fill < atomic_load(&S.target) + 1500));
  /* 4) sello de hora: la hora de la web que se mezcla avanza con el reloj */
  double c1 = S.mixCtx, k1 = S.mixClk; for (int b = 0; b < 500; b++) { if (b % 10 == 0) feed(960); free(sh_test_render_keep(96)); } double c2 = S.mixCtx, k2 = S.mixClk;
  ok("la hora mezclada avanza a la par del reloj (±1 %)", fabs((c2 - c1) / (k2 - k1) - 1) < .01);
  /* 5) volumen 0 con deslizamiento */
  sh_test_sgain(0); for (int b = 0; b < 100; b++) { if (b % 10 == 0) feed(960); free(sh_test_render_keep(96)); } o = sh_test_render_keep(96); float mx = 0; for (int i = 0; i < 192; i++) if (fabsf(o[i]) > mx) mx = fabsf(o[i]); free(o);
  ok("volumen 0: calla", mx < 1e-3);
  /* 6) 44,1 kHz → 48 kHz: 1 s de la web dura 1 s */
  sh_test_sgain(1); sh_test_sopen(44100, 4410); srcFrames = 0; long w0 = atomic_load(&S.wpos);
  for (int k = 0; k < 8; k++) { float *x = calloc(2 * 1024, sizeof(float)); sh_test_sfeed(x, 1024, -1); free(x); }
  free(sh_test_render_keep(96)); double r0 = S.rpos; int outF = 0; for (int b = 0; b < 200; b++) { if (b % 12 == 0) { float *x = calloc(2 * 1024, sizeof(float)); sh_test_sfeed(x, 1024, -1); free(x); } free(sh_test_render_keep(96)); outF += 96; }
  double used = S.rpos - r0; printf("   usados %.0f de %d (%.4f)\n", used, outF, used/outF/(44100.0/48000)); ok("44,1 kHz: se lee a 44100/48000 por frame (±0,5 %)", fabs(used / outF / (44100.0 / 48000) - 1) < .005); (void) w0;
  /* 7) cerrar el motor suelta las muestras y el puente */
  float *d = malloc(sizeof(float) * 4800); for (int i = 0; i < 4800; i++) d[i] = .3f; sh_test_load(5, d, NULL, 4800, 48000);
  JF(nClose)(NULL, NULL); ok("cerrar suelta muestras y puente", E.slots[5] == NULL && !atomic_load(&S.active) && sh_test_sfeed(d, 10, -1) == -2);
  ok("se puede volver a abrir (otra app)", JF(nOpen)(NULL, NULL, 48000, 1) && E.st);
  JF(nClose)(NULL, NULL); free(d); free(all);
  printf(fails ? "FALLOS %d\n" : "FALLOS 0\n", fails); return fails != 0;
}
