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
    if os == "macos" {
        compile_capture(&target);
    }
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
        // Windows has no run path: a program finds its DLLs next to itself or
        // on PATH. The copies Tauri and the speech crate make assume an older
        // Cargo output layout and land in the wrong folder with newer ones, so
        // stage them where programs and tests are run from.
        "windows" if development => stage_dlls(&manifest.join("binaries/speech-native/install/bin")),
        _ => {}
    }

    tauri_build::build();
}

/// Copies the speech runtime's DLLs into the profile folder (`target/debug`)
/// and its `deps` folder, wherever Cargo has put this build script's output.
fn stage_dlls(source: &std::path::Path) {
    let out = PathBuf::from(env::var("OUT_DIR").expect("Cargo sets OUT_DIR"));
    // OUT_DIR is <profile>/build/<package>[/<hash>]/out: the profile folder is
    // the parent of the `build` folder.
    let Some(profile) = out
        .ancestors()
        .find(|folder| folder.file_name().is_some_and(|name| name == "build"))
        .and_then(|build| build.parent())
    else {
        println!("cargo:warning=could not find the profile folder to stage the speech DLLs in");
        return;
    };
    let Ok(entries) = std::fs::read_dir(source) else {
        return;
    };
    let dlls: Vec<_> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "dll"))
        .collect();
    for folder in [profile.to_path_buf(), profile.join("deps")] {
        let _ = std::fs::create_dir_all(&folder);
        for dll in &dlls {
            let Some(name) = dll.file_name() else { continue };
            let target = folder.join(name);
            let same = std::fs::metadata(&target).ok().zip(std::fs::metadata(dll).ok()).is_some_and(|(a, b)| a.len() == b.len());
            if !same {
                let _ = std::fs::copy(dll, &target);
            }
        }
    }
}

// Link the capture bridge into the app so the system grants permissions to
// MiniVidCut itself. ScreenCaptureKit is absent on Big Sur and early Monterey.
fn compile_capture(target: &str) {
    let source = "src/recording/platform/unix/capture.m";
    println!("cargo:rerun-if-changed={source}");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let arch = if target.starts_with("aarch64") { "arm64" } else { "x86_64" };
    let object = out.join("capture.o");
    assert!(Command::new("xcrun").args(["clang", "-arch", arch, "-mmacosx-version-min=11.0",
        "-fobjc-arc", "-fblocks", "-O2", "-c", source, "-o"]).arg(&object).status().unwrap().success());
    assert!(Command::new("xcrun").args(["ar", "rcs"]).arg(out.join("libmvc_capture.a")).arg(object).status().unwrap().success());
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=mvc_capture");
    for framework in ["AppKit", "AVFoundation", "CoreMedia", "CoreAudio", "CoreVideo", "AudioToolbox", "CoreGraphics"] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
    println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
}
