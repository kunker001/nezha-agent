#!/bin/sh
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
PID_FILE="$BASE_DIR/data/dashboard.pid"
if [ ! -f "$PID_FILE" ]; then
    echo "nezha-dashboard is not running"
    exit 0
fi
PID=$(cat "$PID_FILE")
if kill -0 "$PID" 2>/dev/null; then
    kill "$PID"
    i=0
    while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 30 ]; do
        sleep 1
        i=$((i + 1))
    done
fi
rm -f "$PID_FILE"
echo "nezha-dashboard stopped"
