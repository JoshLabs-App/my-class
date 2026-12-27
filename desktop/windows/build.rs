use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=app.rc");
    println!("cargo:rerun-if-changed=AppIcon.ico");

    let target = env::var("TARGET").unwrap_or_default();
    if !target.contains("windows") {
        return;
    }

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let res_file = out_dir.join("app.res");

    let rc_bin = env::var("LLVM_RC").unwrap_or_else(|_| "/opt/homebrew/opt/llvm/bin/llvm-rc".to_string());
    let status = Command::new(&rc_bin)
        .current_dir(&manifest_dir)
        .args(["/no-preprocess", "/FO", res_file.to_str().unwrap(), "--", "app.rc"])
        .status()
        .expect("Failed to execute llvm-rc to embed Tingdao LOGO into Windows .exe");

    assert!(status.success(), "llvm-rc failed embedding AppIcon.ico");
    println!("cargo:rustc-link-arg-bins={}", res_file.display());
}
