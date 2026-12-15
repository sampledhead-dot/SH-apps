// BassHead — motor de sonido común (Melodee, VST3/AU y web por WebAssembly).
// Sampled Head, 2026. Cabecera única, sin reservas de memoria en el hilo de audio.
//
// 8 bancos (A–H), uno por bajo, cada uno con 16 pads repartidos en una escala. Voz mono: un pad corta al anterior
// (fundido de 4 ms). Modo One shot (suena entero) o Gate (suena mientras se mantiene el pad).
// Bajos con modelado físico (cuerdas por guía de onda, Rhodes por modos) para que no suenen a sintetizador; los «sintes»
// (Moog, Reese, FM) llevan deriva analógica, ruido y no linealidades.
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
static const char* SCALE_NAMES[NSCALES] = {"Menor pentatonica", "Menor", "Dorica", "Blues", "Mayor pentatonica", "Mayor",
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

// ------------------------------------------------------------------ parámetros
enum Model { UPRIGHT = 0, FINGER, PICK, MOOG, RHODES, REESE, FM, LOFI, NMODELS };
static const char* MODEL_NAMES[NMODELS] = {"Contrabajo", "Electrico dedos", "Electrico pua", "Moog", "Rhodes", "Reese", "FM", "Lo-fi SP"};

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
static const char* WAHRATE_NAMES[9] = {"1/1", "1/2", "1/4", "1/8", "1/16", "1/4T", "1/8T", "1/16T", "1/4."};
static const float WAHRATE_BEATS[9] = {4.f, 2.f, 1.f, 0.5f, 0.25f, 2.f / 3.f, 1.f / 3.f, 1.f / 6.f, 1.5f};
static const char* SATTYPE_NAMES[3] = {"Cinta", "Valvula", "Fuzz"};
static const char* MODE_NAMES[2] = {"One shot", "Gate"};
static const char* ROOT_NAMES[12] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};

// ------------------------------------------------------------------ voz de bajo (un bajo, una nota a la vez)
static const int MAXDELAY = 4096;          // hasta ~20 Hz a 48 kHz y ~41 Hz a 96 kHz (E1); se dobla el paso si hace falta
struct Voice {
  // estado general
  int model = 0; bool on = false, held = false; float sr = 48000, f0 = 55, vel = 1, t = 0, gateOff = -1;
  float env = 0, rel = 0;                  // envolvente de amplitud común (para wah y fin de nota)
  Rng rng;
  // guía de onda (cuerdas)
  float dl[MAXDELAY]; int w = 0; float N = 100, ap = 0, apz = 0, loopG = 0.999f, lpA = 0.5f, lpDel = 0, lpY = 0, exc = 0, excLen = 0;
  float pluckPos = 0.2f, pickPos = 0.15f, tensDrop = 0, relG = 0.9f; OnePole excLp; Biquad body[3]; float thump = 0; OnePole thumpLp;
  // modos (Rhodes) / osciladores
  float ph[4] = {0, 0, 0, 0}, amp[4] = {0, 0, 0, 0}, dec[4] = {0, 0, 0, 0}, drift = 0, driftT = 0; Ladder lad; float fenv = 0, fm1 = 0;
  // lo-fi
  float holdV = 0, holdC = 0;
  // glide
  float fCur = 55, fTarget = 55, glideK = 0;

  void reset() { for (int i = 0; i < MAXDELAY; i++) dl[i] = 0; lpY = 0; apz = 0; on = false; env = 0; lad.reset(); for (auto& b : body) b.reset(); }
};

struct Bank {
  float p[NP_BANK];
  void defaults() { for (int i = 0; i < NP_BANK; i++) p[i] = PINFO[i].def; }
  int ip(int i) const { return (int)(p[i] + 0.5f); }
};

// ------------------------------------------------------------------ el motor
class Engine {
public:
  Bank bank[8];
  float sr = 48000;
  // transporte del anfitrión
  float bpm = 90; double beat = 0; bool playing = false;

  Engine() { for (int b = 0; b < 8; b++) bank[b].defaults(); }
  void setSampleRate(float s) { sr = s; for (auto& v : vc) { v.sr = s; v.reset(); } for (int b = 0; b < 8; b++) resetFx(b); }
  void setTransport(float tempo, double beatPos, bool play) { if (tempo > 20 && tempo < 400) bpm = tempo; beat = beatPos; playing = play; }

  // nota del anfitrión: 36 + 16·banco + pad (como la MPC y los Drum Rack de Ableton)
  void noteOn(int note, float velocity) {
    int idx = note - 36; if (idx < 0 || idx >= 128) return;
    int b = idx / 16, pad = idx % 16; padOn(b, pad, velocity);
  }
  void noteOff(int note) {
    int idx = note - 36; if (idx < 0 || idx >= 128) return;
    if (idx == curIdx) padOff();
  }
  void padOn(int b, int pad, float velocity) {
    Bank& B = bank[b];
    int note = padNote(B.ip(P_SCALE), B.ip(P_ROOT), B.ip(P_OCT), pad);
    // mono: la voz que sonaba pasa a «saliendo» (fundido de 4 ms) salvo que haya glide en el mismo banco
    Voice* cur = &vc[active];
    bool doGlide = cur->on && curBank == b && B.p[P_GLIDE] > 0.01f && cur->held;
    if (doGlide) { cur->fTarget = mtof(note); cur->vel = clampf(velocity, 0.05f, 1.f); curIdx = b * 16 + pad; lastNote = note; return; }
    if (cur->on) { fadeV = active; fadeG = 1.f; }
    active ^= 1; Voice& v = vc[active];
    startVoice(v, B, note, clampf(velocity, 0.05f, 1.f));
    curBank = b; curIdx = b * 16 + pad; lastNote = note;
    wahEnv[b] = 1.f;
  }
  void padOff() {
    Voice& v = vc[active]; v.held = false;
    if (bank[curBank].ip(P_MODE) == 1) v.gateOff = v.t;      // Gate: empieza a apagarse
    curIdx = -1;
  }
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
  Biquad hp1[8], hp2[8], lowmid[8]; Svf wah[8]; float wahEnv[8] = {0}, compEnv[8] = {0}, compGain[8] = {1, 1, 1, 1, 1, 1, 1, 1};
  OnePole satPre[8], satPost[8]; float freeLfo[8] = {0}; float lastSub[8] = {-1, -1, -1, -1, -1, -1, -1, -1};
  void resetFx(int b) { hp1[b].reset(); hp2[b].reset(); lowmid[b].reset(); wah[b].reset(); compEnv[b] = 0; compGain[b] = 1; lastSub[b] = -1; }

  void startVoice(Voice& v, const Bank& B, int note, float vel) {
    v.model = B.ip(P_MODEL); bankOfVoice[&v - vc] = curBankFor(B);
    v.on = true; v.held = true; v.vel = vel; v.t = 0; v.gateOff = -1; v.env = 1; v.rel = 0;
    v.f0 = mtof((float)note); v.fCur = v.fTarget = v.f0;
    v.glideK = 1.f - BHEXP(-1.f / (sr * (0.005f + 0.25f * B.p[P_GLIDE])));
    v.rng.s = 0x9e3779b9u ^ (uint32_t)(note * 2654435761u) ^ (uint32_t)(vel * 1000);
    float tone = B.p[P_TONE], dec = B.p[P_DECAY], ch = B.p[P_CHAR];
    switch (v.model) {
      case UPRIGHT: case FINGER: case PICK: case LOFI: startString(v, v.model, tone, dec, ch); break;
      case RHODES: startRhodes(v, tone, dec, ch); break;
      default: startSynth(v, v.model, tone, dec, ch); break;
    }
  }
  int curBankFor(const Bank& B) { return (int)(&B - bank); }

  // ---------------- cuerdas: guía de onda con pulsación, posición de la pastilla, cuerpo y caída de tensión
  void startString(Voice& v, int m, float tone, float dec, float ch) {
    float f = v.f0, fs = sr;
    v.N = fs / f; while (v.N > MAXDELAY - 8) v.N *= 0.5f;  // (no debería pasar en el rango del bajo)
    for (int i = 0; i < MAXDELAY; i++) v.dl[i] *= 0.f;
    v.w = 0; v.lpY = 0; v.apz = 0; v.ap = 0;
    // duración (T60) según el bajo: contrabajo y eléctrico con dedos largos; púa apagada corta
    float t60 = m == PICK ? lerp(0.18f, 1.1f, dec) : m == UPRIGHT ? lerp(0.6f, 3.2f, dec) : lerp(0.8f, 4.5f, dec);
    t60 *= clampf(1.6f - f / 220.f, 0.6f, 1.6f);       // las graves duran más
    v.loopG = BHPOW(10.f, -3.f / (f * t60));
    // brillo del lazo (cuanto más bajo, más oscuro y más «madera»)
    // pérdidas de agudos en el lazo: lo que tarda en apagarse la zona de 1 kHz (en una cuerda real los agudos se van mucho antes)
    float thf = m == UPRIGHT ? lerp(0.12f, 0.6f, tone) : m == PICK ? lerp(0.08f, 0.45f, tone) : m == LOFI ? lerp(0.15f, 0.8f, tone) : lerp(0.18f, 1.1f, tone);
    float L = 60.f / (thf * f);                         // dB que pierde 1 kHz en cada vuelta
    float G2 = BHPOW(10.f, -clampf(L, 0.05f, 40.f) / 10.f), c1 = BHCOS(2.f * PI * 1000.f / fs);
    float qa = 1.f - G2, qb = 1.f - G2 * c1, disc = qb * qb - qa * qa;
    v.lpA = qa > 1e-6f ? clampf((qb - BHSQRT(disc > 0 ? disc : 0)) / qa, 0.f, 0.995f) : 0.f;   // coeficiente del paso bajo de un polo
    { float wf = 2.f * PI * f / fs, a = v.lpA; v.lpDel = (a > 0 ? BHATAN2(a * BHSIN(wf), 1.f - a * BHCOS(wf)) / wf : 0.f); }   // su retardo a la fundamental
    v.relG = BHPOW(10.f, -3.f / (f * (m == PICK ? 0.05f : 0.09f)));     // al soltar en Gate: el dedo apaga la cuerda
    // pulsación: dedo = ancho y blando; púa = estrecho y brillante; carácter = dónde se pulsa (cerca del puente = más nasal)
    v.pluckPos = m == PICK ? lerp(0.06f, 0.16f, ch) : m == UPRIGHT ? lerp(0.12f, 0.3f, 1 - ch) : lerp(0.08f, 0.25f, 1 - ch);
    v.excLen = (m == PICK ? 0.0018f : m == UPRIGHT ? 0.012f : 0.007f) * fs;
    v.excLp.setHz(m == PICK ? 5500.f : m == UPRIGHT ? 900.f + 1400.f * tone : 1400.f + 2600.f * tone, fs);
    v.excLp.reset(); v.exc = 0;
    // pastilla (eléctricos): un peine en la salida; el contrabajo no tiene, tiene cuerpo
    v.pickPos = m == UPRIGHT ? 0 : lerp(0.08f, 0.22f, m == PICK ? 0.4f : ch);
    // caída de tensión al pulsar: la nota empieza un poco alta y baja (muy típico de un bajo real)
    v.tensDrop = (m == UPRIGHT ? 0.35f : m == PICK ? 0.18f : 0.22f) * v.vel;   // semitonos
    // cuerpo del contrabajo: aire y tapa
    if (m == UPRIGHT) {
      v.body[0].set(3, 98.f, 2.5f, fs, 5.f); v.body[1].set(3, 210.f, 3.f, fs, 3.5f); v.body[2].set(3, 520.f, 2.f, fs, -3.f);
    } else if (m == LOFI) {
      v.body[0].set(3, 120.f, 1.2f, fs, 3.f); v.body[1].set(0, 3200.f + 2500.f * tone, 0.7f, fs); v.body[2].set(3, 800.f, 1.f, fs, -2.f);
    } else {
      v.body[0].set(3, 90.f + 40.f * ch, 1.f, fs, m == PICK ? 1.5f : 2.5f); v.body[1].set(3, 750.f, 0.9f, fs, m == PICK ? 2.f : -1.5f);
      v.body[2].set(0, (m == PICK ? 3500.f : 2600.f) + 3500.f * tone, 0.7f, fs);
    }
    for (auto& b : v.body) b.reset();
    v.thump = (m == UPRIGHT ? 0.5f : m == PICK ? 0.35f : 0.25f) * v.vel; v.thumpLp.setHz(m == PICK ? 2500.f : 400.f, fs); v.thumpLp.reset();
    v.holdV = 0; v.holdC = 0;
  }
  inline float stringSample(Voice& v, const Bank& B) {
    float fs = sr;
    // glide
    v.fCur += (v.fTarget - v.fCur) * v.glideK;
    // caída de tensión (50–90 ms)
    float drop = v.tensDrop * BHEXP(-v.t / (0.06f * fs));
    float f = v.fCur * BHPOW(2.f, drop / 12.f);
    float Nf = fs / f; while (Nf > MAXDELAY - 8) Nf *= 0.5f;
    // retardo fraccionario con paso todo (Thiran 1.er orden) — se descuenta el medio paso del promediador
    float D = Nf - v.lpDel; int Di = (int)D; float fr = D - Di; if (fr < 0.1f) { fr += 1.f; Di -= 1; }
    float apC = (1.f - fr) / (1.f + fr);
    // excitación: forma de pulsación (seno medio) con ruido, filtrada; peine en la posición de pulsación
    float e = 0;
    if (v.t < v.excLen) {
      float x = v.t / v.excLen, shape = BHSIN(PI * x);
      float nz = v.rng.next() * (v.model == PICK ? 0.9f : 0.35f);
      e = v.excLp.lp(shape * (1.f - 0.4f) + nz * shape) * v.vel;
    }
    // lazo
    int rd = v.w - Di; while (rd < 0) rd += MAXDELAY;
    int rd1 = rd - 1; if (rd1 < 0) rd1 += MAXDELAY;
    float x0 = v.dl[rd], x1 = v.dl[rd1];
    float y = apC * x0 + x1 - apC * v.apz; v.apz = y;   // (aproximación estable del todo paso)
    // promediador con brillo + pérdidas
    float lp = (1.f - v.lpA) * y + v.lpA * v.lpY; v.lpY = lp;     // paso bajo de un polo en el lazo
    float g = v.loopG;
    if (v.gateOff >= 0) { float k = clampf((v.t - v.gateOff) / (0.02f * fs), 0.f, 1.f); g = lerp(g, v.relG, k); }  // dedo que apaga
    // posición de la pulsación: se inyecta e y su reflejo
    int pp = (int)(v.pluckPos * Nf); int rp = v.w - pp; while (rp < 0) rp += MAXDELAY;
    float in = lp * g + e;
    v.dl[v.w] = in; v.dl[rp] -= e * 0.6f;
    v.w = (v.w + 1) % MAXDELAY;
    // salida: pastilla (peine) o cuerpo
    float out = in;
    if (v.pickPos > 0) { int q = (int)(v.pickPos * Nf); int rq = v.w - 1 - q; while (rq < 0) rq += MAXDELAY; out = in - 0.8f * v.dl[rq]; }
    // golpe del dedo/púa contra la cuerda (ruido grave muy corto)
    if (v.thump > 0.0005f) { out += v.thumpLp.lp(v.rng.next()) * v.thump * 2.f; v.thump *= BHEXP(-1.f / (0.012f * fs)); }
    for (auto& b : v.body) out = b.run(out);
    if (v.model == LOFI) {                                       // SP-1200: 26 kHz sin filtro y 12 bits
      v.holdC += 26040.f / fs; if (v.holdC >= 1.f) { v.holdC -= 1.f; v.holdV = (float)((int)(clampf(out * 0.9f, -1.f, 1.f) * 2048.f)) / 2048.f; }
      out = v.holdV * 1.1f;
    }
    return out * 1.6f;
  }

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
    if (v.model == RHODES) y = rhodesSample(v);
    else if (v.model >= MOOG && v.model != LOFI) y = synthSample(v, B);
    else y = stringSample(v, B);
    if (v.model == RHODES || (v.model >= MOOG && v.model != LOFI)) { float at = v.t / (0.0015f * sr); if (at < 1.f) y *= at; }   // sin clic al empezar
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
    return y * B.p[P_LEVEL] * 1.25f;
  }
};

}  // namespace bh
