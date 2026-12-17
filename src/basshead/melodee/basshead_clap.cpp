// BassHead para Melodee (MPC Sample): instrumento CLAP con pantalla propia (Sample Plugin SDK, MIT) y luces de los pads.
// Sampled Head, 2026. El sonido sale del motor común (../core/basshead.h).
//
// Pads A01–D16 (modo Drums de Melodee, notas 36–99): cada banco es un bajo con sus 16 notas en escala.
// Pantalla: bajo del banco que se ve, escala y raíz, los 16 pads con su nota, y K1–K3 de la página elegida.
//   − / +   cambian de página (SONIDO, NOTAS, TOCAR, SATURACION, WAH, SALIDA)
//   rueda   recorre los presets del banco · pulsar = cargar el preset (no cambia la escala, la raíz ni la octava)
#include "../core/basshead.h"
#include "../core/basshead_state.h"
#include "third_party/clap/clap.h"
#include "third_party/sample_screen.h"
#include "cardpaths.h"

// 1.2.0: el paquete de bajo real (core/bajos/basshead-bajos.bin, ~4 MB) va dentro del .clap: nada que copiar aparte a la
// tarjeta. build.sh pasa la carpeta al ensamblador (-Wa,-I../core/bajos).
__asm__(".section .rodata\n.balign 16\n.global bh_bajos_start\n.hidden bh_bajos_start\nbh_bajos_start:\n"
        ".incbin \"basshead-bajos.bin\"\n.global bh_bajos_end\n.hidden bh_bajos_end\nbh_bajos_end:\n.previous\n");
extern "C" const uint8_t bh_bajos_start[], bh_bajos_end[];
#include <chrono>
#include <fstream>
#include <sstream>
#include <string>
#include <atomic>
#include <string.h>
#include <stdio.h>
#include <stdlib.h>

using namespace bh;

namespace {

constexpr int NPAR = NBANKS * NP_BANK;
inline clap_id pid(int b, int i) { return (clap_id)(b * 32 + i); }
inline bool pdec(clap_id id, int& b, int& i) { b = (int)id / 32; i = (int)id % 32; return b >= 0 && b < NBANKS && i < NP_BANK; }

// --------------------------------------------------------------- fuente 5×7 (mayúsculas, cifras y signos)
struct Glyph { char c; uint8_t r[7]; };
const Glyph FONT[] = {
  {'A', {14, 17, 17, 31, 17, 17, 17}}, {'B', {30, 17, 17, 30, 17, 17, 30}}, {'C', {14, 17, 16, 16, 16, 17, 14}},
  {'D', {30, 17, 17, 17, 17, 17, 30}}, {'E', {31, 16, 16, 30, 16, 16, 31}}, {'F', {31, 16, 16, 30, 16, 16, 16}},
  {'G', {14, 17, 16, 23, 17, 17, 15}}, {'H', {17, 17, 17, 31, 17, 17, 17}}, {'I', {14, 4, 4, 4, 4, 4, 14}},
  {'J', {7, 2, 2, 2, 2, 18, 12}}, {'K', {17, 18, 20, 24, 20, 18, 17}}, {'L', {16, 16, 16, 16, 16, 16, 31}},
  {'M', {17, 27, 21, 21, 17, 17, 17}}, {'N', {17, 17, 25, 21, 19, 17, 17}}, {'O', {14, 17, 17, 17, 17, 17, 14}},
  {'P', {30, 17, 17, 30, 16, 16, 16}}, {'Q', {14, 17, 17, 17, 21, 18, 13}}, {'R', {30, 17, 17, 30, 20, 18, 17}},
  {'S', {15, 16, 16, 14, 1, 1, 30}}, {'T', {31, 4, 4, 4, 4, 4, 4}}, {'U', {17, 17, 17, 17, 17, 17, 14}},
  {'V', {17, 17, 17, 17, 17, 10, 4}}, {'W', {17, 17, 17, 21, 21, 21, 10}}, {'X', {17, 17, 10, 4, 10, 17, 17}},
  {'Y', {17, 17, 10, 4, 4, 4, 4}}, {'Z', {31, 1, 2, 4, 8, 16, 31}}, {'0', {14, 17, 19, 21, 25, 17, 14}},
  {'1', {4, 12, 4, 4, 4, 4, 14}}, {'2', {14, 17, 1, 2, 4, 8, 31}}, {'3', {31, 2, 4, 2, 1, 17, 14}},
  {'4', {2, 6, 10, 18, 31, 2, 2}}, {'5', {31, 16, 30, 1, 1, 17, 14}}, {'6', {6, 8, 16, 30, 17, 17, 14}},
  {'7', {31, 1, 2, 4, 8, 8, 8}}, {'8', {14, 17, 17, 14, 17, 17, 14}}, {'9', {14, 17, 17, 15, 1, 2, 12}},
  {'#', {10, 10, 31, 10, 31, 10, 10}}, {'.', {0, 0, 0, 0, 0, 12, 12}}, {'/', {1, 1, 2, 4, 8, 16, 16}},
  {'-', {0, 0, 0, 31, 0, 0, 0}}, {'+', {0, 4, 4, 31, 4, 4, 0}}, {'%', {24, 25, 2, 4, 8, 19, 3}},
  {':', {0, 12, 12, 0, 12, 12, 0}}, {'>', {8, 4, 2, 1, 2, 4, 8}}, {'<', {2, 4, 8, 16, 8, 4, 2}}, {'(', {2, 4, 8, 8, 8, 4, 2}},
  {')', {8, 4, 2, 2, 2, 4, 8}}, {'*', {0, 4, 21, 14, 21, 4, 0}}, {'=', {0, 0, 31, 0, 31, 0, 0}}};
const Glyph* glyph(char c) {
  if (c >= 'a' && c <= 'z') c = (char)(c - 32);
  for (auto& g : FONT) if (g.c == c) return &g;
  return nullptr;
}

struct Canvas {
  uint32_t* px; int w, h, stride;
  void fill(int x, int y, int ww, int hh, uint32_t c) {
    for (int j = y < 0 ? 0 : y; j < y + hh && j < h; j++) for (int i = x < 0 ? 0 : x; i < x + ww && i < w; i++) px[j * stride + i] = c;
  }
  void frame(int x, int y, int ww, int hh, uint32_t c) { fill(x, y, ww, 1, c); fill(x, y + hh - 1, ww, 1, c); fill(x, y, 1, hh, c); fill(x + ww - 1, y, 1, hh, c); }
  int text(int x, int y, const char* s, uint32_t c, int sc = 2) {
    for (; *s; s++) {
      const Glyph* g = glyph(*s);
      if (g) for (int r = 0; r < 7; r++) for (int b = 0; b < 5; b++) if (g->r[r] & (16 >> b)) fill(x + b * sc, y + r * sc, sc, sc, c);
      x += 6 * sc;
    }
    return x;
  }
  static int width(const char* s, int sc = 2) { return (int)strlen(s) * 6 * sc; }
};

inline uint32_t dim(uint32_t c, float k) {
  int r = (int)(((c >> 16) & 255) * k), g = (int)(((c >> 8) & 255) * k), b = (int)((c & 255) * k);
  return (uint32_t)((r > 255 ? 255 : r) << 16 | (g > 255 ? 255 : g) << 8 | (b > 255 ? 255 : b));
}
const uint32_t BANKCOL[4] = {0xd9600b, 0x2fb5a8, 0x7c5cff, 0xe6b422};   // naranja SH, turquesa, violeta, amarillo
const uint32_t BG = 0x101114, FG = 0xf2efe8, MUTED = 0x8a8f99;

// --------------------------------------------------------------- páginas de K1–K3
struct Page { const char* name; int p[3]; };
const Page PAGES[] = {
  {"SONIDO", {P_MODEL, P_TONE, P_CHAR}}, {"NOTAS", {P_SCALE, P_ROOT, P_OCT}}, {"TOCAR", {P_MODE, P_DECAY, P_GLIDE}},
  {"SATURACION", {P_DRIVE, P_SATTYPE, P_COMP}}, {"WAH", {P_WAH, P_WAHRATE, P_WAHDEPTH}}, {"SALIDA", {P_SUB, P_WAHRES, P_LEVEL}}};
const int NPAGES = (int)(sizeof(PAGES) / sizeof(PAGES[0]));
const char* SHORT[NP_BANK] = {"BAJO", "ESCALA", "RAIZ", "OCTAVA", "MODO", "TONO", "DECAY", "CARACTER", "SUB", "SATURA",
                              "TIPO", "COMPRES", "WAH", "RITMO", "PROFUND", "RESON", "VOLUMEN", "GLIDE"};

void valueText(int i, float v, char* out, size_t n) {
  int k = (int)(v + 0.5f);
  switch (i) {
    case P_MODEL: snprintf(out, n, "%s", MODEL_NAMES[k < 0 ? 0 : k % NMODELS]); break;
    case P_SCALE: snprintf(out, n, "%s", SCALE_NAMES[k < 0 ? 0 : k % NSCALES]); break;
    case P_ROOT: snprintf(out, n, "%s", ROOT_NAMES[k < 0 ? 0 : k % 12]); break;
    case P_OCT: snprintf(out, n, "%d", k); break;
    case P_MODE: snprintf(out, n, "%s", MODE_NAMES[k ? 1 : 0]); break;
    case P_SATTYPE: snprintf(out, n, "%s", SATTYPE_NAMES[k < 0 ? 0 : k % 3]); break;
    case P_WAH: snprintf(out, n, "%s", k == 0 ? "Off" : k == 1 ? "Envolvente" : "LFO tempo"); break;
    case P_WAHRATE: snprintf(out, n, "%s", WAHRATE_NAMES[k < 0 ? 0 : k % 9]); break;
    case P_LEVEL: { float db = v > 0.0001f ? 20.f * log10f(v / 0.8f) : -99.f; snprintf(out, n, "%+.1f dB", db); } break;
    default: snprintf(out, n, "%d%%", (int)(v * 100.f + 0.5f)); break;
  }
}
const char* noteName(int m, char* buf /* 16 */) { snprintf(buf, 16, "%s%d", ROOT_NAMES[((m % 12) + 12) % 12], m / 12 - 1); return buf; }

// --------------------------------------------------------------- la escala que deja TunerHead en la tarjeta
std::string& gPath() { static std::string p; return p; }   // ruta del .clap (clap_entry.init)
double nowSec() { return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
// «tunerhead 1», «raiz 0–11», «escala 0–9», «octava 0–3 | -1»
bool readTunerScale(int& root, int& scale, int& oct) {
  const auto pl = shpaths::find(gPath(), "BassHead");
  std::ifstream f(pl.melodee + "/SampledHead/tunerhead-escala.txt", std::ios::binary);
  if (!f) return false;
  std::stringstream ss; ss << f.rdbuf(); const std::string t = ss.str();
  if (t.compare(0, 11, "tunerhead 1") != 0) return false;
  auto num = [&](const char* key, int& out) { const size_t at = t.find(key); if (at == std::string::npos) return false; out = atoi(t.c_str() + at + strlen(key)); return true; };
  oct = -1;
  if (!num("\nraiz ", root) || !num("\nescala ", scale)) return false;
  num("\noctava ", oct);
  return root >= 0 && root < 12 && scale >= 0 && scale < NSCALES;
}

// --------------------------------------------------------------- el plugin
struct Plug {
  clap_plugin_t plugin;
  const clap_host_t* host = nullptr;
  const sample_screen_host_t* scr = nullptr; const sample_screen_host_2_t* scr2 = nullptr;
  Engine eng;
  std::atomic<float> par[NPAR];
  // pantalla
  int page = 0, presetSel = -1, viewBank = 0, drawnKey = -1; int presetOf[NBANKS] = {0, 3, 6, 9};
  std::atomic<int> sounding{-1};       // pad que suena (banco·16 + pad), del hilo de audio
  int lastLit = -2, lastLitBank = -1; uint32_t lastPads[16];
  uint32_t sinceRedraw = 0;
  char notice[48] = {0}; double noticeUntil = 0;   // aviso corto en la pantalla
  Plug() {
    for (int b = 0; b < NBANKS; b++) for (int i = 0; i < NP_BANK; i++) par[b * NP_BANK + i].store(eng.bank[b].p[i]);
  }
  float get(int b, int i) const { return par[b * NP_BANK + i].load(std::memory_order_relaxed); }
  void set(int b, int i, float v) { par[b * NP_BANK + i].store(clampf(v, PINFO[i].min, PINFO[i].max), std::memory_order_relaxed); }
};
Plug* self(const clap_plugin_t* p) { return (Plug*)p->plugin_data; }

// ---- parámetros
uint32_t params_count(const clap_plugin_t*) { return NPAR; }
bool params_info(const clap_plugin_t*, uint32_t index, clap_param_info_t* info) {
  if (index >= (uint32_t)NPAR) return false;
  int b = (int)index / NP_BANK, i = (int)index % NP_BANK; const ParamInfo& P = PINFO[i];
  memset(info, 0, sizeof(*info));
  info->id = pid(b, i);
  info->flags = CLAP_PARAM_IS_AUTOMATABLE | (P.steps ? CLAP_PARAM_IS_STEPPED : 0);
  snprintf(info->name, sizeof info->name, "%c %s", 'A' + b, P.name);
  snprintf(info->module, sizeof info->module, "Banco %c", 'A' + b);
  info->min_value = P.min; info->max_value = P.max;
  // valores de serie de cada banco (su preset)
  Engine def; info->default_value = def.bank[b].p[i];
  return true;
}
bool params_value(const clap_plugin_t* p, clap_id id, double* v) { int b, i; if (!pdec(id, b, i)) return false; *v = self(p)->get(b, i); return true; }
bool params_text(const clap_plugin_t*, clap_id id, double v, char* out, uint32_t n) { int b, i; if (!pdec(id, b, i)) return false; valueText(i, (float)v, out, n); return true; }
bool params_from_text(const clap_plugin_t*, clap_id id, const char* t, double* v) { int b, i; if (!pdec(id, b, i)) return false; *v = atof(t); return true; }
void handleEvent(Plug* s, const clap_event_header_t* h);
void params_flush(const clap_plugin_t* p, const clap_input_events_t* in, const clap_output_events_t*) {
  Plug* s = self(p); uint32_t n = in->size(in);
  for (uint32_t k = 0; k < n; k++) { auto* h = in->get(in, k); if (h->space_id == CLAP_CORE_EVENT_SPACE_ID && h->type == CLAP_EVENT_PARAM_VALUE) handleEvent(s, h); }
}
const clap_plugin_params_t PARAMS = {params_count, params_info, params_value, params_text, params_from_text, params_flush};

// ---- estado: texto «basshead 1» + una línea por valor
bool state_save(const clap_plugin_t* p, const clap_ostream_t* os) {
  Plug* s = self(p); char buf[8192]; float v[NBANKS][NP_BANK];
  for (int b = 0; b < NBANKS; b++) for (int i = 0; i < NP_BANK; i++) v[b][i] = s->get(b, i);
  int n = stateWrite(buf, sizeof buf, v, s->presetOf);
  int off = 0; while (off < n) { int64_t w = os->write(os, buf + off, n - off); if (w <= 0) return false; off += (int)w; }
  return true;
}
bool state_load(const clap_plugin_t* p, const clap_istream_t* is) {
  Plug* s = self(p); char buf[8192]; int n = 0;
  for (;;) { int64_t r = is->read(is, buf + n, sizeof buf - 1 - n); if (r < 0) return false; if (r == 0) break; n += (int)r; if (n >= (int)sizeof buf - 1) break; }
  buf[n] = 0; float v[NBANKS][NP_BANK];
  for (int b = 0; b < NBANKS; b++) for (int i = 0; i < NP_BANK; i++) v[b][i] = s->get(b, i);
  if (!stateRead(buf, v, s->presetOf)) return false;
  for (int b = 0; b < NBANKS; b++) for (int i = 0; i < NP_BANK; i++) s->set(b, i, v[b][i]);
  if (s->host) { auto* hp = (const clap_host_params_t*)s->host->get_extension(s->host, CLAP_EXT_PARAMS); if (hp) hp->rescan(s->host, CLAP_PARAM_RESCAN_VALUES); }
  if (s->scr) s->scr->redraw(s->host, 0);
  return true;
}
const clap_plugin_state_t STATE = {state_save, state_load};

// ---- puertos
uint32_t audio_count(const clap_plugin_t*, bool is_input) { return is_input ? 0 : 1; }
bool audio_get(const clap_plugin_t*, uint32_t index, bool is_input, clap_audio_port_info_t* info) {
  if (is_input || index) return false;
  memset(info, 0, sizeof(*info)); info->id = 0; snprintf(info->name, sizeof info->name, "Salida");
  info->channel_count = 2; info->flags = CLAP_AUDIO_PORT_IS_MAIN; info->port_type = CLAP_PORT_STEREO; info->in_place_pair = CLAP_INVALID_ID;
  return true;
}
const clap_plugin_audio_ports_t AUDIO = {audio_count, audio_get};
uint32_t note_count(const clap_plugin_t*, bool is_input) { return is_input ? 1 : 0; }
bool note_get(const clap_plugin_t*, uint32_t index, bool is_input, clap_note_port_info_t* info) {
  if (!is_input || index) return false;
  memset(info, 0, sizeof(*info)); info->id = 0; snprintf(info->name, sizeof info->name, "Pads");
  info->supported_dialects = CLAP_NOTE_DIALECT_CLAP | CLAP_NOTE_DIALECT_MIDI; info->preferred_dialect = CLAP_NOTE_DIALECT_MIDI;
  return true;
}
const clap_plugin_note_ports_t NOTES = {note_count, note_get};

// ---- eventos
void handleEvent(Plug* s, const clap_event_header_t* h) {
  if (h->space_id != CLAP_CORE_EVENT_SPACE_ID) return;
  switch (h->type) {
    case CLAP_EVENT_NOTE_ON: { auto* e = (const clap_event_note_t*)h; if (e->velocity <= 0) { s->eng.noteOff(e->key); break; }
      s->eng.noteOn(e->key, (float)e->velocity); s->sounding.store(e->key - 36); break; }
    case CLAP_EVENT_NOTE_OFF: { auto* e = (const clap_event_note_t*)h; s->eng.noteOff(e->key); if (s->sounding.load() == e->key - 36) s->sounding.store(-1); break; }
    case CLAP_EVENT_MIDI: { auto* e = (const clap_event_midi_t*)h; int st = e->data[0] & 0xF0, k = e->data[1], v = e->data[2];
      if (st == 0x90 && v > 0) { s->eng.noteOn(k, v / 127.f); s->sounding.store(k - 36); }
      else if (st == 0x80 || (st == 0x90 && v == 0)) { s->eng.noteOff(k); if (s->sounding.load() == k - 36) s->sounding.store(-1); }
      else if (st == 0xB0 && (k == 123 || k == 120)) s->eng.allOff();
      break; }
    case CLAP_EVENT_PARAM_VALUE: { auto* e = (const clap_event_param_value_t*)h; int b, i; if (pdec(e->param_id, b, i)) s->set(b, i, (float)e->value); break; }
    default: break;
  }
}

// ---- proceso
clap_process_status process(const clap_plugin_t* p, const clap_process_t* pr) {
  Plug* s = self(p);
  for (int b = 0; b < NBANKS; b++) for (int i = 0; i < NP_BANK; i++) s->eng.bank[b].p[i] = s->get(b, i);
  if (pr->transport) {
    auto* t = pr->transport;
    double beats = (t->flags & CLAP_TRANSPORT_HAS_BEATS_TIMELINE) ? (double)t->song_pos_beats / (double)CLAP_BEATTIME_FACTOR : s->eng.beat;
    s->eng.setTransport((t->flags & CLAP_TRANSPORT_HAS_TEMPO) ? (float)t->tempo : s->eng.bpm, beats, (t->flags & CLAP_TRANSPORT_IS_PLAYING) != 0);
  }
  uint32_t n = pr->frames_count, ne = pr->in_events ? pr->in_events->size(pr->in_events) : 0, ev = 0, pos = 0;
  float* L = pr->audio_outputs[0].data32[0]; float* R = pr->audio_outputs[0].data32[1];
  int before = s->sounding.load();
  while (pos < n) {
    while (ev < ne) { auto* h = pr->in_events->get(pr->in_events, ev); if (h->time > pos) break; handleEvent(s, h); ev++; }
    uint32_t next = n; if (ev < ne) { auto* h = pr->in_events->get(pr->in_events, ev); if (h->time < next) next = h->time; }
    s->eng.process(L + pos, (int)(next - pos)); pos = next;
  }
  while (ev < ne) handleEvent(s, pr->in_events->get(pr->in_events, ev++));
  memcpy(R, L, n * sizeof(float));
  // la pantalla y las luces siguen al pad que suena
  s->sinceRedraw += n;
  if (s->scr && (s->sounding.load() != before || s->sinceRedraw > 48000 / 10)) { s->sinceRedraw = 0; s->scr->redraw(s->host, 0); }
  return CLAP_PROCESS_CONTINUE;
}

// ---- pantalla
void sendPads(Plug* s, int bank) {
  if (!s->scr2 || !s->scr2->pads) return;
  int snd = s->sounding.load(); uint32_t col[16]; uint32_t c = BANKCOL[bank % 4];
  int sc = (int)(s->get(bank, P_SCALE) + .5f), L = scaleLen(sc < 0 ? 0 : sc % NSCALES);
  for (int i = 0; i < 16; i++) {
    bool root = (i % L) == 0;
    // 1.1.1 (petición del usuario): como en el dibujo de la pantalla, la raíz en el color del banco y las demás notas en
    // blanco tenue (antes todas del color del banco, la raíz más fuerte: en los pads apenas se distinguía); la que suena, blanca
    col[i] = (snd == bank * 16 + i) ? 0xffffff : (root ? c : 0x262626);
  }
  if (bank == s->lastLitBank && snd == s->lastLit && !memcmp(col, s->lastPads, sizeof col)) return;
  memcpy(s->lastPads, col, sizeof col); s->lastLit = snd; s->lastLitBank = bank;
  s->scr2->pads(s->host, col);
}
bool scr_draw(const void* plugin, const sample_screen_frame_t* f) {
  Plug* s = self((const clap_plugin_t*)plugin);
  int bank = f->bank >= 1 && f->bank <= NBANKS ? f->bank - 1 : (s->sounding.load() >= 0 ? s->sounding.load() / 16 : s->viewBank);
  s->viewBank = bank; sendPads(s, bank);
  Canvas C{f->pixels, (int)f->width, (int)f->height, (int)f->stride};
  uint32_t bc = BANKCOL[bank];
  C.fill(0, 0, C.w, C.h, BG);
  // cabecera: banco y bajo
  char t[64], v[32];
  C.fill(4, 4, 26, 22, bc); char bl[2] = {(char)('A' + bank), 0}; C.text(11, 8, bl, BG);
  int pr = s->presetSel >= 0 ? s->presetSel : s->presetOf[bank];
  snprintf(t, sizeof t, "%s", PRESETS[pr % NPRESETS].name);
  C.text(36, 4, t, s->presetSel >= 0 ? 0xffd028 : FG);
  if (s->presetSel >= 0) C.text(36, 20, "PULSA PARA CARGAR", 0xffd028, 1);
  else { valueText(P_MODEL, s->get(bank, P_MODEL), v, sizeof v); snprintf(t, sizeof t, "BASSHEAD  %s", v); C.text(36, 20, t, MUTED, 1); }
  // escala
  int sc = (int)(s->get(bank, P_SCALE) + .5f), root = (int)(s->get(bank, P_ROOT) + .5f), oc = (int)(s->get(bank, P_OCT) + .5f);
  snprintf(t, sizeof t, "%s %s%d", SCALE_NAMES[sc % NSCALES], ROOT_NAMES[root % 12], oc); C.text(4, 32, t, FG, 1);
  // pads (pad 1 abajo a la izquierda)
  int gx = 4, gy = 46, cw = 38, ch = (C.h - gy - 4) / 4; if (ch > 42) ch = 42;
  int snd = s->sounding.load(), L = scaleLen(sc % NSCALES);
  for (int i = 0; i < 16; i++) {
    int col = i % 4, row = 3 - i / 4, x = gx + col * cw, y = gy + row * ch;
    bool on = snd == bank * 16 + i, isRoot = (i % L) == 0;
    C.fill(x, y, cw - 3, ch - 3, on ? 0xffffff : (isRoot ? bc : 0x24262b));   // 1.1.1: los mismos colores que las luces de los pads
    char nb[16]; noteName(padNote(sc % NSCALES, root % 12, oc, i), nb);
    C.text(x + (cw - 3 - Canvas::width(nb, 1)) / 2, y + (ch - 3) / 2 - 3, nb, (on || isRoot) ? BG : FG, 1);
  }
  // página de mandos
  int rx = gx + 4 * cw + 8, rw = C.w - rx - 4;
  snprintf(t, sizeof t, "%s %d/%d", PAGES[s->page].name, s->page + 1, NPAGES); C.text(rx, 46, t, bc, 1);
  C.fill(rx, 56, rw, 1, 0x33363d);
  for (int k = 0; k < 3; k++) {
    int i = PAGES[s->page].p[k], y = 64 + k * 46;
    snprintf(t, sizeof t, "K%d %s", k + 1, SHORT[i]); C.text(rx, y, t, MUTED, 1);
    valueText(i, s->get(bank, i), v, sizeof v); for (char* q = v; *q; q++) if (*q >= 'a' && *q <= 'z') *q -= 32;
    int scl = Canvas::width(v, 2) <= rw ? 2 : 1; C.text(rx, y + 12, v, FG, scl);
    // barra del valor y dónde está el potenciómetro si todavía no lo ha alcanzado
    const ParamInfo& P = PINFO[i]; float nv = (s->get(bank, i) - P.min) / (P.max - P.min);
    C.fill(rx, y + 30, rw, 3, 0x2a2d33); C.fill(rx, y + 30, (int)(rw * nv), 3, bc);
    if (!f->pots_live[k] && f->pots[k] >= 0) C.fill(rx + (int)(rw * f->pots[k] / 127.f) - 1, y + 27, 3, 9, 0xffd028);
  }
  C.text(rx, C.h - 12, s->page == 1 ? "PUSH: ESCALA DE TUNERHEAD" : "-/+ PAGINA  RUEDA PRESET", MUTED, 1);
  if (nowSec() < s->noticeUntil && s->notice[0]) {
    int w = Canvas::width(s->notice, 1) + 16; if (w > C.w - 8) w = C.w - 8;
    int x = (C.w - w) / 2, y = C.h / 2 - 10;
    C.fill(x, y, w, 20, 0x2fd3c0); C.text(x + 8, y + 6, s->notice, BG, 1);
  }
  return true;
}
bool scr_input(const void* plugin, const sample_screen_input_t* in) {
  Plug* s = self((const clap_plugin_t*)plugin);
  int b = s->viewBank;
  if (in->kind == SAMPLE_SCREEN_STEP) { s->page = (s->page + (in->value > 0 ? 1 : NPAGES - 1)) % NPAGES; s->presetSel = -1; return true; }
  if (in->kind == SAMPLE_SCREEN_WHEEL) {
    int cur = s->presetSel >= 0 ? s->presetSel : s->presetOf[b];
    s->presetSel = ((cur + in->value) % NPRESETS + NPRESETS) % NPRESETS; return true;
  }
  if (in->kind == SAMPLE_SCREEN_PUSH) {
    if (s->presetSel < 0 && s->page == 1) {   // página NOTAS: tomar la escala que guardó TunerHead
      int root, sc, oct;
      if (!readTunerScale(root, sc, oct)) snprintf(s->notice, sizeof s->notice, "NO HAY ESCALA DE TUNERHEAD");
      else {
        s->set(b, P_SCALE, (float)sc); s->set(b, P_ROOT, (float)root); if (oct >= 0) s->set(b, P_OCT, (float)oct);
        snprintf(s->notice, sizeof s->notice, "BANCO %c: %s %s", 'A' + b, ROOT_NAMES[root], SCALE_NAMES[sc]);
        for (char* q = s->notice; *q; q++) if (*q >= 'a' && *q <= 'z') *q -= 32;
        if (s->host) { auto* hp = (const clap_host_params_t*)s->host->get_extension(s->host, CLAP_EXT_PARAMS); if (hp) hp->rescan(s->host, CLAP_PARAM_RESCAN_VALUES); }
      }
      s->noticeUntil = nowSec() + 2.0;
      if (s->scr) s->scr->redraw(s->host, 0);
      return true;
    }
    if (s->presetSel < 0) return false;
    int k = s->presetSel; s->presetOf[b] = k; s->presetSel = -1;
    for (int i = 0; i < NP_BANK; i++) if (i != P_SCALE && i != P_ROOT && i != P_OCT) s->set(b, i, PRESETS[k].v[i]);
    if (s->host) { auto* hp = (const clap_host_params_t*)s->host->get_extension(s->host, CLAP_EXT_PARAMS); if (hp) hp->rescan(s->host, CLAP_PARAM_RESCAN_VALUES); }
    return true;
  }
  return false;
}
void scr_controls(const void* plugin, uint32_t ids[3]) {
  Plug* s = self((const clap_plugin_t*)plugin);
  for (int k = 0; k < 3; k++) ids[k] = pid(s->viewBank, PAGES[s->page].p[k]);
}
const sample_screen_t SCREEN = {scr_draw, scr_input, scr_controls};

// ---- ciclo de vida
bool p_init(const clap_plugin_t* p) {
  Plug* s = self(p);
  s->scr = (const sample_screen_host_t*)s->host->get_extension(s->host, SAMPLE_SCREEN_CLAP_HOST);
  s->scr2 = (const sample_screen_host_2_t*)s->host->get_extension(s->host, SAMPLE_SCREEN_CLAP_HOST_2);
  if (s->scr2 && !s->scr) s->scr = (const sample_screen_host_t*)s->scr2;
  return true;
}
void p_destroy(const clap_plugin_t* p) { delete self(p); }
bool p_activate(const clap_plugin_t* p, double sr, uint32_t, uint32_t) { self(p)->eng.setSampleRate((float)sr); return true; }
void p_deactivate(const clap_plugin_t*) {}
bool p_start(const clap_plugin_t*) { return true; }
void p_stop(const clap_plugin_t*) {}
void p_reset(const clap_plugin_t* p) { self(p)->eng.allOff(); }
const void* p_ext(const clap_plugin_t*, const char* id) {
  if (!strcmp(id, CLAP_EXT_PARAMS)) return &PARAMS;
  if (!strcmp(id, CLAP_EXT_STATE)) return &STATE;
  if (!strcmp(id, CLAP_EXT_AUDIO_PORTS)) return &AUDIO;
  if (!strcmp(id, CLAP_EXT_NOTE_PORTS)) return &NOTES;
  if (!strcmp(id, SAMPLE_SCREEN_CLAP) || !strcmp(id, "melodee.screen/1")) return &SCREEN;
  return nullptr;
}
void p_main(const clap_plugin_t*) {}

const char* FEATURES[] = {CLAP_PLUGIN_FEATURE_INSTRUMENT, CLAP_PLUGIN_FEATURE_SYNTHESIZER, CLAP_PLUGIN_FEATURE_MONO, nullptr};
const clap_plugin_descriptor_t DESC = {CLAP_VERSION_INIT, "com.sampledhead.basshead", "BassHead", "SampledHead",
  "https://sampledhead-dot.github.io/SH-apps/", "", "", "1.2.0", "Bajos redondos y bajo real para hip hop, funk, soul, jazz, nu soul y post punk", FEATURES};

const clap_plugin_t* create(const clap_plugin_factory_t*, const clap_host_t* host, const char* id) {
  if (strcmp(id, DESC.id)) return nullptr;
  Plug* s = new Plug(); s->host = host;
  s->plugin = {&DESC, s, p_init, p_destroy, p_activate, p_deactivate, p_start, p_stop, p_reset, process, p_ext, p_main};
  return &s->plugin;
}
uint32_t f_count(const clap_plugin_factory_t*) { return 1; }
const clap_plugin_descriptor_t* f_desc(const clap_plugin_factory_t*, uint32_t i) { return i ? nullptr : &DESC; }
const clap_plugin_factory_t FACTORY = {f_count, f_desc, create};
bool e_init(const char* path) {
  gPath() = path ? path : "";
  bh::loadBajos(bh_bajos_start, (uint32_t)(bh_bajos_end - bh_bajos_start));   // 1.2.0: bajo real (va dentro del .clap)
  return true;
}
void e_deinit() {}
const void* e_factory(const char* id) { return !strcmp(id, CLAP_PLUGIN_FACTORY_ID) ? &FACTORY : nullptr; }

}  // namespace

extern "C" CLAP_EXPORT const clap_plugin_entry_t clap_entry = {CLAP_VERSION_INIT, e_init, e_deinit, e_factory};
