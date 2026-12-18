mod agents;
mod bookends;
mod caption_overlay;
mod caption_render;
mod captions;
mod export_batch;
mod import_link;
mod kaino;
mod library;
mod meta;
mod models;
mod music_library;
mod progressive_video;
mod projects;
mod range_fetch;
#[cfg(windows)]
mod recording;
mod speaker;
mod streams;
mod tiktok;
mod titles;
mod transcripts;
mod video;
mod youtube;

/// Opens a web address in the person's browser. Only secure web addresses are
/// opened, so nothing in the window can launch a local file or another program.
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = url::Url::parse(&url).map_err(|_| "That isn’t a web address.".to_string())?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err("Only secure web addresses can be opened.".into());
    }
    app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|_| "Could not open your browser.".to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(video::PreviewFiles::default())
        .manage(video::Exports::default())
        .manage(captions::CaptionEngine::default())
        .manage(titles::TitleEngine::default())
        .manage(speaker::SpeakerSearch::default())
        .manage(agents::AgentEngine::default())
        .manage(caption_overlay::CaptionOverlays::default())
        .manage(kaino::DownloadCancels::default())
        .manage(import_link::LinkImports::default())
        .manage(streams::Streams::default())
        .manage(meta::MetaState::default())
        .manage(tiktok::TikTokState::default())
        .manage(youtube::YouTubeState::default())
        .setup(|_app| {
            #[cfg(windows)]
            recording::commands::install(_app.handle());
            Ok(())
        })
        .on_window_event(|_window, _event| {
            #[cfg(windows)]
            recording::commands::guard(_window, _event);
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(windows)]
            recording::studio_media::studio_tracks,
            #[cfg(windows)]
            recording::studio_media::studio_compare,
            #[cfg(windows)]
            recording::studio_media::studio_render,
            #[cfg(windows)]
            recording::devices::recording_inputs,
            #[cfg(windows)]
            recording::commands::recording_snapshot,
            #[cfg(windows)]
            recording::commands::recording_pair_phone,
            #[cfg(windows)]
            recording::commands::recording_phone_code,
            #[cfg(windows)]
            recording::commands::recording_cancel_pairing,
            #[cfg(windows)]
            recording::commands::recording_add,
            #[cfg(windows)]
            recording::commands::recording_pick_screen,
            #[cfg(windows)]
            recording::commands::recording_remove,
            #[cfg(windows)]
            recording::commands::recording_reconnect,
            #[cfg(windows)]
            recording::commands::recording_rename,
            #[cfg(windows)]
            recording::commands::recording_scene,
            #[cfg(windows)]
            recording::commands::recording_look,
            #[cfg(windows)]
            recording::commands::recording_mix,
            #[cfg(windows)]
            recording::commands::recording_master,
            recording::commands::recording_monitor_level,
            #[cfg(windows)]
            recording::commands::recording_clean,
            recording::commands::recording_cancel,
            #[cfg(windows)]
            recording::commands::recording_shield,
            #[cfg(windows)]
            recording::commands::recording_focus,
            #[cfg(windows)]
            recording::commands::recording_balance,
            #[cfg(windows)]
            recording::commands::recording_mark,
            #[cfg(windows)]
            recording::commands::recording_control,
            #[cfg(windows)]
            recording::commands::recording_cursor,
            #[cfg(windows)]
            recording::commands::recording_monitor,
            recording::commands::recording_hear,
            #[cfg(windows)]
            recording::commands::recording_output,
            #[cfg(windows)]
            recording::commands::recording_show,
            #[cfg(windows)]
            recording::commands::recording_start,
            #[cfg(windows)]
            recording::commands::recording_pause,
            #[cfg(windows)]
            recording::commands::recording_stop,
            #[cfg(windows)]
            recording::commands::recording_dismiss,
            #[cfg(windows)]
            recording::commands::recording_recover,
            #[cfg(windows)]
            recording::commands::recording_discard,
            #[cfg(windows)]
            recording::commands::recording_reveal,
            #[cfg(windows)]
            recording::commands::recording_privacy,
            #[cfg(windows)]
            recording::commands::recording_preview,
            #[cfg(windows)]
            recording::commands::recording_preview_shown,
            captions::caption_model,
            captions::generate_captions,
            captions::folder_transcript,
            captions::cancel_captions,
            captions::set_speech_gpu,
            transcripts::transcript_cache_bytes,
            transcripts::clear_transcript_cache,
            titles::generate_title,
            titles::select_moment,
            titles::prepare_language_model,
            agents::detect_agents,
            agents::agent_signin_state,
            agents::agent_login,
            agents::test_agent,
            agents::run_agent_search,
            agents::cancel_agent_job,
            agents::open_agent_link,
            agents::opencode_models,
            models::local_models,
            models::manage_local_model,
            models::cancel_model_download,
            caption_overlay::prepare_caption_overlay,
            caption_overlay::discard_caption_overlays,
            speaker::find_speaker,
            speaker::cancel_speaker_search,
            video::open_video,
            video::advance_linked_video,
            video::completed_linked_video,
            video::save_linked_video,
            import_link::download_link_video,
            import_link::cancel_link_video,
            import_link::prune_link_videos,
            projects::project_save,
            projects::project_load,
            projects::project_delete,
            library::library_scan,
            library::library_save,
            library::library_load,
            library::library_delete,
            video::audio_peaks,
            video::allow_asset,
            video::probe_media,
            video::release_asset,
            video::open_music,
            video::import_music,
            video::local_imported_tracks,
            video::remove_imported_music,
            bookends::inspect_bookend,
            bookends::bookend_thumbnail,
            kaino::search_kaino,
            kaino::local_kaino_tracks,
            kaino::preview_kaino,
            kaino::download_kaino,
            kaino::cancel_kaino,
            kaino::remove_kaino,
            video::thumbnails,
            video::clip_thumbnails,
            video::prepare_preview,
            video::warm_encoders,
            video::export_clips,
            video::cancel_export,
            video::open_export_folder,
            youtube::youtube_status,
            youtube::youtube_connect,
            youtube::youtube_cancel_connect,
            youtube::youtube_disconnect,
            youtube::youtube_upload,
            youtube::youtube_cancel_upload,
            youtube::youtube_stage_folder,
            youtube::youtube_discard_staged,
            youtube::youtube_files_exist,
            open_external,
            tiktok::tiktok_status,
            tiktok::tiktok_connect,
            tiktok::tiktok_cancel_connect,
            tiktok::tiktok_disconnect,
            tiktok::tiktok_upload,
            tiktok::tiktok_check_video,
            tiktok::tiktok_cancel_upload,
            meta::meta_status,
            meta::meta_connect,
            meta::meta_cancel_connect,
            meta::meta_disconnect,
            meta::meta_upload,
            meta::meta_cancel_upload
        ])
        .run(tauri::generate_context!())
        .expect("could not start MiniVidCut");
}
