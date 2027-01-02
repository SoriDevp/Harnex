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
  Manager --> Probe["port-probe / health-probe / compose-probe"]
  Server --> FsBrowser["fs-browser.ts"]
  Buffer -->|"SSE + Last-Event-ID"| Web["src/web (React)"]
  Server -->|"REST JSON"| Web
```

## Módulos

- **`src/cli/index.ts`:** valida argumentos con Zod (`[path]`, `--port`, `--no-open`), ejecuta el descubrimiento, levanta el servidor en `127.0.0.1` y registra hooks `SIGINT`/`SIGTERM` para apagar los árboles de procesos antes de salir.
- **`src/server/core/`:** primitivas de dominio (`Result<T, E>`, uniones discriminadas de estado y `RingBuffer` acotado con IDs secuenciales monotónicos).
- **`src/server/discovery/`:** adaptadores independientes que implementan `ServiceAdapter`. La v1 incluye `package.json` (npm/pnpm, con filtrado de scripts agregadores cuando existen hermanos `<script>:*`) y `docker-compose.yml` (con soporte para puertos `${VAR:-default}` y sintaxis larga `{ published, target }`). Maven/Gradle encaja como un nuevo adaptador sin tocar el motor de procesos.
- **`src/server/process/`:** `ProcessManager` gestiona transiciones de estado, limpia secuencias ANSI al capturar `stdout`/`stderr` (`FORCE_COLOR=0`, `NO_COLOR=1` y `stripAnsi`), delega la terminación por árbol a `tree-killer.ts`, detecta puertos en vivo (por logs y por árbol de PID del SO) y detecta/detiene contenedores Compose externos.
- **`src/server/probe/`:** comprueba disponibilidad TCP de puertos, hace `GET` HTTP con timeout acotado cuando existe `healthUrl`, consulta `docker compose ps` (`compose-probe.ts`) para detectar servicios Compose externos y descubre puertos en estado `LISTEN` por árbol de PID (`process-port-probe.ts`).
- **`src/server/openapi/`:** `openapi-client.ts` descubre esquemas OpenAPI/Swagger en paralelo en 12 rutas estándar, ofrece respaldo extrayendo rutas NestJS desde los logs de arranque (`Mapped {...}`) y hace proxy HTTP restringido a loopback con *cookie jar* en memoria por sesión (`workspaceId:serviceId`).
- **`src/server/workspace/`:** `fs-browser.ts` lista subcarpetas, raíces/unidades y valida cambios o aperturas de nuevas pestañas de proyecto; `recent-store.ts` persiste el historial de recientes en la carpeta de configuración del SO (`recent-workspaces.json`).
- **`src/server/api/`:** servidor `node:http` sin framework externo. Mantiene un `Map<workspaceId, WorkspaceEntry>` con un `ProcessManager` independiente por pestaña, expone control REST validado con Zod, stream SSE con `Last-Event-ID` y sirve los archivos estáticos compilados en `dist/web`.
- **`src/web/`:** panel React organizado por funcionalidad (`features/services`, `features/logs` con pestañas solo para servicios activos, `features/endpoints` con probador OpenAPI, validación JSON, cookie jar, formulario de login y captura de token en memoria, `features/workspace` con pantalla **Inicio** y selector de carpeta, y `shared`).
