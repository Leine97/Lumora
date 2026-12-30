fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=../scripts/pack-vlc.ps1");
        let archive = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("vlc.gz");
        assert!(
            std::process::Command::new("pwsh.exe")
                .args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    "../scripts/pack-vlc.ps1"
                ])
                .arg(archive)
                .status()
                .unwrap()
                .success()
        );
    }
    tauri_build::build()
}
