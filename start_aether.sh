#!/usr/bin/env bash
set -euo pipefail

# One-command Linux/macOS startup for AETHER
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

REBUILD=0
if [[ "${1:-}" == "--rebuild" || "${1:-}" == "-r" ]]; then
  REBUILD=1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed. Please install Node.js 18+ first."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] npm is not installed. Please install npm first."
  exit 1
fi

if [[ ! -d "node_modules" ]]; then
  echo "[AETHER] Installing server dependencies..."
  npm install
fi

if [[ ! -d "frontend/node_modules" ]]; then
  echo "[AETHER] Installing frontend dependencies..."
  npm --prefix frontend install
fi

if [[ "$REBUILD" -eq 1 || ! -f "public/index.html" ]]; then
  echo "[AETHER] Building frontend..."
  npm --prefix frontend run build
fi

export PORT="${PORT:-3210}"
export HTTPS_PORT="${HTTPS_PORT:-3211}"

echo "[AETHER] Starting server (HTTP: $PORT, HTTPS: $HTTPS_PORT)..."
exec node server.js
