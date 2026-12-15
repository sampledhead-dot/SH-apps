// Demos de BassHead: una línea de bajo con cada uno de los 8 bajos, sola y con una batería sencilla.
#include "../core/basshead.h"
#include <stdio.h>
#include <string.h>
#include <vector>
#include <math.h>
static void wav(const char* fn, const std::vector<float>& L, int sr) {
  FILE* f = fopen(fn, "wb"); int n = L.size(), bytes = n * 4;
  auto w32 = [&](int v) { fwrite(&v, 4, 1, f); }; auto w16 = [&](short v) { fwrite(&v, 2, 1, f); };
  fwrite("RIFF", 1, 4, f); w32(36 + bytes); fwrite("WAVEfmt ", 1, 8, f); w32(16); w16(1); w16(2); w32(sr); w32(sr * 4); w16(4); w16(16);
  fwrite("data", 1, 4, f); w32(bytes);
  for (int i = 0; i < n; i++) { float x = L[i]; if (x > 1) x = 1; if (x < -1) x = -1; short s = (short)(x * 32767); w16(s); w16(s); }
  fclose(f);
}
struct Ev { float beat; int pad; float len; float vel; };
// línea boom bap / trip hop de 4 compases (pads = grados de la escala; pad 0 = raíz)
static const Ev LINE[] = {
  {0, 0, 0.75, 1}, {1.5, 0, 0.25, .7}, {2, 2, 0.5, .9}, {2.75, 1, 0.25, .6}, {3, 3, 0.75, .85},
  {4, 0, 1.0, 1}, {5.5, 5, 0.25, .7}, {6, 4, 0.5, .9}, {7, 2, 0.5, .8},
  {8, 0, 0.75, 1}, {9.5, 0, 0.25, .7}, {10, 2, 0.5, .9}, {10.75, 1, 0.25, .6}, {11, 3, 0.5, .85}, {11.5, 4, 0.25, .7},
  {12, 5, 0.5, 1}, {12.5, 4, 0.5, .8}, {13, 3, 0.5, .8}, {13.75, 2, 0.25, .7}, {14, 1, 0.75, .9}, {15, -1, 0, 0}};
static float drums(double t, double bpm, unsigned& rs) {   // bombo, caja y charles muy sencillos
  double beat = t * bpm / 60.0; double b16 = fmod(beat * 4, 64.0); int step = (int)b16; double ph = (b16 - step) * 60.0 / bpm / 4;
  float y = 0; int s = step % 16;
  bool kick = s == 0 || s == 10 || (s == 7 && (step / 16) % 2); bool snare = s == 4 || s == 12;
  if (kick && ph < 0.4) y += sinf(2 * M_PI * (50 * ph + 60 * (1 - expf(-ph * 30)) / 30)) * expf(-ph * 9) * 0.7f;
  rs = rs * 1664525u + 1013904223u; float nz = ((rs >> 9) & 0xffff) / 32768.f - 1;
  if (snare && ph < 0.3) y += (nz * 0.5f + sinf(2 * M_PI * 190 * ph) * 0.3f) * expf(-ph * 18) * 0.5f;
  if (s % 2 == 0 && ph < 0.06) y += nz * expf(-ph * 80) * 0.12f;
  return y;
}
int main() {
  const int SR = 48000; const double BPM = 88;
  struct Pre { int model; int scale, root, oct; float tone, decay, ch, sub, drive; int sat; float comp; int wah, wrate; float wdepth, wres; int mode; float glide; const char* name; };
  Pre pr[8] = {
    {bh::UPRIGHT, 0, 4, 1, 0.4f, 0.55f, 0.5f, 0.35f, 0.15f, 1, 0.35f, 0, 3, .5f, .5f, 0, 0, "A_contrabajo"},
    {bh::FINGER, 2, 5, 1, 0.45f, 0.55f, 0.5f, 0.35f, 0.2f, 0, 0.4f, 0, 3, .5f, .5f, 1, 0, "B_electrico_dedos"},
    {bh::PICK, 0, 2, 1, 0.55f, 0.35f, 0.5f, 0.3f, 0.3f, 0, 0.45f, 0, 3, .5f, .5f, 1, 0, "C_electrico_pua_apagado"},
    {bh::MOOG, 0, 7, 1, 0.35f, 0.6f, 0.45f, 0.4f, 0.25f, 1, 0.35f, 0, 3, .5f, .5f, 1, 0.25f, "D_moog"},
    {bh::RHODES, 2, 9, 1, 0.5f, 0.6f, 0.5f, 0.35f, 0.2f, 1, 0.3f, 1, 3, .6f, .55f, 1, 0, "E_rhodes_con_wah"},
    {bh::REESE, 1, 4, 1, 0.3f, 0.7f, 0.4f, 0.3f, 0.35f, 0, 0.4f, 2, 2, .45f, .4f, 1, 0, "F_reese_wah_al_tempo"},
    {bh::FM, 0, 2, 1, 0.45f, 0.45f, 0.4f, 0.35f, 0.15f, 0, 0.35f, 0, 3, .5f, .5f, 1, 0, "G_fm"},
    {bh::LOFI, 0, 5, 1, 0.45f, 0.55f, 0.5f, 0.3f, 0.3f, 0, 0.5f, 0, 3, .5f, .5f, 1, 0, "H_lofi_sp1200"}};
  for (int k = 0; k < 8; k++) {
    bh::Engine E; E.setSampleRate(SR); auto& B = E.bank[k]; Pre& q = pr[k];
    B.p[bh::P_MODEL] = q.model; B.p[bh::P_SCALE] = q.scale; B.p[bh::P_ROOT] = q.root; B.p[bh::P_OCT] = q.oct; B.p[bh::P_TONE] = q.tone;
    B.p[bh::P_DECAY] = q.decay; B.p[bh::P_CHAR] = q.ch; B.p[bh::P_SUB] = q.sub; B.p[bh::P_DRIVE] = q.drive; B.p[bh::P_SATTYPE] = q.sat;
    B.p[bh::P_COMP] = q.comp; B.p[bh::P_WAH] = q.wah; B.p[bh::P_WAHRATE] = q.wrate; B.p[bh::P_WAHDEPTH] = q.wdepth; B.p[bh::P_WAHRES] = q.wres;
    B.p[bh::P_MODE] = q.mode; B.p[bh::P_GLIDE] = q.glide;
    double spb = 60.0 / BPM; int total = (int)(16 * 2 * spb * SR) + SR;
    std::vector<float> out(total), mix(total); int nEv = sizeof(LINE) / sizeof(LINE[0]);
    std::vector<std::pair<int,int>> ev;   // (muestra, pad o -1-pad para soltar)
    for (int rep = 0; rep < 2; rep++) for (int i = 0; i < nEv; i++) { if (LINE[i].pad < 0) continue;
      double b = LINE[i].beat + rep * 16; ev.push_back({(int)(b * spb * SR), LINE[i].pad}); ev.push_back({(int)((b + LINE[i].len) * spb * SR), -1 - LINE[i].pad}); }
    std::sort(ev.begin(), ev.end());
    size_t e = 0; const int BLK = 64; float buf[BLK]; int curPad = -1;
    for (int pos = 0; pos < total; pos += BLK) {
      while (e < ev.size() && ev[e].first < pos + BLK) {
        int pd = ev[e].second;
        if (pd >= 0) { float vel = 0.85f; for (int i = 0; i < nEv; i++) if (LINE[i].pad == pd) { vel = LINE[i].vel; break; } E.noteOn(36 + 16 * k + pd, vel); curPad = pd; }
        else if (-1 - pd == curPad) E.noteOff(36 + 16 * k + curPad);
        e++;
      }
      E.setTransport(BPM, pos / (spb * SR), true);
      int n = total - pos < BLK ? total - pos : BLK; E.process(buf, n);
      for (int i = 0; i < n; i++) out[pos + i] = buf[i];
    }
    float pk = 0; for (float x : out) pk = fmaxf(pk, fabsf(x));
    unsigned rs = 7; for (int i = 0; i < total; i++) mix[i] = out[i] * 0.8f / (pk > 0 ? pk : 1) * 0.9f + drums(i / (double)SR, BPM, rs) * 0.55f;
    for (auto& x : out) x *= 0.89f / (pk > 0 ? pk : 1);
    char fn[256]; snprintf(fn, sizeof fn, "out/%s.wav", q.name); wav(fn, out, SR);
    snprintf(fn, sizeof fn, "out/%s_con_bateria.wav", q.name); wav(fn, mix, SR);
    printf("%s pico %.3f\n", q.name, pk);
  }
}
