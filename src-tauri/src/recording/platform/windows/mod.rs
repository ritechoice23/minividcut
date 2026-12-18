//! Windows. Media Foundation for cameras, WASAPI for sound, Windows Graphics Capture for
//! screens, and named pipes to the encoder.
//!
//! Everything here is the code the recorder was first written against, moved rather than
//! rewritten. Where a file still reads as though it were the only system in the world, that
//! is why, and it is not worth changing: the seam is at the directory, not inside it.

pub(in crate::recording) mod audio;
pub(in crate::recording) mod camera;
pub(in crate::recording) mod clock;
pub(in crate::recording) mod decode;
pub(in crate::recording) mod devices;
pub(in crate::recording) mod disk;
pub(in crate::recording) mod machine;
pub(in crate::recording) mod monitor;
pub(in crate::recording) mod pipes;
pub(in crate::recording) mod screen;
pub(in crate::recording) mod shortcuts;

use crate::recording::feed::{Failure, Reason};

/// Keeps one multithreaded COM apartment for the life of the app. Cached WinRT factories
/// would otherwise outlive the last device thread and crash the next one.
pub(in crate::recording) fn ready() {
    static KEEP: std::sync::Once = std::sync::Once::new();
    // SAFETY: takes no arguments. The returned cookie is never released on purpose.
    KEEP.call_once(|| unsafe {
        let _ = windows::Win32::System::Com::CoIncrementMTAUsage();
    });
}

/// Turns what Windows said into something a person can act on.
///
/// The codes are the ones devices actually return. Anything unrecognised keeps its number,
/// so a report from a stranger's machine still names the fault exactly.
pub(in crate::recording) fn failure(error: &windows::core::Error, what: &str) -> Failure {
    let (reason, message) = match error.code().0 as u32 {
        0x8007_0005 => (Reason::Denied, format!("Windows is blocking access to this {what}.")),
        0xC00D_3704 | 0xC00D_3EA3 | 0x8007_00AA | 0x8007_0020 | 0x8889_000A => {
            (Reason::Busy, format!("Another app is using this {what}."))
        }
        0xC00D_3EA2 | 0x8889_0004 | 0x8007_048F | 0x8007_0002 | 0x8007_0003 | 0x8007_001F | 0x8007_0490 => {
            (Reason::Lost, format!("This {what} was disconnected."))
        }
        code => (Reason::Failed, format!("This {what} could not be used ({code:#010x}).")),
    };
    Failure { reason, message }
}

/// The same, for a whole result, so a device thread can close its line in one line.
pub(in crate::recording) fn closing(result: windows::core::Result<()>, what: &str) -> Result<(), Failure> {
    result.map_err(|error| failure(&error, what))
}

#[cfg(test)]
mod transport;
