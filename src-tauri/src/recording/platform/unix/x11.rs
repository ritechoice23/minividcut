//! Chosen windows on an X11 desktop: listing them, telling which one is in front, and reading one
//! window's picture even while others cover it. On Wayland only the desktop's own chooser may do
//! any of this, so there several windows are picked in that chooser instead.
use crate::recording::platform::WindowFound;
use std::{
    io,
    os::fd::{AsRawFd, OwnedFd},
};
use x11rb::{
    connection::{Connection, RequestConnection},
    protocol::{
        composite::{self, ConnectionExt as _, Redirect},
        shm::{self, ConnectionExt as _},
        xfixes::{self, ConnectionExt as _},
        xproto::{AtomEnum, ConnectionExt as _, ImageFormat, ImageOrder, MapState, Pixmap, Window},
    },
    rust_connection::RustConnection,
};

x11rb::atom_manager! {
    Atoms: AtomsCookie {
        _NET_ACTIVE_WINDOW, _NET_CLIENT_LIST, _NET_CLIENT_LIST_STACKING, _NET_WM_ICON, _NET_WM_NAME, _NET_WM_PID,
        _NET_WM_STATE, _NET_WM_STATE_HIDDEN, _NET_WM_STATE_SKIP_TASKBAR,
        _NET_WM_WINDOW_TYPE, _NET_WM_WINDOW_TYPE_DIALOG, _NET_WM_WINDOW_TYPE_NORMAL, UTF8_STRING,
    }
}

pub(super) struct Desktop {
    server: RustConnection,
    root: Window,
    atoms: Atoms,
}

type Answer<T> = Result<T, Box<dyn std::error::Error>>;

impl Desktop {
    /// `None` where windows cannot be told apart or read: no X11 desktop, or a very old one.
    pub fn open() -> Option<Self> {
        let (server, screen) = x11rb::connect(None).ok()?;
        let (root, depth, order) = (server.setup().roots[screen].root, server.setup().roots[screen].root_depth, server.setup().image_byte_order);
        let atoms = Atoms::new(&server).ok()?.reply().ok()?;
        server.extension_information(composite::X11_EXTENSION_NAME).ok()??;
        server.composite_query_version(0, 4).ok()?.reply().ok().filter(|has| (has.major_version, has.minor_version) >= (0, 2))?;
        if server.extension_information(xfixes::X11_EXTENSION_NAME).ok()?.is_some() {
            server.xfixes_query_version(2, 0).ok()?.reply().ok()?;
        }
        let desktop = Self { server, root, atoms };
        (depth >= 24 && order == ImageOrder::LSB_FIRST && !desktop.numbers(root, desktop.atoms._NET_CLIENT_LIST, AtomEnum::WINDOW).is_empty()).then_some(desktop)
    }

    fn numbers(&self, window: Window, name: u32, kind: impl Into<u32>) -> Vec<u32> {
        let read = || -> Answer<Vec<u32>> { Ok(self.server.get_property(false, window, name, kind, 0, 1 << 20)?.reply()?.value32().map(Iterator::collect).unwrap_or_default()) };
        read().unwrap_or_default()
    }

    fn text(&self, window: Window, name: impl Into<u32>, kind: impl Into<u32>) -> String {
        let read = || -> Answer<Vec<u8>> { Ok(self.server.get_property(false, window, name, kind, 0, 1 << 10)?.reply()?.value) };
        String::from_utf8_lossy(&read().unwrap_or_default()).into_owned()
    }

    fn title(&self, window: Window) -> String {
        let title = self.text(window, self.atoms._NET_WM_NAME, self.atoms.UTF8_STRING);
        if title.is_empty() { self.text(window, AtomEnum::WM_NAME, AtomEnum::ANY) } else { title }
    }

    /// The program's name for itself: the second of the two texts every window carries.
    fn app(&self, window: Window) -> String {
        self.text(window, AtomEnum::WM_CLASS, AtomEnum::STRING).split('\0').nth(1).unwrap_or_default().to_string()
    }

    fn ours(&self, window: Window) -> bool {
        self.numbers(window, self.atoms._NET_WM_PID, AtomEnum::CARDINAL).first() == Some(&std::process::id())
    }

    pub fn minimized(&self, window: Window) -> bool {
        self.numbers(window, self.atoms._NET_WM_STATE, AtomEnum::ATOM).contains(&self.atoms._NET_WM_STATE_HIDDEN)
    }

    /// What a taskbar would show, other than us.
    fn offered(&self, window: Window) -> bool {
        let kinds = self.numbers(window, self.atoms._NET_WM_WINDOW_TYPE, AtomEnum::ATOM);
        let usual = kinds.is_empty() || kinds.contains(&self.atoms._NET_WM_WINDOW_TYPE_NORMAL) || kinds.contains(&self.atoms._NET_WM_WINDOW_TYPE_DIALOG);
        usual && !self.numbers(window, self.atoms._NET_WM_STATE, AtomEnum::ATOM).contains(&self.atoms._NET_WM_STATE_SKIP_TASKBAR) && !self.ours(window) && !self.title(window).is_empty()
    }

    /// The window in front, and whether it is one of ours.
    pub fn front(&self) -> Option<(Window, bool)> {
        let window = *self.numbers(self.root, self.atoms._NET_ACTIVE_WINDOW, AtomEnum::WINDOW).first().filter(|window| **window != 0)?;
        Some((window, self.ours(window)))
    }

    /// The open windows, the one used last first. `pictures` adds what each shows now.
    pub fn windows(&self, pictures: bool) -> Vec<(Window, WindowFound)> {
        let stacked = self.numbers(self.root, self.atoms._NET_CLIENT_LIST_STACKING, AtomEnum::WINDOW);
        let all = if stacked.is_empty() { self.numbers(self.root, self.atoms._NET_CLIENT_LIST, AtomEnum::WINDOW) } else { stacked };
        let offered: Vec<Window> = all.into_iter().rev().filter(|window| self.offered(*window)).collect();
        if pictures {
            // A covered window only paints its hidden parts once it has somewhere to keep them.
            for window in &offered {
                let _ = self.server.composite_redirect_window(*window, Redirect::AUTOMATIC);
            }
            let _ = self.server.flush();
            std::thread::sleep(std::time::Duration::from_millis(80));
        }
        let found = offered
            .into_iter()
            .map(|window| {
                let picture = pictures.then(|| self.thumbnail(window)).flatten();
                let icon = if pictures && picture.is_none() { self.icon(window) } else { None };
                (window, WindowFound { key: key(window), title: self.title(window), app: self.app(window), minimized: self.minimized(window), picture, icon })
            })
            .collect();
        found
    }

    fn thumbnail(&self, window: Window) -> Option<Vec<u8>> {
        const WIDEST: usize = 320;
        let shot = Shot::new(self, window).ok()??;
        let mut pixels = Vec::new();
        shot.read(self, &mut pixels).ok()?;
        if shot.width < 8 || shot.height < 8 {
            return None;
        }
        let part = shot.width.div_ceil(WIDEST).max(1);
        let (width, height) = (shot.width / part, shot.height / part);
        // The middle of each block of pixels, averaged with its neighbours so text does not shimmer away.
        let mut small = Vec::with_capacity(width * height * 3);
        for y in 0..height {
            for x in 0..width {
                let mut sum = [0u32; 3];
                for dy in 0..part {
                    let row = ((y * part + dy) * shot.width + x * part) * 4;
                    for pixel in pixels[row..row + part * 4].chunks_exact(4) {
                        (0..3).for_each(|channel| sum[channel] += u32::from(pixel[2 - channel]));
                    }
                }
                small.extend(sum.map(|value| (value / (part * part) as u32) as u8));
            }
        }
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(&mut out, 75).encode(&small, width as u16, height as u16, jpeg_encoder::ColorType::Rgb).ok()?;
        Some(out)
    }

    /// The window's own icon as a PNG: the smallest that is at least 64 wide, or else the largest.
    fn icon(&self, window: Window) -> Option<Vec<u8>> {
        let data = self.numbers(window, self.atoms._NET_WM_ICON, AtomEnum::CARDINAL);
        let mut best: Option<(usize, usize, &[u32])> = None;
        let mut rest = &data[..];
        while let [width, height, pixels @ ..] = rest {
            let (width, height) = (*width as usize, *height as usize);
            let size = width.checked_mul(height).filter(|size| *size > 0 && *size <= pixels.len() && width <= 1024 && height <= 1024);
            let Some(size) = size else { break };
            if best.is_none_or(|(kept, ..)| if kept < 64 { width > kept } else { (64..kept).contains(&width) }) {
                best = Some((width, height, &pixels[..size]));
            }
            rest = &pixels[size..];
        }
        let (width, height, pixels) = best?;
        let colours: Vec<u8> = pixels.iter().flat_map(|pixel| { let [b, g, r, a] = pixel.to_le_bytes(); [r, g, b, a] }).collect();
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header().ok()?.write_image_data(&colours).ok()?;
        Some(out)
    }

    /// Paints the pointer where it is over the window, when that window is in front.
    fn point(&self, window: Window, shot: &Shot, pixels: &mut [u8]) -> Answer<()> {
        if self.front().map(|front| front.0) != Some(window) {
            return Ok(());
        }
        let origin = self.server.translate_coordinates(window, self.root, 0, 0)?.reply()?;
        let arrow = self.server.xfixes_get_cursor_image()?.reply()?;
        let left = i32::from(arrow.x) - i32::from(arrow.xhot) - i32::from(origin.dst_x);
        let top = i32::from(arrow.y) - i32::from(arrow.yhot) - i32::from(origin.dst_y);
        for (index, ink) in arrow.cursor_image.iter().enumerate() {
            let (x, y) = (left + (index % usize::from(arrow.width)) as i32, top + (index / usize::from(arrow.width)) as i32);
            if x < 0 || y < 0 || x >= shot.width as i32 || y >= shot.height as i32 {
                continue;
            }
            let [b, g, r, a] = ink.to_le_bytes();
            let at = (y as usize * shot.width + x as usize) * 4;
            for (under, over) in pixels[at..at + 3].iter_mut().zip([b, g, r]) {
                // The colours already carry their own transparency.
                *under = over.saturating_add((u32::from(*under) * u32::from(255 - a) / 255) as u8);
            }
        }
        Ok(())
    }
}

const PREFIX: &str = "x11:";
pub(super) fn key(window: Window) -> String {
    format!("{PREFIX}{window}")
}
pub(super) fn number(key: &str) -> Option<Window> {
    key.strip_prefix(PREFIX)?.parse().ok().filter(|window| *window != 0)
}

/// Memory the X server writes pictures into, so that they are not sent through a socket.
struct Shared {
    segment: shm::Seg,
    memory: *mut libc::c_void,
    length: usize,
}

// SAFETY: the mapping belongs to this value alone and is not tied to the thread that made it.
unsafe impl Send for Shared {}

impl Shared {
    fn new(desktop: &Desktop, length: usize) -> Option<Self> {
        let version = desktop.server.extension_information(shm::X11_EXTENSION_NAME).ok()?.and_then(|_| desktop.server.shm_query_version().ok()?.reply().ok())?;
        if (version.major_version, version.minor_version) < (1, 2) {
            return None;
        }
        let segment = desktop.server.generate_id().ok()?;
        let made = desktop.server.shm_create_segment(segment, length as u32, false).ok()?.reply().ok()?;
        let file: OwnedFd = made.shm_fd;
        // SAFETY: maps the segment just made, which is `length` long. It is unmapped once, in drop.
        let memory = unsafe { libc::mmap(std::ptr::null_mut(), length, libc::PROT_READ, libc::MAP_SHARED, file.as_raw_fd(), 0) };
        if memory == libc::MAP_FAILED {
            let _ = desktop.server.shm_detach(segment);
            return None;
        }
        Some(Self { segment, memory, length })
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        // SAFETY: mapped in `new` with this length.
        unsafe { libc::munmap(self.memory, self.length) };
    }
}

/// Where the server keeps one window's picture, for as long as the window keeps its size.
struct Shot {
    pixmap: Pixmap,
    width: usize,
    height: usize,
    shared: Option<Shared>,
}

impl Shot {
    /// `None` while the window is minimized or otherwise not drawn. The window must be redirected.
    fn new(desktop: &Desktop, window: Window) -> Answer<Option<Self>> {
        if desktop.server.get_window_attributes(window)?.reply()?.map_state != MapState::VIEWABLE {
            return Ok(None);
        }
        let size = desktop.server.get_geometry(window)?.reply()?;
        if size.depth < 24 {
            return Err("an unusual window".into());
        }
        let pixmap = desktop.server.generate_id()?;
        // It can be minimized between the two questions.
        if desktop.server.composite_name_window_pixmap(window, pixmap)?.check().is_err() {
            return Ok(None);
        }
        let (width, height) = (usize::from(size.width), usize::from(size.height));
        Ok(Some(Self { pixmap, width, height, shared: Shared::new(desktop, width * height * 4) }))
    }

    /// Four bytes a pixel: blue, green, red and one unused.
    fn read(&self, desktop: &Desktop, into: &mut Vec<u8>) -> Answer<()> {
        let (width, height) = (self.width as u16, self.height as u16);
        into.clear();
        if let Some(shared) = &self.shared {
            desktop.server.shm_get_image(self.pixmap, 0, 0, width, height, !0, ImageFormat::Z_PIXMAP.into(), shared.segment, 0)?.reply()?;
            // SAFETY: the server has finished writing, and nothing asks it to write again before the copy.
            into.extend_from_slice(unsafe { std::slice::from_raw_parts(shared.memory.cast::<u8>(), shared.length) });
        } else {
            into.extend(desktop.server.get_image(ImageFormat::Z_PIXMAP, self.pixmap, 0, 0, width, height, !0)?.reply()?.data);
        }
        if into.len() == self.width * self.height * 4 { Ok(()) } else { Err("an unusual picture".into()) }
    }

    fn free(self, desktop: &Desktop) {
        if let Some(shared) = &self.shared {
            let _ = desktop.server.shm_detach(shared.segment);
        }
        let _ = desktop.server.free_pixmap(self.pixmap);
    }
}

/// One window being recorded.
pub(super) struct Capture {
    desktop: Desktop,
    window: Window,
    shot: Option<Shot>,
}

impl Capture {
    pub fn new(window: Window) -> io::Result<Self> {
        let gone = || io::Error::from(io::ErrorKind::NotFound);
        let desktop = Desktop::open().ok_or_else(gone)?;
        // Automatic: the desktop goes on showing it as before. The server undoes this when we leave.
        desktop.server.composite_redirect_window(window, Redirect::AUTOMATIC).map_err(|_| gone())?.check().map_err(|_| gone())?;
        Ok(Self { desktop, window, shot: None })
    }

    /// Reads what the window shows now and returns its size. `None` while it is minimized, and an
    /// error once it is closed.
    pub fn next(&mut self, pointer: bool, pixels: &mut Vec<u8>) -> Answer<Option<(usize, usize)>> {
        let size = self.desktop.server.get_geometry(self.window)?.reply()?;
        let shown = self.desktop.server.get_window_attributes(self.window)?.reply()?.map_state == MapState::VIEWABLE;
        let fits = |shot: &Shot| shown && (shot.width, shot.height) == (usize::from(size.width), usize::from(size.height));
        if !self.shot.as_ref().is_some_and(fits) {
            if let Some(old) = self.shot.take() {
                old.free(&self.desktop);
            }
            self.shot = Shot::new(&self.desktop, self.window)?;
        }
        let Some(shot) = &self.shot else { return Ok(None) };
        shot.read(&self.desktop, pixels)?;
        if pointer {
            let _ = self.desktop.point(self.window, shot, pixels);
        }
        Ok(Some((shot.width, shot.height)))
    }
}

/// Two windows, one over the other: `cargo test --lib chosen_windows -- --ignored`, on an X11
/// desktop with a window manager, xterm and xdotool.
#[test]
#[ignore = "needs an X11 desktop with a window manager, xterm and xdotool"]
fn chosen_windows_are_listed_read_and_followed() {
    use std::{process::{Child, Command}, time::Duration};
    struct Open(Child);
    impl Drop for Open {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let show = |title: &str, colour: &str| Open(Command::new("xterm").args(["-geometry", "60x20+100+100", "-bg", colour, "-T", title, "-e", "sleep 60"]).spawn().unwrap());
    let act = |arguments: &[&str]| {
        assert!(Command::new("xdotool").args(arguments).status().unwrap().success(), "{arguments:?}");
        std::thread::sleep(Duration::from_millis(600));
    };
    let _under = show("MVC under", "#ff0000");
    std::thread::sleep(Duration::from_millis(1200));
    let over = show("MVC over", "#0000ff");
    std::thread::sleep(Duration::from_millis(1200));

    let desktop = Desktop::open().expect("an X11 desktop");
    let listed = desktop.windows(true);
    let find = |title: &str| listed.iter().find(|(_, found)| found.title == title).unwrap_or_else(|| panic!("{title} is not listed"));
    let ((red, under), (blue, _)) = (find("MVC under"), find("MVC over"));
    assert_eq!((under.app.as_str(), under.minimized, number(&under.key)), ("XTerm", false, Some(*red)));
    assert!(under.picture.as_ref().is_some_and(|jpeg| jpeg.starts_with(&[0xff, 0xd8])));

    // The covered window gives its own picture, not that of the one on top.
    let mut capture = Capture::new(*red).unwrap();
    let mut pixels = Vec::new();
    std::thread::sleep(Duration::from_millis(300));
    let (width, height) = capture.next(false, &mut pixels).unwrap().expect("a picture");
    let red_ones = pixels.chunks_exact(4).filter(|pixel| pixel[..3] == [0, 0, 255]).count();
    assert!(red_ones * 10 > width * height * 8, "{red_ones} of {} are red", width * height);

    let (red_id, blue_id) = (red.to_string(), blue.to_string());
    act(&["windowactivate", &red_id]);
    assert_eq!(desktop.front(), Some((*red, false)));
    act(&["mousemove", "--window", &red_id, "120", "120"]);
    let mut pointed = Vec::new();
    capture.next(true, &mut pointed).unwrap().unwrap();
    capture.next(false, &mut pixels).unwrap().unwrap();
    assert_ne!(pointed, pixels, "the pointer is drawn");
    act(&["windowsize", &red_id, "500", "300"]);
    let resized = capture.next(false, &mut pixels).unwrap().unwrap();
    assert_ne!(resized, (width, height));
    assert_eq!(pixels.len(), resized.0 * resized.1 * 4);
    act(&["windowminimize", &red_id]);
    assert!(desktop.minimized(*red) && capture.next(false, &mut pixels).unwrap().is_none());
    act(&["windowactivate", &red_id]);
    assert!(capture.next(false, &mut pixels).unwrap().is_some(), "it comes back");
    act(&["windowactivate", &blue_id]);
    assert_eq!(desktop.front(), Some((*blue, false)));
    let mut closing = Capture::new(*blue).unwrap();
    assert!(closing.next(false, &mut pixels).unwrap().is_some());
    drop(over);
    std::thread::sleep(Duration::from_millis(500));
    assert!(closing.next(false, &mut pixels).is_err(), "a closed window ends");
}
