#!/bin/sh
set -eu

INSTALL_DIR=${NEZHA_INSTALL_DIR:-/opt/nezha-dashboard}
SERVICE_NAME=nezha-dashboard

if [ "$(id -u)" -ne 0 ]; then
    echo "Please run as root: sudo $0" >&2
    exit 1
fi

systemctl disable --now "$SERVICE_NAME.service" 2>/dev/null || true
rm -f "/etc/systemd/system/$SERVICE_NAME.service"
systemctl daemon-reload

if [ -d "$INSTALL_DIR" ]; then
    rm -rf "$INSTALL_DIR"
fi

echo "Uninstalled $SERVICE_NAME.service and removed $INSTALL_DIR"
