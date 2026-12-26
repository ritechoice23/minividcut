pub(in crate::recording) fn prioritize() {
    #[cfg(target_os = "macos")]
    unsafe {
        extern "C" { fn mvc_prioritize(); }
        // Only this worker has a frame deadline.
        mvc_prioritize();
    }
}
#[cfg(target_os = "macos")]
pub(in crate::recording) fn awake(on: bool) {
    extern "C" { fn mvc_awake(on: bool); }
    // SAFETY: only the recording worker calls this, and the activity is released by the same call.
    unsafe { mvc_awake(on) }
}
#[cfg(target_os = "linux")]
pub(in crate::recording) use super::awake::awake;
pub(in crate::recording) fn measure() -> (u64, u64, u64) {
    let mut out = std::mem::MaybeUninit::uninit();
    // SAFETY: getrusage initializes the struct on success. sysconf has no pointer arguments.
    unsafe {
        if libc::getrusage(libc::RUSAGE_SELF, out.as_mut_ptr()) != 0 {
            return (0, 0, 0);
        }
        let usage = out.assume_init();
        let ticks = |t: libc::timeval| t.tv_sec as u64 * 10_000_000 + t.tv_usec as u64 * 10;
        let page = libc::sysconf(libc::_SC_PAGESIZE).max(0) as u64;
        let total = libc::sysconf(libc::_SC_PHYS_PAGES).max(0) as u64 * page;
        #[cfg(target_os = "linux")]
        let memory = std::fs::read_to_string("/proc/self/statm")
            .ok()
            .and_then(|s| s.split_whitespace().nth(1)?.parse::<u64>().ok())
            .unwrap_or(0)
            * page;
        #[cfg(target_os = "macos")]
        let memory = {
            extern "C" { fn mvc_memory() -> u64; }
            // What is held now. `ru_maxrss` is the most there ever was, which never goes down.
            mvc_memory()
        };
        (ticks(usage.ru_utime) + ticks(usage.ru_stime), memory, total)
    }
}
