// Prueba del bajo real en el CLAP (1.2.0): cada preset nuevo se carga con la rueda y PUSH en la pantalla, se tocan pads del
// banco A por MIDI y tiene que sonar (sin NaN, pico razonable). Guarda una captura con el preset de nombre más largo.
//   g++ -O2 test/bajo_real.cpp -o /tmp/bajo_real -ldl && /tmp/bajo_real <BassHead.clap> <captura.ppm>
#include "../third_party/clap/clap.h"
#include "../third_party/sample_screen.h"
#include <dlfcn.h>
#include <cstdio>
#include <cstring>
#include <cmath>
#include <vector>
static void rd(const void*, uint32_t) {}
static void ky(const void*, uint32_t) {}
static void pd(const void*, const uint32_t[16]) {}
static sample_screen_host_t sh = {rd, ky};
static sample_screen_host_2_t sh2 = {rd, ky, pd};
static const void* ext(const clap_host*, const char* id) { return !strcmp(id, SAMPLE_SCREEN_CLAP_HOST) ? (const void*)&sh : !strcmp(id, SAMPLE_SCREEN_CLAP_HOST_2) ? (const void*)&sh2 : nullptr; }
static void noop(const clap_host*) {}
static clap_host host = {CLAP_VERSION_INIT, nullptr, "t", "", "", "1", ext, noop, noop, noop};
struct Evs { std::vector<clap_event_midi_t> m; };
static uint32_t esize(const clap_input_events_t* l) { return ((Evs*)l->ctx)->m.size(); }
static const clap_event_header_t* eget(const clap_input_events_t* l, uint32_t i) { return &((Evs*)l->ctx)->m[i].header; }
int main(int, char** argv) {
  void* so = dlopen(argv[1], RTLD_NOW); if (!so) { printf("%s\n", dlerror()); return 1; }
  auto* e = (const clap_plugin_entry*)dlsym(so, "clap_entry"); e->init(argv[1]);
  auto* f = (const clap_plugin_factory*)e->get_factory(CLAP_PLUGIN_FACTORY_ID);
  auto* p = f->create_plugin(f, &host, "com.sampledhead.basshead"); p->init(p); p->activate(p, 48000, 1, 256); p->start_processing(p);
  auto* s = (const sample_screen_t*)p->get_extension(p, SAMPLE_SCREEN_CLAP);
  auto* par = (const clap_plugin_params*)p->get_extension(p, CLAP_EXT_PARAMS);
  std::vector<uint32_t> px(320 * 218);
  sample_screen_frame_t fr{}; fr.pixels = px.data(); fr.width = 320; fr.height = 218; fr.stride = 320; fr.bank = 1;   // banco A
  for (int q = 0; q < 3; ++q) { fr.pots[q] = -1; fr.pots_live[q] = 1; }
  float L[256], R[256]; float* outs[2] = {L, R}; clap_audio_buffer_t ob = {}; ob.data32 = outs; ob.channel_count = 2;
  Evs ev; clap_input_events_t in = {&ev, esize, eget};
  auto midi = [&](int st, int k, int v) { clap_event_midi_t m = {}; m.header.size = sizeof m; m.header.space_id = CLAP_CORE_EVENT_SPACE_ID; m.header.type = CLAP_EVENT_MIDI; m.data[0] = st; m.data[1] = k; m.data[2] = v; ev.m.push_back(m); };
  int cur = 0, ok = 1;
  for (int k = 12; k < 34; k++) {
    s->draw(p, &fr);
    sample_screen_input_t ip{}; ip.kind = SAMPLE_SCREEN_WHEEL; ip.value = k - cur; s->input(p, &ip);
    ip = {}; ip.kind = SAMPLE_SCREEN_PUSH; s->input(p, &ip); cur = k;
    double model; par->get_value(p, 0, &model); char mt[64]; par->value_to_text(p, 0, model, mt, 64);
    double en = 0, pk = 0; bool nan = false;
    for (int blk = 0; blk < 360; blk++) {      // 6 notas de 0,32 s
      ev.m.clear();
      if (blk % 60 == 0) midi(0x90, 36 + (blk / 60) * 2, 100);
      if (blk % 60 == 45) midi(0x80, 36 + (blk / 60) * 2, 0);
      clap_process_t pr = {}; pr.frames_count = 256; pr.audio_outputs = &ob; pr.audio_outputs_count = 1; pr.in_events = &in;
      p->process(p, &pr);
      for (int i = 0; i < 256; i++) { if (!std::isfinite(L[i])) nan = true; en += L[i] * L[i]; pk = fmax(pk, fabs(L[i])); }
    }
    double rms = 10 * log10(en / (360 * 256) + 1e-12);
    bool good = !nan && pk > 0.05 && pk <= 1.0001 && rms > -40;
    if (!good) ok = 0;
    printf("preset %2d  bajo %-13s RMS %6.1f dB  pico %.2f %s\n", k, mt, rms, pk, good ? "" : "MAL");
    if (k == 29) { s->draw(p, &fr); FILE* o = fopen(argv[2], "wb"); fprintf(o, "P6 320 218 255\n");
      for (uint32_t c : px) { unsigned char rgb[3] = {(unsigned char)(c >> 16), (unsigned char)(c >> 8), (unsigned char)c}; fwrite(rgb, 1, 3, o); } fclose(o); }
  }
  p->stop_processing(p); p->deactivate(p); p->destroy(p);
  printf(ok ? "TODO BIEN\n" : "FALLO\n"); return ok ? 0 : 1;
}
