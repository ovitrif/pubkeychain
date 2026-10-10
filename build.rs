fn main() {
    let dist = std::path::Path::new("ui/dist");
    if !dist.join("index.html").exists() {
        std::fs::create_dir_all(dist).expect("create ui/dist");
        std::fs::write(
            dist.join("index.html"),
            "<!doctype html><title>pkc</title><p>The app UI is not built. Run <code>pnpm -C ui install && pnpm -C ui build</code>, then rebuild pkc.</p>",
        )
        .expect("write placeholder ui");
    }
    println!("cargo:rerun-if-changed=ui/dist");
}
