use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=../scripts/prepare-binaries.mjs");
    println!("cargo:rerun-if-changed=../scripts/binaries.lock.json");
    println!("cargo:rerun-if-env-changed=MINIVIDCUT_SKIP_PREPARE");
    println!("cargo:rerun-if-env-changed=MINIVIDCUT_BINARY_MIRROR");
    // The sign-in credentials for each service are compiled in (see youtube/api.rs).
    for name in [
        "MINIVIDCUT_YOUTUBE_CLIENT_ID",
        "MINIVIDCUT_YOUTUBE_CLIENT_SECRET",
        "MINIVIDCUT_TIKTOK_CLIENT_KEY",
        "MINIVIDCUT_TIKTOK_CLIENT_SECRET",
        "MINIVIDCUT_META_APP_ID",
        "MINIVIDCUT_META_APP_SECRET",
        "MINIVIDCUT_META_REDIRECT_URI",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }

    let target = env::var("TARGET").expect("Cargo sets TARGET");
    let os = env::var("CARGO_CFG_TARGET_OS").expect("Cargo sets the target OS");
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("Cargo sets the manifest folder"));

    // FFmpeg, yt-dlp, Deno and the speech runtime for this platform. Already
    // downloaded files are checked and left alone.
    if env::var_os("MINIVIDCUT_SKIP_PREPARE").is_none() {
        let status = Command::new("node")
            .arg(manifest.join("../scripts/prepare-binaries.mjs"))
            .args(["--target", &target])
            .status()
            .expect("Could not run Node.js to prepare the bundled tools. Install Node.js 22 or newer.");
        assert!(status.success(), "Could not prepare the bundled tools for {target}");
    }

    // The speech runtime is shared libraries. Windows finds its DLLs next to
    // the program; the other systems need to be told where to look: beside
    // the app inside a Linux package or a macOS bundle, and, for development
    // and test builds only, in the download folder (a release build must not
    // carry a path from the build machine).
    let libraries = manifest.join("binaries/speech-native/install/lib");
    let development = env::var("PROFILE").is_ok_and(|profile| profile != "release");
    match os.as_str() {
        "linux" => {
            println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN/../lib/MiniVidCut");
            if development {
                println!("cargo:rustc-link-arg=-Wl,-rpath,{}", libraries.display());
            }
        }
        "macos" if development => println!("cargo:rustc-link-arg=-Wl,-rpath,{}", libraries.display()),
        // Cargo puts a build script's native search folders on the path used to
        // run tests and `cargo run`, which is what lets Windows find the DLLs.
        // Tauri's own copy of them lands in the wrong folder with newer Cargo
        // layouts, so do not rely on it for development builds.
        "windows" if development => println!(
            "cargo:rustc-link-search=native={}",
            manifest.join("binaries/speech-native/install/bin").display()
        ),
        _ => {}
    }

    tauri_build::build();
}
