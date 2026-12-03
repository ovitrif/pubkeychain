#!/bin/sh
set -eu

REPO="${PKC_INSTALL_REPO:-ovitrif/pubkeychain}"
BINARY="pkc"
GITHUB_URL="${PKC_INSTALL_GITHUB_URL:-https://github.com}"

main() {
  os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  arch="$(uname -m)"

  case "$os" in
    linux)  os="unknown-linux-gnu" ;;
    darwin) os="apple-darwin" ;;
    *) echo "Unsupported OS: $os" >&2; exit 1 ;;
  esac

  case "$arch" in
    x86_64|amd64) arch="x86_64" ;;
    aarch64|arm64) arch="aarch64" ;;
    *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
  esac

  # Releases ship Apple silicon macOS and x86_64 Linux builds
  if [ "$os" = "apple-darwin" ] && [ "$arch" != "aarch64" ]; then
    echo "Pubkeychain macOS releases require Apple silicon (build from source on Intel Macs)" >&2
    exit 1
  fi
  if [ "$os" = "unknown-linux-gnu" ] && [ "$arch" != "x86_64" ]; then
    echo "Pubkeychain Linux releases currently ship x86_64 builds (build from source on ${arch})" >&2
    exit 1
  fi

  target="${arch}-${os}"
  latest_url="${GITHUB_URL}/${REPO}/releases/latest"

  install_dir="$(resolve_install_dir)"

  tmpdir="$(mktemp -d)"
  trap 'rm -rf "$tmpdir"' EXIT

  tag="$(resolve_tag "$latest_url")"
  archive="${BINARY}-${tag}-${target}.tar.gz"
  base_url="${GITHUB_URL}/${REPO}/releases/download/${tag}"

  echo "Installing ${BINARY} ${tag} for ${target}..."

  download_release "$tag" "$archive" "$base_url" "$tmpdir"

  cd "$tmpdir"
  expected_checksum="$(awk -v file="$archive" '{ f = $2; sub(/^\*/, "", f); if (f == file) { print $1; exit } }' SHA256SUMS.txt)"
  if [ -z "$expected_checksum" ]; then
    echo "Missing checksum entry for ${archive}" >&2
    exit 1
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    actual_checksum="$(sha256sum "$archive" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual_checksum="$(shasum -a 256 "$archive" | awk '{print $1}')"
  else
    echo "Cannot verify the download: install sha256sum or shasum" >&2
    exit 1
  fi

  if [ "$actual_checksum" != "$expected_checksum" ]; then
    echo "Checksum verification failed for ${archive}" >&2
    exit 1
  fi

  tar xzf "$archive"
  dir="${BINARY}-${tag}-${target}"

  if [ -f "${dir}/${BINARY}" ]; then
    bin_path="${dir}/${BINARY}"
  elif [ -f "${BINARY}" ]; then
    bin_path="${BINARY}"
  else
    echo "Archive did not contain ${BINARY}" >&2
    exit 1
  fi

  install -m 755 "$bin_path" "${install_dir}/${BINARY}"
  echo "Installed ${install_dir}/${BINARY}"

  if [ -d "${dir}/Pubkeychain.app" ]; then
    apps="/Applications"
    [ -w "$apps" ] || { apps="$HOME/Applications"; mkdir -p "$apps"; }
    # A running Pubkeychain keeps the old binary; quit it and open the new one after
    running=""
    if pgrep -xq pubkeychain-desktop; then
      running=1
      osascript -e 'quit app "Pubkeychain"' >/dev/null 2>&1 || true
      i=0
      while pgrep -xq pubkeychain-desktop && [ "$i" -lt 20 ]; do sleep 0.25; i=$((i + 1)); done
    fi
    rm -rf "${apps}/Pubkeychain.app"
    cp -R "${dir}/Pubkeychain.app" "${apps}/Pubkeychain.app"
    xattr -dr com.apple.quarantine "${apps}/Pubkeychain.app" 2>/dev/null || true
    echo "Installed ${apps}/Pubkeychain.app"
    if [ -n "$running" ]; then
      open -g "${apps}/Pubkeychain.app" || true
    fi
  fi

  echo "Run '${BINARY} setup' (or open Pubkeychain) to get started."
}

resolve_install_dir() {
  if [ -n "${PKC_INSTALL_DIR:-}" ]; then
    mkdir -p "$PKC_INSTALL_DIR" 2>/dev/null || true
    if [ -w "$PKC_INSTALL_DIR" ]; then
      printf '%s\n' "$PKC_INSTALL_DIR"
      return
    fi

    echo "PKC_INSTALL_DIR is not writable: ${PKC_INSTALL_DIR}" >&2
    exit 1
  fi

  if [ -w /usr/local/bin ]; then
    printf '%s\n' "/usr/local/bin"
  elif [ -d "$HOME/.local/bin" ] || mkdir -p "$HOME/.local/bin" 2>/dev/null; then
    printf '%s\n' "$HOME/.local/bin"
  else
    echo "Cannot find writable install directory." >&2
    echo "Run with sudo, set PKC_INSTALL_DIR, or create ~/.local/bin" >&2
    exit 1
  fi
}

resolve_tag() {
  latest_url="$1"

  if [ -n "${PKC_INSTALL_TAG:-}" ]; then
    printf '%s\n' "$PKC_INSTALL_TAG"
    return
  fi

  if [ "$GITHUB_URL" = "https://github.com" ] && command -v gh >/dev/null 2>&1; then
    tag="$(gh release view --repo "$REPO" --json tagName -q '.tagName' 2>/dev/null || true)"
    if [ -n "$tag" ]; then
      printf '%s\n' "$tag"
      return
    fi
  fi

  url="$(curl -fsSL -o /dev/null -w '%{url_effective}' "$latest_url" || true)"
  tag="${url##*/}"
  if [ -n "$tag" ] && [ "$tag" != "latest" ]; then
    printf '%s\n' "$tag"
    return
  fi

  echo "Failed to resolve the latest release tag for ${REPO}." >&2
  exit 1
}

download_release() {
  tag="$1"
  archive="$2"
  base_url="$3"
  tmpdir="$4"

  if [ "$GITHUB_URL" = "https://github.com" ] && command -v gh >/dev/null 2>&1; then
    if gh release download "$tag" \
      --repo "$REPO" \
      --pattern "$archive" \
      --pattern SHA256SUMS.txt \
      --dir "$tmpdir" \
      --clobber >/dev/null 2>&1; then
      return
    fi
  fi

  if curl -fsSL "${base_url}/${archive}" -o "${tmpdir}/${archive}" &&
    curl -fsSL "${base_url}/SHA256SUMS.txt" -o "${tmpdir}/SHA256SUMS.txt"; then
    return
  fi

  echo "Failed to download release assets for ${tag}." >&2
  exit 1
}

main
