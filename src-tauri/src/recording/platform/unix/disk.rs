use std::{
    fs::{self, File, OpenOptions},
    io,
    os::unix::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::Path,
};
pub(in crate::recording) fn free_space(folder: &Path) -> Option<u64> {
    let existing = folder.ancestors().find(|p| p.is_dir())?;
    let path = std::ffi::CString::new(existing.as_os_str().as_bytes()).ok()?;
    let mut out = std::mem::MaybeUninit::uninit();
    // SAFETY: statvfs fills out on success and the path is NUL terminated.
    let info = unsafe {
        if libc::statvfs(path.as_ptr(), out.as_mut_ptr()) != 0 {
            return None;
        }
        out.assume_init()
    };
    (info.f_bavail as u64).checked_mul(info.f_frsize as u64)
}
pub(in crate::recording) fn lock(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)?;
    file.try_lock()?;
    Ok(file)
}
pub(in crate::recording) fn claim(file: &Path, target: &Path) -> Result<bool, String> {
    // Both paths are in the same output filesystem. Linking cannot replace a racing destination.
    match fs::hard_link(file, target) {
        Ok(()) => {
            let _ = fs::remove_file(file);
            Ok(true)
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(format!("Could not save the recording: {e}")),
    }
}
pub(in crate::recording) fn channel_dir(_id: u64) -> io::Result<Option<tempfile::TempDir>> {
    let root = std::env::var_os("XDG_RUNTIME_DIR")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute() && p.is_dir())
        .unwrap_or_else(std::env::temp_dir);
    tempfile::Builder::new()
        .prefix("minividcut-")
        .permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700))
        .tempdir_in(root)
        .map(Some)
}
