# ADR 0003 — Autodescubrimiento por adaptadores sin configuración obligatoria

- **Estado:** Aceptada
- **Fecha:** 2026-12-31

## Contexto
Exigir un archivo de configuración propio antes del primer arranque añade fricción frente a herramientas existentes (`docker-compose`, `foreman`, `mprocs`) y reduce la utilidad inmediata al clonar el repositorio.

## Decisión
Implementar adaptadores independientes detrás de la interfaz `ServiceAdapter`:
- Primer corte (v1): `PackageJsonAdapter` (npm/pnpm con clasificación de scripts persistentes frente a tareas efímeras) y `ComposeAdapter` (`docker-compose.yml` / `compose.yml` validado con Zod).
- Futuros adaptadores (por ejemplo Maven/Gradle) se añaden en `src/server/discovery/` sin modificar `ProcessManager` ni el servidor HTTP.

## Consecuencias
- Cero configuración para empezar en la mayoría de repositorios Node/Compose.
- Riesgo acotado de falsos positivos en scripts con nombres no estándar; se mitiga con reglas explícitas y pruebas unitarias.
