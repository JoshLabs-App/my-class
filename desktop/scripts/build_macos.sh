#!/bin/zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MAC_DIR="$ROOT_DIR/desktop/macos"
BUILD_DIR="$ROOT_DIR/desktop/build"
APP_BUNDLE="$BUILD_DIR/听到.app"
VER="2.1.0"
BUILD_NUM="64"
DMG_PATH="$BUILD_DIR/Tingdao-${VER}.dmg"

IDENTITY="Developer ID Application: ruiyan zeng (AJ2998VZH6)"
NOTARY_KEY="$HOME/.appstoreconnect/private_keys/AuthKey_9HDA27WY8C.p8"
NOTARY_KID="9HDA27WY8C"
NOTARY_ISS="a56f0624-e4a4-438d-be5d-92403dd9969b"

echo "==> [1/4] 编译原生 macOS 客户端 (release)..."
cd "$MAC_DIR"
swift build -c release
BIN_PATH="$(swift build -c release --show-bin-path)/TingdaoMac"

echo "==> [2/4] 组装 听到.app 并注入官方 LOGO 与 0ms 离线底座..."
if [[ ! -f "$BUILD_DIR/icons/AppIcon.icns" ]]; then
  echo "    未检测到 AppIcon.icns，自动生成 macOS / Windows 图标资源..."
  swift "$ROOT_DIR/desktop/scripts/generate_icons.swift" "$ROOT_DIR"
  ICONSET_DIR="$BUILD_DIR/icons/AppIcon.iconset"
  rm -rf "$ICONSET_DIR"
  mkdir -p "$ICONSET_DIR"
  SRC_PNG="$BUILD_DIR/icons/icon_1024.png"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$SRC_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z "$sz2" "$sz2" "$SRC_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET_DIR" -o "$BUILD_DIR/icons/AppIcon.icns"
  rm -rf "$ICONSET_DIR"
fi
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/TingdaoMac"
cp "$BUILD_DIR/icons/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
chmod +x "$APP_BUNDLE/Contents/MacOS/TingdaoMac"
(cd "$ROOT_DIR" && SKIP_UPDATE=1 npm run build)
node "$ROOT_DIR/scripts/sync-ios-web-pack.mjs" --out "$APP_BUNDLE/Contents/Resources/web"

cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleExecutable</key>
  <string>TingdaoMac</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>app.joshlabs.tingdao.mac</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>听到</string>
  <key>CFBundleDisplayName</key>
  <string>听到</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VER}</string>
  <key>CFBundleVersion</key>
  <string>${BUILD_NUM}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

echo "==> [3/4] Developer ID 签名..."
for attempt in 1 2 3 4; do
  codesign --force --deep --options runtime --timestamp=http://timestamp.apple.com/ts01 --sign "$IDENTITY" "$APP_BUNDLE" && break
  sleep 2
done
codesign --verify --deep --strict "$APP_BUNDLE"

echo "==> [4/4] 打包 DMG 并提交 Apple 官方公证..."
TMP_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/tingdao-dmg.XXXXXX")"
trap 'rm -rf "$TMP_STAGE"' EXIT
cp -R "$APP_BUNDLE" "$TMP_STAGE/听到.app"
ln -s /Applications "$TMP_STAGE/Applications"

rm -f "$DMG_PATH"
hdiutil create -volname "听到" -srcfolder "$TMP_STAGE" -ov -format UDZO "$DMG_PATH" >/dev/null
for attempt in 1 2 3 4; do
  codesign --force --timestamp=http://timestamp.apple.com/ts01 --sign "$IDENTITY" "$DMG_PATH" && break
  sleep 2
done

if [[ -f "$NOTARY_KEY" ]]; then
  xcrun notarytool submit "$DMG_PATH" \
    --key "$NOTARY_KEY" \
    --key-id "$NOTARY_KID" \
    --issuer "$NOTARY_ISS" \
    --wait
  for attempt in 1 2 3 4; do
    xcrun stapler staple "$DMG_PATH" && break
    sleep 3
  done
  xcrun stapler validate "$DMG_PATH"
fi

ls -lh "$DMG_PATH"
