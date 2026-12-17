# DarkHead — hoja de proyecto

App de Sampled Head para crear canciones de **post-punk, dark wave, cold wave, goth, EBM y punk** por **escenas y clips**
(como Ableton Live / Koala / MPC Sample / SP-404MK2), con pads, generadores de batería, bajo, sinte y teclas, grabación de
loops (bajo o guitarra con el Pocket Master) y paso a Ableton. Hoja de definición completa en el proyecto «Beatmaking» de
claude.ai: `claude/DarkHead_HOJA_DE_PROYECTO.md` (decisiones, investigación, recursos).

- Web: https://sampledhead-dot.github.io/SH-apps/darkhead/ · carpeta `SH-apps/darkhead/` · tarjeta en el portal (`noApps`).
- Versión: la común de Sampled Head (`const VERSION` en `darkhead.js`; la cambia `scripts/version.py`).

## Arquitectura
- `index.html`: página, estilo (tema oscuro, pestañas grandes abajo: Escenas · Pads · Editar · Generar · Mezcla · Sonidos) y botones
  ocultos que usa el menú común.
- `dh-core.js` (`DH`): lector de zip sobre un Blob sin cargarlo entero (STORED, DEFLATE con `DecompressionStream`, ZIP64), CSV,
  MIDI (leer/escribir tipo 1, 480 PPQ), WAV 24 bits, zip STORED para exportar; **batería** (`DH.Drums`): sintética incluida
  (generada al arrancar) o **Bedroom Drummer** desde los zips FLAC del usuario (`DH.indexPack`: lee los `indice_*.csv` de cada zip;
  las muestras se descodifican a demanda con `decodeAudioData`, con capas de velocidad reducidas según la calidad: ligera 3 capas
  × 1 alternancia, normal 6 × 2, completa todas); kit por pieza como los 8 desplegables del plugin, micro Close + RVRB (sala),
  volumen/tono/pan por pieza, choke de hats y platos; **sinte polifónico** (`DH.Synth`, 15 presets de la investigación: Cuerdas Omni,
  Solina, Pad Disintegration, Juno, leads, secuencias MS-20/SH-101, Campana DX (FM), Órgano Frío, Piano Casete, Coro, Arpegio,
  Ruido); **efectos** (`DH.fx`): chorus/flanger, drive, delay ping-pong al tempo, reverb por convolución generada.
- `dh-gen.js`: escalas (menor, frigio, dórico, menor armónica, pentatónica), progresiones, **12 estilos** (Post-punk Manchester,
  The Cure oscuro, Gothic rock, Dub gótico, Cold wave, Darkwave ruso, Darkwave club, EBM, Siniestro 82/Movida, Deathrock, Punk,
  Dub punk) con su patrón de batería, de bajo (Hook, Gallup, Adams, Molchat, EBM, dub, cold wave, siniestro, deathrock, one drop,
  darkwave club) y el papel de sinte y teclas; canción por secciones (Intro, Verso, Estribillo, Verso 2, Puente, Estribillo 2,
  Final); **grooves del paquete**: los 496 MIDIs de Bedroom Drummer (solo 4/4 y por partes; se elige una canción y se usan sus
  partes, y su tempo).
- `darkhead.js`: estado, transporte (lookahead de 160 ms; los cambios de escena/clip entran al compás siguiente; modo canción
  con vueltas por escena), vistas, pads (teclado y MIDI), editor (canvas con pellizco y Ctrl+rueda), mezcla (volumen, pan, M/S,
  delay, reverb, drive, chorus, presets de efecto por pista; máster con compresor, casete y limitador), sonidos, grabación de
  loops (AudioWorklet, compensación de latencia), proyectos (IndexedDB `darkhead` sin versión fija: `projects`, `packs`),
  exportar (MIDI, WAV, pistas sueltas + MIDI en zip para Ableton) y menú común de sh-core.
- **Bajo**: el motor de BassHead (`../basshead/basshead.js` + `basshead-bajos.js`): 4 sintes y 9 bajos eléctricos reales (OMB2),
  34 presets (los «Post punk» por defecto en los estilos). En modo Gate; nota a nota con `node.on/off`; al exportar, `BH.render`.
- `darkhead-standalone.html`: todo en un archivo (lo genera `python3 scripts/build_darkhead_standalone.py`).
- Iconos: `icon-*.png` (generador común `android/scripts/iconos-logo-gen.py`, entrada `darkhead`) y `../icons/darkhead.png`.

## Reglas permanentes
- **La batería de Bedroom Drummer NUNCA va en este repositorio** (portal público; librería comprada): cada usuario carga sus zips
  (`sampledhead-recursos/bedroom-drummer/audio/`) y se guardan en su dispositivo.
- **Mapa de notas de Bedroom Drummer** dentro de la app (36 bombo, 38 caja, 57 hat cerrado…), no General MIDI: así el MIDI exportado
  va directo al plugin en Ableton (requisito del usuario: cambiar la batería por el VST en Live conservando lo hecho).
- Informe de error .txt automático y botón visible (sh-core `SH.report`). Probar en Chrome sin pantalla a 360, 412 y escritorio.
- Regla común de móvil: pestañas grandes abajo, botones ≥ 44 px, textos ≥ 12 px, pellizco en el editor, sin desplazamiento horizontal.

## Historial
- **26.12.70 (17-12-2026): primera versión de pruebas** (petición del usuario: «una primera versión de la app en la plataforma para
  ir testeando»). Escenas y clips, pads, editor, 12 estilos con canción completa, batería sintética o Bedroom Drummer (zips del
  usuario) con sus grooves MIDI, bajo con el motor de BassHead, sinte y teclas, mezcla con efectos, grabar loops, proyectos,
  exportar MIDI/WAV/pistas.
  Probado en Chrome sin pantalla (escritorio, 360×800, 412×915 y la versión de un archivo desde el disco): generar los 12 estilos,
  reproducir (las 4 pistas suenan en directo), cargar zips reales (FAT, Snappy y MIDIs: 10 mapas, 496 MIDIs, 96 muestras preparadas),
  grooves de una misma canción del paquete, exportar MIDI, WAV y pistas (sin recortes: pico ≤ −2 dB), grabar un loop con un micro
  simulado, pellizco en el editor (amplía sin tocar notas), toque que añade nota, guardar y recargar.

## Límites conocidos y pendiente
- Sin probar con oídos, en un móvil real, con el Pocket Master real ni con todos los zips de Bedroom Drummer a la vez (unos 430 MB
  en el dispositivo; en móvil, mejor cargar solo los kits que se usen).
- Notas 81 y 82 de los MIDIs de Bedroom Drummer: suenan como ride (83) y campana (86) hasta confirmarlas de oído.
- Solo 4/4. Sin automatizaciones. Grabar notas desde los pads cuantiza a semicorcheas.
- Pendiente: exportar a Ableton `.als` con el VST de Bedroom Drummer cargado y su estado (faltan dos sets de Live del usuario),
  abrir/exportar proyectos de Koala, MPC Sample y SP-404MK2, bajos sintéticos propios de DarkHead (`dhsynth`), efectos que faltan
  (flanger con resonancia, ADT, gated reverb, Time Modulator), DarkHead en sh-core («Enviar a…» desde otras apps), app de escritorio
  y Android (necesita su repositorio).
