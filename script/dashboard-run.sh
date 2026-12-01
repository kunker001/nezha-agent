#!/bin/sh
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
cd "$BASE_DIR"
if [ -f "$BASE_DIR/nezha.env" ]; then
    set -a
    # shellcheck disable=SC1091
    . "$BASE_DIR/nezha.env"
    set +a
fi
mkdir -p data
chmod +x ./dashboard 2>/dev/null || true
exec ./dashboard -c ./data/config.yaml -db ./data/sqlite.db "$@"
