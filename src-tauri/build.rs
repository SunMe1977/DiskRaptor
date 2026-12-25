fn main() {
    tauri_build::build();

    #[cfg(target_os = "macos")]
    {
        // The Infatica SDK is a Go dylib. Static-linking it runs the Go
        // runtime's constructor at app startup, so its network poller
        // initializes; a lazy `dlopen` initializes it too late and it never
        // opens any sockets. See src/infatica.rs.
        let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
        let dylib = format!("{}/sdk/connectionmanager_universal.dylib", manifest_dir);
        println!("cargo:rustc-link-arg={}", dylib);
        // The dylib's install name is @rpath/connectionmanager_universal.dylib,
        // so add rpaths for both dev (next to the binary) and the app bundle.
        // Tauri's `bundle.resources` places the dylib in Contents/Resources,
        // so that path must be on the rpath or the bundled app aborts at launch
        // with "Library not loaded: @rpath/connectionmanager_universal.dylib".
        println!("cargo:rustc-link-arg=-Wl,-rpath,@loader_path");
        println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
        println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Resources");
        println!("cargo:rerun-if-changed={}", dylib);
    }
}
