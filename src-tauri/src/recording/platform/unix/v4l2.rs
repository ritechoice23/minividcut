//! The camera knobs as the Linux driver offers them. A camera can be adjusted while something else
//! is reading its pictures, so this opens it a second time.
use super::controls::{Knob, Knobs, Range};
use std::{
    fs::{File, OpenOptions},
    os::fd::AsRawFd,
};

pub(super) struct Driver(File);

#[repr(C)]
#[derive(Default)]
struct Query {
    id: u32,
    kind: u32,
    name: [u8; 32],
    min: i32,
    max: i32,
    step: i32,
    default: i32,
    flags: u32,
    reserved: [u32; 2],
}
#[repr(C)]
struct Value {
    id: u32,
    value: i32,
}

const fn request<T>(number: u64) -> u64 {
    // Reads and writes a `T`, in the driver's 'V' family.
    3 << 30 | (std::mem::size_of::<T>() as u64) << 16 | (b'V' as u64) << 8 | number
}
const GET: u64 = request::<Value>(27);
const SET: u64 = request::<Value>(28);
const QUERY: u64 = request::<Query>(36);
/// The control is switched off for good, or can only be read.
const UNUSABLE: u32 = 0x1 | 0x4;

fn id(knob: Knob) -> u32 {
    const LENS: u32 = 0x009a_0900;
    const PICTURE: u32 = 0x0098_0900;
    match knob {
        Knob::ExposureMode => LENS + 1,
        Knob::Exposure => LENS + 2,
        Knob::ExposurePriority => LENS + 3,
        Knob::Focus => LENS + 10,
        Knob::FocusAuto => LENS + 12,
        Knob::WhiteAuto => PICTURE + 12,
        Knob::White => PICTURE + 26,
    }
}

impl Driver {
    pub fn open(path: &str) -> Option<Self> {
        OpenOptions::new().read(true).write(true).open(path).ok().map(Self)
    }

    fn ask<T>(&self, request: u64, value: &mut T) -> bool {
        // SAFETY: each request is numbered with the size of the structure it is given.
        unsafe { libc::ioctl(self.0.as_raw_fd(), request as _, value as *mut T) == 0 }
    }
}

impl Knobs for Driver {
    /// Aperture priority, which is what nearly every webcam means by automatic, then fully automatic.
    const AUTOMATIC: [i32; 2] = [3, 0];

    fn range(&self, knob: Knob) -> Option<Range> {
        let mut query = Query { id: id(knob), ..Default::default() };
        (self.ask(QUERY, &mut query) && query.flags & UNUSABLE == 0).then_some(Range { min: query.min, max: query.max, step: query.step })
    }

    fn get(&self, knob: Knob) -> Option<i32> {
        self.range(knob)?;
        let mut value = Value { id: id(knob), value: 0 };
        self.ask(GET, &mut value).then_some(value.value)
    }

    fn put(&self, knob: Knob, value: i32) -> bool {
        self.ask(SET, &mut Value { id: id(knob), value })
    }
}

#[test]
fn requests_are_numbered_as_the_kernel_expects() {
    // VIDIOC_G_CTRL, VIDIOC_S_CTRL and VIDIOC_QUERYCTRL from linux/videodev2.h.
    assert_eq!((GET, SET, QUERY), (0xc008_561b, 0xc008_561c, 0xc044_5624));
}
