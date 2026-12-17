// Prueba del bajo real de BassHead: carga basshead-bajos.bin, afinación de cada instrumento en todo el registro de los pads,
// nivel frente a los sintetizados, sin NaN ni picos, y demos (WAV) de los presets nuevos.
//   g++ -O2 -std=c++17 test_bajos.cpp -o /tmp/test_bajos && /tmp/test_bajos basshead-bajos.bin [carpeta_demos]
#include "../basshead.h"
#include <cstdio>
#include <vector>
#include <string>
#include <cmath>
using namespace bh;

static std::vector<uint8_t> readAll(const char* p) { std::vector<uint8_t> v; FILE* f = fopen(p, "rb"); if (!f) return v; fseek(f, 0, SEEK_END); v.resize(ftell(f)); fseek(f, 0, SEEK_SET); if (fread(v.data(), 1, v.size(), f) != v.size()) v.clear(); fclose(f); return v; }
static void wav(const std::string& p, const std::vector<float>& x, int sr) {
  FILE* f = fopen(p.c_str(), "wb"); uint32_t n = x.size() * 2, t;
  fwrite("RIFF", 1, 4, f); t = 36 + n; fwrite(&t, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f); t = 16; fwrite(&t, 4, 1, f);
  uint16_t a = 1, c = 1, ba = 2, bits = 16; fwrite(&a, 2, 1, f); fwrite(&c, 2, 1, f); t = sr; fwrite(&t, 4, 1, f); t = sr * 2; fwrite(&t, 4, 1, f);
  fwrite(&ba, 2, 1, f); fwrite(&bits, 2, 1, f); fwrite("data", 1, 4, f); fwrite(&n, 4, 1, f);
  for (float v : x) { int16_t s = (int16_t)lrintf(fmaxf(-1.f, fminf(1.f, v)) * 32767.f); fwrite(&s, 2, 1, f); }
  fclose(f);
}
// YIN sencillo: f0 en Hz (0 si no hay)
static float yin(const float* x, int n, float sr, float fmin, float fmax) {
  int tmin = (int)(sr / fmax), tmax = (int)(sr / fmin), W = n - tmax; if (W < 256) return 0;
  std::vector<double> d(tmax + 2, 0);
  for (int t = 1; t <= tmax + 1; t++) { double s = 0; for (int i = 0; i < W; i++) { double q = x[i] - x[i + t]; s += q * q; } d[t] = s; }
  double run = 0; std::vector<double> c(tmax + 2, 1);
  for (int t = 1; t <= tmax + 1; t++) { run += d[t]; c[t] = run > 0 ? d[t] * t / run : 1; }
  int best = -1; for (int t = tmin; t <= tmax; t++) if (c[t] < 0.15 && c[t] <= c[t - 1] && c[t] <= c[t + 1]) { best = t; break; }
  if (best < 0) { double m = 1e9; for (int t = tmin; t <= tmax; t++) if (c[t] < m) { m = c[t]; best = t; } }
  double a = c[best - 1], b = c[best], cc = c[best + 1], den = a - 2 * b + cc, off = den != 0 ? 0.5 * (a - cc) / den : 0;
  return (float)(sr / (best + off));
}

int main(int argc, char** argv) {
  auto blob = readAll(argc > 1 ? argv[1] : "basshead-bajos.bin");
  int ni = loadBajos(blob.data(), (uint32_t)blob.size());
  printf("instrumentos cargados: %d (sr %.0f)\n", ni, realBass().sr);
  if (ni != 10) { printf("FALLO: esperaba 10\n"); return 1; }
  const float SR = 48000; int fallos = 0;
  // 1) afinación: cada instrumento real, notas 24–64, sin efectos que cambien el tono
  for (int m = FIRST_REAL; m < NMODELS; m++) {
    float worst = 0; int wn = 0;
    for (int note = 24; note <= ((m == APAGADO || m == PUA_CORTA || m == SLAP || m == SUB_APAGADO) ? 55 : 64); note++) {
      Engine E; E.setSampleRate(SR); Bank& B = E.bank[0];
      B.p[P_MODEL] = (float)m; B.p[P_MODE] = 0; B.p[P_TONE] = 0.9f; B.p[P_DECAY] = 1; B.p[P_CHAR] = 0.3f; B.p[P_DRIVE] = 0; B.p[P_COMP] = 0;
      B.p[P_WAH] = 0; B.p[P_GLIDE] = 0; B.p[P_SUB] = 1; B.p[P_ROOT] = 0; B.p[P_OCT] = 0;
      E.playNote(0, note, 0.9f, 1);
      std::vector<float> y(24000); E.process(y.data(), (int)y.size());
      bool shortNote = (m == APAGADO || m == PUA_CORTA || m == SLAP);
      int st = shortNote ? 960 : 2400, len = shortNote ? 4000 : 12000;
      float f = yin(y.data() + st, len, SR, mtof(note) * 0.7f, mtof(note) * 1.4f);
      float cents = f > 0 ? 1200.f * log2f(f / mtof(note)) : 9999;
      if (fabsf(cents) > fabsf(worst)) { worst = cents; wn = note; }
    }
    // muestras de pocas décimas de segundo: el YIN de ventana corta tiene error propio; el slap empieza alto y baja (±20)
    bool ok = fabsf(worst) < (m == SLAP ? 20.f : 15.f);
    if (!ok) fallos++;
    printf("  %-14s peor afinación %+6.1f cents (nota %d) %s\n", MODEL_NAMES[m], worst, wn, ok ? "ok" : "MAL");
  }
  // 2) nivel (RMS de una línea) de cada preset, sin NaN, pico
  const int pat[16] = {0, 0, 2, 0, 3, 0, 4, 2, 0, 0, 5, 4, 2, 0, 1, 0};
  float bpm = 92, step = 60.f / bpm / 4.f; int frames = (int)(SR * (16 * step + 1.2f));
  std::string dir = argc > 2 ? argv[2] : "";
  for (int k = 0; k < NPRESETS; k++) {
    Engine E; E.setSampleRate(SR); E.setTransport(bpm, 0, true); E.bank[0].preset(k);
    E.bank[0].p[P_SCALE] = 0; E.bank[0].p[P_ROOT] = 9; E.bank[0].p[P_OCT] = 1;   // La menor pentatónica, octava 1
    std::vector<float> y(frames); int pos = 0; double sq = 0; float pk = 0; bool nan = false;
    for (int i = 0; i < 16; i++) {
      int at = (int)(i * step * SR); if (at > pos) { E.process(y.data() + pos, at - pos); pos = at; }
      if (i % 4 == 3) continue;   // silencios
      E.padOn(0, pat[i] + (i == 14 ? 5 : 0), (i % 4 == 0) ? 1.f : 0.7f);
      int off = (int)((i * step + step * 0.8f) * SR); E.process(y.data() + pos, off - pos); pos = off; E.padOff();
    }
    E.process(y.data() + pos, frames - pos);
    for (float v : y) { if (!std::isfinite(v)) nan = true; sq += v * v; pk = fmaxf(pk, fabsf(v)); }
    float rms = 10 * log10f((float)(sq / y.size()) + 1e-12f);
    bool ok = !nan && pk < 1.5f && rms > -40;
    if (!ok) fallos++;
    printf("  %2d %-20s %-13s RMS %6.1f dB  pico %.2f %s\n", k, PRESETS[k].name, MODEL_NAMES[(int)PRESETS[k].v[0]], rms, pk, ok ? "" : "MAL");
    if (!dir.empty() && k >= 12) { std::string n = PRESETS[k].name; for (auto& c : n) if (c == ' ') c = '_'; char fn[300]; snprintf(fn, sizeof fn, "%s/BassHead_%02d_%s.wav", dir.c_str(), k, n.c_str()); wav(fn, y, (int)SR); }
  }
  printf(fallos ? "FALLOS: %d\n" : "TODO BIEN\n", fallos);
  return fallos ? 1 : 0;
}
