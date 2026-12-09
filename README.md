# Ambience Studio

Aplicación de escritorio local (Electron + React + TypeScript) para componer y renderizar vídeos ambientales
fotorrealistas en 4K destinados a retransmisión en YouTube mediante FFmpeg.

Estado: **Fases 1 y 2 completadas** (base, proyectos, ajustes, generación de imágenes con Codex CLI, flujo de
escalado manual a 4K y biblioteca de recursos). Documentación: [docs/image-generation.md](docs/image-generation.md).
Ver [PLAN.md](PLAN.md) para la arquitectura y las fases siguientes.

## Requisitos

- Node.js ≥ 22 y pnpm 10
- FFmpeg y FFprobe (macOS: `brew install ffmpeg`)
- Opcional: Codex CLI autenticado (`codex login`) con `image_generation` activo para generar imágenes

## Comandos

```bash
pnpm install          # instala dependencias (descarga Electron)
pnpm dev              # desarrollo con HMR
pnpm build            # compila main/preload/renderer en out/
pnpm start            # ejecuta la build compilada
pnpm typecheck        # TypeScript estricto (main + renderer)
pnpm lint             # ESLint
pnpm test             # pruebas unitarias (Vitest; requieren ffmpeg/ffprobe)
pnpm test:e2e         # build + prueba E2E de la app real con Playwright
pnpm package          # empaquetado macOS con electron-builder (fase 6)
```

Si pnpm bloquea los scripts de instalación de Electron: `node node_modules/electron/install.js`.

## Datos

Por defecto en `~/AmbienceStudio` (configurable en Ajustes):

```
projects/{id}/project.json, images/original, images/upscaled, masks, audio, renders, thumbnails
library/{images,textures,videos,masks,sounds,music,presets,licenses}
presets/  cache/  logs/
```

Los proyectos guardan rutas relativas: una carpeta `projects/{id}` puede copiarse a otro equipo tal cual.
Los ajustes de la app (rutas, último proyecto abierto) se guardan en `settings.json` dentro del directorio
`userData` de Electron.

## Atajos

| Atajo | Acción |
|---|---|
| ⌘N | Nuevo proyecto (dashboard) |
| ⌘S | Guardar ahora (además del autoguardado) |
| ⌘I | Importar imágenes |
| ⌘G | Generar escenario con Codex |
| ⌘W | Volver a proyectos |
| ⌘, | Ajustes |
| ⌘0 / ⌘1 | Visor: ajustar / 100 % |
| ⌘+ / ⌘− | Visor: zoom |
| F | Visor a pantalla completa |
| Espacio/Alt + arrastrar, botón central | Desplazar el visor |
