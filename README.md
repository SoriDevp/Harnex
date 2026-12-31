# harnex

Orquestador y observador local sin configuración para carpetas con varios servicios. Descubre scripts en `package.json` (npm/pnpm) y servicios en `docker-compose.yml`, gestiona sus árboles de procesos en Windows y Unix sin dejar huérfanos, vigila puertos y salud, y muestra *logs* filtrables en tiempo real en `127.0.0.1`.

## Problema que resuelve

En proyectos fullstack es habitual abrir varias pestañas de terminal para levantar API, frontend y servicios auxiliares, perder el rastro de qué proceso ocupa un puerto o dejar procesos hijos activos al cerrar `npm run dev`. `harnex` concentra el arranque, el apagado por árbol y la lectura de *logs* en un solo comando local.

## Qué incluye la v1

- Autodescubrimiento sin configuración mediante adaptadores (`package.json` npm/pnpm en raíz y subcarpetas de primer nivel, y `docker-compose.yml` / `compose.yml`).
- Clasificación automática para mostrar scripts persistentes (`dev`, `start`, `serve`, `watch` y prefijos `dev:*`, `start:*`, `serve:*`, `watch:*`) y omitir tareas efímeras (`build`, `test`, `lint`).
- Apagado limpio por árbol de procesos: `taskkill /T` (con escalado `/F`) en Windows y grupos `detached: true` con `SIGTERM`/`SIGKILL` sobre `-pid` en POSIX.
- Detección de puertos y comprobación de salud TCP/HTTP con aviso de `port_conflict`.
- Búfer circular acotado en memoria por servicio (`2000` líneas por defecto).
- Streaming de *logs* y cambios de estado vía **SSE** con `Last-Event-ID`.
- Interfaz React ligera servida exclusivamente en `127.0.0.1` con filtros por servicio, canal (`stdout`, `stderr`, `system`) y búsqueda de texto.

## Requisitos

- Node.js `>= 20`
- `pnpm` `>= 10`
- Docker (solo si arrancas servicios descubiertos desde `docker-compose.yml`)

## Inicio rápido

```powershell
pnpm install
pnpm run build
node dist/cli/index.js examples/sample-workspace --no-open
```

Abre la URL que imprime la terminal (por defecto `http://127.0.0.1:4321`).

## Uso de la CLI

```text
harnex [path] [options]

Options:
  --port <number>   Puerto en 127.0.0.1 (por defecto: 4321)
  --no-open         No abrir el navegador automáticamente
  --help            Mostrar ayuda
```

## Scripts de desarrollo

- `pnpm run typecheck`: verificación estricta de tipos en servidor/CLI y frontend React.
- `pnpm test`: pruebas unitarias e integración con Vitest.
- `pnpm run build`: compilación de TypeScript (`dist/cli`, `dist/server`) y bundle React (`dist/web`).
- `pnpm run dev:web`: servidor Vite en modo desarrollo con proxy hacia `/api`.

## Seguridad

- El servidor escucha únicamente en `127.0.0.1`.
- Solo ejecuta servicios descubiertos en los manifiestos de la carpeta elegida al arrancar (allowlist por ID).
- Entradas CLI, parámetros HTTP y manifiestos se validan con Zod.

Detalles completos en [docs/security.md](docs/security.md).

## Documentación

- [Arquitectura](docs/architecture.md)
- [Contrato HTTP y SSE](docs/api.md)
- [Modelo de seguridad](docs/security.md)
- [Guía de demostración](docs/demo-guide.md)
- [ADR 0001 — Apagado por árbol de procesos](docs/adr/0001-process-tree-teardown.md)
- [ADR 0002 — SSE y búfer circular](docs/adr/0002-sse-ring-buffer.md)
- [ADR 0003 — Autodescubrimiento por adaptadores](docs/adr/0003-adapter-discovery.md)
- [CHANGELOG](CHANGELOG.md)
- [BITACORA](BITACORA.md)

## Hoja de ruta (v2)

- Adaptador **Maven / Gradle** para proyectos Java y Spring Boot.
- **Probador ligero de endpoints** acoplado a OpenAPI/Swagger y correlacionado con los *logs* en vivo del servicio.
- Archivo de configuración opcional para sobrescribir puertos, rutas de *health check* y orden de arranque.

## Licencia

MIT — Esteban Calo (Soridev).
