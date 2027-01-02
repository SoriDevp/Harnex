# Contrato HTTP y SSE

El servidor escucha exclusivamente en `127.0.0.1` (puerto por defecto `4321`). Todas las respuestas JSON incluyen `Cache-Control: no-store`.

## Endpoints REST

### `GET /api/health`
Devuelve el estado del daemon y la cantidad de servicios descubiertos.

```json
{
  "ok": true,
  "workspaceDir": "/ruta/al/proyecto",
  "serviceCount": 3
}
```

### `GET /api/workspaces/recent`
Devuelve el historial acotado de proyectos recientes guardado en la carpeta de configuración del usuario (`%APPDATA%\harnex\recent-workspaces.json` en Windows o `~/.config/harnex/recent-workspaces.json` en Linux/macOS), filtrando carpetas que ya no existan en disco.

- `200 OK`: `{ "recents": [{ "path": string, "name": string, "parentDir": string, "lastOpenedAt": number }] }`

### `DELETE /api/workspaces/recent`
Elimina una ruta del historial de recientes.

Parámetro obligatorio:
- `path`: ruta de la carpeta a quitar.

- `200 OK`: `{ "recents": RecentWorkspaceEntry[] }`
- `400 Bad Request`: falta el parámetro `path`

### `GET /api/workspaces`
Lista las pestañas de proyecto abiertas en el daemon.

- `200 OK`: `{ "activeWorkspaceId": string, "workspaces": [{ "id": string, "name": string, "workspaceDir": string, "serviceCount": number, "runningCount": number }] }`

### `POST /api/workspaces`
Abre una carpeta nueva en una pestaña independiente (sin detener los proyectos ya abiertos). Si la carpeta ya estaba abierta, la devuelve y la marca como activa.

Cuerpo JSON:
```json
{
  "path": "/ruta/al/proyecto"
}
```

- `201 Created` (o `200 OK` si ya existía): `{ "workspace": { "id": string, "name": string, "workspaceDir": string, "services": ServiceSnapshot[] }, "activeWorkspaceId": string, "workspaces": WorkspaceTabSummary[] }`
- `400 Bad Request`: cuerpo JSON inválido o ruta vacía
- `404 Not Found`: la carpeta no existe o no es accesible

### `DELETE /api/workspaces/:id`
Detiene únicamente los procesos de esa pestaña y la cierra. No permite cerrar la última pestaña abierta.

- `200 OK`: `{ "activeWorkspaceId": string, "workspaces": WorkspaceTabSummary[] }`
- `400 Bad Request`: identificador inválido o intento de cerrar la última pestaña
- `404 Not Found`: la pestaña no existe

> Las rutas `/api/services`, `/api/services/:id/*`, `/api/workspace`, `/api/fs/list` y `/api/logs/stream` aceptan el parámetro opcional `?workspaceId=<id>`. Si se omite, operan sobre la pestaña activa por defecto.

### `GET /api/services`
Devuelve la lista actual de servicios con su estado, indicador opcional `external` (`true` cuando un servicio `docker-compose` corre fuera de `harnex`), PID, puerto detectado y salud.

### `POST /api/services/:id/start`
Arranca un servicio previamente descubierto por los adaptadores.

- `200 OK`: `{ "service": ServiceSnapshot }`
- `400 Bad Request`: identificador con formato inválido
- `404 Not Found`: el servicio no existe en el allowlist descubierto
- `409 Conflict`: el servicio ya está en ejecución

### `POST /api/services/:id/stop`
Detiene el árbol de procesos del servicio (`taskkill /T` en Windows, grupo `-pid` en POSIX). Si el servicio es `compose` y se detectó como `external`, ejecuta `docker compose -f <archivo> stop <servicio>`.

- `200 OK`: `{ "service": ServiceSnapshot }`
- `404 Not Found`: el servicio no existe
- `409 Conflict`: el servicio no está en ejecución

### `POST /api/services/:id/restart`
Detiene el servicio si está activo y lo vuelve a arrancar.

### `GET /api/services/:id/openapi`
Busca y normaliza el esquema OpenAPI/Swagger de un servicio en loopback.

Parámetros opcionales:
- `url`: ruta relativa (p. ej. `/api/docs-json`) o URL `http://127.0.0.1:<puerto>/...` manual. Sin este parámetro, sondea en paralelo `/openapi.json`, `/docs-json`, `/api-json`, `/api/docs-json`, `/api/openapi.json`, `/api/api-json`, `/api/v1/docs-json`, `/api/v1/openapi.json`, `/swagger-json`, `/api/swagger-json`, `/v3/api-docs` y `/swagger/v1/swagger.json` sobre el puerto detectado del servicio. Si no encuentra esquema OpenAPI y no se especificó `url` manual, extrae automáticamente rutas `Mapped {<ruta>, <METHOD>} route` de los logs de arranque de NestJS como respaldo.

- `200 OK`: `{ "specUrl": string, "baseUrl": string, "title": string, "version": string, "endpoints": OpenApiEndpointSummary[] }`
- `400 Bad Request`: identificador inválido, sin puerto detectado o URL fuera de loopback
- `404 Not Found`: servicio inexistente o esquema no encontrado

### `POST /api/services/:id/openapi/request`
Ejecuta una petición HTTP de prueba desde el servidor hacia loopback (`127.0.0.1` / `localhost` / `::1`) para evitar CORS y bloquear cualquier host externo.

Cuerpo JSON:
```json
{
  "baseUrl": "http://127.0.0.1:3000",
  "method": "GET",
  "path": "/health",
  "headers": {},
  "body": ""
}
```

- `200 OK`: `{ "url": string, "method": string, "status": number, "statusText": string, "durationMs": number, "contentType": string, "body": string, "truncated": boolean, "cookieCount": number }`
- `400 Bad Request`: payload inválido o destino fuera de loopback
- `404 Not Found`: el servicio no existe
- `502 Bad Gateway`: el servicio destino no respondió

El proxy mantiene un *cookie jar* en memoria por sesión (`workspaceId:serviceId`): captura `Set-Cookie` en las respuestas (borra si el valor está vacío o trae `Max-Age=0`) y reenvía `Cookie` en las siguientes llamadas del mismo servicio sin exponer valores `HttpOnly` al navegador.

### `DELETE /api/services/:id/openapi/cookies`
Limpia las cookies guardadas en memoria para ese servicio y pestaña (`?workspaceId=` opcional).

- `200 OK`: `{ "cookieCount": 0 }`
- `400 Bad Request`: identificador inválido
- `404 Not Found`: pestaña no encontrada

### `GET /api/fs/list`
Lista subcarpetas accesibles para el selector de carpetas de la interfaz local.

Parámetros opcionales:
- `path`: ruta absoluta a explorar (por defecto el `workspaceDir` activo).
- `showHidden`: `true` o `false` (por defecto `false`, oculta carpetas que empiezan por `.`).

- `200 OK`: `{ "currentDir": string, "parentDir": string | null, "roots": string[], "directories": [{ "name": string, "path": string, "hasManifest": boolean }] }`
- `400 Bad Request`: parámetros de consulta inválidos
- `404 Not Found`: la carpeta no existe o no es legible

### `POST /api/workspace`
Cambia la carpeta de trabajo activa: detiene los servicios en ejecución, re-escanea la nueva carpeta con los adaptadores y emite el evento SSE `workspace`.

Cuerpo JSON:
```json
{
  "path": "/ruta/al/nuevo/proyecto"
}
```

- `200 OK`: `{ "workspaceDir": string, "services": ServiceSnapshot[] }`
- `400 Bad Request`: cuerpo JSON inválido o ruta vacía
- `404 Not Found`: la carpeta no existe o no es accesible

## Stream SSE

### `GET /api/logs/stream`
Parámetros opcionales:
- `serviceId`: filtra eventos de un único servicio.
- `sinceId` (o cabecera HTTP `Last-Event-ID`): devuelve únicamente líneas con `id > sinceId`.

Eventos emitidos:
- `event: log` con `id: <secuencia>` y `data` igual a `LogEntry` JSON (`id`, `serviceId`, `serviceName`, `stream`, `line`, `timestamp`), con las secuencias de escape ANSI ya eliminadas.
- `event: state` con `data` igual a `ServiceSnapshot` JSON cuando cambia el estado de un servicio.
- `event: workspace` con `data` igual a `{ "workspaceDir": string, "services": ServiceSnapshot[] }` cuando cambia la carpeta activa.
- Comentario `: keep-alive` cada 15 segundos para mantener la conexión abierta.
