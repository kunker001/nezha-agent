#!/bin/sh
set -eu

BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
INSTALL_DIR=${NEZHA_INSTALL_DIR:-/opt/nezha-dashboard}
SERVICE_NAME=${NEZHA_SERVICE_NAME:-nezha-dashboard}

if [ "${1:-}" = "uninstall" ] || [ "${1:-}" = "--uninstall" ]; then
    exec sh "$BASE_DIR/uninstall-systemd.sh"
fi

if [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then
        exec sudo -E sh "$0" "$@"
    fi
    echo "Please run as root: sudo $0" >&2
    exit 1
fi

mkdir -p "$INSTALL_DIR/data/static"

# Copy binary and management scripts without overwriting existing runtime database/config
cp -f "$BASE_DIR/dashboard" "$INSTALL_DIR/dashboard"
for s in dashboard-run.sh dashboard-start.sh dashboard-stop.sh dashboard-restart.sh \
         start.sh stop.sh restart.sh uninstall-systemd.sh install-systemd.sh; do
    if [ -f "$BASE_DIR/$s" ]; then
        cp -f "$BASE_DIR/$s" "$INSTALL_DIR/$s"
    fi
done
cp -f "$INSTALL_DIR/uninstall-systemd.sh" "$INSTALL_DIR/uninstall.sh" 2>/dev/null || true

if [ -f "$BASE_DIR/data/README" ] && [ ! -f "$INSTALL_DIR/data/README" ]; then
    cp -f "$BASE_DIR/data/README" "$INSTALL_DIR/data/README"
fi

if [ -d "$BASE_DIR/data/static" ]; then
    cp -rf "$BASE_DIR/data/static/." "$INSTALL_DIR/data/static/"
fi

ENV_FILE="$INSTALL_DIR/nezha.env"
if [ ! -f "$ENV_FILE" ]; then
    cat >"$ENV_FILE" <<EOF
NZ_ENABLE_AI_OPS=${NZ_ENABLE_AI_OPS:-true}
EOF
    if [ -n "${NZ_LISTEN_PORT:-}" ]; then
        echo "NZ_LISTEN_PORT=${NZ_LISTEN_PORT}" >>"$ENV_FILE"
    fi
else
    if [ -n "${NZ_ENABLE_AI_OPS:-}" ]; then
        grep -v '^NZ_ENABLE_AI_OPS=' "$ENV_FILE" >"${ENV_FILE}.tmp" || true
        echo "NZ_ENABLE_AI_OPS=${NZ_ENABLE_AI_OPS}" >>"${ENV_FILE}.tmp"
        mv "${ENV_FILE}.tmp" "$ENV_FILE"
    fi
    if [ -n "${NZ_LISTEN_PORT:-}" ]; then
        grep -v '^NZ_LISTEN_PORT=' "$ENV_FILE" >"${ENV_FILE}.tmp" || true
        echo "NZ_LISTEN_PORT=${NZ_LISTEN_PORT}" >>"${ENV_FILE}.tmp"
        mv "${ENV_FILE}.tmp" "$ENV_FILE"
    fi
fi

chmod 600 "$ENV_FILE" 2>/dev/null || true
chmod +x "$INSTALL_DIR"/*.sh "$INSTALL_DIR/dashboard"

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    cat >"/etc/systemd/system/$SERVICE_NAME.service" <<EOF
[Unit]
Description=Nezha Agent Dashboard
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=-$INSTALL_DIR/nezha.env
ExecStart=$INSTALL_DIR/dashboard-run.sh
Restart=on-failure
RestartSec=5
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable "$SERVICE_NAME.service" >/dev/null 2>&1 || true
    systemctl restart "$SERVICE_NAME.service"
    echo "========================================================"
    echo " Installed & started systemd service: $SERVICE_NAME"
    echo " Install directory: $INSTALL_DIR"
    echo " Manage: systemctl status|restart|stop $SERVICE_NAME"
    echo " Uninstall: sudo $INSTALL_DIR/uninstall.sh"
    echo "========================================================"
else
    sh "$INSTALL_DIR/stop.sh" >/dev/null 2>&1 || true
    sh "$INSTALL_DIR/start.sh"
    echo "========================================================"
    echo " Installed & started in background (non-systemd mode)"
    echo " Install directory: $INSTALL_DIR"
    echo " Manage: $INSTALL_DIR/start.sh | stop.sh | restart.sh"
    echo "========================================================"
fi
