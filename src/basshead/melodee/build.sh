#!/bin/sh
# BassHead para Melodee: CLAP aarch64 (MPC Sample). libstdc++ y libgcc estáticas; comprueba que no pide glibc > 2.38.
set -e
cd "$(dirname "$0")"
OUT=${OUT:-build}; mkdir -p "$OUT"
CXX=${CXX:-aarch64-linux-gnu-g++}
$CXX -std=c++17 -O2 -ffast-math -Wa,-I../core/bajos -shared -fPIC -fvisibility=hidden -static-libstdc++ -static-libgcc basshead_clap.cpp -o "$OUT/BassHead.clap"
aarch64-linux-gnu-strip "$OUT/BassHead.clap" 2>/dev/null || true
MAXG=$(aarch64-linux-gnu-objdump -T "$OUT/BassHead.clap" | grep -o 'GLIBC_[0-9.]*' | sort -t. -k2 -n -u | tail -1)
echo "glibc máxima: $MAXG"
case "$MAXG" in GLIBC_2.39*|GLIBC_2.4[0-9]*) echo "ERROR: pide $MAXG (Melodee lleva 2.38)"; exit 1;; esac
echo "listo: $OUT/BassHead.clap"
