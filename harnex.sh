#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -f "dist/cli/index.js" ]; then
  echo "[harnex] Compilando proyecto por primera vez..."
  pnpm run build
fi

echo "[harnex] Iniciando panel en http://127.0.0.1:4321 ..."
exec node dist/cli/index.js "$@"
