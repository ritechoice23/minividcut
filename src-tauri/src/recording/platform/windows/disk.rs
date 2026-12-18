//! Free space, the single-writer lock on a take folder, and claiming a finished name without
//! ever overwriting something that is already there.
use std::{
    fs::{File, OpenOptions},
    os::windows::fs::OpenOptionsExt,
    path::Path,
};

pub(in crate::recording) fn free_space(folder: &Path) -> Option<u64> {
    use windows::{core::HSTRING, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    let existing = folder.ancestors().find(|path| path.is_dir())?;
    let mut free = 0;
    // SAFETY: writes only to the local integer.
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(existing), Some(&mut free), None, None).ok()? };
    Some(free)
}

/// Opens the lock file so that nobody else can. Held open for as long as the take owns the
/// folder; dropping the handle is what releases it.
pub(in crate::recording) fn lock(path: &Path) -> std::io::Result<File> {
    OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(path)
}

/// Moves the file to `target` only if nothing is there. `Ok(false)` means the name was taken
/// and the caller should try the next one; an error means something worse.
pub(in crate::recording) fn claim(file: &Path, target: &Path) -> Result<bool, String> {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::{ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS},
            Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH},
        },
    };
    // SAFETY: both strings outlive the call. Without REPLACE_EXISTING this is atomic.
    match unsafe { MoveFileExW(&HSTRING::from(file), &HSTRING::from(target), MOVEFILE_WRITE_THROUGH) } {
        Ok(()) => Ok(true),
        Err(error) if [ERROR_ALREADY_EXISTS.to_hresult(), ERROR_FILE_EXISTS.to_hresult()].contains(&error.code()) => Ok(false),
        Err(error) => Err(format!("Could not save the recording: {}", error.message())),
    }
}

/// Where a take's private channels to the encoder live. Windows has one namespace for these
/// rather than a directory, so there is nothing to make and nothing to clean up.
pub(in crate::recording) fn channel_dir(_id: u64) -> std::io::Result<Option<tempfile::TempDir>> {
    Ok(None)
}
