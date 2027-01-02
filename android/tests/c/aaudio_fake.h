/* AAudio de mentira para probar sh_pads.c en el ordenador */
#include <stdint.h>
typedef int32_t aaudio_result_t; typedef int32_t aaudio_data_callback_result_t;
typedef struct AAudioStreamStruct { int rate, burst, cap, size, xruns, sharing, perf, fmt; int64_t fp, tn; } AAudioStream;
typedef struct AAudioStreamBuilderStruct { int sharing, perf, rate; void *cb, *err; } AAudioStreamBuilder;
typedef aaudio_data_callback_result_t (*AAudioStream_dataCallback)(AAudioStream*, void*, void*, int32_t);
typedef void (*AAudioStream_errorCallback)(AAudioStream*, void*, aaudio_result_t);
enum { AAUDIO_OK = 0, AAUDIO_ERROR_DISCONNECTED = -899, AAUDIO_CALLBACK_RESULT_CONTINUE = 0, AAUDIO_DIRECTION_OUTPUT = 0,
  AAUDIO_PERFORMANCE_MODE_LOW_LATENCY = 12, AAUDIO_SHARING_MODE_EXCLUSIVE = 0, AAUDIO_SHARING_MODE_SHARED = 1, AAUDIO_FORMAT_PCM_FLOAT = 2,
  AAUDIO_USAGE_GAME = 14, AAUDIO_CONTENT_TYPE_MUSIC = 2 };
#define JNIEXPORT
#define JNICALL
typedef struct JNINativeInterface_ *JNIEnv_; typedef void *JNIEnv; typedef void *jclass; typedef int jint; typedef unsigned char jboolean; typedef double jdouble; typedef float jfloat; typedef void *jfloatArray; typedef void *jstring;
#define JNI_TRUE 1
#define JNI_FALSE 0
extern int FAKE_EXCL, FAKE_BURST, FAKE_RATE; extern AAudioStream FAKE_ST; extern int64_t FAKE_NOW_FP;
static inline aaudio_result_t AAudio_createStreamBuilder(AAudioStreamBuilder **b) { static AAudioStreamBuilder B; *b = &B; return 0; }
static inline void AAudioStreamBuilder_setDirection(AAudioStreamBuilder *b, int d) { (void) b; (void) d; }
static inline void AAudioStreamBuilder_setPerformanceMode(AAudioStreamBuilder *b, int m) { b->perf = m; }
static inline void AAudioStreamBuilder_setSharingMode(AAudioStreamBuilder *b, int m) { b->sharing = m; }
static inline void AAudioStreamBuilder_setFormat(AAudioStreamBuilder *b, int f) { (void) b; (void) f; }
static inline void AAudioStreamBuilder_setChannelCount(AAudioStreamBuilder *b, int c) { (void) b; (void) c; }
static inline void AAudioStreamBuilder_setSampleRate(AAudioStreamBuilder *b, int r) { b->rate = r; }
static inline void AAudioStreamBuilder_setUsage(AAudioStreamBuilder *b, int u) { (void) b; (void) u; }
static inline void AAudioStreamBuilder_setContentType(AAudioStreamBuilder *b, int u) { (void) b; (void) u; }
static inline void AAudioStreamBuilder_setDataCallback(AAudioStreamBuilder *b, AAudioStream_dataCallback f, void *u) { (void) b; (void) f; (void) u; }
static inline void AAudioStreamBuilder_setErrorCallback(AAudioStreamBuilder *b, AAudioStream_errorCallback f, void *u) { (void) b; (void) f; (void) u; }
static inline aaudio_result_t AAudioStreamBuilder_openStream(AAudioStreamBuilder *b, AAudioStream **s) {
  FAKE_ST.rate = b->rate ? b->rate : FAKE_RATE; FAKE_ST.burst = FAKE_BURST; FAKE_ST.cap = FAKE_BURST * 16; FAKE_ST.size = FAKE_BURST * 8;
  FAKE_ST.sharing = (b->sharing == AAUDIO_SHARING_MODE_EXCLUSIVE && FAKE_EXCL) ? AAUDIO_SHARING_MODE_EXCLUSIVE : AAUDIO_SHARING_MODE_SHARED;
  FAKE_ST.perf = AAUDIO_PERFORMANCE_MODE_LOW_LATENCY; FAKE_ST.fmt = AAUDIO_FORMAT_PCM_FLOAT; *s = &FAKE_ST; return 0; }
static inline aaudio_result_t AAudioStreamBuilder_delete(AAudioStreamBuilder *b) { (void) b; return 0; }
static inline int AAudioStream_getSampleRate(AAudioStream *s) { return s->rate; }
static inline int AAudioStream_getSharingMode(AAudioStream *s) { return s->sharing; }
static inline int AAudioStream_getPerformanceMode(AAudioStream *s) { return s->perf; }
static inline int AAudioStream_getFormat(AAudioStream *s) { return s->fmt; }
static inline int AAudioStream_getFramesPerBurst(AAudioStream *s) { return s->burst; }
static inline int AAudioStream_getBufferCapacityInFrames(AAudioStream *s) { return s->cap; }
static inline int AAudioStream_getBufferSizeInFrames(AAudioStream *s) { return s->size; }
static inline int AAudioStream_setBufferSizeInFrames(AAudioStream *s, int n) { s->size = n; return n; }
static inline int AAudioStream_getXRunCount(AAudioStream *s) { return s->xruns; }
static inline aaudio_result_t AAudioStream_requestStart(AAudioStream *s) { (void) s; return 0; }
static inline aaudio_result_t AAudioStream_requestStop(AAudioStream *s) { (void) s; return 0; }
static inline aaudio_result_t AAudioStream_requestPause(AAudioStream *s) { (void) s; return 0; }
static inline aaudio_result_t AAudioStream_close(AAudioStream *s) { (void) s; return 0; }
static inline aaudio_result_t AAudioStream_getTimestamp(AAudioStream *s, int clk, int64_t *fp, int64_t *tn) { (void) clk; *fp = s->fp; *tn = s->tn; return s->tn ? 0 : -1; }
