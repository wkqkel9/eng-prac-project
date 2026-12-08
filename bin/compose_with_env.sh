#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
env_file=$(python3 project_env.py env-file)
exec docker compose --env-file "${env_file:-/dev/null}" "$@"
