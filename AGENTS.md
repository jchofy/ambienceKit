# AGENTS.md — convenciones de Ambience Studio

- Gestor de paquetes: **pnpm**. No añadir dependencias sin necesidad; versiones compatibles entre sí
  (TypeScript se mantiene en 6.0.x porque typescript-eslint aún no soporta 7).
- TypeScript estricto (`noUncheckedIndexedAccess`). Sin `any` implícitos.
- Procesos Electron separados:
  - `src/main`: Node. Servicios en `services/` sin importar `electron` (testables con Vitest); lo que depende de
    Electron se inyecta (p. ej. `trash`) o vive en `index.ts`, `protocol.ts`, `ipc/`.
  - `src/preload`: sandbox, CommonJS, sólo `contextBridge` con la API `window.ambience`.
  - `src/renderer`: React; nunca accede a Node ni a rutas arbitrarias.
  - `src/shared`: esquemas Zod y contrato IPC (`ipc.ts`) — única fuente de verdad de canales y tipos.
- **Todo canal IPC** se declara en `ipcInputSchemas` y se registra con `handle()`, que valida la entrada con Zod.
- Procesos hijo siempre con `spawn(cmd, args[])`, `shell: false`. Nunca ejecutar comandos recibidos del renderer.
- Rutas persistidas: relativas al proyecto/biblioteca, resueltas en main con `resolveInside()` (anti path traversal).
- Medios locales al renderer sólo vía `ambience://project/<id>/<ruta>` o `ambience://library/<ruta>`.
- Escrituras de JSON con `writeJsonAtomic`. Copias de recursos con `copyUnique` (nunca sobrescribir).
- `project.json` tiene `schemaVersion`; cualquier cambio incompatible añade una migración en `projectMigrations.ts`.
- Logs con `logger` (redacta secretos). Nunca leer ni registrar `~/.codex/auth.json`.
- UI en español, tema oscuro, acento violeta, componentes en `components/ui`. No añadir botones sin funcionalidad
  real: si algo llega en una fase posterior se indica con `PhaseNotice`.
- Antes de dar algo por terminado: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`.
- Motor (`src/renderer/src/engine`): `renderAt(t)` debe seguir siendo determinista — sin reloj real ni `Math.random`
  en shaders o capas; usar `hashU`/`hash*` con `uSeed`. Distancias en unidades de altura del encuadre. Partículas con
  `loopRate()`/`wave()`. Nuevos efectos: ver `docs/effects.md`. Los shaders llevan `#version 300 es` (lo añade `QuadPass`).
- Tests de GPU: `tests/e2e/engine.spec.ts` (determinismo, costura de bucle, máscaras, vídeo).
