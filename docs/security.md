# Modelo de seguridad

`harnex` ejecuta procesos locales del usuario, por lo que reduce la superficie de ataque con cuatro reglas directas:

1. **Solo loopback:** el servidor HTTP se ata siempre a `127.0.0.1`. No escucha en `0.0.0.0` ni expone puertos en la red local.
2. **Allowlist por descubrimiento:** las rutas `POST /api/services/:id/(start|stop|restart)` aceptan únicamente identificadores generados por los adaptadores al escanear los manifiestos de la carpeta indicada al arrancar. No existe ningún endpoint que acepte comandos arbitrarios.
3. **Validación en frontera:** argumentos CLI, parámetros de ruta, query strings y manifiestos (`package.json`, `docker-compose.yml`) se validan con Zod antes de usarse.
4. **Protección de ruta estática:** al servir `dist/web`, la ruta resuelta se comprueba contra el directorio raíz compilado para evitar *path traversal*.

## Nota sobre Windows y `.cmd`
En Windows, Node.js 22+ requiere `shell: true` para ejecutar `npm.cmd` y `pnpm.cmd`. Ese modo se activa únicamente cuando `process.platform === 'win32'` y el ejecutable procede del adaptador y termina en `.cmd` o `.bat`.

## Qué no cubre la v1
- Autenticación multiusuario o acceso remoto (el uso previsto es exclusivamente local).
- Aislamiento por contenedor o sandbox de los scripts ejecutados por el usuario.
