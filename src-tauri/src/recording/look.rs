//! One picture of the MiniVidCut window, for an assistant that was asked about it. The person has
//! to allow it in Settings first; the page asks only then.

/// The window as a JPEG in base64. Nothing is written to disk.
#[tauri::command]
pub async fn look_at_window(window: tauri::WebviewWindow) -> Result<String, String> {
    #[cfg(windows)]
    {
        use base64::Engine;
        let handle = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
        let picture = tauri::async_runtime::spawn_blocking(move || super::platform::own_window(handle)).await.map_err(|error| error.to_string())?;
        picture.map(|jpeg| base64::engine::general_purpose::STANDARD.encode(jpeg)).ok_or_else(|| "The window could not be drawn. It may be minimized.".into())
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Err("Pictures of the window are only possible on Windows.".into())
    }
}
