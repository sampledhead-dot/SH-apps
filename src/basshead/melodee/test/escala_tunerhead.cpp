// Prueba: BassHead toma la escala que guardó TunerHead (página NOTAS + PUSH). Uso: escala_tunerhead <BassHead.clap> <captura.ppm>
#include "../third_party/clap/clap.h"
#include "../third_party/sample_screen.h"
#include <dlfcn.h>
#include <cstdio>
#include <cstring>
#include <vector>
static void rd(const void*, uint32_t) {}
static void ky(const void*, uint32_t) {}
static uint32_t lit[16]; static int litCalls = 0;
static void pd(const void*, const uint32_t c[16]) { memcpy(lit, c, sizeof lit); ++litCalls; }
static sample_screen_host_t sh = { rd, ky };
static sample_screen_host_2_t sh2 = { rd, ky, pd };
static const void* ext(const clap_host*, const char* id) { return !strcmp(id, SAMPLE_SCREEN_CLAP_HOST) ? (const void*)&sh : !strcmp(id, SAMPLE_SCREEN_CLAP_HOST_2) ? (const void*)&sh2 : nullptr; }
static void noop(const clap_host*) {}
static clap_host host = { CLAP_VERSION_INIT, nullptr, "t", "", "", "1", ext, noop, noop, noop };
int main(int, char** argv) {
  void* so = dlopen(argv[1], RTLD_NOW); if (!so) { printf("%s\n", dlerror()); return 1; }
  auto* e = (const clap_plugin_entry*)dlsym(so, "clap_entry"); e->init(argv[1]);
  auto* f = (const clap_plugin_factory*)e->get_factory(CLAP_PLUGIN_FACTORY_ID);
  auto* p = f->create_plugin(f, &host, "com.sampledhead.basshead"); p->init(p); p->activate(p, 48000, 1, 512);
  auto* s = (const sample_screen_t*)p->get_extension(p, SAMPLE_SCREEN_CLAP);
  auto* par = (const clap_plugin_params*)p->get_extension(p, CLAP_EXT_PARAMS);
  std::vector<uint32_t> px(320 * 218);
  sample_screen_frame_t fr {}; fr.pixels = px.data(); fr.width = 320; fr.height = 218; fr.stride = 320; fr.bank = 3; // banco C
  for (int q = 0; q < 3; ++q) { fr.pots[q] = -1; fr.pots_live[q] = 1; }
  s->draw(p, &fr);
  auto show = [&](const char* t) { double sc, ro, oc; par->get_value(p, 2 * 32 + 1, &sc); par->get_value(p, 2 * 32 + 2, &ro); par->get_value(p, 2 * 32 + 3, &oc);
    printf("%s: banco C escala %g raiz %g octava %g\n", t, sc, ro, oc); };
  show("antes");
  sample_screen_input_t in {}; in.kind = SAMPLE_SCREEN_STEP; in.value = 1; s->input(p, &in);   // página NOTAS
  in = {}; in.kind = SAMPLE_SCREEN_PUSH; s->input(p, &in);
  show("después");
  s->draw(p, &fr);
  // luces de los pads (pad 1 abajo a la izquierda): la raíz en el color del banco, las demás en blanco tenue
  printf("luces (%d envíos):", litCalls); for (int i = 0; i < 16; ++i) printf(" %06x", lit[i]); printf("\n");
  FILE* o = fopen(argv[2], "wb"); fprintf(o, "P6 320 218 255\n");
  for (uint32_t c : px) { unsigned char rgb[3] = { (unsigned char)(c >> 16), (unsigned char)(c >> 8), (unsigned char)c }; fwrite(rgb, 1, 3, o); }
  fclose(o); p->destroy(p); return 0;
}
