# 27.01.8: motor de sonido por AAudio (sh_pads.c). Solo se usa si la web abre SHPads; si no carga, PadEngine sigue con AudioTrack.
cmake_minimum_required(VERSION 3.22.1)
project(shpads C)
add_library(shpads SHARED sh_pads.c)
target_compile_options(shpads PRIVATE -O2 -Wall -ffast-math)
target_link_libraries(shpads aaudio log m)
