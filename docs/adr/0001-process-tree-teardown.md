# ADR 0001 — Apagado por árbol de procesos (Windows y POSIX)

- **Estado:** Aceptada
- **Fecha:** 2026-12-31

## Contexto
Al lanzar servicios de desarrollo con `npm run dev` o `pnpm run dev`, `child.kill()` termina únicamente el lanzador (`npm`, `pnpm`, `cmd.exe`) y deja el servidor real (Vite, NestJS, Node, Java) vivo ocupando el puerto.

## Decisión
Diferenciar el apagado en `src/server/process/tree-killer.ts`:
- **POSIX:** lanzar cada hijo con `detached: true` y enviar `SIGTERM` al PID negativo (`-pid`); si sigue vivo tras el margen de gracia, escalar a `SIGKILL`.
- **Windows:** ejecutar `taskkill /pid <pid> /T` primero y escalar a `taskkill /pid <pid> /T /F` si no termina dentro del margen.

## Consecuencias
- Evita procesos huérfanos y puertos bloqueados al detener un servicio o salir con `SIGINT`/`SIGTERM`.
- Requiere mantener un registro central de hijos activos en `ProcessManager`.
