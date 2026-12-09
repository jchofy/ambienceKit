# Generación de imágenes y flujo de escalado a 4K

## Proveedores

`src/main/services/imageProviders/types.ts` define la interfaz `ImageProvider`:

```ts
interface ImageProvider {
  id: string; name: string
  checkAvailability(): Promise<{ available: boolean; reason?: string }>
  generate(req: { prompt: string; variants: number }, ctx: JobContext): Promise<{ images; runId? }>
}
```

Los proveedores se registran en `ImageGenerationService` (`src/main/index.ts`). Cada generación es un trabajo de
`JobManager` (cola con límite de concurrencia = «Trabajos simultáneos» en Ajustes, cancelación, logs y eventos
`jobs:update` hacia la interfaz).

## CodexImageProvider

Usa la instalación local de Codex CLI con la sesión del usuario (`codex login`) y su herramienta integrada `image_gen`.
**No** usa API keys ni la API de imágenes facturada aparte; consume la cuota de la suscripción de ChatGPT/Codex.

Comando (argumentos separados, sin shell; el prompt es un único argumento):

```
codex exec --skip-git-repo-check --json --color never --sandbox read-only --cd <dataRoot>/cache/codex-runs/<uuid> "<instrucción + prompt>"
```

- stdin cerrado (si no, Codex espera entrada).
- `--sandbox read-only`: Codex no puede modificar archivos; sólo genera imágenes.
- Comportamiento verificado con codex-cli 0.163.0: el primer evento JSONL es `thread.started` con `thread_id`, y las
  imágenes se guardan en `$CODEX_HOME/generated_images/<thread_id>/` (`CODEX_HOME` = `~/.codex` por defecto). Ese
  directorio identifica de forma fiable las imágenes de **esta** ejecución (además se filtran por fecha ≥ inicio).
- La llamada a `image_gen` no aparece como evento en el JSONL; el progreso se mide sondeando ese directorio cada 2 s.
- Timeout: 6 min + 4 min por variante adicional. Cancelar envía SIGTERM y, a los 5 s, SIGKILL.
- Cada archivo se valida con FFprobe y se **copia** (nunca se mueve ni sobrescribe) a
  `projects/{id}/images/original/gen-<fecha>-<n>.png`, con un `.meta.json` junto a él (prompt, parámetros, sesión).
- Codex conserva su historial de sesión en `~/.codex/sessions` como cualquier otra ejecución.

Disponibilidad (Ajustes → Codex y diálogo Generar): binario encontrado, `codex --version`, existencia de
`~/.codex/auth.json` (nunca se lee su contenido) y `image_generation` activo en `codex features list`.
Si no está disponible se muestra el motivo y la importación manual sigue funcionando.

**Resolución:** la herramienta integrada no admite fijar un tamaño exacto (eso sólo existe en el modo CLI de pago con
API key, que no se usa). Se pide 16:9 en el prompt; en la prueba real se obtuvo 1672×941.

**Riesgo:** la ruta `generated_images/<thread_id>` es comportamiento observado, no un contrato documentado de Codex.
Si una versión futura lo cambia, la generación fallará con «Codex terminó sin generar imágenes» y habrá que adaptar
`listNewImages`/`CodexImageProvider`.

## Prompts

`src/shared/prompts.ts`: `buildScenePrompt(params)` compone temática, estilo, ubicación, hora, clima, iluminación,
objetos, composición, realismo y texto libre, y añade siempre restricciones para fondos animables: 16:9, cámara fija,
sin personas/animales, sin texto/logos/marcas de agua, sin partículas o gotas «congeladas», ventanas y llamas
despejadas. Incluye 12 presets. El prompt final es editable en el diálogo.

## Escalado manual a 4K

1. La imagen generada o importada muestra su resolución real y «Escalado pendiente» si es menor que 3840×2160.
2. Inspector → «Abrir carpeta», «Exportar copia» o «Copiar» (portapapeles) para llevarla a tu escalador.
3. «Importar versión 4K…»:
   - Si mide exactamente 3840×2160 se copia a `images/upscaled/` y se vincula (`upscaledOf` / `upscaledAssetId`).
   - Si no, se ofrece **Recortar** (cubrir + recorte centrado), **Ajustar** (contener + bandas negras) o **Cancelar**.
     FFmpeg (Lanczos) genera un PNG nuevo; nunca se deforma la imagen. Se avisa si hay que ampliar (pérdida de nitidez).
4. El resultado se vuelve a validar con FFprobe (3840×2160 exactos).
5. El original nunca se sustituye; «Usar versión 4K como fondo» es una acción explícita.
