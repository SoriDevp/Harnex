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
- `url`: ruta relativa (p. ej. `/api/docs-json`) o URL `http://127.0.0.1:<puerto>/...` manual. Sin este parámetro, sondea en paralelo `/openapi.json`, `/docs-json`, `/api-json`, `/api/docs-json`, `/api/openapi.json`, `/api/api-json`, `/api/v1/docs-json`, `/api/v1/openapi.json`, `/swagger-json`, `/api/swagger-json`, `/v3/api-docs` y `/swagger/v1/swagger.json` sobre el puerto detectado del servicio.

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

- `200 OK`: `{ "url": string, "method": string, "status": number, "statusText": string, "durationMs": number, "contentType": string, "body": string, "truncated": boolean }`
- `400 Bad Request`: payload inválido o destino fuera de loopback
- `404 Not Found`: el servicio no existe
- `502 Bad Gateway`: el servicio destino no respondió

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
