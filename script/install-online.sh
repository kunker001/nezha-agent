#!/bin/sh
set -eu

# Online One-Click Installer for kunker001/nezha-agent-dashboard (Linux amd64 / arm64 / armv7)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/kunker001/nezha-agent-dashboard/main/script/install-online.sh | sudo sh
#   curl -fsSL https://raw.githubusercontent.com/kunker001/nezha-agent-dashboard/main/script/install-online.sh | sudo env NZ_LISTEN_PORT=8009 sh
#   curl -fsSL https://raw.githubusercontent.com/kunker001/nezha-agent-dashboard/main/script/install-online.sh | sudo sh -s -- --uninstall

REPO="${NEZHA_REPO:-kunker001/nezha-agent-dashboard}"
VERSION="${VERSION:-latest}"
GITHUB_URL="${GITHUB_URL:-https://github.com}"
INSTALL_DIR="${NEZHA_INSTALL_DIR:-/opt/nezha-dashboard}"

if [ "${1:-}" = "uninstall" ] || [ "${1:-}" = "--uninstall" ]; then
    if [ -x "$INSTALL_DIR/uninstall.sh" ]; then
        exec "$INSTALL_DIR/uninstall.sh"
    elif [ -x "$INSTALL_DIR/uninstall-systemd.sh" ]; then
        exec "$INSTALL_DIR/uninstall-systemd.sh"
    else
        echo "No installation found at $INSTALL_DIR" >&2
        exit 1
    fi
fi

if [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then
        exec sudo -E sh "$0" "$@"
    fi
    echo "Please run as root: sudo sh $0" >&2
    exit 1
fi

OS_NAME=$(uname -s | tr '[:upper:]' '[:lower:]')
if [ "$OS_NAME" != "linux" ]; then
    echo "Unsupported OS: $OS_NAME (only Linux is supported by this installer)" >&2
    exit 1
fi

MACH=$(uname -m)
case "$MACH" in
    x86_64|amd64)
        ARCH="amd64"
        ;;
    aarch64|arm64|armv8*)
        ARCH="arm64"
        ;;
    armv7*|armhf|arm)
        ARCH="armv7"
        ;;
    *)
        echo "Unsupported CPU architecture: $MACH (supported: amd64, arm64, armv7)" >&2
        exit 1
        ;;
esac

PKG_FILE="nezha-dashboard-linux-${ARCH}.tar.gz"
if [ "$VERSION" = "latest" ]; then
    DOWNLOAD_URL="${GITHUB_URL}/${REPO}/releases/latest/download/${PKG_FILE}"
else
    DOWNLOAD_URL="${GITHUB_URL}/${REPO}/releases/download/${VERSION}/${PKG_FILE}"
fi

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/nezha-online.XXXXXX")
cleanup() {
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

echo "==> Detected platform: linux/${ARCH} (${MACH})"
echo "==> Downloading ${DOWNLOAD_URL} ..."

if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 3 --connect-timeout 15 -o "${TMP_DIR}/${PKG_FILE}" "${DOWNLOAD_URL}"
elif command -v wget >/dev/null 2>&1; then
    wget -q --tries=3 -O "${TMP_DIR}/${PKG_FILE}" "${DOWNLOAD_URL}"
else
    echo "Neither curl nor wget is installed. Please install curl or wget first." >&2
    exit 1
fi

echo "==> Extracting ${PKG_FILE} ..."
tar -xzf "${TMP_DIR}/${PKG_FILE}" -C "${TMP_DIR}"
PKG_SUBDIR=$(find "${TMP_DIR}" -mindepth 1 -maxdepth 1 -type d | head -n 1)

echo "==> Running installer ..."
sh "${PKG_SUBDIR}/install-systemd.sh" "$@"
