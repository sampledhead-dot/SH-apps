# BassHead — hoja de proyecto

Generador de bajos de Sampled Head para hip hop, trip hop, nu soul y estilos parecidos (petición del usuario, 15-12-2026).
Bajos profundos sin sub potente, que no suenen a sintetizador. Desde la 1.2.0 (17-12-2026), también bajo eléctrico real
grabado y presets para funk, soul, jazz, nu soul, post punk y otros.

## Decisiones del usuario (15-12-2026)
- **Formatos**:
  - Plugin para la MPC Sample con **Melodee**.
  - **VST3/AU**, para que un proyecto de Melodee pasado a Ableton con MPC-Head lleve el mismo plugin con todos sus parámetros.
  - **Web y apps**, con bancos exportables a Ableton, Koala, MPC Sample, SP-404MK2 y Move.
  - Podrá **sustituir al bajo de SampledHead App**.
  - El firmware de Akai no admite instrumentos: allí no se puede.
- **4 bajos, uno por banco (A–D)** (decisión del 15-12-2026, tras escuchar las demos de 8):
  - A Moog · B Rhodes · C Reese · D FM, los «más redondos».
  - Los bajos tocados (contrabajo, eléctrico con dedos o púa, lo-fi) **no le convencieron**: quedan para una versión con
    **muestras de bajo real**. El modelo de cuerda (guía de onda) está en el historial de git (commit «BassHead: motor de sonido…»).
  - Con 4 bancos encaja con Melodee (el modo Drums solo da A–D).
- **16 pads por banco en una escala**: pad 1 (abajo a la izquierda) = raíz, y sube por la escala.
- **Voz mono**: un pad corta al anterior. **One shot** o **Gate**.
- **Efectos**: saturación, compresión y wah con las **dos** opciones, envolvente por nota y LFO al tempo.

## Arquitectura
- `core/basshead.h`: el motor común (C++ de cabecera única). Lo usarán Melodee, VST3/AU y la web (compilado a WebAssembly con clang; las funciones matemáticas las da JavaScript con `BH_WASM`).
- **Notas**: 36 + 16·banco + pad (como la MPC y los Drum Rack de Ableton).
- **Parámetros por banco** (`enum P`, **no reordenar nunca**, solo añadir al final): Bajo, Escala, Raíz, Octava, Modo, Tono, Decay, Carácter, Sub, Saturación, Tipo sat, Compresión, Wah, Wah ritmo, Wah prof, Wah reso, Volumen, Glide.
- **Cuerdas** (ya no están; descripción para la versión futura):
  - Guía de onda con retardo fraccionario (paso todo de Thiran).
  - Paso bajo de un polo en el lazo, calculado para que la zona de 1 kHz se apague en un tiempo dado: los agudos se van antes que la fundamental, como en una cuerda real. Su retardo a la fundamental se descuenta para que afine.
  - Excitación de dedo o de púa, filtrada, con peine en el punto de pulsación.
  - Caída de tensión al pulsar (la nota empieza un poco alta).
  - Golpe del dedo o de la púa.
  - Pastilla (peine) en los eléctricos y cuerpo resonante en el contrabajo.
  - En Gate, al soltar, el dedo apaga la cuerda.
  - H: el mismo modelo, pasado por 26 kHz y 12 bits sin filtro (SP-1200).
- **Bajo real (1.2.0)**: ver la sección 1.2.0.
- **Rhodes**: modos (fundamental, 2.º armónico, campana inarmónica y martillo) y pastilla asimétrica.
- **Moog / Reese / FM**:
  - Osciladores con polyBLEP y deriva lenta (±3 cents).
  - Ladder no lineal de 4 polos.
  - FM de 2 operadores con realimentación.
  - Ataque de 1,5 ms para que no haya clic.
- **Cadena de cada banco**:
  1. Paso alto de 4.º orden de 70 Hz (Sub 0) a 28 Hz (Sub 1).
  2. +2 dB en 160 Hz.
  3. Wah (SVF de 280 Hz a 0,7–2,6 kHz, con envolvente o con LFO que sigue la posición del anfitrión).
  4. Saturación de cinta, válvula o fuzz.
  5. Compresor.
  6. Volumen.

## Melodee (`melodee/`)
- `basshead_clap.cpp`: CLAP instrumento, 72 parámetros (id = banco·32 + parámetro; 18 por banco), estado de texto `basshead 1`
  (línea `b <banco> <preset> <18 valores>`), puerto de notas CLAP + MIDI (preferido MIDI), salida estéreo (mono duplicado).
- Pantalla (Sample Plugin SDK, `sample.screen/1`): banco que se ve (`frame->bank`, A–D), preset, escala, 16 pads con su nota
  (pad 1 abajo a la izquierda; raíz resaltada; el que suena en el color del banco), página de K1–K3 (SONIDO, NOTAS, TOCAR,
  SATURACION, WAH, SALIDA) con la marca del potenciómetro si no ha llegado. − / + páginas, rueda = preset, pulsar = cargarlo.
  Luces de los pads (`pads()`): raíz en el color del banco, resto en blanco tenue, el que suena en blanco (1.1.1). Colores de banco: naranja SH, turquesa, violeta, amarillo.
- `build.sh`: `aarch64-linux-gnu-g++` (paquete de Ubuntu), libstdc++/libgcc estáticas, comprueba glibc ≤ 2.38. `test/host.cpp`:
  host de prueba (notas MIDI, transporte, estado, que suene en los 4 bancos): pasa en x86 y en aarch64 con qemu.
  Pantalla comprobada con `sample-preview` del SDK.
- Uso: pista de plugin › BassHead › Keys, K3 en DRUMS (notas 36–99 = A01–D16).

## VST3 / AU / Standalone (`vst/`) — 1.0.0
- JUCE 9.0.5 (como los otros plugins). `PLUGIN_MANUFACTURER_CODE Smhd`, `PLUGIN_CODE Bshd`: **no cambiarlos nunca** (de ahí sale
  el identificador VST3 que MPC-Head escribe en el .als: ABCDEF01 9182FAEB 536D6864 42736864 → campos −1412567295, −1853687061,
  1399679076, 1114859620).
- 72 parámetros (`a_model`… `d_glide`, grupos «Banco A–D»); los de valores fijos son `AudioParameterChoice`. Estado = el mismo texto
  que Melodee (`core/basshead_state.h`, común con el CLAP); al leerlo se corta en el primer `\0` (detrás va lo que añade JUCE).
- Programas = los 12 presets, en el banco que se ve. Notas 36–99 como en la MPC. Pads tocables con el ratón (`MidiKeyboardState`).
- Ventana 980×600: pestañas A–D (color del banco), preset, 4×4 pads con su nota (raíz resaltada, el que suena en blanco) y las
  6 cajas de mandos (mismas páginas que la pantalla de la MPC). Aviso de versión nueva (`UpdateBanner.h` con prefijo
  «basshead-vst-v» en las releases de SH-apps; **esas releases nunca son «latest»**: la latest es la de las apps).
- `tests/TestMain.cpp`: parámetros, sonido de los 4 bancos, mono, estado (también el de Melodee y con cola de JUCE), presets,
  rendimiento (10 s en ~0,1 s) y captura de la ventana. CI: `.github/workflows/basshead-vst.yml` (Linux pruebas; Windows y Mac
  universal, macOS ≥ 10.13 Intel / 11 Apple, firma ad-hoc).

## MPC-Head / SP Live Head (26.12.55)
- Un proyecto de Melodee con pistas de BassHead se abre con ellas (`PLGT` + `PLUG`) y al exportar a Live cada una es una pista MIDI
  con el VST3 BassHead y su estado de la MPC (`ProcessorState`), y sus clips. Opción para exportar solo las notas.
- Sin probar en Ableton Live de verdad (el formato del dispositivo sale de la plantilla de Live 12 y de Ableton-Plugin-Fixer).

## Web (`web/` → `SH-apps/basshead/`) — 1.0.0
- `core/basshead_wasm.cpp`: el motor en WebAssembly (clang `--target=wasm32 -nostdlib`, 14 KB; seno, exp, tanh… las da JS). **Sin objetos
  globales con constructor**: wasm-ld trataría el módulo como «command» y los reconstruiría en cada llamada (el motor se reiniciaba entre
  una nota y otra; pasó). El motor vive en un búfer y se construye en `init()`.
- `web/build.py` → `basshead.js` (el .wasm en base64 y las tablas — parámetros, presets, escalas, páginas — sacadas de `basshead.h`) y lo
  copia a `SH-apps/basshead/` y a `sampledhead-app/basshead/`. API: `BH.ready`, `BH.Engine` (síncrono), `BH.render` (sin tiempo real),
  `BH.node(ctx)` (AudioWorklet con las notas a su hora; el worklet carga por blob y, en file://, por data:), `BH.stateWrite/stateRead`.
  `playNote(b, nota MIDI, vel, idx)` en el motor: cualquier nota con el sonido de un banco (SampledHead App pone su escala).
- `SH-apps/basshead/index.html`: pestañas A–D, preset, BPM, pads (teclado 1234/QWER/ASDF/ZXCV, MIDI 36–99), 6 cajas de mandos, exportar
  WAV (banco o los 4, 48 kHz 16 bits, duración por nota), «Enviar a otra app…» (16 pads), guardar/abrir el sonido (.basshead = el texto de
  Melodee), autoguardado, informe de error. Móvil: pestañas abajo (Pads · Sonido · Exportar). `basshead-standalone.html` (un archivo).
- Pruebas: `tests/web_test.py` (escritorio y 360/412 px) y `tests/shapp_test.py` (SampledHead App).

## SampledHead App (26.12.57)
- BassHead es el bajo de serie (`BP.bh`); los presets clásicos y los bajos reales siguen. Ver la hoja de SampledHead App.

## 1.2.0 (17-12-2026) — bajo real (todas las plataformas)
- Petición del usuario: «se han añadido muestras de bajo real que están en el GitHub y se pueden utilizar para completar la app
  de BassHead. Añadiendo partiendo de esas muestras más presets de bajo, para hip hop, pero también para otros estilos como
  funk, soul, jazz, nu soul, post punk, etc.».
- **Decisión del usuario**: las muestras van **dentro, en todo** (Melodee, VST y web, también en el portal público), sabiendo
  que el Readme de OMB2 no da permiso para redistribuirlas. Excepción a la norma de `sampledhead-recursos`.
- **Muestras**: recurso común OMB2 (Samsara Cycle Audio), repositorio privado `sampledhead-recursos/bajo-real-omb2/`.
  `core/bajos/build_bajos.py <OMB2_*.wav> <mapa>` → `core/bajos/basshead-bajos.bin` (4 MB): mismo procesado que DarkHead
  (centrado, recorte, fundidos, inclinación de brillo del mapa, nivel igual entre zonas; RMS −14 dBFS), zonas sin transportar a
  32 kHz, notas largas cortadas a 3 s. Formato `BHB1` (cabecera de zonas y variantes + int16).
- **Bajos nuevos** (`enum Model`, añadidos al final; 13 en total): 4 Dedo, 5 Púa (Púa Larga), 6 Púa corta, 7 Púa brillante,
  8 Medio, 9 Apagado, 10 Sub redondo, 11 Sub apagado, 12 Slap y pop (Slap07, 02, 01+03, 04, 05; Pop01 aparte).
  Slap: la raíz es un término medio entre el golpe y la cola (el slap empieza alto y baja); Slap06 fuera (50 cents alto).
- **Motor** (`core/basshead.h`): `loadBajos()` lee el paquete sin copiarlo (`realBass()`, una sola en todo el programa, POD).
  Voz: zona más cercana (si empatan, la de encima), alternancias en rueda, Hermite de 4 puntos, el glide mueve el paso.
  Tono = paso bajo 250 Hz…16 kHz × velocidad (no hay capas de velocidad); Decay = caída de 80 ms a entera (×3 en Gate);
  Carácter = pegada de los primeros 25 ms; en Slap y pop, Carácter ≥ 50 % → pop en la 2.ª octava del banco. Gate: el dedo
  apaga en 50 ms. `REAL_GAIN` 1,25 (mismo nivel que los sintetizados). Techo suave al final de la cadena (por encima de 0,9).
- **22 presets nuevos** (12–33): HH dedo boom bap, HH lo-fi, HH sub redondo, HH apagado seco · Funk slap y pop, Funk solo slap,
  Funk pua con wah, Funk dedo · Soul Motown, Soul Stax, Soul apagado · Jazz dedo, Jazz fusion · Nu soul profundo, Nu soul
  apagado · Post punk pua, Post punk fuzz, Post punk corcheas · Dub profundo, Trip hop, Disco octavas, Rock medio.
  Los bancos de serie no cambian (A Moog, B Rhodes, C Reese, D FM).
- **Melodee 1.2.0**: el paquete va dentro del .clap (`.incbin`, `build.sh` con `-Wa,-I../core/bajos`), se carga en
  `clap_entry.init`. .clap de 6,4 MB, zip de 4 MB. Prueba `melodee/test/bajo_real.cpp` (rueda + PUSH, 22 presets, x86 y
  aarch64 con qemu, captura). `melodee/LEEME.txt` (el del zip) ya está en el repositorio.
- **VST 1.2.0**: `juce_add_binary_data(BassHeadBajos …)` → `BinaryData::bassheadbajos_bin`, carga una vez (`std::call_once`).
  Presets en dos grupos en el desplegable. Pruebas en `tests/TestMain.cpp` (sección «Bajo real»).
  CI 26.12.68 bien (pruebas Linux, Windows y Mac universal): release `basshead-vst-v1.2.0`; respaldo del portal actualizado.
- **Web 1.2.0**: `basshead-bajos.js` (base64) junto a `basshead.js`; `BH.ready()` lo carga (si no está, prueba el del
  portal, `BH.BAJOS_URL`); cada motor lo copia a su memoria WebAssembly (`bajosBuf`/`bajosLoad`, búfer de 5 MB) y el
  AudioWorklet lo recibe en `processorOptions.bajos`. `basshead-standalone.html` lo lleva dentro (5,5 MB). Selector de
  presets en dos grupos. Pruebas: `tests/web_bajo_real.py` (index y standalone desde file://), `web_test.py`, `shapp_test.py`.
- **SampledHead App**: solo se copia `basshead.js` (su repositorio no lleva sonidos, decisión de 26.12.67): carga
  `basshead-bajos.js` del portal; sin conexión, los presets de bajo real no suenan.
- Prueba del motor: `core/bajos/test_bajos.cpp` (afinación de cada bajo en todo el registro ≤ 15 cents, slap ≤ 20; nivel y
  pico de los 34 presets; demos WAV). Sin probar en la MPC ni en un DAW; sin escuchar (el usuario tiene las demos).

## 1.1.1 (16-12-2026) — luces de los pads (Melodee)
- Petición del usuario: «que en los pads la nota raíz saliera iluminada de otro color distinto, como sale en el dibujo de la app en la pantalla».
- `sendPads`: la raíz (y sus octavas, `i % L == 0`) en el color del banco; las demás notas 0x262626 (blanco tenue); la que suena 0xffffff.
  Antes todas en el color del banco (raíz al 90 %, resto al 22 %) y en los pads apenas se distinguían. La pantalla, igual (la que
  suena en blanco, la raíz en el color del banco con el texto oscuro). Prueba `test/escala_tunerhead.cpp` (lee las luces). Sin probar en la MPC.

## 1.1.0 (16-12-2026) — la escala de TunerHead
- Petición del usuario: poder poner en BassHead la nota y la escala que detecta TunerHead (antes SampledHead Tuner).
- Texto común (lo escriben TunerHead MPC/VST/web): `tunerhead 1` · `raiz 0–11` · `escala 0–9` (mismos índices que `SCALE_NAMES`) · `octava 0–3 | -1` · `nombre …`.
- **Melodee**: página 2 NOTAS + PUSH (sin preset elegido con la rueda) lee `<tarjeta>/Melodee/SampledHead/tunerhead-escala.txt`
  (la tarjeta se busca con `melodee/cardpaths.h`, copia del de los plugins de Melodee; la ruta llega por `clap_entry.init`) y pone
  escala, raíz y octava en el banco que se ve; aviso «BANCO C: G MENOR PENTATONICA» o «NO HAY ESCALA DE TUNERHEAD». Pie de la página: «PUSH: ESCALA DE TUNERHEAD».
  Prueba `melodee/test/escala_tunerhead.cpp` (x86, con captura).
- **VST**: botón «Tomar escala de TunerHead» (lee Documentos/SampledHead/tunerhead-escala.txt). Prueba en `tests/TestMain.cpp`.
- **Web**: botón «🎯 Tomar escala de TunerHead» (lee `localStorage['sh.tunerhead.escala']`; avisa al momento por BroadcastChannel `sh-tunerhead`).
- Sin probar en la MPC ni en un DAW.

## Estado
- 15-12-2026: motor y demos (`demos/demo.cpp`: línea de 4 compases a 88 BPM con cada bajo, sola y con batería).
  - Afinación medida correcta en los 8 bajos.
  - Sin clics al empezar ni al soltar notas.
  - El usuario se queda con los 4 redondos (15-12-2026).
  - 1.0.0 para Melodee hecha y entregada (zip), sin publicar en el portal hasta tener la web. Sin probar en la MPC real.
  - VST3/AU/Standalone 1.0.0 y MPC-Head 26.12.55 (BassHead de Melodee → Live). Sin probar en Live ni en el Mac del usuario.
  - 26.12.57: web 1.0.0, BassHead dentro de SampledHead App y publicado en el portal y la plataforma (web, MPC, VST).
- **Pendiente**:
  - Escuchar las demos del bajo real (1.2.0) y ajustar presets. Sin capas de velocidad ni contrabajo (OMB2 no tiene).
  - Ruido de cuerda (8 muestras de OMB2) sin usar todavía; las versiones Wah de OMB2 tampoco (BassHead tiene su wah).
  - App de escritorio/Android propia (necesita un repositorio «BassHead»).
