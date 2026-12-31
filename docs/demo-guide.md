# Guía de demostración rápida

El repositorio incluye un workspace sintético en `examples/sample-workspace/` con dos servicios Node (`api` y `worker`) y un `docker-compose.yml` de ejemplo (`redis`).

## Pasos

1. Compila el proyecto:
   ```powershell
   pnpm run build
   ```
2. Arranca `harnex` apuntando al workspace de ejemplo:
   ```powershell
   node dist/cli/index.js examples/sample-workspace --no-open
   ```
3. Abre la URL mostrada en la terminal (`http://127.0.0.1:4321`).
4. Comprueba que aparecen descubiertos:
   - `compose:redis` (puerto `6379`)
   - `sample-api:dev` (puerto `4100`)
   - `sample-worker:dev`
5. Pulsa **Start** en `sample-api:dev` y `sample-worker:dev`. Verifica:
   - El estado pasa a `running` y aparece el `pid`.
   - Los *logs* de `stdout` y `stderr` llegan en tiempo real.
   - El enlace `:4100` abre la respuesta JSON de `sample-api`.
6. Recarga la pestaña del navegador y confirma que el historial reciente sigue disponible vía SSE (`Last-Event-ID`).
7. Pulsa **Stop** o envía `Ctrl+C` en la terminal de `harnex` y verifica que ambos procesos terminan sin dejar el puerto `4100` ocupado.
