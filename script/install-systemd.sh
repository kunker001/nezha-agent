#!/bin/sh
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
INSTALL_DIR=${NEZHA_INSTALL_DIR:-/opt/nezha-dashboard}
SERVICE_NAME=nezha-dashboard
if [ "$(id -u)" -ne 0 ]; then
    echo "Please run as root: sudo $0" >&2
    exit 1
fi
mkdir -p "$INSTALL_DIR"
cp -a "$BASE_DIR/dashboard" "$BASE_DIR/data" "$BASE_DIR/dashboard-run.sh" \
    "$BASE_DIR/dashboard-start.sh" "$BASE_DIR/dashboard-stop.sh" "$BASE_DIR/dashboard-restart.sh" \
    "$BASE_DIR/start.sh" "$BASE_DIR/stop.sh" "$BASE_DIR/restart.sh" \
    "$INSTALL_DIR/"
chmod +x "$INSTALL_DIR"/*.sh
chmod +x "$INSTALL_DIR/dashboard"
cat >"/etc/systemd/system/$SERVICE_NAME.service" <<EOF
[Unit]
Description=Nezha Dashboard
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
ExecStart=$INSTALL_DIR/dashboard-run.sh
Restart=on-failure
RestartSec=5
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME.service"
echo "Installed and started $SERVICE_NAME.service"
