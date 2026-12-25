#!/usr/bin/env sh
set -eu

REPO="${SUB_OK_REPO:-guoraymon/sub-ok}"
VERSION="${SUB_OK_VERSION:-latest}"
INSTALL_DIR="${SUB_OK_INSTALL_DIR:-$HOME/.local/bin}"

detect_os() {
  case "$(uname -s)" in
    Linux) echo "linux" ;;
    Darwin) echo "darwin" ;;
    *)
      echo "Unsupported OS: $(uname -s)" >&2
      exit 1
      ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo "x64" ;;
    arm64|aarch64) echo "arm64" ;;
    *)
      echo "Unsupported architecture: $(uname -m)" >&2
      exit 1
      ;;
  esac
}

download() {
  url="$1"
  dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$url"
  else
    echo "Error: curl or wget is required." >&2
    exit 1
  fi
}

verify_checksum() {
  file="$1"
  asset="$2"
  sums_file="$3"

  expected="$(awk -v target="$asset" '{ name = $2; sub(/^\*/, "", name); if (name == target) print $1 }' "$sums_file" || true)"
  if [ -z "$expected" ]; then
    echo "Error: checksum entry for ${asset} not found in SHA256SUMS.txt." >&2
    exit 1
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$file" | awk '{ print $1 }')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$file" | awk '{ print $1 }')"
  else
    echo "Error: sha256sum or shasum is required to verify download integrity." >&2
    exit 1
  fi

  if [ "$actual" != "$expected" ]; then
    echo "Checksum mismatch for ${asset}!" >&2
    echo "  expected: ${expected}" >&2
    echo "  actual:   ${actual}" >&2
    exit 1
  fi
}

OS="$(detect_os)"
ARCH="$(detect_arch)"
ASSET="sub-ok-${OS}-${ARCH}"

if [ "$OS" = "linux" ] && [ "$ARCH" != "x64" ]; then
  echo "Prebuilt Linux binary is only available for x64." >&2
  exit 1
fi

if [ "$OS" = "darwin" ] && [ "$ARCH" != "arm64" ]; then
  echo "Prebuilt macOS binary is only available for arm64 (Apple Silicon)." >&2
  exit 1
fi

if [ "$VERSION" = "latest" ]; then
  BASE_URL="https://github.com/${REPO}/releases/latest/download"
else
  BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

echo "Downloading ${ASSET} (${VERSION})..."
download "${BASE_URL}/${ASSET}" "${TMP_DIR}/${ASSET}"

download "${BASE_URL}/SHA256SUMS.txt" "${TMP_DIR}/SHA256SUMS.txt"
verify_checksum "${TMP_DIR}/${ASSET}" "$ASSET" "${TMP_DIR}/SHA256SUMS.txt"

mkdir -p "$INSTALL_DIR"
chmod +x "${TMP_DIR}/${ASSET}"
mv "${TMP_DIR}/${ASSET}" "${INSTALL_DIR}/sub-ok"

echo "Installed sub-ok to ${INSTALL_DIR}/sub-ok"

case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *)
    echo ""
    echo "Note: ${INSTALL_DIR} is not in your PATH. Add it with:"
    echo "  export PATH=\"${INSTALL_DIR}:\$PATH\""
    ;;
esac

echo ""
echo "Get started:"
echo "  sub-ok start    # interactive password setup & start in background"
echo "  sub-ok status   # check running status"
echo "  sub-ok logs     # view recent logs"
echo "  sub-ok stop     # stop background process"
