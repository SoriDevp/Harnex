# Arquitectura de `harnex`

`harnex` opera como un proceso local en Node.js + TypeScript que descubre servicios en una carpeta, gestiona su ciclo de vida y sirve una interfaz React en `127.0.0.1`.

## Flujo principal

```mermaid
flowchart LR
  CLI["src/cli/index.ts"] --> Scanner["src/server/discovery/scanner.ts"]
  CLI --> Manager["src/server/process/process-manager.ts"]
  CLI --> Server["src/server/api/server.ts"]
  Scanner --> Pkg["PackageJsonAdapter"]
  Scanner --> Compose["ComposeAdapter"]
  Manager --> Killer["tree-killer.ts (Windows / POSIX)"]
  Manager --> Buffer["RingBuffer<LogEntry>"]
  Manager --> Probe["port-probe / health-probe"]
  Buffer -->|"SSE + Last-Event-ID"| Web["src/web (React)"]
  Server -->|"REST JSON"| Web
```

## Módulos

- **`src/cli/index.ts`:** valida argumentos con Zod (`[path]`, `--port`, `--no-open`), ejecuta el descubrimiento, levanta el servidor en `127.0.0.1` y registra hooks `SIGINT`/`SIGTERM` para apagar los árboles de procesos antes de salir.
- **`src/server/core/`:** primitivas de dominio (`Result<T, E>`, uniones discriminadas de estado y `RingBuffer` acotado con IDs secuenciales monotónicos).
- **`src/server/discovery/`:** adaptadores independientes que implementan `ServiceAdapter`. La v1 incluye `package.json` (npm/pnpm) y `docker-compose.yml`. Maven/Gradle encaja como un nuevo adaptador sin tocar el motor de procesos.
- **`src/server/process/`:** `ProcessManager` gestiona transiciones de estado, captura `stdout`/`stderr` línea a línea y delega la terminación por árbol a `tree-killer.ts`.
- **`src/server/probe/`:** comprueba disponibilidad TCP de puertos y, cuando existe `healthUrl`, hace un `GET` HTTP con timeout acotado.
- **`src/server/api/`:** servidor `node:http` sin framework externo. Expone control REST validado con Zod, stream SSE con `Last-Event-ID` y sirve los archivos estáticos compilados en `dist/web`.
- **`src/web/`:** panel React organizado por funcionalidad (`features/services`, `features/logs`, `shared`).
