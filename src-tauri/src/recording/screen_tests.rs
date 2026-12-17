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
    let frame = feed.frame(None).expect("no picture");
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
        let feed = open(item, 30);
        pump(Duration::from_millis(700));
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
#[ignore = "captures the display for two seconds, keeps only timing"]
fn a_display_is_recognised_and_released() {
    // SAFETY: a plain apartment for this test thread.
    let _ = unsafe { CoInitialize(None) };
    let items = monitors();
    eprintln!("{} display(s)", items.len());
    let item = items.into_iter().next().expect("no display");
    assert!(is_display(&item));
    let feed = open(item, 30);
    std::thread::sleep(Duration::from_secs(2));
    let frame = feed.frame(None).expect("no picture");
    eprintln!("{} × {}, newest frame {} ms old", frame.width, frame.height, (now() - frame.time) / 10_000);
    feed.line.stop();
    assert!(feed.line.wait(Duration::from_secs(2)));
}
