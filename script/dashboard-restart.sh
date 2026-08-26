#!/bin/sh
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
sh "$BASE_DIR/dashboard-stop.sh"
sh "$BASE_DIR/dashboard-start.sh"
