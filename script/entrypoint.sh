#!/bin/sh
set -eu

mkdir -p /dashboard/data/static
if [ -d /opt/nezha-static ]; then
    # Populate bundled agent packages & tcpdump binaries when /dashboard/data is volume-mounted
    cp -rn /opt/nezha-static/* /dashboard/data/static/ 2>/dev/null || cp -a /opt/nezha-static/. /dashboard/data/static/
fi

exec /dashboard/app "$@"
