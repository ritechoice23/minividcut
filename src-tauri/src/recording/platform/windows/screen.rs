//! Windows Graphics Capture. A capture stays attached to the one window or display
//! the person picked and ends when that target goes away.
use crate::recording::{
    clock::now,
    compositor::{from_bgra, Frame},
    compositor::Painters,
    feed::{lock, Failure, Reason, VideoFeed},
    usage::{timed, Stage},
};
use std::{
    sync::{atomic::Ordering::Relaxed, mpsc, Arc},
    time::Duration,
};
use windows::{
    core::{factory, Error, Interface, Result},
    Foundation::TypedEventHandler,
    Graphics::{
        Capture::{Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCapturePicker},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::{HMODULE, HWND, LPARAM, RECT},
        Graphics::{
            Direct3D::{D3D_DRIVER_TYPE, D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP},
            Direct3D11::*,
            Dxgi::IDXGIDevice,
            Gdi::{EnumDisplayMonitors, HDC, HMONITOR},
        },
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
        },
        UI::Shell::IInitializeWithWindow,
    },
};

/// Shows the system picker. Call on the window's own thread, then wait elsewhere.
pub(in crate::recording) fn pick(owner: HWND) -> Result<windows_future::IAsyncOperation<GraphicsCaptureItem>> {
    let picker = GraphicsCapturePicker::new()?;
    // SAFETY: `owner` is the app's live main window.
    unsafe { picker.cast::<IInitializeWithWindow>()?.Initialize(owner)? };
    picker.PickSingleItemAsync()
}

pub(in crate::recording) fn monitors() -> Vec<GraphicsCaptureItem> {
    unsafe extern "system" fn add(monitor: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> windows::core::BOOL {
        (*(list.0 as *mut Vec<HMONITOR>)).push(monitor);
        true.into()
    }
    let mut handles: Vec<HMONITOR> = Vec::new();
    // SAFETY: the callback only runs during this call, while `handles` is alive.
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(add), LPARAM(&raw mut handles as isize));
        let Ok(interop) = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>() else { return Vec::new() };
        handles.into_iter().filter_map(|monitor| interop.CreateForMonitor(monitor).ok()).collect()
    }
}

/// The picker does not say what was chosen, so compare it with the real displays.
pub(in crate::recording) fn is_display(item: &GraphicsCaptureItem) -> bool {
    let name = |item: &GraphicsCaptureItem| item.DisplayName().ok().zip(item.Size().ok());
    let picked = name(item);
    picked.is_none() || monitors().iter().any(|monitor| name(monitor) == picked)
}

pub(in crate::recording) fn open(item: GraphicsCaptureItem, fps: u32, cursor: bool, shield: bool) -> Arc<VideoFeed> {
    super::ready();
    let feed = VideoFeed::new(false);
    feed.cursor.store(cursor, Relaxed);
    feed.shield.store(shield, Relaxed);
    let shared = feed.clone();
    let worker = std::thread::Builder::new().name("recording-screen".into()).spawn(move || {
        // SAFETY: every capture object lives and dies on this thread.
        let result = unsafe { capture(&item, fps, &shared) };
        drop(item);
        shared.line.close(super::closing(result, "screen"));
    });
    if let Err(error) = worker {
        feed.line.close(super::closing(Err(error.into()), "screen"));
    }
    feed
}

unsafe fn graphics() -> Result<(ID3D11Device, ID3D11DeviceContext)> {
    let create = |kind: D3D_DRIVER_TYPE| {
        let (mut device, mut context) = (None, None);
        let flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
        D3D11CreateDevice(None, kind, HMODULE::default(), flags, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut context))?;
        device.zip(context).ok_or_else(Error::empty)
    };
    create(D3D_DRIVER_TYPE_HARDWARE).or_else(|_| create(D3D_DRIVER_TYPE_WARP))
}

// Windows excludes the protected surface, but composites the pointer independently.
// Hit-test the root owner so WebView2 children and native popups count as the studio.
fn pointer_allowed(feed: &VideoFeed) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetPhysicalCursorPos;
    if !feed.cursor.load(Relaxed) { return false; }
    if !feed.shield.load(Relaxed) { return true; }
    let mut point = windows::Win32::Foundation::POINT::default();
    // SAFETY: the position remains valid for the duration of the call.
    if unsafe { GetPhysicalCursorPos(&mut point) }.is_err() { return false; }
    outside_studio(point)
}

fn outside_studio(point: windows::Win32::Foundation::POINT) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetClassNameW, GetWindowThreadProcessId, WindowFromPhysicalPoint, GA_ROOTOWNER};
    let mut pid = 0;
    // SAFETY: these functions only query the window handles at the given screen position.
    unsafe {
        let root = GetAncestor(WindowFromPhysicalPoint(point), GA_ROOTOWNER);
        GetWindowThreadProcessId(root, Some(&mut pid));
        // Windows puts a full-screen dimming surface above all apps when idle.
        // No application under the pointer can be identified in that state.
        let mut class = [0u16; 32];
        let len = GetClassNameW(root, &mut class);
        if class[..len as usize].iter().copied().eq("Shell_SystemDim".encode_utf16()) {
            return false;
        }
    }
    pid != 0 && pid != std::process::id()
}

unsafe fn capture(item: &GraphicsCaptureItem, fps: u32, feed: &VideoFeed) -> Result<()> {
    const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
    let (device, context) = graphics()?;
    let shared: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&device.cast::<IDXGIDevice>()?)?.cast()?;
    let mut size = item.Size()?;
    let (sender, arrivals) = mpsc::sync_channel::<()>(1);
    let wake = sender.clone();
    let begin = |size, cursor: bool| -> Result<_> {
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&shared, FORMAT, 2, size)?;
        let notify = wake.clone();
        pool.FrameArrived(&TypedEventHandler::new(move |_, _| {
            let _ = notify.try_send(());
            Ok(())
        }))?;
        let session = pool.CreateCaptureSession(item)?;
        if !cursor { session.SetIsCursorCaptureEnabled(false)?; }
        session.StartCapture()?;
        Ok((pool, session))
    };
    let closed = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = closed.clone();
    item.Closed(&TypedEventHandler::new(move |_, _| {
        flag.store(true, Relaxed);
        let _ = sender.try_send(());
        Ok(())
    }))?;
    let mut cursor = pointer_allowed(feed);
    let (mut pool, mut session) = begin(size, cursor)?;

    let mut staging: Option<(ID3D11Texture2D, u32, u32)> = None;
    // Made once for this capture, instead of three fresh threads per frame.
    let painters = Painters::new(3);
    let mut result = Ok(());
    let mut due = 0;
    // When the window grew, the frame that said so was cut to the old size. A still window
    // sends nothing more, so unless a whole frame follows soon the session starts afresh,
    // which always delivers one.
    let mut cropped: Option<i64> = None;
    while !feed.line.stopping() {
        let _ = arrivals.recv_timeout(Duration::from_millis(12));
        if closed.load(Relaxed) {
            let message = "The shared window or display was closed.".into();
            feed.line.fail(Failure { reason: Reason::Lost, message });
            break;
        }
        let wanted = pointer_allowed(feed);
        if cursor != wanted {
            // A static surface may never repaint after an in-place cursor toggle.
            // Request a fresh first frame with the new policy before accepting pictures.
            let next = begin(size, wanted)?;
            let _ = session.Close();
            let _ = pool.Close();
            (pool, session) = next;
            cursor = wanted;
            continue;
        }
        if cropped.is_some_and(|since| now() - since > crate::recording::clock::SECOND * 15 / 100) {
            let next = begin(size, cursor)?;
            let _ = session.Close();
            let _ = pool.Close();
            (pool, session) = next;
            cropped = None;
            continue;
        }
        let mut newest = None;
        while let Ok(frame) = pool.TryGetNextFrame() {
            newest = Some(frame);
        }
        let Some(frame) = newest else { continue };
        let content = frame.ContentSize()?;
        // A screen can refresh far faster than the recording needs. The last change
        // always arrives, because skipped frames are followed by another within `due`.
        let wait = due - now();
        if wait > 0 {
            std::thread::sleep(Duration::from_nanos(wait as u64 * 100));
        }
        due = now() + crate::recording::clock::SECOND / i64::from(fps) * 3 / 4;
        if cursor && !pointer_allowed(feed) { let _ = frame.Close(); continue; }
        // Reading back from the GPU and turning BGRA into NV12 is the capture's own cost.
        result = timed(Stage::Capture, || copy(&device, &context, &frame, content, &mut staging, feed, &painters));
        let _ = frame.Close();
        if result.is_err() {
            break;
        }
        if content != size && content.Width > 1 && content.Height > 1 {
            let grew = content.Width > size.Width || content.Height > size.Height;
            size = content;
            pool.Recreate(&shared, FORMAT, 2, size)?;
            cropped = grew.then(now);
        } else {
            cropped = None;
        }
    }
    let _ = session.Close();
    let _ = pool.Close();
    result
}

unsafe fn copy(
    device: &ID3D11Device,
    context: &ID3D11DeviceContext,
    frame: &Direct3D11CaptureFrame,
    content: SizeInt32,
    staging: &mut Option<(ID3D11Texture2D, u32, u32)>,
    feed: &VideoFeed,
    painters: &Painters,
) -> Result<()> {
    let texture: ID3D11Texture2D = frame.Surface()?.cast::<IDirect3DDxgiInterfaceAccess>()?.GetInterface()?;
    let mut layout = D3D11_TEXTURE2D_DESC::default();
    texture.GetDesc(&mut layout);
    if staging.as_ref().is_none_or(|(_, w, h)| (*w, *h) != (layout.Width, layout.Height)) {
        let wanted = D3D11_TEXTURE2D_DESC {
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
            ..layout
        };
        let mut made = None;
        device.CreateTexture2D(&wanted, None, Some(&mut made))?;
        *staging = made.map(|texture| (texture, layout.Width, layout.Height));
    }
    let (target, ..) = staging.as_ref().ok_or_else(Error::empty)?;
    context.CopyResource(target, &texture);
    let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
    context.Map(target, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
    let width = (content.Width.max(0) as u32).min(layout.Width) as usize & !1;
    let height = (content.Height.max(0) as u32).min(layout.Height) as usize & !1;
    if width >= 2 && height >= 2 {
        let stride = mapped.RowPitch as usize;
        let pixels = std::slice::from_raw_parts(mapped.pData.cast::<u8>(), stride * height);
        let mut data = feed.buffer();
        from_bgra(pixels, stride, width, height, &mut data, painters);
        let time = frame.SystemRelativeTime().map_or_else(|_| now(), |time| time.Duration.min(now()));
        *lock(&feed.mode) = format!("{width} × {height}");
        feed.push(Frame { width, height, data, time, bt709: true, full_range: false });
    }
    context.Unmap(target, 0);
    Ok(())
}

#[path = "screen_windows.rs"]
mod chosen;
pub(in crate::recording) use chosen::{follow, minimized, shareable, window};

#[cfg(test)]
#[path = "screen_tests.rs"]
mod tests;

/// A picture of one of our own windows, given its handle.
pub(in crate::recording) fn own_window(handle: isize) -> Option<Vec<u8>> {
    chosen::own_window(HWND(handle as _))
}

pub(in crate::recording) type Target = GraphicsCaptureItem;
pub(in crate::recording) async fn select(app:tauri::AppHandle,window:&tauri::WebviewWindow,_many:bool)->std::result::Result<Vec<(Target,String)>,String>{
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    app.run_on_main_thread(move || {
        let _ = sender.send(pick(windows::Win32::Foundation::HWND(owner as _)));
    })
    .map_err(|error| error.to_string())?;
    let picking = receiver.await.map_err(|error| error.to_string())?.map_err(|_| "Windows could not open its screen picker.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let item=picking.get().ok()?;
        let name=item.DisplayName().map(|name|name.to_string()).unwrap_or_default();
        Some((item,name))
    }).await.map(|chosen|chosen.into_iter().collect()).map_err(|e|e.to_string())
}
