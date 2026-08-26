#!/bin/sh
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
cd "$BASE_DIR"
mkdir -p data
chmod +x ./dashboard 2>/dev/null || true
exec ./dashboard -c ./data/config.yaml -db ./data/sqlite.db "$@"
