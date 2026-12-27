#!/bin/zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
WIN_DIR="$ROOT_DIR/desktop/windows"
BUILD_DIR="$ROOT_DIR/desktop/build"
OUT_EXE="$BUILD_DIR/Tingdao-Windows.exe"

LLVM_BIN="$(brew --prefix llvm)/bin"
RUST_BIN="$(rustc --print sysroot)/lib/rustlib/aarch64-apple-darwin/bin"
export PATH="$HOME/.cargo/bin:$LLVM_BIN:$RUST_BIN:$PATH"
export LLVM_RC="$LLVM_BIN/llvm-rc"
export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="$RUST_BIN/rust-lld"

if [[ ! -f "$WIN_DIR/Cargo.lock" && -f "/Users/you/Desktop/APP/JoshBox/Windows/Cargo.lock" ]]; then
  cp "/Users/you/Desktop/APP/JoshBox/Windows/Cargo.lock" "$WIN_DIR/Cargo.lock"
fi

echo "==> [1/2] 交叉编译原生 Windows 64 位客户端 (内嵌听到官方 LOGO)..."
cd "$WIN_DIR"
cargo xwin build --release --target x86_64-pc-windows-msvc

mkdir -p "$BUILD_DIR"
cp -f "$WIN_DIR/target/x86_64-pc-windows-msvc/release/tingdao-windows.exe" "$OUT_EXE"
ls -lh "$OUT_EXE"
