<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./public/harnex-logo.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./public/harnex-logo-light.svg" />
    <img alt="harnex" src="./public/harnex-logo-light.svg" width="84" height="84" />
  </picture>

  <h1>harnex</h1>

  <p><strong>Panel de control local para desarrollo multiservicio.</strong></p>
  <p>Un comando. Un panel en <code>127.0.0.1</code>. Cero procesos huérfanos.</p>

  <p>
    <img alt="Versión 0.1.0" src="https://img.shields.io/badge/version-0.1.0-2563EB?style=flat-square" />
    <img alt="Node 20+" src="https://img.shields.io/badge/node-20%2B-339933?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" />
    <img alt="pnpm 10+" src="https://img.shields.io/badge/pnpm-10%2B-F69220?style=flat-square&amp;logo=pnpm&amp;logoColor=white" />
    <img alt="Licencia MIT" src="https://img.shields.io/badge/license-MIT-52525B?style=flat-square" />
  </p>
</div>

---

`Harnex` apunta a una o varias carpetas en pestañas independientes, descubre sus servicios desde `package.json` (`npm` / `pnpm`) y `docker-compose.yml`, controla su ciclo de vida por árbol de procesos en Windows y Unix, vigila puertos y salud, sirve *logs* limpios por pestañas en tiempo real e incluye un probador ligero de endpoints con detección automática de OpenAPI/Swagger.

## Por qué existe

En un proyecto fullstack normal terminas con cuatro terminales abiertas, un proceso hijo colgado ocupando el puerto `3000` y *logs* de API y frontend mezclados en la misma pantalla. `harnex` sustituye ese malabarismo por un proceso local en `127.0.0.1` que arranca, detiene por árbol, aísla la salida de cada servicio y permite probar sus endpoints sin salir del panel.

## Qué incluye

| Área | Comportamiento |
| --- | --- |
| **Autodescubrimiento** | Adaptadores sin configuración para `package.json` (`npm`/`pnpm` en raíz y subcarpetas de primer nivel) y `docker-compose.yml` / `compose.yml`. |
| **Clasificación de scripts** | Muestra scripts persistentes (`dev`, `start`, `serve`, `watch` y prefijos `:`), descarta tareas puntuales (`build`, `test`, `lint`) y omite agregadores (`concurrently`, `turbo`, `pnpm -r`, `npm-run-all`) cuando existen hermanos `<script>:*`. |
| **Pestañas multi-proyecto e inicio** | Pantalla **Inicio** estilo VS Code con historial de recientes fuera del repo (`recent-workspaces.json`) al arrancar sin ruta, y pestañas tipo navegador (`+` inicio/nueva pestaña, `×` cerrar deteniendo solo sus procesos) con un `ProcessManager` aislado por pestaña (`/api/workspaces`). |
| **Selector de carpeta** | Cambia la carpeta de la pestaña activa desde la barra superior sin reiniciar la CLI (`/api/fs/list` y `POST /api/workspace`). |
| **Árbol de procesos** | Apagado limpio en Windows (`taskkill /T`, escalado a `/F`) y POSIX (`detached: true` + `SIGTERM`/`SIGKILL` sobre `-pid`). |
| **Puertos, salud y Compose** | Detección de puertos en manifiestos (`${VAR:-default}` y sintaxis larga en Compose), en logs y por árbol de PID en el SO (`Get-NetTCPConnection` / `lsof`); comprobación TCP/HTTP, estado `port_conflict` y detección `running (external)` con parada vía `docker compose stop`. |
| **Logs por pestañas** | Streaming por **SSE** (`Last-Event-ID`), limpieza de códigos ANSI en servidor (`NO_COLOR=1` + `stripAnsi`), búfer circular acotado (`2000` líneas) y pestañas independientes solo para servicios activos (`1000` líneas cada una). |
| **Probador de endpoints** | Autodescubrimiento OpenAPI/Swagger en paralelo (12 rutas) con respaldo desde logs de NestJS, proxy estrictamente loopback con *cookie jar* en memoria (`Set-Cookie` / `Cookie` / `Limpiar cookies`), validación JSON previa al envío, respuesta con latencia, formulario `email` + `password` en `/login` con captura de Bearer token en memoria y salto directo a **Ver logs**. |

## Inicio rápido

Requisitos: **Node.js `>= 20`**, **pnpm `>= 10`** (y **Docker** solo si arrancas servicios de `docker-compose.yml`).

```powershell
pnpm install
pnpm run build
node dist/cli/index.js examples/sample-workspace --no-open
```

También puedes usar el lanzador incluido (compila automáticamente si falta `dist/` y abre el navegador):
- **Windows:** doble clic en `harnex.cmd` (o `.\harnex.cmd <ruta>`).
- **Linux / macOS:** `./harnex.sh <ruta>` (tras `chmod +x harnex.sh`).

Abre la URL que imprime la terminal (por defecto `http://127.0.0.1:4321`).

## Uso de la CLI

```text
harnex [path] [options]
```

| Opción | Descripción |
| --- | --- |
| `--port <number>` | Puerto en `127.0.0.1` (por defecto: `4321`) |
| `--no-open` | No abrir el navegador automáticamente |
| `--help` | Mostrar ayuda |

## Cómo funciona

```text
Carpetas abiertas (pestañas)
  ├── package.json (raíz + primer nivel) ─┐
  └── docker-compose.yml / compose.yml   ─┴─► Adaptadores ─► Map<workspaceId, ProcessManager>
                                                                ├── Árbol de procesos + stripAnsi
                                                                ├── Probes (TCP/HTTP, Compose, PID)
                                                                └── RingBuffer + OpenAPI/proxy loopback
                                                                        │
                                                      HTTP + SSE (127.0.0.1, Last-Event-ID)
                                                                        │
                                                       Panel React (proyectos, logs, endpoints)
```

## Scripts de desarrollo

| Comando | Acción |
| --- | --- |
| `pnpm run typecheck` | Verificación estricta de tipos en servidor/CLI y frontend React. |
| `pnpm test` | Pruebas unitarias e integración con Vitest. |
| `pnpm run build` | Compila `dist/cli`, `dist/server` y empaqueta `dist/web` (incluye los logos de `public/`). |
| `pnpm run dev:web` | Levanta Vite en modo desarrollo con proxy hacia `/api`. |

## Seguridad

- Escucha exclusivamente en `127.0.0.1` (no expone servicios a la red local).
- Solo ejecuta servicios descubiertos en los manifiestos de cada pestaña (*allowlist* por ID).
- El proxy del probador de endpoints bloquea cualquier host fuera de loopback (`127.0.0.1`, `localhost`, `::1`).
- Los *tokens* Bearer y las cookies `Set-Cookie` capturados desde `/login` viven solo en memoria (de React o del servidor) y no se persisten en disco ni en `localStorage`.
- Valida argumentos CLI, parámetros HTTP y manifiestos con **Zod**.

Consulta el modelo completo en [docs/security.md](docs/security.md).

## Documentación

- [Arquitectura](docs/architecture.md) · [Contrato HTTP y SSE](docs/api.md) · [Seguridad](docs/security.md) · [Guía de demostración](docs/demo-guide.md)
- Decisiones de arquitectura: [ADR 0001 — Apagado por árbol](docs/adr/0001-process-tree-teardown.md) · [ADR 0002 — SSE y búfer circular](docs/adr/0002-sse-ring-buffer.md) · [ADR 0003 — Descubrimiento por adaptadores](docs/adr/0003-adapter-discovery.md)
- Historial: [CHANGELOG.md](CHANGELOG.md)

## Hoja de ruta

- Adaptador **Maven / Gradle** para proyectos Java y Spring Boot.
- Parada determinista con `docker compose stop` también para contenedores Compose arrancados desde `harnex`.
- Configuración opcional para sobrescribir puertos, rutas de *health check*, orden de arranque y servicios ignorados.

## Licencia

MIT — Esteban Calo (Soridev).
