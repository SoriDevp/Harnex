# Changelog

## 0.1.0 — 2026-12-31

### Añadido
- Núcleo en TypeScript estricto (`Result<T, E>`, uniones discriminadas, `RingBuffer<T>` acotado).
- Adaptadores de autodescubrimiento `PackageJsonAdapter` (npm/pnpm) y `ComposeAdapter` (`docker-compose.yml` / `compose.yml`).
- `ProcessManager` con apagado por árbol multiplataforma (Windows `taskkill /T` y POSIX `-pid`) y hooks `SIGINT`/`SIGTERM`.
- Sondas TCP/HTTP para detección de salud y conflictos de puerto.
- Servidor `node:http` ligado a `127.0.0.1` con API REST validada con Zod y stream SSE (`Last-Event-ID`).
- CLI `harnex [path] [--port] [--no-open] [--help]`.
- Interfaz web React organizada por funcionalidad (`services`, `logs`, `shared`).
- Entorno sintético `examples/sample-workspace/`.
- Pruebas con Vitest (`ring-buffer`, `discovery`, `process-manager`, `server`).
- Documentación técnica en `docs/`, ADRs `0001–0003` y `README.md`.
