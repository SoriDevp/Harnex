# ADR 0002 — SSE con `Last-Event-ID` y búfer circular en memoria

- **Estado:** Aceptada
- **Fecha:** 2026-12-31

## Contexto
Los *logs* de desarrollo pueden crecer sin límite durante sesiones largas. Además, el cliente web solo necesita recibir flujo unidireccional de salida y cambios de estado; las acciones de control (`start`, `stop`, `restart`) son peticiones HTTP simples.

## Decisión
- Almacenar los últimos `N` eventos por servicio (por defecto `2000`) en un `RingBuffer<LogEntry>` con IDs secuenciales monotónicos.
- Transmitir eventos del servidor al cliente con **Server-Sent Events** (`GET /api/logs/stream`), usando `id:` y la cabecera `Last-Event-ID` para reanudar sin duplicados.

## Consecuencias
- Uso de memoria acotado y predecible sin base de datos externa en la v1.
- Reconexión nativa del navegador mediante `EventSource`, sin protocolo propio sobre WebSocket.
- El historial no sobrevive a un reinicio del proceso `harnex` (fuera de alcance en v1).
