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
Devuelve la lista actual de servicios con su estado, PID, puerto detectado y salud.

### `POST /api/services/:id/start`
Arranca un servicio previamente descubierto por los adaptadores.

- `200 OK`: `{ "service": ServiceSnapshot }`
- `400 Bad Request`: identificador con formato inválido
- `404 Not Found`: el servicio no existe en el allowlist descubierto
- `409 Conflict`: el servicio ya está en ejecución

### `POST /api/services/:id/stop`
Detiene el árbol de procesos del servicio (`taskkill /T` en Windows, grupo `-pid` en POSIX).

- `200 OK`: `{ "service": ServiceSnapshot }`
- `404 Not Found`: el servicio no existe
- `409 Conflict`: el servicio no está en ejecución

### `POST /api/services/:id/restart`
Detiene el servicio si está activo y lo vuelve a arrancar.

## Stream SSE

### `GET /api/logs/stream`
Parámetros opcionales:
- `serviceId`: filtra eventos de un único servicio.
- `sinceId` (o cabecera HTTP `Last-Event-ID`): devuelve únicamente líneas con `id > sinceId`.

Eventos emitidos:
- `event: log` con `id: <secuencia>` y `data` igual a `LogEntry` JSON (`id`, `serviceId`, `serviceName`, `stream`, `line`, `timestamp`).
- `event: state` con `data` igual a `ServiceSnapshot` JSON cuando cambia el estado de un servicio.
- Comentario `: keep-alive` cada 15 segundos para mantener la conexión abierta.
