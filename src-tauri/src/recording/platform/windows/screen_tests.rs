//! Uses windows this test creates itself, so nothing private is ever captured.
use super::*;
use windows::{
    core::w,
    Win32::{
        Foundation::{COLORREF, LRESULT, WPARAM},
        Graphics::Gdi::CreateSolidBrush,
        System::Com::CoInitialize,
        UI::WindowsAndMessaging::*,
    },
};

unsafe extern "system" fn answer(window: HWND, message: u32, a: WPARAM, b: LPARAM) -> LRESULT {
    DefWindowProcW(window, message, a, b)
}

/// A borderless window of one colour. `pump` keeps it painted.
unsafe fn window(class: windows::core::PCWSTR, colour: u32, x: i32, y: i32) -> HWND {
    let kind = WNDCLASSW {
        lpfnWndProc: Some(answer),
        lpszClassName: class,
        hbrBackground: CreateSolidBrush(COLORREF(colour)),
        ..Default::default()
    };
    RegisterClassW(&kind);
    let style = WS_POPUP | WS_VISIBLE;
    CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE, class, class, style, x, y, 400, 300, None, None, None, None).unwrap()
}

unsafe fn pump(time: Duration) {
    let end = std::time::Instant::now() + time;
    while std::time::Instant::now() < end {
        let mut message = MSG::default();
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            DispatchMessageW(&message);
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn luma(feed: &VideoFeed) -> (usize, usize, u8, u8) {
    let frame = feed.frame(None).unwrap_or_else(|| panic!("no picture: {:?}", feed.line.failure().map(|e| e.message)));
    let plane = &frame.data[..frame.width * frame.height];
    let inside = plane.chunks_exact(frame.width).skip(20).take(frame.height - 40).flat_map(|row| &row[20..frame.width - 20]);
    let (low, high) = inside.fold((255, 0), |(low, high), &y| (low.min(y), high.max(y)));
    (frame.width, frame.height, low, high)
}

#[test]
#[ignore = "shows two small windows on the desktop for a few seconds"]
fn a_window_capture_never_shows_another_window() {
    // SAFETY: all windows belong to this thread, which also pumps their messages.
    unsafe {
        let _ = CoInitialize(None);
        let shared = window(w!("MiniVidCutShared"), 0x00FF_FFFF, 100, 100);
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().unwrap();
        let item: GraphicsCaptureItem = interop.CreateForWindow(shared).unwrap();
        assert!(!is_display(&item));
        let feed = open(item, 30, true, false);
        pump(Duration::from_millis(700));
        // A protected studio and its child windows must suppress the system pointer.
        assert!(!outside_studio(windows::Win32::Foundation::POINT { x: 175, y: 175 }));
        let size = luma(&feed);
        assert_eq!((size.2, size.3), (235, 235));

        // A black window right on top of it must never appear, even while it moves.
        let private = window(w!("MiniVidCutPrivate"), 0, 120, 120);
        for step in 0..20 {
            SetWindowPos(shared, None, 100 + step * 10, 100, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE).unwrap();
            pump(Duration::from_millis(40));
            assert_eq!(luma(&feed), size);
        }
        SetWindowPos(shared, None, 100, 100, 502, 340, SWP_NOZORDER | SWP_NOACTIVATE).unwrap();
        pump(Duration::from_millis(700));
        let larger = luma(&feed);
        assert!(larger.0 > size.0 && larger.1 > size.1, "{size:?} {larger:?}");
        assert_eq!((larger.2, larger.3), (235, 235));

        // Closing the shared window blanks the tile instead of widening the capture.
        DestroyWindow(shared).unwrap();
        pump(Duration::from_millis(700));
        assert!(feed.frame(None).is_none());
        assert_eq!(feed.line.failure().unwrap().reason, Reason::Lost);
        assert!(feed.line.wait(Duration::from_secs(2)));
        DestroyWindow(private).unwrap();
    }
}

#[test]
#[ignore = "places a white test window under the pointer without moving it"]
fn hiding_the_studio_suppresses_its_cursor() {
    // SAFETY: the only captured surface belongs to this thread.
    unsafe {
        let _ = CoInitialize(None);
        let mut point = windows::Win32::Foundation::POINT::default();
        GetCursorPos(&mut point).unwrap();
        let shared = window(w!("MiniVidCutPointer"), 0x00FF_FFFF, point.x - 200, point.y - 150);
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().unwrap();
        let item: GraphicsCaptureItem = interop.CreateForWindow(shared).unwrap();
        let feed = open(item, 30, true, false);
        for _ in 0..40 {
            pump(Duration::from_millis(100));
            if feed.frame(None).is_some() { break; }
        }
        pump(Duration::from_millis(300));
        let before = luma(&feed);
        feed.shield.store(true, Relaxed);
        pump(Duration::from_millis(600));
        assert!(!pointer_allowed(&feed));
        let protected = luma(&feed);
        feed.shield.store(false, Relaxed);
        pump(Duration::from_millis(600));
        let after = luma(&feed);
        DestroyWindow(shared).unwrap();
        feed.line.stop();
        eprintln!("Cursor luma before, protected, after: {before:?} {protected:?} {after:?}");
        assert_eq!((protected.2, protected.3), (235, 235));
        assert!(before.2 < 235 && after.2 < 235);
    }
}

#[test]
#[ignore = "captures the display for two seconds, keeps only timing"]
fn a_display_is_recognised_and_released() {
    // SAFETY: a plain apartment for this test thread.
    let _ = unsafe { CoInitialize(None) };
    let items = monitors();
    eprintln!("{} display(s)", items.len());
    let item = items.into_iter().next().expect("no display");
    assert!(is_display(&item));
    let feed = open(item, 30, true, false);
    std::thread::sleep(Duration::from_secs(2));
    let frame = feed.frame(None).expect("no picture");
    eprintln!("{} × {}, newest frame {} ms old", frame.width, frame.height, (now() - frame.time) / 10_000);
    feed.line.stop();
    assert!(feed.line.wait(Duration::from_secs(2)));
}

/// How long it takes to bring one display frame down off the card, which is the first of
/// the two trips across the bus that a shader would save. Reported per megapixel, because
/// this computer's display is whatever size it is and the question is about 4K and 8K.
#[test]
#[ignore = "captures the display for five seconds, keeps only timing"]
fn bringing_a_display_frame_down_off_the_card() {
    // SAFETY: a plain apartment for this test thread.
    let _ = unsafe { CoInitialize(None) };
    let item = monitors().into_iter().next().expect("no display");
    let feed = open(item, 60, true, false);
    // Sampled the way the app samples, four times a second: the watcher keeps a window of
    // five seconds and needs more than one reading in it to know how long it covers.
    let mut watcher = crate::recording::usage::Watcher::default();
    let mut usage = watcher.sample(0);
    for _ in 0..16 {
        std::thread::sleep(Duration::from_millis(250));
        usage = watcher.sample(0);
    }
    let frame = feed.frame(None).expect("no picture");
    feed.line.stop();
    assert!(feed.line.wait(Duration::from_secs(2)));

    let megapixels = frame.width as f64 * frame.height as f64 / 1e6;
    let capture = usage.stages.iter().find(|stage| stage.name == "Capture").expect("nothing was timed");
    eprintln!(
        "\n{} × {} ({megapixels:.2} MP) at {:.0} frames a second: {:.2} ms a frame, {:.2} ms at worst",
        frame.width, frame.height, capture.rate, capture.mean, capture.worst
    );
    eprintln!("  {:.2} ms per megapixel, so about {:.1} ms at 4K and {:.1} ms at 8K", capture.mean / megapixels, capture.mean / megapixels * 8.29, capture.mean / megapixels * 33.18);
    assert!(capture.rate > 0.0, "the display delivered nothing");
}
