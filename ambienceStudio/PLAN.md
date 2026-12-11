# Ambience Studio — PLAN

Aplicación de escritorio local (Electron) para componer y renderizar vídeos ambientales fotorrealistas 4K
(imagen fija + efectos GLSL/partículas + audio multipista) destinados a retransmisión en YouTube vía FFmpeg.

## 0. Entorno verificado (2026-12-09)

| Herramienta | Estado |
|---|---|
| SO / HW | macOS 15.6, Apple M4 (arm64), 16 GB RAM |
| Node / pnpm | v25.1.0 / 10.33.0 (gestor de paquetes: **pnpm**) |
| FFmpeg / FFprobe | 8.0.1 (Homebrew, `/opt/homebrew/bin`) |
| Encoders vídeo | `hevc_videotoolbox`, `h264_videotoolbox`, `libx265`, `libx264` (NVENC/AMF/QSV **no** disponibles en este equipo) |
| Encoders audio | `aac`, `aac_at` |
| Codex CLI | 0.163.0, autenticado, feature `image_generation` = stable/true |

### Resultado de la prueba real de Codex (headless)

```
codex exec --skip-git-repo-check --json -s read-only "<prompt>"   (stdin = /dev/null)
```

- Codex usa la skill de sistema `imagegen` → herramienta nativa `image_gen` (no requiere `OPENAI_API_KEY`).
- Evento JSONL `{"type":"thread.started","thread_id":"<uuid>"}` → las imágenes quedan en
  `$CODEX_HOME/generated_images/<thread_id>/exec-<uuid>.png` (`CODEX_HOME` por defecto `~/.codex`).
- La llamada a `image_gen` **no** aparece como item en el stream JSON; la fuente de verdad es el directorio del thread.
- Resolución obtenida: 1672×941 PNG (~16:9, ~2.7 MB). Tiempo ≈ 1–2 min.
- Si stdin no se cierra, Codex espera entrada ("Reading additional input from stdin") → lanzar con stdin cerrado.
- Coste: consume cuota de la suscripción ChatGPT del usuario (no facturación API separada).

**Estrategia de identificación fiable:** parsear `thread_id` del primer evento; al terminar el proceso, listar
`generated_images/<thread_id>/*.png` con mtime ≥ inicio de ejecución; validar con FFprobe/cabecera PNG; copiar
(nunca mover ni sobrescribir) a `projects/{id}/images/original/` con nombre único + sidecar JSON de metadatos.

## 1. Arquitectura

```
electron main (Node)
 ├─ services/
 │   ├─ settings      (config app, rutas, detección de dependencias)
 │   ├─ projects      (CRUD, project.json versionado + migraciones Zod, autosave atómico, thumbnails)
 │   ├─ library       (recursos globales, index.json, tags, favoritos, licencias)
 │   ├─ assets        (importación, validación con ffprobe, copia con nombres únicos)
 │   ├─ imageProviders/ ImageProvider (interfaz) → CodexImageProvider
 │   ├─ ffmpeg        (detección encoders, probe, spawn seguro, validación de salidas)
 │   ├─ render        (cola de trabajos, sesión FFmpeg con backpressure, audio export)
 │   └─ jobs / logs   (progreso, cancelación, logs rotados sin secretos)
 ├─ ipc/             (handlers tipados; TODO input validado con Zod; sin ejecución arbitraria)
preload              (contextBridge: API tipada `window.ambience`)
renderer (React)
 ├─ app shell, dashboard, editor (paneles redimensionables), settings
 ├─ engine/          (PixiJS v8: SceneGraph, capas, efectos GLSL, partículas, máscaras) — tiempo explícito
 ├─ audio/           (grafo Web Audio para preview; mismo modelo de datos que la exportación)
 └─ stores/          (Zustand: proyecto + historial undo/redo por parches)
shared/              (tipos + esquemas Zod compartidos: proyecto, capas, audio, export, IPC)
```

Protocolo de archivos: los medios locales se sirven al renderer mediante un protocolo personalizado
`ambience://` (registrado en main con `protocol.handle`) restringido a los directorios de datos — nunca `file://` libre.

### Decisiones técnicas

| Tema | Decisión | Motivo |
|---|---|---|
| Scaffolding | `electron-vite` + React + TS strict | separa main/preload/renderer, HMR |
| UI | Tailwind v4 + shadcn/ui (Radix) + lucide-react + `react-resizable-panels` | requisitos |
| Persistencia | **JSON versionado** (`schemaVersion` + migraciones) validado con Zod; escritura atómica (tmp + rename) | portable (copiar carpeta), sin módulos nativos que recompilar para Electron |
| Rutas | Relativas al proyecto/biblioteca en JSON; resolución en main | portabilidad |
| Motor 2D | PixiJS v8 (WebGL2), filtros/shaders GLSL propios | requisitos |
| Tiempo | `engine.renderAt(t)` puro: estado = f(t, seed); sin `Date.now()`/`Math.random()` | render determinista |
| Aleatoriedad | PRNG con semilla (mulberry32/sfc32) + hash por capa | reproducible |
| Máscaras | Formas vectoriales en coords normalizadas (0..1) + capa ráster PNG a resolución de referencia; feather por blur | independiente de resolución |
| Render offline | Ventana oculta/offscreen con PixiJS a resolución destino → `readPixels` → IPC (transferencia binaria) → `ffmpeg -f rawvideo -pix_fmt rgba` por stdin; espera de `drain` y ack por frame (backpressure, 1–2 frames en vuelo) | sin PNG temporales ni frames acumulados |
| Optimización render | Fase 5b: conversión RGBA→YUV420 en shader (reduce 33 MB→12 MB/frame 4K) si el throughput IPC es el cuello | medir primero |
| Audio export | Plan de mezcla compartido (`AudioMixPlan`) → filtergraph FFmpeg (aloop/atrim, volume, pan, afade, equalizer, highpass/lowpass, acompressor, amix, **alimiter** final) → WAV intermedio → mux | streaming, 60 min sin cargar en RAM, sin clipping |
| Eventos aleatorios | Calendario determinista precalculado (seed) → mismo calendario en preview (Web Audio) y export (pista de eventos pre-renderizada) | sincronía preview/export |
| Sonidos procedurales | DSP en TS puro (compartido) → WAV 48 kHz/24-bit en el proyecto | reutilizable en preview y export |
| Loop seamless | Cada efecto declara `loopMode`: periodic (tiempo envuelto a periodo divisor de D) / crossfade (mezcla últimos N s con el inicio) / none; preview de la costura | sin asumir seamless |
| Encoders | Detección: `ffmpeg -encoders` + **prueba real** de codificación de 1 frame por encoder | no asumir GPU |
| Tests | Vitest (shared/main/engine puro), Playwright `_electron` (smoke UI) | requisitos |

### Preset de exportación por defecto
3840×2160, 30 fps, HEVC (`hevc_videotoolbox` si pasa la prueba, si no `libx265`), MP4 + `-tag:v hvc1` + `-movflags +faststart`,
15 Mbps CBR-like (`-b:v 15M -maxrate 15M -bufsize 30M`), GOP 60 (`-g 60`, keyint fijo, sin scenecut), `yuv420p`,
AAC estéreo 48 kHz 192 kbps. Validación post-export con FFprobe (resolución, fps, códec, duración, stream de audio).

Nota: YouTube Live sobre RTMP clásico requiere H.264; HEVC exige RTMPS/Enhanced RTMP o HLS. Se documentará en
`docs/streaming.md` y por eso existe el preset H.264 42 Mbps.

## 2. Estructura de datos

```
<dataRoot>/
  projects/{projectId}/project.json, images/original/, images/upscaled/, masks/, audio/, renders/, thumbnails/
  library/{images,textures,videos,sounds,music,masks,presets,licenses}/ + index.json
  presets/  cache/  logs/
```
`dataRoot` configurable (por defecto `~/AmbienceStudio`); settings en `app.getPath('userData')/settings.json`.

## 3. Fases y criterios de aceptación

### Fase 1 — Base ✅ (2026-12-09)
Scaffolding, seguridad Electron, IPC tipado, settings + detección de dependencias, dashboard
(crear/abrir/duplicar/renombrar/eliminar con confirmación, miniaturas, fecha, duración, resolución, estado export),
importación de imágenes con validación, autosave + reabrir último proyecto, shell del editor con paneles.
**Aceptación:** `pnpm typecheck`, `pnpm test`, `pnpm build` OK; crear/reabrir proyecto persiste en disco; importar imagen muestra resolución real.

### Fase 2 — Imágenes ✅ (2026-12-09)
`ImageProvider` + `CodexImageProvider` real (spawn con args separados, logs, cancelación, timeout, metadatos, variantes),
constructor de prompts con 12 presets, flujo de escalado manual (estado pendiente, importar 4K, vincular, validar
3840×2160, opciones crop/fit/cancelar con FFmpeg sin deformar), biblioteca de recursos (tags, categorías, favoritos, licencias).
**Aceptación:** generación real desde la app termina con imagen copiada al proyecto; importar 4K vinculado.

### Fase 3 — Motor visual ✅ (2026-12-09)
PixiJS SceneGraph, capas (todas las props comunes), transform gizmo, undo/redo, efectos: lluvia (+ cristal), nieve,
fuego (+ clip de vídeo alternativo), vapor/humo, iluminación dinámica; editor de máscaras (rect, elipse, polígono,
lazo, pincel, borrador, invertir, feather, importar PNG). Preview con zoom/pan/fullscreen/resolución.
**Aceptación:** `renderAt(t)` produce píxeles idénticos para el mismo t y seed (test); escena Rainy Cabin compuesta.

### Fase 4 — Audio + timeline (4a hecha, 2026-12-11)
**4a hecho:** sonidos ambiente en bucle sin corte, truenos sincronizados con los relámpagos, mezclador con vista previa
(Web Audio) y medidores, audio en el render (bucle sin corte en tramas AAC exactas, vídeo largo con sonido continuo).
Ver `docs/audio.md`. **4b pendiente:** música/playlists, más eventos aleatorios, timeline con keyframes.
Mezclador (vol, pan, mute, solo, loop, fades, crossfade, EQ, filtros, compresor, offset, variación), formas de onda,
medidores reales, generador procedural → WAV, eventos aleatorios deterministas, playlists, timeline multipista con keyframes y marcadores.

### Fase 5 — Render (en curso, 2026-12-10)
Render offline frame a frame con backpressure, audio export, detección/prueba de encoders, presets, cola, cancelación +
limpieza, métricas (frame, fps, ETA, tamaño), validación FFprobe, abrir carpeta.
**Aceptación:** 10 s de prueba y 4K30 HEVC validados por FFprobe.
Hecho: bucle maestro de duración adaptada a los vídeos (`loopPlan`), render 4K en ventana oculta → FFmpeg con
contrapresión, validación FFprobe + empalme, alargado sin recodificar, cola/cancelación, diálogo de exportación,
indicador de bucle. Ver `docs/render.md`. Pendiente: audio (Fase 4).
Velas (2026-12-11): los prompts de escena con velas piden su luz pero sin llama ni mecha; la llama la pone la capa
procedural «Llama de vela» (sin mecha, movimiento continuo, repite exacta en el bucle). Los clips de IA se descartaron:
Veo dibuja la mecha en cuanto la llama se mueve y, sin mecha, la deja casi quieta.

### Fase 6 — Presets, pulido, docs, empaquetado
Presets de escenario (Rainy Cabin, Winter Cabin, Cyberpunk Apartment, Space Station, Japanese Garden), resto de
efectos (estrellas, niebla, polvo, agua, nubes, luciérnagas, vegetación), documentación completa, `electron-builder` (dmg).

## 3b. Registro de decisiones

- **TypeScript 6.0.x** (no 7): typescript-eslint 8.75 exige `<6.1`.
- **Preload CommonJS** (`index.cjs`): obligatorio con `sandbox: true`.
- **Cierre con autoguardado**: main cancela el cierre, pide `app:flushRequest` al renderer y reanuda
  (`app.quit()` si se estaba saliendo) tras `app:flushDone` o 3 s.
- **Eliminar proyecto** = mover a la papelera del sistema (`shell.trashItem`), recuperable.
- **Duplicar** no copia `renders/` (archivos grandes derivados).
- Estado de escalado: una imagen importada ≥ 3840×2160 se marca `done`; si no, `pending`.

- **Fase 2:** biblioteca global con índice `library/index.json` (versionado, Zod) en lugar de SQLite, por la misma
  razón de portabilidad. Las imágenes de biblioteca se **copian** al proyecto al usarlas (proyecto autocontenido).
- **Generación**: sin `--ephemeral` (no verificado que conserve `generated_images`). Ver `docs/image-generation.md`.
- **Portapapeles**: Electron 45 sustituyó `clipboard.writeImage` por `clipboard.write([ClipboardItem])`.

- **Fase 3:** compositor propio (QuadPass GLSL sobre PixiJS) con acumulador opaco y blend modes en shader;
  efectos 100 % procedurales y deterministas; fondo del proyecto separado de las capas; historial deshacer/rehacer por
  instantáneas de capas+máscaras con agrupación de arrastres; `render.html` como página de motor sin UI.
  Formato de proyecto v2 (capas tipadas, máscaras, vídeos) con migración desde v1. Ver `docs/effects.md`.
- **Fuego real (Fase 3+):** clips generados sobre negro puro (fotograma con Codex → Veo/Hailuo vía Lumenon, inicio = fin).
  Al importar cualquier vídeo se **hornea un bucle perfecto** (recorta el final forzado ~0,25 s y funde ~1,5 s de la
  cola con la cabeza; `seamlessLoopPlan`), sin tocar el original. Los clips sobre negro reciben una **máscara de partes
  estables** (mín./máx. temporal + cierre + relleno de huecos; `buildSolidMatte`): troncos opacos, llamas aditivas con
  cobertura ≤ su brillo, así se componen sobre cualquier fondo (sin croma: el verde contamina la llama). Los vídeos
  antiguos se analizan al abrir el proyecto. «Oscurecer madera» distingue madera de llama por saturación, no por brillo.
  «Luz de chimenea (IA)»: mapa de ganancia entre placa apagada/encendida, sincronizado con la curva de brillo del clip.

## 4. Riesgos

1. **Throughput de readback 4K** (33 MB/frame RGBA). Mitigación: transferencia binaria sin copias extra, conversión YUV en GPU, medir fps reales; un vídeo de 60 min = 108 000 frames.
2. **Cuota/latencia Codex**: generación lenta (1–2 min) y dependiente de la suscripción; flujo manual siempre disponible.
3. **Cambios en Codex CLI**: ruta `generated_images` es comportamiento observado, no contrato → validación de versión y mensaje de error claro.
4. **HEVC para YouTube Live**: requiere ingest compatible; documentado + preset H.264.
5. **Seamless loop** de partículas: requiere diseño por efecto (periodo/crossfade).
6. **Paridad preview/export de audio** (Web Audio vs FFmpeg): un único `AudioMixPlan` y tests de niveles.
7. Memoria con 16 GB: texturas 4K y vídeos superpuestos → liberar recursos, decodificar vídeo por frame en export.
