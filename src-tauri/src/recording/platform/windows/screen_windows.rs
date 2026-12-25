//! Windows mode: the open windows a person can tick, and which of them has the keyboard.
//!
//! Each ticked window is captured on its own, so anything covering it is never drawn: Windows
//! Graphics Capture reads the window's own surface, not the screen.
use super::Target;
use crate::recording::platform::{Following, WindowFound};
use std::sync::mpsc;
use windows::{
    core::{factory, BOOL, PWSTR},
    Graphics::Capture::GraphicsCaptureItem,
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, RECT, WPARAM},
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
            Gdi::{
                CreateCompatibleBitmap, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC,
                SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
            },
        },
        Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
        System::{
            Threading::{GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION},
            WinRT::Graphics::Capture::IGraphicsCaptureItemInterop,
        },
        UI::{
            Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
            WindowsAndMessaging::{
                DrawIconEx, EnumWindows, GetAncestor, GetClassLongPtrW, GetClassNameW, GetMessageW, GetWindowLongW, GetWindowRect,
                GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible,
                PostThreadMessageW, SendMessageTimeoutW, DI_NORMAL, EVENT_SYSTEM_FOREGROUND, GA_ROOTOWNER, GCLP_HICON, GWL_EXSTYLE, HICON,
                ICON_BIG, MSG, SMTO_ABORTIFHUNG, WINEVENT_OUTOFCONTEXT, WM_GETICON, WM_QUIT, WS_EX_TOOLWINDOW,
            },
        },
    },
};

const PREFIX: &str = "window:";
/// Thumbnails are this wide at most, enough for a list row.
const THUMB: i32 = 240;
/// App icons are drawn this many pixels square.
const ICON: i32 = 32;

pub(in crate::recording) fn key(window: HWND) -> String {
    format!("{PREFIX}{}", window.0 as isize)
}

fn handle(key: &str) -> Option<HWND> {
    key.strip_prefix(PREFIX)?.parse::<isize>().ok().map(|value| HWND(value as _))
}

fn process(window: HWND) -> u32 {
    let mut pid = 0;
    // SAFETY: only reads which process owns the handle.
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    pid
}

fn text(window: HWND) -> String {
    // SAFETY: the buffer is sized from the length Windows reports and outlives the call.
    unsafe {
        let length = GetWindowTextLengthW(window);
        if length <= 0 {
            return String::new();
        }
        let mut buffer = vec![0u16; length as usize + 1];
        let copied = GetWindowTextW(window, &mut buffer);
        String::from_utf16_lossy(&buffer[..copied.max(0) as usize])
    }
}

fn class(window: HWND) -> String {
    let mut buffer = [0u16; 64];
    // SAFETY: the buffer outlives the call.
    let length = unsafe { GetClassNameW(window, &mut buffer) };
    String::from_utf16_lossy(&buffer[..length.max(0) as usize])
}

/// The program's own file name, without `.exe`, which is what people call it.
fn app(pid: u32) -> String {
    // SAFETY: the process handle is closed before returning; the buffer outlives the call.
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
        let mut buffer = [0u16; 512];
        let mut length = buffer.len() as u32;
        let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length);
        let _ = CloseHandle(process);
        if named.is_err() {
            return String::new();
        }
        let path = String::from_utf16_lossy(&buffer[..length as usize]);
        std::path::Path::new(&path).file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_default()
    }
}

/// What the taskbar and Alt+Tab would show: visible, titled, not hidden by the system, not a
/// floating tool palette, not an owned dialog, and not one of ours.
fn offered(window: HWND, own: u32) -> bool {
    // SAFETY: these calls only read properties of the handle.
    unsafe {
        if !IsWindowVisible(window).as_bool() || GetAncestor(window, GA_ROOTOWNER) != window {
            return false;
        }
        if GetWindowLongW(window, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0 || GetWindowTextLengthW(window) == 0 {
            return false;
        }
        let mut cloaked = 0u32;
        let size = std::mem::size_of::<u32>() as u32;
        if DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut cloaked).cast(), size).is_ok() && cloaked != 0 {
            return false;
        }
    }
    let pid = process(window);
    pid != 0 && pid != own && !matches!(class(window).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

/// A small picture of the window as it looks now, from the window itself. Some apps that
/// draw with the GPU answer with black, which is why the list also names the app.
fn picture(window: HWND, widest: i32) -> Option<Vec<u8>> {
    // SAFETY: every GDI object made here is selected out and deleted before returning.
    unsafe {
        let mut area = RECT::default();
        GetWindowRect(window, &mut area).ok()?;
        let (width, height) = (area.right - area.left, area.bottom - area.top);
        if width < 8 || height < 8 || width > 16_384 || height > 16_384 {
            return None;
        }
        let (small_w, small_h) = if width > widest { (widest, (height * widest / width).max(2)) } else { (width, height) };
        let screen = GetDC(None);
        let full = CreateCompatibleDC(Some(screen));
        let small = CreateCompatibleDC(Some(screen));
        let full_bitmap = CreateCompatibleBitmap(screen, width, height);
        let small_bitmap = CreateCompatibleBitmap(screen, small_w, small_h);
        let old_full = SelectObject(full, full_bitmap.into());
        let old_small = SelectObject(small, small_bitmap.into());
        // Asks the window to draw its whole content, including what the GPU composes.
        let printed = PrintWindow(window, full, PRINT_WINDOW_FLAGS(2)).as_bool();
        SetStretchBltMode(small, HALFTONE);
        let _ = StretchBlt(small, 0, 0, small_w, small_h, Some(full), 0, 0, width, height, SRCCOPY);
        SelectObject(small, old_small);
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: small_w,
                biHeight: -small_h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; (small_w * small_h * 4) as usize];
        let rows = GetDIBits(small, small_bitmap, 0, small_h as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        SelectObject(full, old_full);
        let _ = DeleteObject(full_bitmap.into());
        let _ = DeleteObject(small_bitmap.into());
        let _ = DeleteDC(full);
        let _ = DeleteDC(small);
        ReleaseDC(None, screen);
        if !printed || rows == 0 || dark(&pixels) {
            return None;
        }
        let mut jpeg = Vec::new();
        let encoder = jpeg_encoder::Encoder::new(&mut jpeg, 70);
        encoder.encode(&pixels, small_w as u16, small_h as u16, jpeg_encoder::ColorType::Bgra).ok()?;
        Some(jpeg)
    }
}

/// One of our own windows, large enough to read. Only the window itself is drawn, never what covers it.
pub(in crate::recording) fn own_window(window: HWND) -> Option<Vec<u8>> {
    // SAFETY: only reads the state of the handle.
    let there = unsafe { IsWindowVisible(window).as_bool() && !IsIconic(window).as_bool() };
    (there && process(window) == std::process::id()).then(|| picture(window, 1600)).flatten()
}

/// True when nearly every pixel is black, which is how apps that draw with the GPU answer
/// `PrintWindow`. The list then shows the app's icon instead of a black box.
pub(super) fn dark(bgra: &[u8]) -> bool {
    let lit = bgra.chunks_exact(4).filter(|pixel| pixel[0] > 16 || pixel[1] > 16 || pixel[2] > 16).count();
    lit * 200 < bgra.len() / 4
}

/// The app's own icon as a small PNG. Asking the window can hang on a frozen app, so the
/// question gives up after a moment and falls back to the icon its class registered.
fn icon(window: HWND) -> Option<Vec<u8>> {
    // SAFETY: the bitmap and DC made here are deleted before returning; the icon belongs to the
    // window and is only drawn, never destroyed.
    unsafe {
        let mut answer = 0usize;
        let asked = SendMessageTimeoutW(window, WM_GETICON, WPARAM(ICON_BIG as usize), LPARAM(0), SMTO_ABORTIFHUNG, 100, Some(&mut answer));
        let handle = if asked.0 != 0 && answer != 0 { answer } else { GetClassLongPtrW(window, GCLP_HICON) };
        if handle == 0 {
            return None;
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ICON,
                biHeight: -ICON,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let bitmap = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let paper = CreateCompatibleDC(None);
        let old = SelectObject(paper, bitmap.into());
        let drawn = DrawIconEx(paper, 0, 0, HICON(handle as _), ICON, ICON, 0, None, DI_NORMAL).is_ok();
        let mut pixels = if drawn && !bits.is_null() { std::slice::from_raw_parts(bits as *const u8, (ICON * ICON * 4) as usize).to_vec() } else { Vec::new() };
        SelectObject(paper, old);
        let _ = DeleteDC(paper);
        let _ = DeleteObject(bitmap.into());
        if pixels.is_empty() {
            return None;
        }
        png_from_bgra(&mut pixels)
    }
}

/// Encodes a drawn icon. Old icons carry no transparency of their own: there, every pixel
/// that was drawn counts as solid.
pub(super) fn png_from_bgra(pixels: &mut [u8]) -> Option<Vec<u8>> {
    let alpha = pixels.chunks_exact(4).any(|pixel| pixel[3] != 0);
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        if !alpha && (pixel[0] | pixel[1] | pixel[2]) != 0 {
            pixel[3] = 255;
        }
    }
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, ICON as u32, ICON as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header().ok()?.write_image_data(pixels).ok()?;
    Some(png)
}

/// The windows that could be shared, front to back as Windows orders them.
pub(in crate::recording) fn shareable() -> Result<Vec<WindowFound>, String> {
    unsafe extern "system" fn add(window: HWND, list: LPARAM) -> BOOL {
        (*(list.0 as *mut Vec<HWND>)).push(window);
        true.into()
    }
    let mut handles: Vec<HWND> = Vec::new();
    // SAFETY: the callback only runs during this call, while `handles` is alive.
    unsafe { EnumWindows(Some(add), LPARAM(&raw mut handles as isize)) }.map_err(|_| "Windows could not list the open windows.".to_string())?;
    let own = std::process::id();
    Ok(handles
        .into_iter()
        .filter(|window| offered(*window, own))
        .map(|window| {
            // SAFETY: reads flags of a live handle.
            let (minimized, frozen) = unsafe { (IsIconic(window).as_bool(), IsHungAppWindow(window).as_bool()) };
            // A frozen app never answers PrintWindow, which would stall the whole list.
            let picture = if minimized || frozen { None } else { picture(window, THUMB) };
            let icon = if picture.is_some() { None } else { icon(window) };
            WindowFound { key: key(window), title: text(window), app: app(process(window)), minimized, picture, icon }
        })
        .collect())
}

/// One window, by the key `shareable` gave it, ready to be opened like any screen.
pub(in crate::recording) fn window(key: &str) -> Result<(Target, String), String> {
    let window = handle(key).ok_or("That window is no longer open.")?;
    // SAFETY: only checks that the handle still names a window.
    if !unsafe { IsWindow(Some(window)) }.as_bool() {
        return Err("That window was closed.".into());
    }
    if process(window) == std::process::id() {
        return Err("MiniVidCut cannot share its own window here.".into());
    }
    // Only what the list offered: a key could otherwise name the desktop, a hidden window or
    // a tool palette, none of which the person chose.
    if !offered(window, std::process::id()) {
        return Err("That window cannot be shared any more. Refresh the list and tick it again.".into());
    }
    super::super::ready();
    // SAFETY: the handle was checked above; Windows refuses one that has since gone away.
    let item = unsafe { factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().and_then(|interop| interop.CreateForWindow(window)) }
        .map_err(|_| "Windows would not share that window. Windows running as administrator can only be shared when MiniVidCut runs as administrator too.".to_string())?;
    let title = text(window);
    Ok((item, if title.is_empty() { app(process(window)) } else { title }))
}

/// Whether a window chosen in Windows mode is minimized now. It then holds its last picture.
pub(in crate::recording) fn minimized(key: &str) -> bool {
    // SAFETY: reads flags of the handle; a stale handle answers false.
    handle(key).is_some_and(|window| unsafe { IsWindow(Some(window)).as_bool() && IsIconic(window).as_bool() })
}

thread_local! {
    /// Where the hook on this thread reports. Out-of-context hooks call back on the thread
    /// that set them, so each watching thread keeps its own.
    static REPORT: std::cell::RefCell<Option<Box<dyn Fn(String, bool)>>> = const { std::cell::RefCell::new(None) };
}

unsafe extern "system" fn foreground(_: HWINEVENTHOOK, _: u32, window: HWND, object: i32, child: i32, _: u32, _: u32) {
    // Only the window itself, not a caret or a control inside it.
    if object != 0 || child != 0 || window.is_invalid() {
        return;
    }
    // Some apps put a child or an owned popup in front; the window people mean owns it.
    let root = GetAncestor(window, GA_ROOTOWNER);
    let root = if root.is_invalid() { window } else { root };
    let own = process(root) == std::process::id();
    REPORT.with(|report| {
        if let Some(report) = report.borrow().as_ref() {
            report(key(root), own);
        }
    });
}

/// Reports each window that takes the keyboard, as `(key, ours)`, until dropped. Windows
/// says so itself; nothing polls.
pub(in crate::recording) fn follow(changed: Box<dyn Fn(String, bool) + Send>) -> Result<Following, String> {
    let (started, ready) = mpsc::channel();
    let worker = std::thread::Builder::new().name("recording-focus".into()).spawn(move || {
        REPORT.with(|report| *report.borrow_mut() = Some(changed));
        // SAFETY: the hook is set and removed on this thread, which pumps its messages.
        unsafe {
            // Our own windows are reported too, because the studio taking the keyboard must
            // be recognised and ignored, not missed.
            let hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(foreground), 0, 0, WINEVENT_OUTOFCONTEXT);
            if hook.is_invalid() {
                let _ = started.send(Err("Windows would not say which window is in front, so the picture cannot follow it.".to_string()));
                return;
            }
            let _ = started.send(Ok(GetCurrentThreadId()));
            let mut message = MSG::default();
            // Zero is the quit message and -1 an error; either ends the watch.
            while GetMessageW(&mut message, None, 0, 0).0 > 0 {}
            let _ = UnhookWinEvent(hook);
        }
        REPORT.with(|report| *report.borrow_mut() = None);
    });
    worker.map_err(|error| error.to_string())?;
    let thread = ready.recv().map_err(|error| error.to_string())??;
    Ok(Following::new(move || {
        // SAFETY: posts a quit message to the watching thread's own queue.
        let _ = unsafe { PostThreadMessageW(thread, WM_QUIT, WPARAM(0), LPARAM(0)) };
    }))
}
