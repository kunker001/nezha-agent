#!/bin/sh
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
PID_FILE="$BASE_DIR/data/dashboard.pid"
mkdir -p "$BASE_DIR/data"
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
    echo "nezha-dashboard is already running (PID $(cat "$PID_FILE"))"
    exit 0
fi
nohup sh "$BASE_DIR/dashboard-run.sh" >"$BASE_DIR/data/dashboard.log" 2>&1 &
echo $! >"$PID_FILE"
echo "nezha-dashboard started (PID $!)"
