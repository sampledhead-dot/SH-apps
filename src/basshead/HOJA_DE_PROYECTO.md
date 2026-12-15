# BassHead — hoja de proyecto

Generador de bajos de Sampled Head para hip hop, trip hop, nu soul y estilos parecidos (petición del usuario, 15-12-2026).
Bajos profundos sin sub potente, que no suenen a sintetizador.

## Decisiones del usuario (15-12-2026)
- **Formatos**:
  - Plugin para la MPC Sample con **Melodee**.
  - **VST3/AU**, para que un proyecto de Melodee pasado a Ableton con MPC-Head lleve el mismo plugin con todos sus parámetros.
  - **Web y apps**, con bancos exportables a Ableton, Koala, MPC Sample, SP-404MK2 y Move.
  - Podrá **sustituir al bajo de SampledHead App**.
  - El firmware de Akai no admite instrumentos: allí no se puede.
- **8 bajos, uno por banco (A–H)**:
  - A contrabajo · B eléctrico con dedos · C eléctrico con púa apagado · D Moog · E Rhodes · F Reese · G FM · H lo-fi SP-1200.
  - Todos se pueden cambiar. Ninguno debe sonar sintético.
- **16 pads por banco en una escala**: pad 1 (abajo a la izquierda) = raíz, y sube por la escala.
- **Voz mono**: un pad corta al anterior. **One shot** o **Gate**.
- **Efectos**: saturación, compresión y wah con las **dos** opciones, envolvente por nota y LFO al tempo.

## Arquitectura
- `core/basshead.h`: el motor común (C++ de cabecera única). Lo usarán Melodee, VST3/AU y la web (compilado a WebAssembly con clang; las funciones matemáticas las da JavaScript con `BH_WASM`).
- **Notas**: 36 + 16·banco + pad (como la MPC y los Drum Rack de Ableton).
- **Parámetros por banco** (`enum P`, **no reordenar nunca**, solo añadir al final): Bajo, Escala, Raíz, Octava, Modo, Tono, Decay, Carácter, Sub, Saturación, Tipo sat, Compresión, Wah, Wah ritmo, Wah prof, Wah reso, Volumen, Glide.
- **Cuerdas** (A, B, C, H):
  - Guía de onda con retardo fraccionario (paso todo de Thiran).
  - Paso bajo de un polo en el lazo, calculado para que la zona de 1 kHz se apague en un tiempo dado: los agudos se van antes que la fundamental, como en una cuerda real. Su retardo a la fundamental se descuenta para que afine.
  - Excitación de dedo o de púa, filtrada, con peine en el punto de pulsación.
  - Caída de tensión al pulsar (la nota empieza un poco alta).
  - Golpe del dedo o de la púa.
  - Pastilla (peine) en los eléctricos y cuerpo resonante en el contrabajo.
  - En Gate, al soltar, el dedo apaga la cuerda.
  - H: el mismo modelo, pasado por 26 kHz y 12 bits sin filtro (SP-1200).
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

## Estado
- 15-12-2026: motor y demos (`demos/demo.cpp`: línea de 4 compases a 88 BPM con cada bajo, sola y con batería).
  - Afinación medida correcta en los 8 bajos.
  - Sin clics al empezar ni al soltar notas.
  - Pendiente de que el usuario apruebe el sonido antes de hacer los formatos.
- **Pendiente**:
  - Melodee: CLAP aarch64 con pantalla.
  - En Melodee, el modo Drums solo da los bancos A–D (notas 36–99). Para los bajos E–H hace falta otra forma (decidir con el usuario).
  - VST3/AU.
  - Web y WebAssembly.
  - Exportar bancos.
  - Sustituir el bajo de SampledHead App.
