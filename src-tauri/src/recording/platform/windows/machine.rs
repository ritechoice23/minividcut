//! What this computer is giving up for the take: processor time used, bytes held, bytes
//! fitted. Sampled four times a second on the thread that already watches the disk, so it
//! has to stay cheap.
use windows::Win32::{
    Foundation::FILETIME,
    System::{
        ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::{GetCurrentProcess, GetProcessTimes},
    },
};

/// Processor time used so far in hundred-nanosecond ticks, bytes held, and bytes fitted.
/// Zero for anything Windows would not say, which the reader already treats as "unknown".
pub(in crate::recording) fn measure() -> (u64, u64, u64) {
    let ticks = |time: FILETIME| u64::from(time.dwHighDateTime) << 32 | u64::from(time.dwLowDateTime);
    // SAFETY: plain reads about this process. Every structure is sized before it is filled.
    unsafe {
        let process = GetCurrentProcess();
        let (mut start, mut exit, mut kernel, mut user) =
            (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let busy = if GetProcessTimes(process, &mut start, &mut exit, &mut kernel, &mut user).is_ok() {
            ticks(kernel) + ticks(user)
        } else {
            0
        };
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        let memory = if GetProcessMemoryInfo(process, &mut counters, counters.cb).is_ok() {
            counters.WorkingSetSize as u64
        } else {
            0
        };
        let mut status = MEMORYSTATUSEX {
            dwLength: size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        let total = if GlobalMemoryStatusEx(&mut status).is_ok() {
            status.ullTotalPhys
        } else {
            0
        };
        (busy, memory, total)
    }
}

pub(in crate::recording) fn prioritize() {
    use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_HIGHEST};
    // SAFETY: both calls only affect the current thread.
    unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
    }
}
pub(in crate::recording) fn awake(on: bool) {
    use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
    // SAFETY: changes the execution requirements of this thread only.
    unsafe {
        SetThreadExecutionState(if on {
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        } else {
            ES_CONTINUOUS
        });
    }
}
