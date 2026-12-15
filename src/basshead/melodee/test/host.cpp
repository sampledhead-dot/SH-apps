// Prueba de BassHead (CLAP) en el ordenador: notas por MIDI y por CLAP, transporte, estado y que suene lo que debe.
#include "../third_party/clap/clap.h"
#include <dlfcn.h>
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <vector>
#include <string>
static const void* hext(const clap_host_t*, const char*) { return nullptr; }
static void hnop(const clap_host_t*) {}
static clap_host_t H = {CLAP_VERSION_INIT, nullptr, "test", "sh", "", "1", hext, hnop, hnop, hnop};
struct Evs { std::vector<clap_event_midi_t> m; };
static uint32_t esize(const clap_input_events_t* l) { return ((Evs*)l->ctx)->m.size(); }
static const clap_event_header_t* eget(const clap_input_events_t* l, uint32_t i) { return &((Evs*)l->ctx)->m[i].header; }
static std::string blob;
static int64_t ow(const clap_ostream_t*, const void* b, uint64_t n) { blob.append((const char*)b, n); return n; }
static size_t rp = 0;
static int64_t ir(const clap_istream_t*, void* b, uint64_t n) { size_t k = std::min<size_t>(n, blob.size() - rp); memcpy(b, blob.data() + rp, k); rp += k; return k; }
int main(int argc, char** argv) {
  void* so = dlopen(argc > 1 ? argv[1] : "/tmp/BassHead.clap", RTLD_NOW); if (!so) { printf("dlopen: %s\n", dlerror()); return 1; }
  auto* entry = (const clap_plugin_entry_t*)dlsym(so, "clap_entry"); entry->init("");
  auto* fac = (const clap_plugin_factory_t*)entry->get_factory(CLAP_PLUGIN_FACTORY_ID);
  auto* pl = fac->create_plugin(fac, &H, fac->get_plugin_descriptor(fac, 0)->id); pl->init(pl); pl->activate(pl, 48000, 32, 512); pl->start_processing(pl);
  auto* params = (const clap_plugin_params_t*)pl->get_extension(pl, CLAP_EXT_PARAMS);
  auto* state = (const clap_plugin_state_t*)pl->get_extension(pl, CLAP_EXT_STATE);
  printf("parámetros: %u\n", params->count(pl));
  float L[256], R[256]; float* outs[2] = {L, R}; clap_audio_buffer_t ob = {}; ob.data32 = outs; ob.channel_count = 2;
  clap_event_transport_t tr = {}; tr.flags = CLAP_TRANSPORT_HAS_TEMPO | CLAP_TRANSPORT_IS_PLAYING | CLAP_TRANSPORT_HAS_BEATS_TIMELINE; tr.tempo = 90;
  Evs ev; clap_input_events_t in = {&ev, esize, eget};
  auto midi = [&](int st, int k, int v, int t) { clap_event_midi_t m = {}; m.header.size = sizeof m; m.header.time = t; m.header.space_id = CLAP_CORE_EVENT_SPACE_ID; m.header.type = CLAP_EVENT_MIDI; m.data[0] = st; m.data[1] = k; m.data[2] = v; ev.m.push_back(m); };
  int ok = 1;
  for (int bank = 0; bank < 4; bank++) {
    double e = 0, pk = 0; int zc = 0; float prev = 0;
    for (int blk = 0; blk < 300; blk++) {    // 1,6 s
      ev.m.clear(); if (blk == 0) midi(0x90, 36 + 16 * bank, 110, 5); if (blk == 150) midi(0x80, 36 + 16 * bank, 0, 0);
      tr.song_pos_beats = (clap_beattime)((blk * 256 / 48000.0) * 1.5 * CLAP_BEATTIME_FACTOR);
      clap_process_t pr = {}; pr.frames_count = 256; pr.audio_outputs = &ob; pr.audio_outputs_count = 1; pr.in_events = &in; pr.transport = &tr;
      pl->process(pl, &pr);
      for (int i = 0; i < 256; i++) { e += L[i] * L[i]; pk = fmax(pk, fabs(L[i])); if (blk > 10 && blk < 100 && ((prev < 0) != (L[i] < 0))) zc++; prev = L[i]; if (L[i] != R[i] || std::isnan(L[i])) ok = 0; }
    }
    double f = zc / 2.0 / (89 * 256 / 48000.0);
    printf("banco %c: pico %.2f, energía %.1f, ~%.0f Hz por cruces\n", 'A' + bank, pk, e, f);
    if (pk < 0.05 || pk > 4) ok = 0;
  }
  // estado: cambiar un valor, guardar, cambiarlo, cargar
  clap_event_param_value_t pv = {}; pv.header.size = sizeof pv; pv.header.space_id = CLAP_CORE_EVENT_SPACE_ID; pv.header.type = CLAP_EVENT_PARAM_VALUE; pv.param_id = 32 * 2 + 5; pv.value = 0.77;
  struct PE { std::vector<clap_event_param_value_t> v; } pe; pe.v.push_back(pv);
  clap_input_events_t pin = {&pe, [](const clap_input_events_t* l) { return (uint32_t)((PE*)l->ctx)->v.size(); }, [](const clap_input_events_t* l, uint32_t i) -> const clap_event_header_t* { return &((PE*)l->ctx)->v[i].header; }};
  clap_output_events_t pout = {nullptr, [](const clap_output_events_t*, const clap_event_header_t*) { return true; }};
  params->flush(pl, &pin, &pout);
  clap_ostream_t os = {nullptr, ow}; state->save(pl, &os);
  pe.v[0].value = 0.1; params->flush(pl, &pin, &pout);
  double v; clap_istream_t is = {nullptr, ir}; state->load(pl, &is); params->get_value(pl, 32 * 2 + 5, &v);
  printf("estado: %s (tono C = %.2f)\n", fabs(v - 0.77) < 1e-3 ? "bien" : "MAL", v); if (fabs(v - 0.77) > 1e-3) ok = 0;
  char txt[64]; params->value_to_text(pl, 32 * 0 + 0, 0, txt, 64); printf("texto: %s\n", txt);
  pl->stop_processing(pl); pl->deactivate(pl); pl->destroy(pl); entry->deinit();
  printf(ok ? "TODO BIEN\n" : "FALLO\n"); return ok ? 0 : 1;
}
