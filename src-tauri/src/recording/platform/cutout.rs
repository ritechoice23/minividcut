//! What the background-removal engine needs to know about this computer: which runtime
//! library to fetch, how to unpack it, and what the graphics path is called. It lives here,
//! with the rest of the system-specific code, so nothing above `platform/` has a `cfg`.
use std::{path::PathBuf, process::{Command, Stdio}};

/// The runtime library that runs the models, in the build that suits this computer.
#[cfg(all(windows, target_arch = "x86_64"))]
pub(crate) mod runtime {
    pub const SUPPORTED: bool = true;
    pub const NAME: &str = "onnxruntime-1.24.4-directml";
    /// NuGet's Microsoft.ML.OnnxRuntime.DirectML: the processor and any DirectX 12 graphics card.
    pub const URL: &str = "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/1.24.4/microsoft.ml.onnxruntime.directml.1.24.4.nupkg";
    pub const BYTES: u64 = 12_458_649;
    pub const SHA256: &str = "57e9f11b73437bef7a309496135d4c1f96b1a8e9ddba60013fa27bfc1d788681";
    /// Files taken from the archive, and the library that is loaded.
    pub const FILES: &[(&str, &str)] = &[
        ("runtimes/win-x64/native/onnxruntime.dll", "onnxruntime.dll"),
        ("runtimes/win-x64/native/onnxruntime_providers_shared.dll", "onnxruntime_providers_shared.dll"),
    ];
    pub const LIBRARY: &str = "onnxruntime.dll";
    pub const STRIP: bool = false;
}
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub(crate) mod runtime {
    pub const SUPPORTED: bool = true;
    pub const NAME: &str = "onnxruntime-1.32.0-linux-x64";
    pub const URL: &str = "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-linux-x64-1.32.0.tgz";
    pub const BYTES: u64 = 13_425_244;
    pub const SHA256: &str = "bb169b7e374731730d2ae406fb39de7be4b315f413a9132efe896261c31bb503";
    pub const FILES: &[(&str, &str)] = &[("lib/libonnxruntime.so.1.32.0", "libonnxruntime.so.1.32.0")];
    pub const LIBRARY: &str = "libonnxruntime.so.1.32.0";
    pub const STRIP: bool = true;
}
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub(crate) mod runtime {
    pub const SUPPORTED: bool = true;
    pub const NAME: &str = "onnxruntime-1.32.0-osx-arm64";
    pub const URL: &str = "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-osx-arm64-1.32.0.tgz";
    pub const BYTES: u64 = 38_721_388;
    pub const SHA256: &str = "8ddca23f532b9d4fbb279ba9b08dab6c0ac94fdc9aec2eb44a1db7049216c043";
    pub const FILES: &[(&str, &str)] = &[("lib/libonnxruntime.1.32.0.dylib", "libonnxruntime.1.32.0.dylib")];
    pub const LIBRARY: &str = "libonnxruntime.1.32.0.dylib";
    pub const STRIP: bool = true;
}
/// The last runtime Microsoft published for Intel Macs. It needs macOS 13.4.
#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
pub(crate) mod runtime {
    pub const SUPPORTED: bool = true;
    pub const NAME: &str = "onnxruntime-1.23.2-osx-x86_64";
    pub const URL: &str = "https://github.com/microsoft/onnxruntime/releases/download/v1.23.2/onnxruntime-osx-x86_64-1.23.2.tgz";
    pub const BYTES: u64 = 11_676_322;
    pub const SHA256: &str = "d10359e16347b57d9959f7e80a225a5b4a66ed7d7e007274a15cae86836485a6";
    pub const FILES: &[(&str, &str)] = &[("lib/libonnxruntime.1.23.2.dylib", "libonnxruntime.1.23.2.dylib")];
    pub const LIBRARY: &str = "libonnxruntime.1.23.2.dylib";
    pub const STRIP: bool = true;
}
#[cfg(not(any(
    all(windows, target_arch = "x86_64"),
    all(target_os = "linux", target_arch = "x86_64"),
    target_os = "macos",
)))]
pub(crate) mod runtime {
    pub const SUPPORTED: bool = false;
    pub const NAME: &str = "";
    pub const URL: &str = "";
    pub const BYTES: u64 = 0;
    pub const SHA256: &str = "";
    pub const FILES: &[(&str, &str)] = &[];
    pub const LIBRARY: &str = "";
    pub const STRIP: bool = false;
}


/// What the graphics path is called on this computer. Empty when there is none.
pub(crate) const fn accelerator_name() -> &'static str {
    if cfg!(windows) {
        "DirectML"
    } else if cfg!(target_os = "macos") {
        "CoreML"
    } else {
        ""
    }
}

/// `tar`, set up to unpack the runtime archive: a `.nupkg` on Windows, a `.tgz` elsewhere.
/// `strip` drops the archive's top folder and, on Linux, lets the member names be patterns.
pub(in crate::recording) fn unpack_command(archive: &std::path::Path, into: &std::path::Path, strip: bool) -> Command {
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        let mut command = Command::new(PathBuf::from(system).join("System32/tar.exe"));
        command.creation_flags(0x0800_0000);
        command
    };
    #[cfg(not(windows))]
    let mut command = Command::new("/usr/bin/tar");
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    command.arg(if cfg!(windows) { "-xf" } else { "-xzf" }).arg(archive).arg("-C").arg(into);
    if strip {
        command.args(["--strip-components", "1"]);
        if cfg!(target_os = "linux") {
            command.arg("--wildcards");
        }
    }
    command
}

/// Puts a model session on the graphics card where this system has a path to one: DirectML on
/// Windows, Core ML on a Mac. Anywhere else the session stays on the processor.
#[allow(unused_mut)]
pub(crate) fn graphics(mut builder: ort::session::builder::SessionBuilder) -> Result<ort::session::builder::SessionBuilder, String> {
    #[cfg(any(windows, target_os = "macos"))]
    use ort::ep;
    #[cfg(windows)]
    {
        builder = builder
            .with_execution_providers([ep::DirectML::default().build().error_on_failure()])
            .map_err(|error| error.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .with_execution_providers([ep::CoreML::default().with_static_input_shapes(true).build().error_on_failure()])
            .map_err(|error| error.to_string())?;
    }
    Ok(builder)
}
