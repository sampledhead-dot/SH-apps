#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include "../../template/app/src/main/cpp/sh_pads.c"
int FAKE_EXCL = 1, FAKE_BURST = 96, FAKE_RATE = 48000; AAudioStream FAKE_ST; int64_t FAKE_NOW_FP;
static int fails = 0; static void ok(const char *n, int c) { printf("%s %s\n", c ? "✔" : "✘", n); if (!c) fails++; }
static int nz(float *o, int n) { int k = 0; for (int i = 0; i < n; i++) if (o[2 * i] != 0) k++; return k; }
int main(void) {
  ok("abre AAudio exclusivo", JF(nOpen)(NULL, NULL, 48000, 1) && E.exclusive && E.burst == 96);
  ok("margen = 2 ráfagas", E.bufSize == 192);
  float *d = malloc(sizeof(float) * 4800); for (int i = 0; i < 4800; i++) d[i] = .5f;
  ok("carga muestra", sh_test_load(1, d, NULL, 4800, 48000));
  int id = JF(nPlay)(NULL, NULL, 1, 0, 1, 1, 0, 0.1, 0, 1, 1, 0, 0);
  float *o = sh_test_render_keep(96);
  ok("suena en el siguiente bloque", id > 0 && o[0] > .5f); free(o);
  int tot = 96; for (int k = 0; k < 60; k++) { o = sh_test_render_keep(96); tot += 0; free(o); }
  ok("la voz termina", E.nAct == 0);
  /* frame exacto */
  double now = (double) atomic_load(&E.written) / 48000; JF(nPlay)(NULL, NULL, 1, now + 40.0 / 48000, 1, 1, 0, .05, 0, 1, 1, 0, 0);
  o = sh_test_render_keep(96); int first = -1; for (int i = 0; i < 96; i++) if (o[2 * i] != 0) { first = i; break; } free(o);
  ok("empieza en el frame pedido (40)", first == 40);
  for (int k = 0; k < 40; k++) free(sh_test_render_keep(96));
  /* duración 10 ms = 480 */
  JF(nPlay)(NULL, NULL, 1, 0, 1, 1, 0, .01, 0, 1, 1, 0, 0); int c = 0; for (int k = 0; k < 8; k++) { o = sh_test_render_keep(96); c += nz(o, 96); free(o); }
  ok("dura lo pedido (480)", c >= 470 && c <= 480);
  /* bucle 0,1 s durante 0,5 s */
  JF(nPlay)(NULL, NULL, 1, 0, 1, 1, 0, .5, 0, 1, 1, 1, 0); c = 0; for (int k = 0; k < 300; k++) { o = sh_test_render_keep(96); c += nz(o, 96); free(o); }
  ok("bucle suena 24000 frames", abs(c - 24000) < 5);
  /* panorama y ataque */
  JF(nPlay)(NULL, NULL, 1, 0, 1, 1, 0, .05, 0, 0, 1, 0, .002); o = sh_test_render_keep(96);
  ok("panorama: izquierda callada", o[2 * 50] == 0 && o[2 * 50 + 1] > 0);
  ok("ataque: empieza en 0 y sube", o[1] == 0 && o[2 * 48 + 1] > 0 && o[2 * 48 + 1] < o[2 * 95 + 1]); free(o);
  for (int k = 0; k < 40; k++) free(sh_test_render_keep(96));
  /* stop con fundido 25 ms */
  float *big = malloc(sizeof(float) * 48000); for (int i = 0; i < 48000; i++) big[i] = .5f; sh_test_load(2, big, NULL, 48000, 48000);
  id = JF(nPlay)(NULL, NULL, 2, 0, 1, 1, 0, 1, 0, 1, 1, 0, 0); free(sh_test_render_keep(96)); JF(nStop)(NULL, NULL, id, 0);
  c = 0; for (int k = 0; k < 20; k++) { o = sh_test_render_keep(96); c += nz(o, 96); free(o); }
  ok("se para con fundido de 25 ms", c > 1150 && c <= 1200);
  /* mono: la programada después sigue */
  now = (double) atomic_load(&E.written) / 48000;
  JF(nPlay)(NULL, NULL, 2, now + 2000.0 / 48000, 1, 1, 0, 1, 1, 1, 1, 0, 0); JF(nPlay)(NULL, NULL, 2, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0);
  for (int k = 0; k < 60; k++) free(sh_test_render_keep(96));
  ok("bajo mono: queda una voz", E.nAct == 1);
  JF(nStopAll)(NULL, NULL); for (int k = 0; k < 20; k++) free(sh_test_render_keep(96));
  /* tope de voces */
  for (int k = 0; k < 40; k++) JF(nPlay)(NULL, NULL, 2, 0, .01, 1, 0, 1, 0, 1, 1, 0, 0);
  for (int k = 0; k < 20; k++) free(sh_test_render_keep(96));
  ok("tope de 24 voces", E.nAct <= 24);
  JF(nStopAll)(NULL, NULL); for (int k = 0; k < 20; k++) free(sh_test_render_keep(96));
  /* soltar una muestra que suena: se libera cuando acaba */
  JF(nPlay)(NULL, NULL, 2, 0, 1, 1, 0, 1, 0, 1, 1, 0, 0); free(sh_test_render_keep(96)); JF(nDrop)(NULL, NULL, 2);
  for (int k = 0; k < 30; k++) free(sh_test_render_keep(96));
  gfree();
  ok("muestra soltada y liberada sin cortar a lo bruto", !JF(nHas)(NULL, NULL, 2) && E.nAct == 0 && E.nPend == 0);
  /* corte: una ráfaga más */
  FAKE_ST.xruns = 1; free(sh_test_render_keep(96)); ok("tras un corte, margen 3 ráfagas", FAKE_ST.size == 288);
  /* reloj y retraso */
  int64_t w = atomic_load(&E.written); FAKE_ST.fp = w - 192; FAKE_ST.tn = nowNanos();
  char buf[400]; sh_test_info(buf, sizeof buf); printf("  info: {%s}\n", buf);
  ok("retraso medido ≈ 4 ms", E.latency > .003 && E.latency < .006);
  double ck = sh_test_clock(); ok("reloj = frames escritos", ck >= (double) w / 48000 && ck <= (double) w / 48000 + 96.0 / 48000 + 1e-9);
  /* sin exclusivo: compartido */
  JF(nClose)(NULL, NULL); FAKE_EXCL = 0; JF(nOpen)(NULL, NULL, 48000, 1); ok("si no dan exclusivo, compartido", !E.exclusive && E.st);
  /* rendimiento */
  sh_test_load(3, big, NULL, 48000, 48000); for (int k = 0; k < 24; k++) JF(nPlay)(NULL, NULL, 3, 0, .04, 1 + k * .01, 0, 1, 0, 1, 1, 0, 0);
  int64_t t0 = nowNanos(); for (int k = 0; k < 500; k++) free(sh_test_render_keep(96)); printf("  24 voces, 1 s de audio: %.1f ms\n", (nowNanos() - t0) / 1e6);
  printf("FALLOS: %d\n", fails); return fails;
}
