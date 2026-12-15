// BassHead — estado guardado (común a Melodee/CLAP, VST3/AU y web). Texto, para que lo lean todas las versiones:
//   basshead 1
//   b <banco> <preset> <18 valores en el orden de enum P>
// Una versión que no conozca un valor del final lo ignora; uno que falte se queda como estaba.
#pragma once
#include "basshead.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace bh {

// escribe el estado en buf (termina en \0); devuelve los bytes escritos (sin el \0)
inline int stateWrite(char* buf, int size, const float par[NBANKS][NP_BANK], const int presetOf[NBANKS]) {
  int n = snprintf(buf, (size_t)size, "basshead 1\n");
  for (int b = 0; b < NBANKS && n < size; b++) {
    n += snprintf(buf + n, (size_t)(size - n), "b %d %d", b, presetOf[b]);
    for (int i = 0; i < NP_BANK && n < size; i++) n += snprintf(buf + n, (size_t)(size - n), " %.5f", par[b][i]);
    if (n < size) n += snprintf(buf + n, (size_t)(size - n), "\n");
  }
  return n < size ? n : size - 1;
}

// lee el estado (texto terminado en \0); los valores se recortan a su rango. false si no es de BassHead.
inline bool stateRead(const char* text, float par[NBANKS][NP_BANK], int presetOf[NBANKS]) {
  if (!text || strncmp(text, "basshead", 8)) return false;
  const char* line = strchr(text, '\n');
  while (line && *line) {
    line++; int b, pr, used = 0;
    if (sscanf(line, "b %d %d%n", &b, &pr, &used) >= 2 && b >= 0 && b < NBANKS) {
      presetOf[b] = pr < 0 ? 0 : pr % NPRESETS; const char* q = line + used;
      for (int i = 0; i < NP_BANK; i++) {
        char* e; float v = strtof(q, &e); if (e == q) break;
        par[b][i] = clampf(v, PINFO[i].min, PINFO[i].max); q = e;
      }
    }
    line = strchr(line, '\n');
  }
  return true;
}

}  // namespace bh
