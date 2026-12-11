# Audio (Fase 4a)

## Modelo

- **Recurso `audio`** (`assets:importAudio`, arrastrar a Recursos o «Añadir al proyecto» desde la Biblioteca):
  se guarda el original intacto y, si dura ≥ 6 s, una copia horneada en bucle sin corte (`*-bucle.flac`:
  los últimos F s, F = mín(2 s, D/4), se funden en potencia constante sobre los primeros). También la forma de onda
  (`peaks`, picos de 1000 tramos).
- **Pistas** (`audioTracks`): `ambient` (un sonido en bucle) o `thunder` (sonidos sueltos disparados por una capa de
  Relámpagos). Volumen, pan, mute/solo, paso alto/bajo, desfase, variación (oleaje lento de volumen) y, en truenos,
  distancia (retraso de 0,15–4,65 s y apagado de agudos). Editables con deshacer.
- **Máster** (`audioMaster`): volumen y fundidos de entrada/salida del vídeo largo.

## Sonido propio de los vídeos

Al importar un vídeo con audio, su sonido se hornea con **el mismo plan de bucle que la imagen** (`bakeLoopAudio`:
segundos [F, E) con el final fundido sobre el principio) y se guarda aparte en FLAC (`<clip>-sonido.flac`,
`audioRelativePath`), de la misma duración exacta: dentro del MP4, AAC rellenaría la última trama con silencio y habría
un microcorte cada vuelta del clip. Cada capa de vídeo visible con sonido suena **por defecto**, sincronizada con su
imagen (tiempo del clip = (t + desfase) × velocidad, con el ajuste invisible del plan del bucle); se quita con
«Silenciar sonido» (inspector de la capa o botón M en el mezclador) y se nivela con «Volumen del sonido».

## Una sola lógica para vista previa y render

`src/shared/engine/audioPlan.ts` decide qué suena (mute/solo), la curva de variación (la misma fórmula se exporta
como expresión de FFmpeg; test de igualdad) y el calendario de truenos (`stormEvents` de la capa enlazada, con el
mismo seed y bucle que el destello visible).

- **Vista previa** (`renderer/src/audio/AudioEngine.ts`, Web Audio): entrada (mono → estéreo) → paso alto → paso bajo →
  nivel × variación → pan → medidor → máster. Sigue al transporte (play/pausa/salto); al dar la vuelta al bucle de
  imagen el ambiente continúa y solo se reinicia el calendario de truenos. Filtros Butterworth (Q en dB = −3,01).
- **Render** (`main/services/audioMix.ts`, FFmpeg): misma cadena; truenos sumados en Node sobre un búfer de un periodo
  del bucle (los que cruzan el final continúan al principio) con el mismo biquad que Web Audio.

## En el vídeo

- **Bucle maestro (OBS):** el audio se envuelve con fundido cruzado y dura un número entero de tramas AAC (1024
  muestras, ≤ 21 ms más que la imagen). AAC rellena la última trama con silencio que FFmpeg/OBS reproducen: con otra
  duración habría un microcorte en cada vuelta.
- **Vídeo largo:** la imagen se repite por copia, el sonido no: el ambiente sigue su propio bucle durante toda la
  duración (codificado una vez en AAC) y los truenos su periodo, sincronizados con los destellos.

Pendiente (fase 4b): música/listas, eventos aleatorios extra (crujidos, pájaros), timeline con keyframes.
