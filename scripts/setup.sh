#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/init_env.py
if [ "${1:-}" = --compose ]; then
  docker compose --env-file backend/.env up --build -d
  exit
fi
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
(cd frontend && npm ci)
