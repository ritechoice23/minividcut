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

/// Pumps until the picture is no longer `width` wide, or three seconds pass. A resize takes
/// longer to show while the machine is busy, so a fixed wait would make the check flaky.
unsafe fn until_resized(feed: &VideoFeed, width: usize) {
    let end = std::time::Instant::now() + Duration::from_secs(3);
    while std::time::Instant::now() < end && feed.frame(None).is_some_and(|frame| frame.width == width) {
        pump(Duration::from_millis(50));
    }
    pump(Duration::from_millis(150));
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
        until_resized(&feed, size.0);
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

/// Paints the whole window a colour that changes every time it is drawn, with a bar that
/// moves, so every capture delivers a new picture each frame, as a busy editor would.
unsafe extern "system" fn animated(window: HWND, message: u32, a: WPARAM, b: LPARAM) -> LRESULT {
    use std::sync::atomic::AtomicU32;
    use windows::Win32::Graphics::Gdi::{BeginPaint, DeleteObject, EndPaint, FillRect, PAINTSTRUCT};
    static TURN: AtomicU32 = AtomicU32::new(0);
    if message != WM_PAINT {
        return DefWindowProcW(window, message, a, b);
    }
    let turn = TURN.fetch_add(1, Relaxed);
    let mut paint = PAINTSTRUCT::default();
    let surface = BeginPaint(window, &mut paint);
    let mut area = RECT::default();
    let _ = GetClientRect(window, &mut area);
    let shade = (turn * 7 % 200 + 30) as u32;
    let back = CreateSolidBrush(COLORREF(shade | (255 - shade) << 8 | (window.0 as u32 & 0xFF) << 16));
    FillRect(surface, &area, back);
    let x = (turn * 23) as i32 % area.right.max(1);
    let bar = CreateSolidBrush(COLORREF(0x00FF_FFFF));
    FillRect(surface, &RECT { left: x, top: 0, right: x + 120, bottom: area.bottom }, bar);
    let _ = DeleteObject(back.into());
    let _ = DeleteObject(bar.into());
    let _ = EndPaint(window, &paint);
    LRESULT(0)
}

/// GPU engine use by this process, averaged over `seconds`, by engine kind.
fn gpu(seconds: u32) -> std::process::Child {
    let script = format!(
        "$s = Get-Counter '\\GPU Engine(pid_{}_*)\\Utilization Percentage' -SampleInterval 1 -MaxSamples {seconds} -ErrorAction SilentlyContinue; \
         $s.CounterSamples | Group-Object {{ ($_.InstanceName -split 'engtype_')[1] }} | \
         ForEach-Object {{ '{{0}} {{1:N1}}%' -f $_.Name, (($_.Group | Measure-Object CookedValue -Sum).Sum / {seconds}) }}",
        std::process::id()
    );
    std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap()
}

/// Step 1 of sharing chosen windows: can the engine take several screen sources at once?
/// Opens one, three and four window captures of 1920 × 1080 windows this test makes, draws
/// them in a grid at 1080p30 and records ten seconds each. Prints where the frame time goes,
/// the late count and the GPU, and checks that the take holds its format, clock and budget.
#[test]
#[ignore = "covers the desktop with up to four animated test windows for about a minute"]
fn several_window_captures_at_once() {
    use crate::recording::{
        engine::{Engine, Kind, Origin, Phase},
        scene::{Rect, Scene, Tile},
    };
    // SAFETY: every window belongs to this thread, which also pumps their messages.
    unsafe {
        let _ = CoInitialize(None);
        let mut windows = Vec::new();
        for (index, class) in [w!("MiniVidCutBenchA"), w!("MiniVidCutBenchB"), w!("MiniVidCutBenchC"), w!("MiniVidCutBenchD")].into_iter().enumerate() {
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(animated), lpszClassName: class, ..Default::default() });
            let offset = index as i32 * 40;
            let style = WS_POPUP | WS_VISIBLE;
            windows.push(CreateWindowExW(WS_EX_NOACTIVATE, class, class, style, offset, offset, 1920, 1080, None, None, None, None).unwrap());
        }
        let keep_painting = |time: Duration| {
            let end = std::time::Instant::now() + time;
            while std::time::Instant::now() < end {
                for window in &windows {
                    let _ = windows::Win32::Graphics::Gdi::InvalidateRect(Some(*window), None, false);
                }
                pump(Duration::from_millis(10));
            }
        };
        let mut report = Vec::new();
        for count in [1usize, 3, 4] {
            let folder = tempfile::tempdir().unwrap();
            let engine = Engine::new(folder.path().into(), folder.path().join("index.json"), Box::new(|_| {}));
            let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().unwrap();
            let mut ids = Vec::new();
            for (index, window) in windows.iter().take(count).enumerate() {
                let item: GraphicsCaptureItem = interop.CreateForWindow(*window).unwrap();
                let view = engine.add(Origin::Screen(item, Kind::Window), format!("Bench {index}"), String::new(), format!("Window {index}")).unwrap();
                ids.push(view.sources.last().unwrap().id.clone());
            }
            let output = crate::recording::engine::Output { folder: folder.path().into(), ..engine.snapshot().output };
            engine.set_output(output).unwrap();
            // The grid the studio uses: one whole, two side by side, or two over two.
            let rects: Vec<Rect> = match count {
                1 => vec![Rect::WHOLE],
                3 => vec![Rect { x: 0.0, y: 0.0, w: 0.5, h: 0.5 }, Rect { x: 0.5, y: 0.0, w: 0.5, h: 0.5 }, Rect { x: 0.0, y: 0.5, w: 1.0, h: 0.5 }],
                _ => (0..4).map(|i| Rect { x: (i % 2) as f64 * 0.5, y: (i / 2) as f64 * 0.5, w: 0.5, h: 0.5 }).collect(),
            };
            let tiles = ids.iter().zip(rects).map(|(id, rect)| Tile { rect, fit: true, ..Tile::new(id) }).collect();
            engine.set_scene(Scene { revision: 1, tiles }).unwrap();
            keep_painting(Duration::from_secs(2));
            let live = engine.snapshot().sources.iter().filter(|source| source.status == crate::recording::feed::Status::Live).count();
            engine.start(0, true).unwrap();
            let end = std::time::Instant::now() + Duration::from_secs(10);
            while engine.snapshot().phase != Phase::Recording {
                assert!(std::time::Instant::now() < end, "{:?}", engine.snapshot().problem);
                keep_painting(Duration::from_millis(20));
            }
            let counter = gpu(8);
            keep_painting(Duration::from_secs(10));
            let progress = engine.snapshot().progress;
            engine.stop().unwrap();
            while engine.snapshot().phase != Phase::Setup {
                keep_painting(Duration::from_millis(50));
            }
            let view = engine.snapshot();
            let saved = view.saved.clone().unwrap_or_else(|| panic!("{:?}", view.problem));
            let gpu = String::from_utf8_lossy(&counter.wait_with_output().unwrap().stdout).split_whitespace().collect::<Vec<_>>().join(" ");
            let late = progress.late as f64 / progress.frames.max(1) as f64 * 100.0;
            let mut lines = vec![format!(
                "{count} window(s), {live} live, {}: {} frames, {} late ({late:.2}%), {:.0}% of one core, saved {} × {} {:.1} s at {} fps\n  GPU {gpu}",
                progress.encoder, progress.frames, progress.late, progress.usage.cpu, saved.width, saved.height, saved.duration, saved.fps
            )];
            for stage in progress.usage.stages.iter().filter(|stage| stage.rate > 0.0) {
                lines.push(format!("  {:<8} {:6.2} ms mean {:6.2} ms worst {:6.1}/s = {:5.1}% of the frame", stage.name, stage.mean, stage.worst, stage.rate, stage.mean * stage.rate / 10.0));
            }
            eprintln!("\n{}", lines.join("\n"));
            report.push((count, live, late, saved.width, saved.height, saved.duration));
            engine.show(false).unwrap();
            keep_painting(Duration::from_millis(500));
        }
        for window in windows {
            let _ = DestroyWindow(window);
        }
        for (count, live, late, width, height, duration) in report {
            assert_eq!(live, count, "every window capture delivers");
            assert_eq!((width, height), (1920, 1080), "the output size never changes");
            assert!(duration > 9.0, "{count} windows: {duration} s");
            assert!(late < 0.5, "{count} windows: {late:.2}% late");
        }
    }
}

/// Windows mode's hard cases: a shared window that is minimized keeps its last picture in
/// the take instead of going black, comes back when restored, and its key finds it again.
#[test]
#[ignore = "shows, minimizes and restores one small test window"]
fn a_minimized_window_holds_its_last_picture() {
    use crate::recording::feed::Status;
    // SAFETY: the window belongs to this thread, which also pumps its messages.
    unsafe {
        let _ = CoInitialize(None);
        let shared = window(w!("MiniVidCutMinimized"), 0x00FF_FFFF, 140, 140);
        // The list never offers our own windows, so open it by its key the way the app does.
        let found = shareable().unwrap();
        assert!(found.iter().all(|item| item.key != chosen::key(shared)), "our own window was offered");
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().unwrap();
        let feed = open(interop.CreateForWindow(shared).unwrap(), 30, false, false);
        pump(Duration::from_millis(700));
        let before = luma(&feed);
        let _ = ShowWindow(shared, SW_MINIMIZE);
        pump(Duration::from_millis(1500));
        let held = feed.frame(None).unwrap().time;
        assert_ne!(feed.line.status(feed.steady), Status::Lost, "{:?}", feed.line.failure());
        assert_eq!(luma(&feed), before, "the last picture is held, never black");
        let _ = ShowWindow(shared, SW_RESTORE);
        pump(Duration::from_millis(700));
        let shown = feed.frame(None).unwrap();
        // A still window sends one picture as it comes back, and nothing more until it changes.
        assert!(shown.time > held, "pictures arrive again after restoring");
        assert_eq!(luma(&feed), before);
        DestroyWindow(shared).unwrap();
        feed.line.stop();
    }
}

/// A shared window that is resized mid-take keeps sending whole pictures at its new size,
/// never a stretched or torn one of the old size.
#[test]
#[ignore = "shows one small test window and resizes it three times"]
fn a_resized_window_keeps_its_whole_picture() {
    // SAFETY: the window belongs to this thread, which also pumps its messages.
    unsafe {
        let _ = CoInitialize(None);
        let shared = window(w!("MiniVidCutResized"), 0x0000_80FF, 120, 120);
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().unwrap();
        let feed = open(interop.CreateForWindow(shared).unwrap(), 30, false, false);
        pump(Duration::from_millis(700));
        let (first_w, _, low, high) = luma(&feed);
        assert!(high - low < 8, "one colour before resizing: {low}..{high}");
        // The test thread is not DPI aware, so sizes here are scaled by the display setting.
        let scale = first_w as f64 / 400.0;
        let mut was = first_w;
        for (width, height) in [(820, 520), (300, 220), (640, 360)] {
            let _ = SetWindowPos(shared, None, 0, 0, width, height, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
            until_resized(&feed, was);
            let (seen_w, seen_h, after_low, after_high) = luma(&feed);
            let near = |seen: usize, wanted: i32| (seen as f64 - wanted as f64 * scale).abs() <= 2.0;
            assert!(near(seen_w, width) && near(seen_h, height), "the picture follows the new size: {seen_w}x{seen_h} for {width}x{height} at {scale}");
            was = seen_w;
            assert!(after_high - after_low < 8 && after_low == low, "{width}x{height}: still the whole window, {after_low}..{after_high}");
            assert!(feed.line.failure().is_none(), "{:?}", feed.line.failure().map(|e| e.message));
        }
        DestroyWindow(shared).unwrap();
        feed.line.stop();
    }
}

/// Frozen apps, apps that draw with the GPU and minimized windows still get a recognisable
/// row: a picture, or else the app's own icon.
#[test]
fn an_icon_without_transparency_counts_as_solid() {
    let mut pixels = vec![0u8; (ICON_SIDE * ICON_SIDE * 4) as usize];
    pixels[0..4].copy_from_slice(&[10, 20, 30, 0]);
    let png = chosen::png_from_bgra(&mut pixels).unwrap();
    assert_eq!(&png[1..4], b"PNG");
    assert_eq!(&pixels[0..4], &[30, 20, 10, 255], "drawn pixel made solid, colour order RGBA");
    assert_eq!(&pixels[4..8], &[0, 0, 0, 0], "undrawn pixel stays clear");
    assert!(chosen::dark(&[0, 0, 0, 255].repeat(400)));
    assert!(!chosen::dark(&[200, 200, 200, 255].repeat(400)));
}
const ICON_SIDE: i32 = 32;

/// The list matches what the taskbar shows: titled, visible, never one of ours.
#[test]
#[ignore = "lists the windows open on this desktop and prints their titles"]
fn the_window_list_offers_what_the_taskbar_shows() {
    // SAFETY: a plain apartment for this test thread.
    let _ = unsafe { CoInitialize(None) };
    let found = shareable().unwrap();
    for item in &found {
        eprintln!("{:<40.40} {:<16} minimized {} picture {}", item.title, item.app, item.minimized, item.picture.as_ref().map_or(0, Vec::len));
        assert!(!item.title.is_empty());
        let (_, name) = super::window(&item.key).unwrap_or_else(|why| panic!("{}: {why}", item.title));
        assert!(!name.is_empty());
    }
    assert!(super::window("window:1").is_err());
}

/// A window of one colour in another process, as a presenter's apps would be. Ours are
/// never offered or followed, so this needs a process of its own.
fn foreign_window(title: &str, colour: &str, x: i32) -> std::process::Child {
    let script = format!(
        "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.Text = '{title}'; \
         $f.BackColor = '{colour}'; $f.StartPosition = 'Manual'; $f.Left = {x}; $f.Top = 80; $f.Width = 640; $f.Height = 400; \
         $f.ShowInTaskbar = $true; [void]$f.ShowDialog()"
    );
    std::process::Command::new("powershell").args(["-NoProfile", "-Command", &script]).spawn().unwrap()
}

/// Puts a window in front the way a click would. Windows only lets the process that has the
/// keyboard move it, and a key press counts, so Alt is tapped first.
unsafe fn click_into(window: HWND) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
    keybd_event(VK_MENU.0 as u8, 0, Default::default(), 0);
    keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
    let _ = SetForegroundWindow(window);
}

/// Step 4's check: three windows ticked, a red notes window left out and clicked into twenty
/// times during the take. The picture follows the ticked windows, holds when the notes have
/// the keyboard, and no frame of the file has any of the notes in it.
#[test]
#[ignore = "opens four coloured windows, moves the keyboard between them and records half a minute"]
fn following_focus_never_shows_an_unticked_window() {
    use crate::recording::{
        engine::{Engine, Event, Origin, Phase},
        scene::{Rect, Scene, Tile},
    };
    // SAFETY: test-only calls on windows this test started, and a plain apartment.
    unsafe {
        let _ = CoInitialize(None);
        let mut children = vec![
            foreign_window("MVC Editor", "Lime", 40),
            foreign_window("MVC Browser", "Blue", 360),
            foreign_window("MVC Terminal", "Yellow", 680),
        ];
        // The notes sit right on top of the shared windows.
        children.push(foreign_window("MVC Notes", "Red", 300));
        let find = |title: &str| {
            let end = std::time::Instant::now() + Duration::from_secs(20);
            loop {
                if let Some(item) = shareable().unwrap().into_iter().find(|item| item.title == title) {
                    return item.key;
                }
                assert!(std::time::Instant::now() < end, "{title} never opened");
                std::thread::sleep(Duration::from_millis(200));
            }
        };
        let keys: Vec<String> = ["MVC Editor", "MVC Browser", "MVC Terminal"].iter().map(|title| find(title)).collect();
        let notes = find("MVC Notes");
        let handle = |key: &str| HWND(key.trim_start_matches("window:").parse::<isize>().unwrap() as _);

        let folder = tempfile::tempdir().unwrap();
        let (sender, focused) = mpsc::channel();
        let sender = std::sync::Mutex::new(sender);
        let engine = Engine::new(folder.path().into(), folder.path().join("index.json"), Box::new(move |event| {
            if let Event::Focus(focus) = event {
                let _ = crate::recording::feed::lock(&sender).send(focus.source);
            }
        }));
        engine.set_output(crate::recording::engine::Output { folder: folder.path().into(), ..engine.snapshot().output }).unwrap();
        let mut ids = Vec::new();
        for key in &keys {
            let (item, title) = super::window(key).unwrap();
            let view = engine.add(Origin::Screen(item, crate::recording::engine::Kind::Window), title.clone(), key.clone(), title).unwrap();
            ids.push(view.sources.last().unwrap().id.clone());
        }
        assert!(super::window(&notes).is_ok(), "the notes could be shared; they simply are not");
        // Main plus two small, as the studio lays out three windows.
        let revision = std::cell::Cell::new(0);
        let place = |main: &str| {
            revision.set(revision.get() + 1);
            let mut order = vec![main.to_string()];
            order.extend(ids.iter().filter(|id| *id != main).cloned());
            let rects = [Rect { x: 0.0, y: 0.0, w: 0.64, h: 1.0 }, Rect { x: 0.65, y: 0.0, w: 0.35, h: 0.495 }, Rect { x: 0.65, y: 0.505, w: 0.35, h: 0.495 }];
            let tiles = order.iter().zip(rects).map(|(id, rect)| Tile { rect, fit: true, ..Tile::new(id) }).collect();
            engine.set_scene(Scene { revision: revision.get(), tiles }).unwrap();
        };
        place(&ids[0]);
        std::thread::sleep(Duration::from_secs(1));
        engine.start(0, true).unwrap();
        while engine.snapshot().phase != Phase::Recording {
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut main = ids[0].clone();
        let (mut promoted, mut held) = (0, 0);
        // MVC_FOLLOW_TURNS=920 makes this a ten-minute take.
        let turns: usize = std::env::var("MVC_FOLLOW_TURNS").ok().and_then(|value| value.parse().ok()).unwrap_or(40);
        for turn in 0..turns {
            // Every other turn goes into the notes, so the notes are clicked into twenty times.
            let target = if turn % 2 == 1 { notes.clone() } else { keys[turn / 2 % 3].clone() };
            click_into(handle(&target));
            let end = std::time::Instant::now() + Duration::from_millis(650);
            while std::time::Instant::now() < end {
                if let Ok(source) = focused.recv_timeout(Duration::from_millis(20)) {
                    match source {
                        Some(id) => {
                            promoted += 1;
                            if id != main {
                                main = id;
                                place(&main);
                            }
                        }
                        None => held += 1,
                    }
                }
            }
        }
        engine.stop().unwrap();
        while engine.snapshot().phase != Phase::Setup {
            std::thread::sleep(Duration::from_millis(50));
        }
        let view = engine.snapshot();
        let saved = view.saved.clone().unwrap_or_else(|| panic!("{:?}", view.problem));
        for mut child in children {
            let _ = child.kill();
        }
        engine.show(false).unwrap();
        // Every frame, small, as RGB: no pixel may be the notes' red.
        let output = crate::video::ffmpeg()
            .arg("-i").arg(&saved.path)
            .args(["-map", "0:v", "-vf", "scale=96:54:flags=neighbor,format=rgb24", "-f", "rawvideo", "-"])
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        let frame = 96 * 54 * 3;
        let frames = output.stdout.len() / frame;
        let red = output.stdout.chunks_exact(frame).filter(|picture| picture.chunks_exact(3).any(|p| p[0] > 180 && p[1] < 70 && p[2] < 70)).count();
        let green = output.stdout.chunks_exact(frame).filter(|picture| picture.chunks_exact(3).any(|p| p[1] > 180 && p[0] < 120 && p[2] < 120)).count();
        eprintln!("{frames} frames over {:.1} s, {promoted} moves to a ticked window, {held} holds on the notes, {red} frames with red, {green} with the editor", saved.duration);
        assert!(frames > 300, "{frames} frames");
        assert!(frames as f64 > saved.duration * 29.0, "{frames} frames in {:.1} s: frames were dropped", saved.duration);
        assert!(green > frames * 9 / 10, "the shared windows are in the file");
        assert_eq!(red, 0, "a frame showed the unticked notes");
        assert!(held >= turns * 3 / 8, "focus moving into the notes was noticed {held} times");
        assert!(promoted >= turns * 3 / 8, "focus moving into a ticked window was noticed {promoted} times");
    }
}

/// Only our own windows are ever drawn for an assistant, whatever handle is given.
#[test]
fn a_window_of_another_app_is_never_drawn() {
    unsafe {
        let shell = windows::Win32::UI::WindowsAndMessaging::GetShellWindow();
        assert!(super::own_window(shell.0 as isize).is_none());
        assert!(super::own_window(0).is_none());
    }
}
