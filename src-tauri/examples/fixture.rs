#![windows_subsystem = "windows"]
fn main() {
    let dir = std::env::temp_dir().join(format!("lumora-fixture-{}", uuid::Uuid::new_v4()));
    lumora_lib::run_with_dir(Some(dir));
}
