#!/bin/sh
# Pruebas del sonido nativo de la app de Android en el ordenador (27.01.10):
#  · C:    sh_pads.c con un AAudio falso (ASan/UBSan): voces, filtro, tope, y el puente (audio de la web por trozos).
#  · Java: PadMixer y PadStream; PadEngine con sh_pads.c compilado como librería JNI del ordenador (cambio de salida en la app única).
#  · Web:  SHNat (sh-core/sh-pads.js) con un SHPads falso en Chrome sin pantalla: muestras tras un cambio de salida y el puente.
# Uso: sh android/tests/run.sh   (necesita gcc, un JDK, Python con Playwright y Chrome; CHROME=/ruta/al/chrome si no está en /usr/bin)
set -e
cd "$(dirname "$0")"; O=${TMPDIR:-/tmp}/sh-native-tests; rm -rf "$O"; mkdir -p "$O/out"
echo "== C"; for t in t ts; do gcc -DSH_HOST_TEST -O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer -Ic c/$t.c -o "$O/$t" -lm -lpthread; ASAN_OPTIONS=detect_leaks=0 "$O/$t" | grep -E "✘|FALLOS"; done
echo "== Java"; JH=$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")
gcc -shared -fPIC -O1 -I"$JH/include" -I"$JH/include/linux" -Ijava/jnihost ../template/app/src/main/cpp/sh_pads.c java/fakeglob.c -o "$O/libshpads.so" -lm -lpthread
S=../template/app/src/main/java/com/sampledhead/shell
javac -nowarn -d "$O/out" $(find java/stub -name '*.java') $S/PadEngine.java $S/PadMixer.java $S/PadStream.java java/t/*.java 2>&1 | grep -v "Picked up" || true
for c in T com.sampledhead.shell.TS com.sampledhead.shell.HT; do java -Dstdout.encoding=UTF-8 -Djava.library.path="$O" -cp "$O/out" $c 2>&1 | grep -v "Picked up" | grep -E "✘|FALLOS" || echo "$c: FALLOS 0"; done
echo "== Web"; python3 web/run.py | tail -1
