//! One picture of the MiniVidCut window, for an assistant that was asked about it. The person has
//! to allow it in Settings first; the page asks only then.

use base64::Engine;

/// The window as a JPEG in base64. Nothing is written to disk.
#[tauri::command]
pub async fn look_at_window(window: tauri::WebviewWindow) -> Result<String, String> {
    let picture = tauri::async_runtime::spawn_blocking(move || super::platform::own_window(&window)).await.map_err(|error| error.to_string())??;
    Ok(base64::engine::general_purpose::STANDARD.encode(picture))
}
