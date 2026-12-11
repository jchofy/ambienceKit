# Fase 4a — Audio: ambiente, truenos, mezclador y audio en el render

Alcance acordado (2026-12-11): sonidos ambiente, truenos sincronizados con los relámpagos, mezclador con
vista previa y audio en el render. Música/playlists y timeline con keyframes quedan para después (los keyframes
chocan con el bucle maestro: si algo cambia a lo largo de las horas, la imagen ya no se puede repetir).

## Datos (`project.json` v3)

- Recurso `audio`: archivo original + `loopRelativePath` (copia horneada en bucle sin corte, FLAC, si dura ≥ 6 s),
  duración, frecuencia, canales, `peaks` (forma de onda, ≤ 2000 valores 0..1).
- `audioTracks[]`: `type` `ambient` (un sonido en bucle) o `thunder` (sonidos sueltos disparados por una capa de
  relámpagos), volumen dB, pan, mute/solo, paso alto/bajo, desfase, variación (oleaje lento de volumen),
  y para truenos `syncWith` + `distance` (retraso y apagado del trueno tras el destello).
- `audioMaster`: volumen, fundido de entrada y de salida del vídeo final.
- Migración v2 → v3: las pistas antiguas eran marcadores vacíos (la UI nunca las creó) → `[]`.

## Lógica compartida (`src/shared/engine/audioPlan.ts`)

Pura y determinista, la usan la vista previa (Web Audio) y el render (FFmpeg):
pistas audibles (mute/solo), ganancia de variación (suma de senos: misma fórmula en TS y como expresión de FFmpeg),
eventos de trueno = `stormEvents` de la capa enlazada (mismo seed y bucle que el destello) + retraso por distancia.

## Render

- Bucle maestro: audio de la duración del bucle con fundido cruzado cola→cabeza (empalma sin corte en OBS).
- Vídeo largo: el audio NO se repite cada minuto: ambiente en bucle de su propio archivo + truenos (pista de
  un periodo del bucle, que se repite igual que los destellos) mezclados para toda la duración y codificados en AAC;
  la imagen sigue alargándose por copia.
- Validación FFprobe: pista de audio presente y duración correcta.

## Aceptación

- Importar sonido (archivo o biblioteca) → forma de onda; pista de ambiente suena en la vista previa con
  volumen/pan/filtros/mute/solo y medidores reales.
- Trueno suena tras cada relámpago visible (mismo calendario; test).
- Render: bucle con audio sin corte en el empalme; vídeo largo con audio de la duración pedida (tests e2e).
