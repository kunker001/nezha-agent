#!/bin/bash

set -euo pipefail

ROOT_DIR="$(realpath "$(dirname "${BASH_SOURCE[0]}")/..")"
TEMPLATES_FILE="$ROOT_DIR/service/singleton/frontend-templates.yaml"
SKIP_FRONTEND_PATHS="${SKIP_FRONTEND_PATHS:-}"

should_skip() {
  local candidate="$1"
  local path

  for path in ${SKIP_FRONTEND_PATHS//,/ }; do
    if [[ "$path" == "$candidate" ]]; then
      return 0
    fi
  done

  return 1
}

download_and_extract() {
  local repository="$1"
  local version="$2"
  local targetDir="$3"
  local TMP_DIR

  TMP_DIR="$(mktemp -d)"

  echo "Downloading from repository: $repository, version: $version"

  pushd "$TMP_DIR" || exit

  curl -L -o "dist.zip" "$repository/releases/download/$version/dist.zip"

  [ -e "$targetDir" ] && rm -r "$targetDir"
  unzip -q dist.zip
  mv dist "$targetDir"

  rm "dist.zip"
  popd || exit
}

list_templates() {
  if command -v yq >/dev/null 2>&1; then
    local count
    count=$(yq eval '. | length' "$TEMPLATES_FILE")

    for ((i = 0; i < count; i++)); do
      printf '%s\t%s\t%s\n' \
        "$(yq -r ".[${i}].path" "$TEMPLATES_FILE")" \
        "$(yq -r ".[${i}].repository" "$TEMPLATES_FILE")" \
        "$(yq -r ".[${i}].version" "$TEMPLATES_FILE")"
    done
    return
  fi

  # Alpine does not expose Mike Farah's yq consistently on every target
  # architecture. This parser covers this project's small, stable schema.
  awk '
    function value(line) {
      sub(/^[^:]+:[[:space:]]*/, "", line)
      gsub(/^"|"$/, "", line)
      return line
    }
    /^- path:/       { path = value($0) }
    /^  repository:/ { repository = value($0) }
    /^  version:/ {
      version = value($0)
      if (path != "" && repository != "" && version != "") {
        print path "\t" repository "\t" version
      }
    }
  ' "$TEMPLATES_FILE"
}

while IFS=$'\t' read -r path repository version; do
  if [[ -n $path && -n $repository && -n $version ]]; then
    if should_skip "$path"; then
      echo "Skipping frontend path: $path"
      continue
    fi

    download_and_extract "$repository" "$version" "$ROOT_DIR/cmd/dashboard/$path"
  fi
done < <(list_templates)
