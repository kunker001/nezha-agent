#!/bin/sh
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
exec sh "$BASE_DIR/dashboard-restart.sh" "$@"
