# Render (Fase 5)

## Idea: un bucle maestro, no horas de render

Todo en una escena se repite sin corte (efectos con `loopRate()`, vídeos horneados en bucle al importarlos), así que
se renderiza **un único bucle maestro** y la duración final se obtiene repitiéndolo **sin recodificar**
(`ffmpeg -stream_loop -1 -i bucle.mp4 -t <s> -c copy`), que tarda minutos aunque sean 8 h.

## Duración del bucle (`src/shared/engine/loopPlan.ts`)

`computeLoopPlan(project, fps)` busca la duración más corta, desde 60 s y exacta en fotogramas, en la que cada vídeo
visible se repite un número entero de veces:

- El primer vídeo visible (el principal) debe encajar con un cambio de velocidad invisible (≤ 0,05 %).
- Los secundarios pueden ajustarse hasta un 0,5 %; si no hay ninguna duración válida en 5 min, el principal sigue
  exacto y los demás se ajustan lo necesario (se informa en `rateAdjust`).
- Sin vídeos: 60 s exactos (los efectos se adaptan a cualquier periodo).

Motor, previsualización y export usan el mismo plan: `SceneEngine` aplica `rateAdjust` a cada capa de vídeo y envuelve
el tiempo en `plan.seconds`, así que el fotograma `frames` es idéntico al 0 (lo comprueban los tests).

Duplicar una capa de vídeo añade `DUPLICATE_VIDEO_OFFSET` al desfase: mismo periodo, distinto instante, para que dos
fuegos iguales no parpadeen a la vez.

## Pipeline (`src/main/services/render.ts`)

1. Ventana oculta con `render.html` (motor sin UI) a la resolución final (`renderWindow.ts`).
2. `harness.frame(i)` dibuja el fotograma i y devuelve RGBA (fila superior primero) por `executeJavaScript`.
3. Los píxeles van por stdin a FFmpeg (`-f rawvideo -pix_fmt rgba`), conversión BT.709 y codificador probado
   (`hevc_videotoolbox` → … → `libx265`; H.264 igual). Contrapresión: espera a `drain`; el motor prepara el
   fotograma i + 1 mientras FFmpeg consume el i (máx. 2 en vuelo).
4. Validación con FFprobe (resolución, códec, número exacto de fotogramas) y comprobación del empalme
   (diferencia último → primero frente a la diferencia normal entre fotogramas).
5. Si la duración final es mayor que el bucle, se alarga por copia de stream y se valida la duración.

Cancelar mata FFmpeg, cierra la ventana y borra sólo el `.part.mp4` propio. Las salidas van a `exportDir` (Ajustes) o a
`<proyecto>/renders/`.

## Frecuencia de fotogramas

Los clips de fuego generados van a 24 fps. Exportar a 30 fps repite uno de cada cuatro fotogramas del clip y las llamas
dan tirones; el diálogo de exportación elige automáticamente los fps de los vídeos de la escena y avisa si se cambian.

## Directo

- **Subir a YouTube:** HEVC, el vídeo alargado (1–12 h).
- **Emitir con OBS:** el bucle maestro en repetición. YouTube Live por RTMP clásico necesita H.264.
