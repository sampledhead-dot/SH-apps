// BassHead para la web: el motor común compilado a WebAssembly (sin biblioteca de C; las funciones matemáticas las da JS).
//   clang --target=wasm32 -O2 -nostdlib -fno-exceptions -fno-rtti -Wl,--no-entry -Wl,--export-dynamic -Wl,--allow-undefined
// Cada instancia del módulo es un motor (un BassHead mono con sus 4 bancos).
#define BH_WASM 1
#include "basshead.h"

extern "C" {
void* memset(void* d, int c, unsigned long n) { unsigned char* p = (unsigned char*)d; while (n--) *p++ = (unsigned char)c; return d; }
void* memcpy(void* d, const void* s, unsigned long n) { unsigned char* p = (unsigned char*)d; const unsigned char* q = (const unsigned char*)s; while (n--) *p++ = *q++; return d; }
}

// Sin objetos globales con constructor: wasm-ld trataría el módulo como «command» y volvería a construirlos en cada llamada
// (el motor se reiniciaba entre una nota y la siguiente). El motor vive en un búfer y se construye en init().
inline void* operator new(unsigned long, void* p) noexcept { return p; }
alignas(16) static unsigned char EBUF[sizeof(bh::Engine)];
#define E (*reinterpret_cast<bh::Engine*>(EBUF))
static float OUT[1024];
// 1.2.0: el paquete de bajo real (basshead-bajos.bin) lo copia JS aquí (bajosBuf) y luego llama a bajosLoad(n)
alignas(16) static unsigned char BAJOS[5u << 20];

extern "C" {
__attribute__((export_name("init"))) void w_init(float sr) { new (EBUF) bh::Engine(); E.setSampleRate(sr); }
__attribute__((export_name("set"))) void w_set(int b, int i, float v) { if (b >= 0 && b < bh::NBANKS && i >= 0 && i < bh::NP_BANK) E.bank[b].p[i] = bh::clampf(v, bh::PINFO[i].min, bh::PINFO[i].max); }
__attribute__((export_name("get"))) float w_get(int b, int i) { return (b >= 0 && b < bh::NBANKS && i >= 0 && i < bh::NP_BANK) ? E.bank[b].p[i] : 0.f; }
__attribute__((export_name("preset"))) void w_preset(int b, int k) { if (b >= 0 && b < bh::NBANKS) E.bank[b].preset(k); }
__attribute__((export_name("noteOn"))) void w_noteOn(int note, float vel) { E.noteOn(note, vel); }
__attribute__((export_name("noteOff"))) void w_noteOff(int note) { E.noteOff(note); }
__attribute__((export_name("play"))) void w_play(int b, int note, float vel, int idx) { E.playNote(b, note, vel, idx); }
__attribute__((export_name("release"))) void w_release(int idx) { E.releaseIdx(idx); }
__attribute__((export_name("allOff"))) void w_allOff() { E.allOff(); }
__attribute__((export_name("transport"))) void w_transport(float bpm, double beat, int playing) { E.setTransport(bpm, beat, playing != 0); }
__attribute__((export_name("process"))) float* w_process(int n) { if (n > 1024) n = 1024; E.process(OUT, n); return OUT; }
__attribute__((export_name("sounding"))) int w_sounding() { return E.curIdx; }
__attribute__((export_name("bajosBuf"))) unsigned char* w_bajosBuf() { return BAJOS; }
__attribute__((export_name("bajosCap"))) int w_bajosCap() { return (int)sizeof(BAJOS); }
__attribute__((export_name("bajosLoad"))) int w_bajosLoad(int n) { return n > 0 && n <= (int)sizeof(BAJOS) ? bh::loadBajos(BAJOS, (uint32_t)n) : 0; }
__attribute__((export_name("padNote"))) int w_padNote(int sc, int root, int oct, int pad) { return bh::padNote(sc, root, oct, pad); }
}
