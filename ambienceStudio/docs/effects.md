# Motor de escenas, shaders y efectos

## Arquitectura

`src/renderer/src/engine/SceneEngine.ts` compone la escena sobre PixiJS v8 (WebGL2):

```
fondo (cover) → acumulador opaco A
por cada capa visible (de abajo arriba):
  dibujar la capa en layerRT          (sprite para imagen/vídeo, QuadPass GLSL para efectos)
  composite(A, layerRT, máscara, opacidad, modo de mezcla) → B ; swap(A, B)
presentar A (o A con overlay rojo de la máscara en edición)
```

- **Determinista**: `renderAt(t)` depende solo de (escena, t, tamaño). Nada de `Date.now()` ni `Math.random()`;
  la aleatoriedad usa un hash entero (`hashU`, idéntico en GLSL y TS) sembrado con `semilla del proyecto × semilla de la capa`.
  Verificado en `tests/e2e/engine.spec.ts` (mismo t → mismos píxeles).
- **Independiente de la resolución**: todas las distancias de los shaders están en unidades de altura del encuadre;
  las posiciones de capas y máscaras son fracciones del encuadre. La previsualización puede ir al 25–100 % y la
  exportación a 4K da la misma imagen con más detalle.
- **Bucle**: el motor recibe `loop = duración del proyecto`. Las partículas usan `loopRate()`/`wave()` para que sus
  velocidades y periodos encajen un número entero de veces en el bucle, y el tiempo se envuelve en doble precisión.
  Lluvia, nieve, lluvia en cristal, relámpagos y llama de vela repiten **exactamente** (test de costura). Fuego, humo y vapor usan
  ruido fBm no periódico: su costura se suavizará con un fundido en la fase 4.
- **Modos de mezcla** (compositor propio): normal, suma, trama, multiplicar, superponer, luz suave (W3C), aclarar, oscurecer.
- **Máscaras**: formas vectoriales normalizadas (rectángulo, elipse, polígono/lazo, trazos de pincel/borrador con
  operación sumar/restar) + PNG opcional, rasterizadas con PixiJS Graphics a la resolución de render y suavizadas con
  desenfoque gaussiano proporcional a la altura. Inversión por máscara y por capa.

### Detalles técnicos verificados

- PixiJS genera código con `eval`; la CSP lo prohíbe, así que se importa `pixi.js/unsafe-eval` (rutas sin eval).
- Los shaders propios declaran `#version 300 es` y piden `highp`; sin la cabecera PixiJS los compila como GLSL 1.0.
- En las render textures la fila 0 es la superior: `frameUV()` = `vUV` (y hacia abajo).
- Vídeo: no se usa `VideoSource` de PixiJS (sube una textura vacía si `readyState < HAVE_FUTURE_DATA`, que es lo normal
  tras un seek en pausa). Se usa `ImageSource` con el `<video>`; `prepareFrame(t)` hace seek y espera `seeked`.
- El protocolo `ambience://` implementa `Range` (206); sin ello Chromium no puede hacer seek en vídeo/audio.

## Efectos

| Tipo | Familia | Parámetros principales |
|---|---|---|
| Imagen | media | imagen, transformación |
| Vídeo | media | clip, velocidad, desfase (clips de fuego reales con modo Trama) |
| Lluvia | generador | intensidad, velocidad, dirección, longitud, grosor, opacidad, capas de profundidad, desenfoque, variación temporal, color |
| Nieve | generador | cantidad, tamaño, velocidad, viento, balanceo, profundidad, desenfoque (bokeh), opacidad, color |
| Lluvia en cristal | backdrop | gotas estáticas, gotas deslizantes (movimiento a tirones), velocidad, tamaño, condensación (desenfoque gaussiano real), refracción, estelas |
| Fuego | generador posicionado | intensidad, altura, velocidad, temperatura visual, variación de llama, anchura, brasas, chispas, resplandor |
| Llama de vela | generador posicionado | intensidad, velocidad, balanceo, parpadeo, anchura, base azul, resplandor. Sin mecha; ruido temporal periódico (`pnoise`), así que repite exacta en el bucle y nunca se queda quieta |
| Humo / vapor | generador posicionado | opacidad, velocidad, dirección, dispersión, turbulencia, tamaño, desvanecimiento, color |
| Luz | generador posicionado | color, intensidad, caída, parpadeo, velocidad; **sincronizable con una capa de fuego** (misma curva de parpadeo) |
| Luz de chimenea (IA) | backdrop | versión encendida (se crea sola: al añadir la capa se pide confirmación y un trabajo de Codex edita el fondo con la chimenea encendida; al terminar se asigna a la capa), clip a seguir, intensidad, parpadeo, suavidad, difusión. Las imágenes encendidas (`litOf`) solo aparecen en este selector |
| Relámpagos | generador | intervalo medio, intensidad, duración, probabilidad, color (calendario determinista en `shared/engine/storm.ts`, reutilizable para truenos) |
| Ajuste de color | backdrop | exposición, contraste, saturación, temperatura, matiz, viñeta, grano determinista por fotograma |

Pendientes (fase 6): estrellas, niebla, polvo, agua/ondulaciones, nubes, luciérnagas, vegetación.

## Añadir un efecto

1. Definir el tipo y sus parámetros en `src/shared/engine/registry.ts` (la UI del inspector se genera sola).
2. Crear `src/renderer/src/engine/effects/<tipo>.ts` con el fragment shader y `apply()` (uniforms por fotograma).
3. Registrarlo en `effects/index.ts`.
4. Si mueve partículas, usar `loopRate()`/`wave()` y añadirlo al test de costura.

## Inspección visual

`render.html` expone `window.harness` (`init`, `load`, `renderAt`, `hash`, `png`, `average`, `videos`) para pruebas
de GPU y para el render offline de la fase 5.
