#!/bin/sh
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
chmod +x "$BASE_DIR"/dashboard*.sh "$BASE_DIR"/start.sh "$BASE_DIR"/stop.sh "$BASE_DIR"/restart.sh "$BASE_DIR"/dashboard 2>/dev/null || true
exec sh "$BASE_DIR/dashboard-start.sh" "$@"
