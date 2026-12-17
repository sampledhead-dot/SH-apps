// BassHead — motor de sonido común (Melodee, VST3/AU y web por WebAssembly).
// Sampled Head, 2026. Cabecera única, sin reservas de memoria en el hilo de audio.
//
// 4 bancos (A–D), uno por bajo, cada uno con 16 pads repartidos en una escala. Voz mono: un pad corta al anterior
// (fundido de 4 ms). Modo One shot (suena entero) o Gate (suena mientras se mantiene el pad).
// Cuatro bajos redondos (decisión del usuario, 15-12-2026): Moog, Rhodes, Reese y FM, con deriva analógica, ruido y
// no linealidades. Los bajos «tocados» (contrabajo, eléctrico…) quedan para una versión con muestras de bajo real.
// Cadena de cada banco: bajo → quitar sub (paso alto) → wah (envolvente o LFO al tempo) → saturación → compresor → volumen.
#pragma once
#include <stdint.h>

#ifdef BH_WASM
extern "C" {
float bh_sin(float); float bh_cos(float); float bh_exp(float); float bh_log(float); float bh_pow(float, float);
float bh_tanh(float); float bh_sqrt(float); float bh_atan2(float, float);
}
#define BHSIN bh_sin
#define BHCOS bh_cos
#define BHEXP bh_exp
#define BHLOG bh_log
#define BHPOW bh_pow
#define BHTANH bh_tanh
#define BHSQRT bh_sqrt
#define BHATAN2 bh_atan2
#else
#include <math.h>
#define BHSIN sinf
#define BHCOS cosf
#define BHEXP expf
#define BHLOG logf
#define BHPOW powf
#define BHTANH tanhf
#define BHSQRT sqrtf
#define BHATAN2 atan2f
#endif

namespace bh {

static const float PI = 3.14159265358979f;
static inline float clampf(float x, float a, float b) { return x < a ? a : (x > b ? b : x); }
static inline float lerp(float a, float b, float t) { return a + (b - a) * t; }
static inline float mtof(float m) { return 440.f * BHPOW(2.f, (m - 69.f) / 12.f); }
static inline float dbToGain(float db) { return BHPOW(10.f, db / 20.f); }

// ------------------------------------------------------------------ azar (determinista por voz)
struct Rng {
  uint32_t s = 0x1234567u;
  inline float next() { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return (float)(s & 0xffffff) / 8388608.f - 1.f; }
};

// ------------------------------------------------------------------ filtros
struct OnePole {                 // paso bajo de un polo
  float a = 0, y = 0;
  void setHz(float hz, float sr) { a = BHEXP(-2.f * PI * clampf(hz, 1.f, sr * 0.49f) / sr); }
  inline float lp(float x) { y = x + a * (y - x); return y; }
  void reset() { y = 0; }
};
struct Biquad {
  float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1 = 0, z2 = 0;
  void reset() { z1 = z2 = 0; }
  inline float run(float x) { float y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; return y; }
  void set(int type, float hz, float q, float sr, float gainDb = 0) {   // 0 paso bajo, 1 paso alto, 2 paso banda (pico 0 dB), 3 pico
    hz = clampf(hz, 5.f, sr * 0.45f);
    float w = 2.f * PI * hz / sr, c = BHCOS(w), s = BHSIN(w), al = s / (2.f * q), A = dbToGain(gainDb * 0.5f), a0;
    switch (type) {
      case 0: b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
      case 1: b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
      case 2: b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
      default: b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; break;
    }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  }
};
struct Svf {                     // filtro de estado variable (Simper), para el wah
  float ic1 = 0, ic2 = 0, g = 0, k = 1, a1 = 0, a2 = 0, a3 = 0;
  void set(float hz, float res, float sr) {
    g = BHSIN(PI * clampf(hz, 20.f, sr * 0.45f) / sr) / BHCOS(PI * clampf(hz, 20.f, sr * 0.45f) / sr);
    k = 2.f - 1.9f * clampf(res, 0.f, 1.f); a1 = 1.f / (1.f + g * (g + k)); a2 = g * a1; a3 = g * a2;
  }
  inline void run(float x, float& lp, float& bp) {
    float v3 = x - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2; lp = v2; bp = v1;
  }
  void reset() { ic1 = ic2 = 0; }
};
struct Ladder {                  // filtro de 4 polos tipo Moog (no lineal, Huovilainen simplificado)
  float s[4] = {0, 0, 0, 0}, g = 0, res = 0;
  void set(float hz, float r, float sr) { g = 1.f - BHEXP(-2.f * PI * clampf(hz, 20.f, sr * 0.42f) / sr); res = clampf(r, 0.f, 0.95f) * 4.f; }
  inline float run(float x) {
    float in = BHTANH(x - res * s[3]);
    s[0] += g * (in - BHTANH(s[0])); s[1] += g * (BHTANH(s[0]) - BHTANH(s[1]));
    s[2] += g * (BHTANH(s[1]) - BHTANH(s[2])); s[3] += g * (BHTANH(s[2]) - BHTANH(s[3]));
    return s[3] * (1.f + res * 0.25f);
  }
  void reset() { s[0] = s[1] = s[2] = s[3] = 0; }
};

// ------------------------------------------------------------------ escalas
static const int NSCALES = 10;
[[maybe_unused]] static const char* SCALE_NAMES[NSCALES] = {"Menor pentatonica", "Menor", "Dorica", "Blues", "Mayor pentatonica", "Mayor",
                                          "Mixolidia", "Menor armonica", "Frigia", "Cromatica"};
static const int SCALE_STEPS[NSCALES][12] = {
  {0, 3, 5, 7, 10, -1}, {0, 2, 3, 5, 7, 8, 10, -1}, {0, 2, 3, 5, 7, 9, 10, -1}, {0, 3, 5, 6, 7, 10, -1}, {0, 2, 4, 7, 9, -1},
  {0, 2, 4, 5, 7, 9, 11, -1}, {0, 2, 4, 5, 7, 9, 10, -1}, {0, 2, 3, 5, 7, 8, 11, -1}, {0, 1, 3, 5, 7, 8, 10, -1},
  {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}};
static inline int scaleLen(int sc) { int n = 0; while (n < 12 && SCALE_STEPS[sc][n] >= 0) n++; return n; }
static inline int padNote(int sc, int root, int octave, int pad) {   // pad 0 = pad 1 (abajo a la izquierda) = raíz
  sc = sc < 0 ? 0 : (sc >= NSCALES ? NSCALES - 1 : sc); int L = scaleLen(sc);
  return 12 * (octave + 1) + root + 12 * (pad / L) + SCALE_STEPS[sc][pad % L];
}

// 0–3 sintetizados; desde 4 (1.2.0, 17-12-2026), bajo eléctrico real grabado (muestras de OMB2, Samsara Cycle Audio; recurso
// común de Sampled Head, ficha claude/RECURSO_Bajo_real_OMB2.md). Solo se añaden al final: el estado guarda el número.
enum Model { MOOG = 0, RHODES, REESE, FM, DEDO, PUA, PUA_CORTA, PUA_BRILLO, MEDIO, APAGADO, SUBR, SUB_APAGADO, SLAP, NMODELS };
static const int FIRST_REAL = DEDO;
[[maybe_unused]] static const char* MODEL_NAMES[NMODELS] = {"Moog", "Rhodes", "Reese", "FM", "Dedo", "Pua", "Pua corta", "Pua brillante",
                                                            "Medio", "Apagado", "Sub redondo", "Sub apagado", "Slap y pop"};
static inline bool isReal(int m) { return m >= FIRST_REAL && m < NMODELS; }

// ------------------------------------------------------------------ bajo real: muestras (paquete basshead-bajos.bin)
// Lo genera core/bajos/build_bajos.py. Cada plataforma lo carga una vez (Melodee lo lleva dentro del .clap, el VST en sus
// datos binarios, la web en basshead-bajos.js) y llama a loadBajos(); los datos se usan en su sitio (no se copian).
struct RBZone { float root; int nv; const int16_t* v[4]; uint32_t len[4]; };
struct RBInst { int nz; RBZone z[6]; };
struct RealBass { int ok; float sr; RBInst inst[NMODELS]; RBInst pop; };
inline RealBass& realBass() { static RealBass rb; return rb; }    // una sola para todo el programa; sin constructor (también en WebAssembly)
static inline uint32_t rd32(const uint8_t* p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static inline float rdf(const uint8_t* p) { union { uint32_t u; float f; } c; c.u = rd32(p); return c.f; }
// devuelve el número de instrumentos cargados (0 si el paquete no es válido)
static inline int loadBajos(const uint8_t* b, uint32_t n) {
  RealBass& R = realBass(); R.ok = 0;
  if (!b || n < 12 || b[0] != 'B' || b[1] != 'H' || b[2] != 'B' || b[3] != '1') return 0;
  uint32_t sr = rd32(b + 4), ni = rd32(b + 8), p = 12; int cnt = 0;
  RBInst tmp[NMODELS + 1]; uint32_t offs[NMODELS + 1][6][4];
  for (int i = 0; i <= NMODELS; i++) tmp[i].nz = 0;
  for (uint32_t i = 0; i < ni; i++) {
    if (p + 8 > n) return 0;
    uint32_t model = rd32(b + p), nz = rd32(b + p + 4); p += 8;
    int slot = model == 100 ? NMODELS : (model < (uint32_t)NMODELS ? (int)model : -1);
    for (uint32_t z = 0; z < nz; z++) {
      if (p + 8 > n) return 0;
      float root = rdf(b + p); uint32_t nv = rd32(b + p + 4); p += 8;
      for (uint32_t k = 0; k < nv; k++) {
        if (p + 8 > n) return 0;
        uint32_t off = rd32(b + p), len = rd32(b + p + 4); p += 8;
        if (slot >= 0 && z < 6 && k < 4) { RBZone& Z = tmp[slot].z[z]; Z.root = root; Z.nv = (int)(nv < 4 ? nv : 4); Z.len[k] = len; offs[slot][z][k] = off; }
      }
    }
    if (slot >= 0) { tmp[slot].nz = (int)(nz < 6 ? nz : 6); cnt++; }
  }
  p = (p + 1) & ~1u;
  const int16_t* data = (const int16_t*)(b + p); uint32_t total = (n - p) / 2;
  for (int i = 0; i <= NMODELS; i++)
    for (int z = 0; z < tmp[i].nz; z++)
      for (int k = 0; k < tmp[i].z[z].nv; k++) {
        if (offs[i][z][k] + tmp[i].z[z].len[k] > total) return 0;
        tmp[i].z[z].v[k] = data + offs[i][z][k];
      }
  for (int i = 0; i < NMODELS; i++) R.inst[i] = tmp[i];
  R.pop = tmp[NMODELS]; R.sr = (float)sr; R.ok = cnt > 0 ? 1 : 0;
  return cnt;
}

// ------------------------------------------------------------------ parámetros
static const int NBANKS = 4;

// Parámetros de un banco, en el orden fijo de las versiones (no reordenar nunca: solo añadir al final).
enum P {
  P_MODEL = 0, P_SCALE, P_ROOT, P_OCT, P_MODE,         // bajo, escala, raíz 0–11, octava 0–3, 0 one shot / 1 gate
  P_TONE, P_DECAY, P_CHAR,                             // 0–1: brillo, duración, carácter (según el bajo)
  P_SUB,                                               // 0–1: cuánto grave profundo se deja (0 = corta a 70 Hz, 1 = 28 Hz)
  P_DRIVE, P_SATTYPE,                                  // 0–1 saturación; tipo 0 cinta, 1 válvula, 2 fuzz
  P_COMP,                                              // 0–1 compresión
  P_WAH, P_WAHRATE, P_WAHDEPTH, P_WAHRES,              // wah: 0 off, 1 envolvente, 2 LFO al tempo; ritmo 0–8; profundidad; resonancia
  P_LEVEL,                                             // 0–1 (0,8 = 0 dB)
  P_GLIDE,                                             // 0–1 portamento entre notas (0 = sin)
  NP_BANK
};
struct ParamInfo { const char* id; const char* name; float min, max, def; int steps; };  // steps>0 = valores enteros
static const ParamInfo PINFO[NP_BANK] = {
  {"model", "Bajo", 0, NMODELS - 1, 0, NMODELS}, {"scale", "Escala", 0, NSCALES - 1, 0, NSCALES}, {"root", "Raiz", 0, 11, 4, 12},
  {"oct", "Octava", 0, 3, 1, 4}, {"mode", "Modo", 0, 1, 0, 2}, {"tone", "Tono", 0, 1, 0.5f, 0}, {"decay", "Decay", 0, 1, 0.5f, 0},
  {"char", "Caracter", 0, 1, 0.5f, 0}, {"sub", "Sub", 0, 1, 0.35f, 0}, {"drive", "Saturacion", 0, 1, 0.25f, 0},
  {"sattype", "Tipo sat", 0, 2, 0, 3}, {"comp", "Compresion", 0, 1, 0.35f, 0}, {"wah", "Wah", 0, 2, 0, 3},
  {"wahrate", "Wah ritmo", 0, 8, 3, 9}, {"wahdepth", "Wah prof", 0, 1, 0.5f, 0}, {"wahres", "Wah reso", 0, 1, 0.5f, 0},
  {"level", "Volumen", 0, 1, 0.8f, 0}, {"glide", "Glide", 0, 1, 0, 0}};
[[maybe_unused]] static const char* WAHRATE_NAMES[9] = {"1/1", "1/2", "1/4", "1/8", "1/16", "1/4T", "1/8T", "1/16T", "1/4."};
static const float WAHRATE_BEATS[9] = {4.f, 2.f, 1.f, 0.5f, 0.25f, 2.f / 3.f, 1.f / 3.f, 1.f / 6.f, 1.5f};
[[maybe_unused]] static const char* SATTYPE_NAMES[3] = {"Cinta", "Valvula", "Fuzz"};
[[maybe_unused]] static const char* MODE_NAMES[2] = {"One shot", "Gate"};
[[maybe_unused]] static const char* ROOT_NAMES[12] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};

// ------------------------------------------------------------------ presets (solo el sonido: la escala, la raíz y la octava no cambian)
struct Preset { const char* name; float v[NP_BANK]; };
// orden: model, scale, root, oct, mode, tone, decay, char, sub, drive, sattype, comp, wah, wahrate, wahdepth, wahres, level, glide
static const int NPRESETS = 34;
static const Preset PRESETS[NPRESETS] = {
  {"Moog redondo",     {MOOG,   0, 0, 0, 1, 0.35f, 0.60f, 0.45f, 0.40f, 0.25f, 1, 0.35f, 0, 3, 0.50f, 0.50f, 0.80f, 0.25f}},
  {"Moog G-funk",      {MOOG,   0, 0, 0, 1, 0.55f, 0.70f, 0.60f, 0.45f, 0.30f, 1, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.45f}},
  {"Moog seco",        {MOOG,   0, 0, 0, 0, 0.30f, 0.30f, 0.35f, 0.35f, 0.20f, 0, 0.45f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Rhodes grave",     {RHODES, 0, 0, 0, 1, 0.45f, 0.60f, 0.40f, 0.35f, 0.15f, 1, 0.30f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Rhodes con wah",   {RHODES, 0, 0, 0, 1, 0.50f, 0.60f, 0.50f, 0.35f, 0.20f, 1, 0.30f, 1, 3, 0.60f, 0.55f, 0.80f, 0.00f}},
  {"Rhodes sucio",     {RHODES, 0, 0, 0, 1, 0.55f, 0.55f, 0.55f, 0.35f, 0.45f, 1, 0.40f, 0, 3, 0.50f, 0.50f, 0.75f, 0.00f}},
  {"Reese oscuro",     {REESE,  0, 0, 0, 1, 0.30f, 0.70f, 0.40f, 0.30f, 0.30f, 0, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Reese wah al tempo",{REESE, 0, 0, 0, 1, 0.30f, 0.70f, 0.40f, 0.30f, 0.35f, 0, 0.40f, 2, 2, 0.45f, 0.40f, 0.80f, 0.00f}},
  {"Reese corto",      {REESE,  0, 0, 0, 0, 0.35f, 0.35f, 0.30f, 0.30f, 0.30f, 2, 0.45f, 0, 3, 0.50f, 0.50f, 0.75f, 0.00f}},
  {"FM electrico",     {FM,     0, 0, 0, 1, 0.45f, 0.45f, 0.40f, 0.35f, 0.15f, 0, 0.35f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"FM con pegada",    {FM,     0, 0, 0, 0, 0.65f, 0.35f, 0.25f, 0.35f, 0.20f, 1, 0.45f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"FM suave",         {FM,     0, 0, 0, 1, 0.25f, 0.65f, 0.50f, 0.40f, 0.10f, 0, 0.30f, 1, 3, 0.35f, 0.40f, 0.80f, 0.10f}},
  // 1.2.0 (17-12-2026): bajo real (OMB2) por estilos — hip hop, funk, soul, jazz, nu soul, post punk y otros
  {"HH dedo boom bap",    {DEDO, 0, 0, 0, 1, 0.45f, 0.55f, 0.55f, 0.55f, 0.25f, 0, 0.45f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"HH lo-fi",            {DEDO, 0, 0, 0, 0, 0.30f, 0.45f, 0.45f, 0.50f, 0.45f, 0, 0.50f, 0, 3, 0.50f, 0.50f, 0.78f, 0.00f}},
  {"HH sub redondo",      {SUBR, 0, 0, 0, 1, 0.35f, 0.70f, 0.50f, 0.70f, 0.20f, 1, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.10f}},
  {"HH apagado seco",     {APAGADO, 0, 0, 0, 0, 0.50f, 0.40f, 0.60f, 0.55f, 0.30f, 1, 0.45f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Funk slap y pop",     {SLAP, 0, 0, 0, 0, 0.80f, 0.55f, 0.75f, 0.50f, 0.30f, 0, 0.50f, 0, 3, 0.50f, 0.50f, 0.78f, 0.00f}},
  {"Funk solo slap",      {SLAP, 0, 0, 0, 0, 0.75f, 0.50f, 0.30f, 0.50f, 0.30f, 0, 0.50f, 0, 3, 0.50f, 0.50f, 0.78f, 0.00f}},
  {"Funk pua con wah",    {PUA_CORTA, 0, 0, 0, 0, 0.70f, 0.45f, 0.65f, 0.50f, 0.15f, 1, 0.50f, 1, 3, 0.70f, 0.65f, 0.80f, 0.00f}},
  {"Funk dedo",           {DEDO, 0, 0, 0, 0, 0.62f, 0.35f, 0.75f, 0.50f, 0.15f, 1, 0.55f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Soul Motown",         {MEDIO, 0, 0, 0, 0, 0.30f, 0.45f, 0.60f, 0.55f, 0.20f, 1, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Soul Stax",           {DEDO, 0, 0, 0, 1, 0.45f, 0.60f, 0.50f, 0.55f, 0.20f, 1, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Soul apagado",        {APAGADO, 0, 0, 0, 0, 0.40f, 0.60f, 0.45f, 0.55f, 0.15f, 1, 0.35f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Jazz dedo",           {DEDO, 0, 0, 0, 1, 0.33f, 0.50f, 0.35f, 0.50f, 0.05f, 0, 0.25f, 0, 3, 0.50f, 0.50f, 0.80f, 0.08f}},
  {"Jazz fusion",         {MEDIO, 0, 0, 0, 1, 0.72f, 0.75f, 0.55f, 0.50f, 0.10f, 1, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.18f}},
  {"Nu soul profundo",    {DEDO, 0, 0, 0, 1, 0.20f, 0.75f, 0.30f, 0.65f, 0.25f, 0, 0.35f, 0, 3, 0.50f, 0.50f, 0.80f, 0.22f}},
  {"Nu soul apagado",     {SUB_APAGADO, 0, 0, 0, 0, 0.35f, 0.65f, 0.45f, 0.65f, 0.20f, 0, 0.40f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Post punk pua",       {PUA_BRILLO, 0, 0, 0, 1, 0.85f, 0.75f, 0.70f, 0.35f, 0.35f, 1, 0.50f, 0, 3, 0.50f, 0.50f, 0.78f, 0.00f}},
  {"Post punk fuzz",      {PUA, 0, 0, 0, 1, 0.70f, 0.70f, 0.60f, 0.35f, 0.55f, 2, 0.55f, 0, 3, 0.50f, 0.50f, 0.75f, 0.00f}},
  {"Post punk corcheas",  {PUA_CORTA, 0, 0, 0, 0, 0.70f, 0.45f, 0.65f, 0.40f, 0.30f, 1, 0.50f, 0, 3, 0.50f, 0.50f, 0.80f, 0.00f}},
  {"Dub profundo",        {SUBR, 0, 0, 0, 1, 0.15f, 0.70f, 0.35f, 0.90f, 0.15f, 0, 0.35f, 0, 3, 0.50f, 0.50f, 0.80f, 0.05f}},
  {"Trip hop",            {DEDO, 0, 0, 0, 1, 0.28f, 0.65f, 0.40f, 0.70f, 0.50f, 0, 0.50f, 0, 3, 0.50f, 0.50f, 0.78f, 0.00f}},
  {"Disco octavas",       {PUA_CORTA, 0, 0, 0, 0, 0.75f, 0.35f, 0.70f, 0.50f, 0.15f, 1, 0.55f, 0, 3, 0.50f, 0.50f, 0.72f, 0.00f}},
  {"Rock medio",          {MEDIO, 0, 0, 0, 1, 0.60f, 0.70f, 0.60f, 0.45f, 0.40f, 1, 0.45f, 0, 3, 0.50f, 0.50f, 0.78f, 0.00f}}};
static const float REAL_GAIN = 1.25f;                     // nivel del bajo real frente a los sintetizados (medido en la prueba)
static const int BANK_PRESET[4] = {0, 3, 6, 9};          // de serie: A Moog redondo, B Rhodes grave, C Reese oscuro, D FM eléctrico
static const int BANK_SCALE[4][3] = {{0, 4, 1}, {2, 9, 1}, {1, 4, 1}, {0, 2, 1}};   // escala, raíz, octava de serie

// ------------------------------------------------------------------ voz de bajo (un bajo, una nota a la vez)
struct Voice {
  // estado general
  int model = 0; bool on = false, held = false; float sr = 48000, f0 = 55, vel = 1, t = 0, gateOff = -1;
  float env = 0, rel = 0;                  // envolvente de amplitud común (para wah y fin de nota)
  Rng rng;
  float thump = 0; OnePole thumpLp;
  // modos (Rhodes) / osciladores
  float ph[4] = {0, 0, 0, 0}, amp[4] = {0, 0, 0, 0}, dec[4] = {0, 0, 0, 0}, drift = 0, driftT = 0; Ladder lad; float fenv = 0, fm1 = 0;
  // glide
  float fCur = 55, fTarget = 55, glideK = 0;
  // bajo real (muestras): datos, posición, paso por Hz, filtro de tono
  const int16_t* sd = 0; uint32_t slen = 0; double spos = 0; float sk = 0; Biquad slp; bool slpOn = false;

  void reset() { on = false; env = 0; lad.reset(); thumpLp.reset(); slp.reset(); }
};

struct Bank {
  float p[NP_BANK];
  void defaults() { for (int i = 0; i < NP_BANK; i++) p[i] = PINFO[i].def; }
  void preset(int k) { if (k < 0 || k >= NPRESETS) return; for (int i = 0; i < NP_BANK; i++) if (i != P_SCALE && i != P_ROOT && i != P_OCT) p[i] = PRESETS[k].v[i]; }
  int ip(int i) const { return (int)(p[i] + 0.5f); }
};

// ------------------------------------------------------------------ el motor
class Engine {
public:
  Bank bank[NBANKS];
  float sr = 48000;
  // transporte del anfitrión
  float bpm = 90; double beat = 0; bool playing = false;

  Engine() { for (int b = 0; b < NBANKS; b++) { bank[b].defaults(); bank[b].preset(BANK_PRESET[b]); bank[b].p[P_SCALE] = (float)BANK_SCALE[b][0]; bank[b].p[P_ROOT] = (float)BANK_SCALE[b][1]; bank[b].p[P_OCT] = (float)BANK_SCALE[b][2]; } }
  void setSampleRate(float s) { sr = s; for (auto& v : vc) { v.sr = s; v.reset(); } for (int b = 0; b < NBANKS; b++) resetFx(b); }
  void setTransport(float tempo, double beatPos, bool play) { if (tempo > 20 && tempo < 400) bpm = tempo; beat = beatPos; playing = play; }

  // nota del anfitrión: 36 + 16·banco + pad (como la MPC y los Drum Rack de Ableton)
  void noteOn(int note, float velocity) {
    int idx = note - 36; if (idx < 0 || idx >= 16 * NBANKS) return;
    int b = idx / 16, pad = idx % 16; padOn(b, pad, velocity);
  }
  void noteOff(int note) {
    int idx = note - 36; if (idx < 0 || idx >= 16 * NBANKS) return;
    if (idx == curIdx) padOff();
  }
  void padOn(int b, int pad, float velocity) {
    Bank& B = bank[b];
    playNote(b, padNote(B.ip(P_SCALE), B.ip(P_ROOT), B.ip(P_OCT), pad), velocity, b * 16 + pad);
  }
  // una nota MIDI cualquiera con el sonido del banco b (SampledHead App y la web: la escala la pone la app); idx = quién la toca
  void playNote(int b, int note, float velocity, int idx) {
    if (b < 0 || b >= NBANKS) b = 0;
    Bank& B = bank[b];
    // mono: la voz que sonaba pasa a «saliendo» (fundido de 4 ms) salvo que haya glide en el mismo banco
    Voice* cur = &vc[active];
    bool doGlide = cur->on && curBank == b && B.p[P_GLIDE] > 0.01f && cur->held;
    if (doGlide) { cur->fTarget = mtof((float)note); cur->vel = clampf(velocity, 0.05f, 1.f); curIdx = idx; lastNote = note; return; }
    if (cur->on) { fadeV = active; fadeG = 1.f; }
    active ^= 1; Voice& v = vc[active];
    startVoice(v, B, note, clampf(velocity, 0.05f, 1.f));
    curBank = b; curIdx = idx; lastNote = note;
    wahEnv[b] = 1.f;
  }
  void padOff() {
    Voice& v = vc[active]; v.held = false;
    if (bank[curBank].ip(P_MODE) == 1) v.gateOff = v.t;      // Gate: empieza a apagarse
    curIdx = -1;
  }
  void releaseIdx(int idx) { if (idx == curIdx) padOff(); }
  void allOff() { vc[0].on = vc[1].on = false; curIdx = -1; }

  // proceso: mezcla mono en out (se copia a los dos canales fuera)
  void process(float* out, int n) {
    double bps = bpm / 60.0, beatStep = bps / sr;
    for (int i = 0; i < n; i++) {
      float y = 0;
      for (int k = 0; k < 2; k++) {
        Voice& v = vc[k]; if (!v.on) continue;
        float s = voiceSample(v, bank[v.model >= 0 ? curBankOf(k) : 0]);
        if (k != active) { s *= fadeG; }
        y += s;
      }
      if (fadeG > 0) { fadeG -= 1.f / (0.004f * sr); if (fadeG <= 0) { fadeG = 0; vc[fadeV].on = false; } }
      out[i] = fx(curBank, y, (float)beatStep);
      beat += beatStep;
    }
  }
  int lastNote = 40, curIdx = -1, curBank = 0;
  float lastEnv() const { return vc[active].on ? vc[active].env : 0; }

private:
  Voice vc[2]; int active = 0, fadeV = 1; float fadeG = 0; int bankOfVoice[2] = {0, 0};
  int curBankOf(int k) { return bankOfVoice[k]; }
  // efectos por banco (solo suena un banco a la vez, pero cada uno guarda su estado)
  Biquad hp1[NBANKS], hp2[NBANKS], lowmid[NBANKS]; Svf wah[NBANKS]; float wahEnv[NBANKS] = {0}, compEnv[NBANKS] = {0};
  float freeLfo[NBANKS] = {0}; float lastSub[NBANKS] = {-1, -1, -1, -1};
  void resetFx(int b) { hp1[b].reset(); hp2[b].reset(); lowmid[b].reset(); wah[b].reset(); compEnv[b] = 0; lastSub[b] = -1; }

  void startVoice(Voice& v, const Bank& B, int note, float vel) {
    v.model = B.ip(P_MODEL); bankOfVoice[&v - vc] = curBankFor(B);
    v.on = true; v.held = true; v.vel = vel; v.t = 0; v.gateOff = -1; v.env = 1; v.rel = 0;
    v.f0 = mtof((float)note); v.fCur = v.fTarget = v.f0;
    v.glideK = 1.f - BHEXP(-1.f / (sr * (0.005f + 0.25f * B.p[P_GLIDE])));
    v.rng.s = 0x9e3779b9u ^ (uint32_t)(note * 2654435761u) ^ (uint32_t)(vel * 1000);
    float tone = B.p[P_TONE], dec = B.p[P_DECAY], ch = B.p[P_CHAR];
    if (isReal(v.model)) startReal(v, B, note, tone, dec, ch);
    else if (v.model == RHODES) startRhodes(v, tone, dec, ch); else startSynth(v, v.model, tone, dec, ch);
  }

  // ---------------- bajo real: zona más cercana transportada (como el plugin original), alternancias, tono y duración
  int rrc[NMODELS + 1] = {0};
  void startReal(Voice& v, const Bank& B, int note, float tone, float dec, float ch) {
    const RealBass& R = realBass(); v.sd = 0; v.slen = 0;
    if (!R.ok) { v.on = false; return; }
    // Slap y pop: con Carácter a partir del 50 %, las notas de la segunda octava del banco (y más arriba) son pop
    int base = 12 * (B.ip(P_OCT) + 1) + B.ip(P_ROOT);
    bool pop = v.model == SLAP && ch >= 0.5f && note >= base + 12 && R.pop.nz > 0;
    const RBInst& I = pop ? R.pop : R.inst[v.model];
    if (I.nz <= 0) { v.on = false; return; }
    int zi = 0; float best = 1e9f;
    for (int z = 0; z < I.nz; z++) {   // la más cercana; si empatan, la de encima (transportar hacia abajo suena mejor)
      float d = (float)note - I.z[z].root, a = d < 0 ? -d : d, key = a + (I.z[z].root < (float)note ? 0.001f : 0.f);
      if (key < best) { best = key; zi = z; }
    }
    const RBZone& Z = I.z[zi];
    int slot = pop ? NMODELS : v.model, k = Z.nv > 1 ? (rrc[slot]++ % Z.nv) : 0;
    v.sd = Z.v[k]; v.slen = Z.len[k]; v.spos = 0;
    v.sk = R.sr / (sr * mtof(Z.root));
    // tono: paso bajo de 250 Hz (0) a 16 kHz (1); las notas flojas, más oscuras (no hay capas de velocidad)
    float cut = 250.f * BHPOW(2.f, 6.f * tone) * (0.6f + 0.4f * v.vel);
    v.slpOn = cut < 0.42f * sr; if (v.slpOn) { v.slp.set(0, cut, 0.62f, sr); v.slp.reset(); }
    // duración: en One shot se apaga con Decay (80 ms … sin recortar); en Gate dura más mientras se mantiene
    float tau = 0.08f * BHPOW(80.f, dec) * (B.ip(P_MODE) == 1 ? 3.f : 1.f);
    v.dec[0] = dec > 0.98f ? 1.f : BHEXP(-1.f / (tau * sr)); v.amp[0] = 1.f;
    // carácter: pegada (el golpe de los primeros 25 ms, de suave a marcado); en Slap y pop, no
    v.amp[1] = v.model == SLAP ? 0.f : (ch - 0.5f) * 1.6f; v.dec[1] = BHEXP(-1.f / (0.025f * sr));
    v.thump = 0;
  }
  inline float realSample(Voice& v) {
    v.fCur += (v.fTarget - v.fCur) * v.glideK;
    uint32_t i = (uint32_t)v.spos;
    if (!v.sd || i + 2 >= v.slen) { v.on = false; return 0.f; }
    float fr = (float)(v.spos - (double)i);
    const float q = 1.f / 32768.f;
    float xm1 = (i ? v.sd[i - 1] : v.sd[i]) * q, x0 = v.sd[i] * q, x1 = v.sd[i + 1] * q, x2 = v.sd[i + 2] * q;
    float c1 = 0.5f * (x1 - xm1), c2 = xm1 - 2.5f * x0 + 2.f * x1 - 0.5f * x2, c3 = 0.5f * (x2 - xm1) + 1.5f * (x0 - x1);
    float y = ((c3 * fr + c2) * fr + c1) * fr + x0;          // Hermite de 4 puntos
    v.spos += (double)(v.fCur * v.sk);
    y *= v.amp[0] * (1.f + v.amp[1]); v.amp[0] *= v.dec[0]; v.amp[1] *= v.dec[1];
    if (v.slpOn) y = v.slp.run(y);
    if (v.gateOff >= 0) y *= BHEXP(-(v.t - v.gateOff) / (0.05f * sr));   // Gate: el dedo apaga la cuerda
    return y * REAL_GAIN;
  }
  int curBankFor(const Bank& B) { return (int)(&B - bank); }

  // ---------------- Rhodes grave: púa de metal (modos) + martillo + pastilla asimétrica
  void startRhodes(Voice& v, float tone, float dec, float ch) {
    for (int i = 0; i < 4; i++) v.ph[i] = 0;
    float t60 = lerp(1.2f, 6.f, dec), vel = v.vel;
    v.amp[0] = 0.9f; v.dec[0] = BHEXP(-6.9f / (t60 * sr));                 // fundamental
    v.amp[1] = 0.25f + 0.35f * tone * vel; v.dec[1] = BHEXP(-6.9f / (0.35f * t60 * sr));   // 2.º armónico de la púa
    v.amp[2] = (0.12f + 0.4f * ch) * vel; v.dec[2] = BHEXP(-6.9f / (0.08f * sr));          // campana (inarmónica)
    v.amp[3] = 0.5f * vel; v.dec[3] = BHEXP(-6.9f / (0.012f * sr));                         // martillo
    v.fenv = 0.6f + 0.8f * tone;   // cantidad de no linealidad de la pastilla
    v.thump = 0.4f * vel; v.thumpLp.setHz(600.f, sr); v.thumpLp.reset();
  }
  inline float rhodesSample(Voice& v) {
    v.fCur += (v.fTarget - v.fCur) * v.glideK;
    float f = v.fCur, inc = 2.f * PI / sr;
    v.ph[0] += f * inc; v.ph[1] += 2.f * f * inc; v.ph[2] += 7.11f * f * inc; v.ph[3] += 13.7f * f * inc;
    for (int i = 0; i < 4; i++) if (v.ph[i] > 2 * PI) v.ph[i] -= 2 * PI;
    float rel = 1.f;
    if (v.gateOff >= 0) rel = BHEXP(-(v.t - v.gateOff) / (0.08f * sr));
    float x = v.amp[0] * BHSIN(v.ph[0]) + v.amp[1] * BHSIN(v.ph[1]) + v.amp[2] * BHSIN(v.ph[2]) + v.amp[3] * BHSIN(v.ph[3]);
    for (int i = 0; i < 4; i++) v.amp[i] *= v.dec[i];
    // pastilla: asimétrica (armónicos pares, el «gruñido» del Rhodes)
    float d = v.fenv;
    float y = BHTANH(x * d + 0.35f * d * x * x) / BHTANH(d + 0.35f * d);
    if (v.thump > 0.0005f) { y += v.thumpLp.lp(v.rng.next()) * v.thump; v.thump *= BHEXP(-1.f / (0.01f * sr)); }
    return y * rel * 0.9f;
  }

  // ---------------- Moog, Reese y FM: con deriva analógica, ruido y filtro no lineal
  void startSynth(Voice& v, int m, float tone, float dec, float ch) {
    for (int i = 0; i < 4; i++) v.ph[i] = (float)i * 0.31f;
    v.lad.reset(); v.fenv = 1; v.drift = 0; v.driftT = 0; v.fm1 = 0;
    v.dec[0] = BHEXP(-6.9f / (lerp(0.25f, 3.5f, dec) * sr));     // amplitud (one shot)
    v.dec[1] = BHEXP(-6.9f / (lerp(0.05f, 0.6f, ch) * sr));      // envolvente del filtro / índice FM
    v.amp[0] = 1;
    v.thump = (m == FM ? 0.15f : 0.08f) * v.vel; v.thumpLp.setHz(300.f, sr); v.thumpLp.reset();
    (void)tone;
  }
  static inline float polyBlep(float t, float dt) {
    if (t < dt) { t /= dt; return t + t - t * t - 1.f; }
    if (t > 1.f - dt) { t = (t - 1.f) / dt; return t * t + t + t + 1.f; }
    return 0.f;
  }
  inline float synthSample(Voice& v, const Bank& B) {
    v.fCur += (v.fTarget - v.fCur) * v.glideK;
    // deriva lenta (±3 cents) como un oscilador analógico
    v.driftT += 1.f / sr; if (v.driftT > 0.05f) { v.driftT = 0; v.drift += (v.rng.next() * 0.6f - v.drift) * 0.2f; }
    float f = v.fCur * (1.f + v.drift * 0.0018f), tone = B.p[P_TONE], ch = B.p[P_CHAR];
    float amp = v.amp[0]; v.amp[0] *= v.dec[0];
    float fe = v.fenv; v.fenv *= v.dec[1];
    float rel = 1.f; if (v.gateOff >= 0) rel = BHEXP(-(v.t - v.gateOff) / (0.05f * sr));
    if (B.ip(P_MODE) == 1) amp = lerp(amp, 1.f, 0.85f);   // en Gate se mantiene mientras se pulsa (y al soltar cae desde ahí)
    float y = 0;
    if (v.model == MOOG) {
      float dt = f / sr, dt2 = f * 1.003f / sr;
      v.ph[0] += dt; if (v.ph[0] >= 1) v.ph[0] -= 1; v.ph[1] += dt2; if (v.ph[1] >= 1) v.ph[1] -= 1;
      v.ph[2] += dt; if (v.ph[2] >= 1) v.ph[2] -= 1;
      float saw1 = 2 * v.ph[0] - 1 - polyBlep(v.ph[0], dt), saw2 = 2 * v.ph[1] - 1 - polyBlep(v.ph[1], dt2);
      float t2 = v.ph[2] + 0.5f; if (t2 >= 1) t2 -= 1;
      float sq = (v.ph[2] < 0.5f ? 1.f : -1.f) + polyBlep(v.ph[2], dt) - polyBlep(t2, dt);
      float osc = 0.45f * saw1 + 0.3f * saw2 + 0.35f * sq + 0.01f * v.rng.next();
      float cut = f * (1.2f + 6.f * tone + 14.f * ch * fe);
      v.lad.set(cut, 0.25f + 0.2f * ch, sr); y = v.lad.run(osc * 0.8f) * 1.4f;
    } else if (v.model == REESE) {
      float d1 = f * 0.9962f / sr, d2 = f * 1.0041f / sr, d3 = f * 0.5f / sr;
      v.ph[0] += d1; if (v.ph[0] >= 1) v.ph[0] -= 1; v.ph[1] += d2; if (v.ph[1] >= 1) v.ph[1] -= 1; v.ph[2] += d3; if (v.ph[2] >= 1) v.ph[2] -= 1;
      float s1 = 2 * v.ph[0] - 1 - polyBlep(v.ph[0], d1), s2 = 2 * v.ph[1] - 1 - polyBlep(v.ph[1], d2);
      float osc = 0.5f * (s1 + s2) + 0.25f * BHSIN(2 * PI * v.ph[2]) * (1 - ch);
      float cut = f * (1.5f + 5.f * tone + 4.f * ch * fe);
      v.lad.set(cut, 0.2f, sr); y = v.lad.run(osc * 0.7f) * 1.5f;
    } else {   // FM: bajo eléctrico «sólido» de los 80 (2 operadores con realimentación)
      float inc = 2 * PI * f / sr;
      v.ph[1] += inc * 1.f; if (v.ph[1] > 2 * PI) v.ph[1] -= 2 * PI;
      v.ph[0] += inc; if (v.ph[0] > 2 * PI) v.ph[0] -= 2 * PI;
      float idx = (0.4f + 2.6f * tone) * (0.25f + 0.75f * fe) * v.vel;
      float mod = BHSIN(v.ph[1] + 0.35f * ch * v.fm1); v.fm1 = mod;
      y = BHSIN(v.ph[0] + idx * mod) * 0.9f;
    }
    if (v.thump > 0.0005f) { y += v.thumpLp.lp(v.rng.next()) * v.thump; v.thump *= BHEXP(-1.f / (0.008f * sr)); }
    return y * amp * rel;
  }

  inline float voiceSample(Voice& v, const Bank& B) {
    float y;
    y = isReal(v.model) ? realSample(v) : v.model == RHODES ? rhodesSample(v) : synthSample(v, B);
    { float at = v.t / (0.0015f * sr); if (at < 1.f) y *= at; }   // sin clic al empezar
    // fin de nota: en Gate se apaga al soltar; en One shot, cuando se ha callado
    float a = y < 0 ? -y : y; v.env = v.env * 0.9995f + a * 0.0005f;
    if (v.gateOff >= 0 && v.t - v.gateOff > 0.6f * sr) v.on = false;
    if (v.t > 0.2f * sr && v.env < 0.00005f) v.on = false;
    if (v.t > 20.f * sr) v.on = false;
    v.t += 1;
    return y * v.vel;
  }

  // ---------------- efectos del banco
  inline float fx(int b, float x, float beatStep) {
    Bank& B = bank[b]; float fs = sr;
    // quitar sub: paso alto de 4.º orden, de 70 Hz (Sub 0) a 28 Hz (Sub 1); y un poco de cuerpo en 120–250 Hz
    if (B.p[P_SUB] != lastSub[b]) {
      lastSub[b] = B.p[P_SUB]; float hz = lerp(70.f, 28.f, B.p[P_SUB]);
      hp1[b].set(1, hz, 0.54f, fs); hp2[b].set(1, hz, 1.31f, fs); lowmid[b].set(3, 160.f, 0.8f, fs, 2.f);
    }
    float y = lowmid[b].run(hp2[b].run(hp1[b].run(x)));
    // wah
    int wm = B.ip(P_WAH);
    if (wm > 0) {
      float m;
      if (wm == 1) {          // envolvente: se abre con cada golpe y se cierra
        m = wahEnv[b]; wahEnv[b] *= BHEXP(-1.f / ((0.08f + 0.5f * (1.f - B.p[P_WAHDEPTH])) * fs));
      } else {                // LFO al tempo (sigue la posición del anfitrión si va en marcha)
        float per = WAHRATE_BEATS[B.ip(P_WAHRATE) % 9];
        double ph;
        if (playing) ph = beat / per; else { freeLfo[b] += beatStep / per; if (freeLfo[b] > 1) freeLfo[b] -= 1; ph = freeLfo[b]; }
        ph -= (double)(long long)ph;
        m = 0.5f - 0.5f * BHCOS(2 * PI * (float)ph);
      }
      float lo = 280.f, hi = lerp(700.f, 2600.f, B.p[P_WAHDEPTH]);
      float hz = lo * BHPOW(hi / lo, clampf(m, 0.f, 1.f));
      wah[b].set(hz, 0.55f + 0.42f * B.p[P_WAHRES], fs);
      float lp, bp; wah[b].run(y, lp, bp);
      y = 0.45f * lp + 1.6f * bp;     // mezcla con algo de grave para que no se quede sin cuerpo
    }
    // saturación con compensación de volumen
    float d = B.p[P_DRIVE];
    if (d > 0.001f) {
      int st = B.ip(P_SATTYPE); float g = 1.f + 14.f * d * d;
      float u = y * g, s;
      if (st == 0) s = BHTANH(u) ;                                       // cinta: suave
      else if (st == 1) { float a = u + 0.3f * u * u; s = BHTANH(a) - BHTANH(0.3f * 0.f); }   // válvula: asimétrica
      else s = clampf(u * 1.5f, -1.f, 1.f) * 0.8f + 0.2f * BHTANH(u * 4.f);   // fuzz
      float comp = 1.f / (1.f + 0.75f * d * (st == 2 ? 2.f : 1.f));
      y = lerp(y, s * comp * (1.f + d), clampf(d * 1.4f, 0.f, 1.f));
    }
    // compresor (pico/RMS con ataque 8 ms y salida 120 ms)
    float c = B.p[P_COMP];
    if (c > 0.001f) {
      float a = y < 0 ? -y : y;
      float at = BHEXP(-1.f / (0.008f * fs)), rl = BHEXP(-1.f / (0.12f * fs));
      compEnv[b] = a > compEnv[b] ? at * compEnv[b] + (1 - at) * a : rl * compEnv[b] + (1 - rl) * a;
      float thr = dbToGain(-6.f - 24.f * c), ratio = 2.f + 6.f * c, lvl = compEnv[b];
      float gr = lvl > thr ? BHPOW(lvl / thr, 1.f / ratio - 1.f) : 1.f;
      y *= gr * dbToGain(9.f * c);
    }
    y *= B.p[P_LEVEL] * 1.25f;
    // 1.2.0: techo suave (por encima de 0,9 se redondea hacia 1,0 en vez de recortar en el anfitrión)
    float ay = y < 0 ? -y : y;
    if (ay > 0.9f) { float o = 0.9f + 0.1f * BHTANH((ay - 0.9f) * 10.f); y = y < 0 ? -o : o; }
    return y;
  }
};

}  // namespace bh
