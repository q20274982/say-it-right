#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:-v0.1.0}"
REPO_SLUG="${2:-${GITHUB_REPOSITORY:-YOUR_GITHUB_USER/say-it-right}}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
OUT_DIR="$ROOT_DIR/release"
STAGE_DIR="$OUT_DIR/say-it-right"

if [[ ! -f "$DIST_DIR/say-it-right.js" || ! -f "$DIST_DIR/package.json" ]]; then
  echo "Error: dist/ bundle not found. Run 'npm run build:release' first." >&2
  exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$STAGE_DIR/bundle"

cp "$DIST_DIR/package.json" "$STAGE_DIR/bundle/"
cp "$DIST_DIR/say-it-right.js" "$STAGE_DIR/bundle/"
if [[ -f "$DIST_DIR/say-it-right.js.map" ]]; then
  cp "$DIST_DIR/say-it-right.js.map" "$STAGE_DIR/bundle/"
fi
if [[ -d "$DIST_DIR/assets" ]]; then
  cp -R "$DIST_DIR/assets" "$STAGE_DIR/bundle/assets"
fi

cat > "$STAGE_DIR/install.command" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_DIR="$SCRIPT_DIR/bundle"
EXT_NAME="say-it-right"
TARGET_DIR="$HOME/.config/raycast/extensions/$EXT_NAME"

echo "Installing Say It Right into Raycast..."

# Clear macOS quarantine attributes on extracted files if present
xattr -cr "$SCRIPT_DIR" 2>/dev/null || true

if [[ ! -d "/Applications/Raycast.app" && ! -d "$HOME/Applications/Raycast.app" ]]; then
  echo "⚠️  找不到 Raycast.app，請先安裝 Raycast (https://www.raycast.com) 後再執行。"
  exit 1
fi

mkdir -p "$TARGET_DIR"
rm -rf "$TARGET_DIR/assets"
cp -R "$BUNDLE_DIR/"* "$TARGET_DIR/"

# Ensure Raycast is running in background
if ! pgrep -x "Raycast" >/dev/null 2>&1; then
  open -g -a "Raycast" || true
  sleep 1.5
fi

# Register / refresh the pre-built extension in Raycast via its local CLI handshake
ENCODED_CWD="$(/usr/bin/osascript -l JavaScript -e 'function run(argv) { return encodeURIComponent(argv[0]); }' "$TARGET_DIR")"
printf "%s" "$$" > "$TARGET_DIR/cli.pid"
: > "$TARGET_DIR/dev.log"

open -g "raycast://cli/$EXT_NAME/start?cwd=$ENCODED_CWD&info=" || true
sleep 0.5
open -g "raycast://cli/$EXT_NAME/build-success?cwd=$ENCODED_CWD&info=" || true
sleep 0.5
rm -f "$TARGET_DIR/cli.pid" "$TARGET_DIR/dev.log"
open -g "raycast://cli/$EXT_NAME/stop?cwd=$ENCODED_CWD&info=" || true

echo ""
echo "✅ Say It Right 安裝／更新完成！"
echo "1. 打開 Raycast 輸入 'Say It Right'（或 'sir'）"
echo "2. 首次開啟時填入你的 Google AI Studio API Key (https://aistudio.google.com/apikey)"
echo ""
EOF

chmod +x "$STAGE_DIR/install.command"

cat > "$STAGE_DIR/README-INSTALL.txt" <<EOF
Say It Right (${VERSION}) — Raycast Extension 安裝說明
=====================================================

1. 在 Finder 對「install.command」點右鍵 ->「打開」（或直接雙擊執行）
   （若 macOS 跳出安全性提示，可到「系統設定 -> 隱私權與安全性」點選「強制打開」，或在終端機執行：bash install.command）
2. 打開 Raycast，輸入「Say It Right」或「sir」啟動
3. 第一次使用時，貼上 Google AI Studio 免費申請的 Gemini API Key：
   https://aistudio.google.com/apikey
EOF

# Create zip archives (both fixed-name for /releases/latest/download/ and version-tagged)
(
  cd "$OUT_DIR"
  zip -rq "say-it-right.zip" "say-it-right"
  cp "say-it-right.zip" "say-it-right-${VERSION}.zip"
)

# Generate standalone curl-able install.sh for Public GitHub Releases
cat > "$OUT_DIR/install.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail

REPO="\${SAY_IT_RIGHT_REPO:-${REPO_SLUG}}"
TMP_DIR="\$(mktemp -d)"
cleanup() { rm -rf "\$TMP_DIR"; }
trap cleanup EXIT

echo "Downloading latest Say It Right release from \$REPO..."
curl -fsSL "https://github.com/\$REPO/releases/latest/download/say-it-right.zip" -o "\$TMP_DIR/say-it-right.zip"
unzip -q "\$TMP_DIR/say-it-right.zip" -d "\$TMP_DIR"
bash "\$TMP_DIR/say-it-right/install.command"
EOF

chmod +x "$OUT_DIR/install.sh"

echo "Packaged release artifacts in $OUT_DIR:"
ls -lh "$OUT_DIR/say-it-right.zip" "$OUT_DIR/say-it-right-${VERSION}.zip" "$OUT_DIR/install.sh"
