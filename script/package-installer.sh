#!/usr/bin/env bash
set -euo pipefail

# Package Linux binary one-click installers (.tar.gz + self-extracting .run)
# Usage:
#   ./script/package-installer.sh --arch <amd64|arm64|armv7> --binary <path> [--version <ver>] [--out-dir <dir>]

ARCH=""
BINARY_PATH=""
VERSION="dev"
OUT_DIR="dist/packages"

while [ $# -gt 0 ]; do
    case "$1" in
        --arch)
            ARCH="$2"
            shift 2
            ;;
        --binary)
            BINARY_PATH="$2"
            shift 2
            ;;
        --version)
            VERSION="$2"
            shift 2
            ;;
        --out-dir)
            OUT_DIR="$2"
            shift 2
            ;;
        *)
            echo "Unknown argument: $1" >&2
            exit 1
            ;;
    esac
done

if [ -z "$ARCH" ] || [ -z "$BINARY_PATH" ]; then
    echo "Usage: $0 --arch <amd64|arm64|armv7> --binary <path> [--version <ver>] [--out-dir <dir>]" >&2
    exit 1
fi

if [ ! -f "$BINARY_PATH" ]; then
    echo "Binary not found: $BINARY_PATH" >&2
    exit 1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG_NAME="nezha-dashboard-linux-${ARCH}"
STAGE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/nezha-pkg.XXXXXX")"
trap 'rm -rf "$STAGE_ROOT"' EXIT
STAGE_DIR="${STAGE_ROOT}/${PKG_NAME}"

mkdir -p "${STAGE_DIR}/data/static" "${OUT_DIR}"

cp "$BINARY_PATH" "${STAGE_DIR}/dashboard"
chmod 755 "${STAGE_DIR}/dashboard"

SCRIPTS=(
    "dashboard-restart.sh"
    "dashboard-run.sh"
    "dashboard-start.sh"
    "dashboard-stop.sh"
    "install-systemd.sh"
    "restart.sh"
    "start.sh"
    "stop.sh"
    "uninstall-systemd.sh"
)

for s in "${SCRIPTS[@]}"; do
    tr -d '\r' < "${REPO_ROOT}/script/${s}" > "${STAGE_DIR}/${s}"
    chmod 755 "${STAGE_DIR}/${s}"
done

# Convenience one-click entrypoints inside the extracted directory
cp "${STAGE_DIR}/install-systemd.sh" "${STAGE_DIR}/install.sh"
cp "${STAGE_DIR}/uninstall-systemd.sh" "${STAGE_DIR}/uninstall.sh"
chmod 755 "${STAGE_DIR}/install.sh" "${STAGE_DIR}/uninstall.sh"

tr -d '\r' < "${REPO_ROOT}/script/dashboard-data.README" > "${STAGE_DIR}/data/README"
echo "${VERSION}" > "${STAGE_DIR}/VERSION"

if [ -d "${REPO_ROOT}/data/static" ]; then
    cp -r "${REPO_ROOT}/data/static/." "${STAGE_DIR}/data/static/"
fi

if [ -d "${REPO_ROOT}/pkg/packetcapture/bins" ]; then
    mkdir -p "${STAGE_DIR}/data/static/tcpdump"
    cp "${REPO_ROOT}/pkg/packetcapture/bins/"*.gz "${STAGE_DIR}/data/static/tcpdump/"
fi

OUT_DIR_ABS="$(cd "${OUT_DIR}" && pwd)"
TARBALL="${OUT_DIR_ABS}/${PKG_NAME}.tar.gz"
RUN_INSTALLER="${OUT_DIR_ABS}/${PKG_NAME}-installer.run"

tar -C "${STAGE_ROOT}" -czf "${TARBALL}" "${PKG_NAME}"

# Create single-file self-extracting binary installer (.run)
cat > "${RUN_INSTALLER}" <<'EOF_HEADER'
#!/bin/sh
set -eu

# Nezha Dashboard Self-Extracting One-Click Binary Installer
# Usage:
#   sudo ./nezha-dashboard-linux-<arch>-installer.run
#   sudo NZ_LISTEN_PORT=8009 ./nezha-dashboard-linux-<arch>-installer.run
#   ./nezha-dashboard-linux-<arch>-installer.run --extract-only ./nezha-dir
#   sudo ./nezha-dashboard-linux-<arch>-installer.run --uninstall

EXTRACT_ONLY=""
if [ "${1:-}" = "--extract-only" ]; then
    if [ -z "${2:-}" ]; then
        echo "Usage: $0 --extract-only <target-dir>" >&2
        exit 1
    fi
    EXTRACT_ONLY="$2"
fi

ARCHIVE_LINE=$(awk '/^__NEZHA_ARCHIVE_BELOW__$/ {print NR + 1; exit 0; }' "$0")

if [ -n "$EXTRACT_ONLY" ]; then
    mkdir -p "$EXTRACT_ONLY"
    tail -n +"$ARCHIVE_LINE" "$0" | tar -xzf - -C "$EXTRACT_ONLY"
    echo "Extracted package to: $EXTRACT_ONLY"
    exit 0
fi

if [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then
        exec sudo -E sh "$0" "$@"
    fi
    echo "Please run as root: sudo sh $0" >&2
    exit 1
fi

TMP_EXTRACT=$(mktemp -d "${TMPDIR:-/tmp}/nezha-selfextract.XXXXXX")
cleanup() {
    rm -rf "$TMP_EXTRACT"
}
trap cleanup EXIT INT TERM

tail -n +"$ARCHIVE_LINE" "$0" | tar -xzf - -C "$TMP_EXTRACT"
PKG_SUBDIR=$(find "$TMP_EXTRACT" -mindepth 1 -maxdepth 1 -type d | head -n 1)
sh "$PKG_SUBDIR/install-systemd.sh" "$@"
exit 0
__NEZHA_ARCHIVE_BELOW__
EOF_HEADER

cat "${TARBALL}" >> "${RUN_INSTALLER}"
chmod 755 "${RUN_INSTALLER}"

if command -v sha256sum >/dev/null 2>&1; then
    (cd "${OUT_DIR_ABS}" && sha256sum "${PKG_NAME}.tar.gz" > "${PKG_NAME}.tar.gz.sha256")
    (cd "${OUT_DIR_ABS}" && sha256sum "${PKG_NAME}-installer.run" > "${PKG_NAME}-installer.run.sha256")
fi

echo "Created:"
echo "  - ${TARBALL}"
echo "  - ${RUN_INSTALLER}"
