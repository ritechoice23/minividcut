//! The Windows performance counter, which is the unit Media Foundation, WASAPI and screen
//! capture all stamp their frames with. Reading the same counter is what lets a camera, a
//! microphone and a display be lined up against one another at all.
use crate::recording::clock::SECOND;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

pub(in crate::recording) fn now() -> i64 {
    let (mut count, mut frequency) = (0, 0);
    // SAFETY: both calls only write to the two local integers.
    unsafe {
        let _ = QueryPerformanceCounter(&mut count);
        let _ = QueryPerformanceFrequency(&mut frequency);
    }
    (i128::from(count) * i128::from(SECOND) / i128::from(frequency.max(1))) as i64
}
