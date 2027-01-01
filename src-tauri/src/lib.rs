mod agent_session;
mod agent_tools;
mod agent_work;
mod agents;
mod bookends;
mod caption_overlay;
mod caption_render;
mod captions;
mod closing;
mod clip_color;
mod dictation;
mod edit_assets;
mod edit_master;
mod edit_mix;
mod edit_outline;
mod edit_tempo;
mod edit_render;
mod edit_style_files;
mod export_batch;
mod feedback;
mod freesound;
mod import_link;
mod kaino;
mod library;
mod meta;
mod models;
mod music_library;
mod picture_search;
mod problem_log;
mod progressive_video;
mod projects;
mod range_fetch;
mod recording;
mod singing;
mod speaker;
mod streams;
mod tiktok;
mod titles;
mod transcripts;
mod video;
mod voiceover;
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

/// Two copies of the app would save over each other's work, so a second one shows the first instead.
fn show_running(app: &tauri::AppHandle, _args: Vec<String>, _folder: String) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn run() {
    let mut app = tauri::Builder::default();
    // This has to come first. A development build runs beside the installed app.
    if !cfg!(debug_assertions) {
        app = app.plugin(tauri_plugin_single_instance::init(show_running));
    }
    app
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(video::PreviewFiles::default())
        .manage(edit_render::EditRender::default())
        .manage(edit_master::Masters::default())
        .manage(video::Exports::default())
        .manage(captions::CaptionEngine::default())
        .manage(dictation::Dictation::default())
        .manage(voiceover::Voiceover::default())
        .manage(titles::TitleEngine::default())
        .manage(speaker::SpeakerSearch::default())
        .manage(agents::AgentEngine::default())
        .manage(agent_session::EditSession::default())
        .manage(caption_overlay::CaptionOverlays::default())
        .manage(kaino::DownloadCancels::default())
        .manage(import_link::LinkImports::default())
        .manage(streams::Streams::default())
        .manage(meta::MetaState::default())
        .manage(tiktok::TikTokState::default())
        .manage(youtube::YouTubeState::default())
        .manage(projects::Saving::default())
        .setup(|_app| {
            problem_log::install(_app.handle());
            recording::commands::install(_app.handle());
            youtube::attach_live(_app.handle());
            #[cfg(target_os = "macos")]
            closing::guard_quit(_app.handle());
            Ok(())
        })
        .on_window_event(|_window, _event| {
            recording::commands::guard(_window, _event);
            closing::guard(_window, _event);
        })
        .invoke_handler(tauri::generate_handler![
            edit_style_files::styles_list,
            edit_style_files::style_save,
            edit_style_files::style_delete,
            edit_style_files::style_add_file,
            edit_style_files::edit_add_font,
            edit_style_files::style_export,
            edit_style_files::style_import,
            closing::app_busy,
            closing::app_leaving,
            closing::app_leave,
            problem_log::problem_note,
            problem_log::problem_log,
            recording::studio_media::studio_tracks,
            recording::studio_media::studio_compare,
            recording::studio_media::studio_render,
            recording::devices::recording_capabilities,
            recording::devices::recording_inputs,
            recording::commands::recording_check,
            recording::commands::recording_snapshot,
            recording::commands::recording_pair_phone,
            recording::commands::recording_phone_code,
            recording::commands::recording_cancel_pairing,
            recording::commands::recording_add,
            recording::commands::recording_pick_screen,
            recording::commands::recording_windows,
            recording::commands::recording_add_windows,
            recording::commands::recording_remove,
            recording::commands::recording_reconnect,
            recording::commands::recording_rename,
            recording::commands::recording_scene,
            recording::commands::recording_look,
            recording::commands::recording_turn,
            recording::commands::recording_cutout,
            edit_outline::outline_of,
            edit_outline::outline_make,
            edit_outline::outline_cancel,
            edit_outline::outline_part,
            picture_search::commands::search_models,
            picture_search::commands::search_model_install,
            picture_search::commands::search_model_cancel,
            picture_search::commands::search_model_choose,
            picture_search::commands::search_model_remove,
            picture_search::commands::picture_prepare,
            picture_search::commands::picture_prepare_cancel,
            picture_search::commands::picture_ready,
            picture_search::commands::picture_find,
            picture_search::commands::picture_match,
            picture_search::commands::picture_index_bytes,
            picture_search::commands::picture_index_clear,
            recording::cutout::commands::cutout_models,
            recording::cutout::commands::cutout_install,
            recording::cutout::commands::cutout_choose,
            recording::cutout::commands::cutout_remove,
            recording::cutout::commands::cutout_cancel,
            recording::cutout::commands::cutout_benchmark,
            recording::cutout::commands::cutout_backdrops,
            recording::cutout::commands::cutout_backdrop_add,
            recording::cutout::commands::cutout_backdrop_remove,
            recording::commands::recording_mix,
            recording::commands::recording_master,
            recording::commands::recording_monitor_level,
            recording::commands::recording_monitor_delay,
            recording::commands::recording_clean,
            recording::commands::recording_boost,
            recording::commands::recording_level,
            recording::commands::recording_cancel,
            recording::commands::recording_shield,
            recording::commands::recording_focus,
            recording::commands::recording_balance,
            recording::commands::recording_mark,
            recording::commands::recording_control,
            recording::commands::recording_cursor,
            recording::commands::recording_monitor,
            recording::commands::recording_hear,
            recording::commands::recording_output,
            recording::commands::recording_show,
            recording::commands::recording_start,
            recording::commands::recording_pause,
            recording::commands::recording_stop,
            recording::commands::recording_cancel_take,
            recording::commands::recording_dismiss,
            recording::commands::recording_recover,
            recording::commands::recording_discard,
            recording::commands::recording_reveal,
            recording::commands::recording_privacy,
            recording::commands::recording_preview,
            recording::commands::recording_preview_shown,
            recording::commands::recording_live_add,
            recording::commands::recording_live_add_youtube,
            recording::commands::recording_live_details,
            recording::commands::recording_live_remove,
            recording::commands::recording_live_rename,
            recording::commands::recording_live_toggle,
            recording::commands::recording_live_quality,
            recording::commands::recording_live_start,
            recording::commands::recording_live_end,
            captions::caption_model,
            captions::generate_captions,
            captions::folder_transcript,
            captions::cancel_captions,
            captions::download_speech_model,
            dictation::dictation_start,
            dictation::dictation_finish,
            dictation::dictation_cancel,
            voiceover::voiceover_open,
            voiceover::voiceover_start,
            voiceover::voiceover_finish,
            voiceover::voiceover_cancel,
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
            agents::cancel_edit_agent,
            agents::open_agent_link,
            agents::agent_models,
            agent_session::run_edit_agent,
            agent_session::end_edit_agent,
            agent_tools::answer_edit_tool,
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
            projects::edit_ids,
            edit_assets::edit_samples,
            edit_assets::edit_audition,
            edit_assets::edit_loudness,
            edit_assets::edit_voice,
            edit_assets::edit_subtitles,
            edit_assets::edit_read_cube,
            edit_assets::edit_read_subtitles,
            edit_assets::edit_missing_media,
            edit_assets::save_thumbnail,
            edit_assets::brand_files,
            captions::listen_again,
            edit_mix::edit_mix_report,
            edit_master::edit_master_gain,
            edit_master::edit_master_make,
            edit_master::edit_master_stop,
            edit_master::edit_master_report,
            edit_master::edit_master_hear,
            recording::look::look_at_window,
            edit_render::copy_edit_cuts,
            edit_render::edit_export_start,
            edit_render::edit_export_frame,
            edit_render::edit_export_end,
            projects::project_save,
            projects::project_load,
            projects::project_delete,
            projects::project_versions,
            projects::project_restore,
            library::library_scan,
            library::library_save,
            library::library_load,
            library::library_delete,
            video::audio_peaks,
            video::sound_steps,
            singing::sound_notes,
            video::allow_asset,
            video::probe_media,
            video::release_asset,
            video::open_music,
            video::import_music,
            video::local_imported_tracks,
            video::remove_imported_music,
            bookends::inspect_bookend,
            bookends::bookend_thumbnail,
            freesound::freesound_has_key,
            freesound::freesound_save_key,
            freesound::freesound_remove_key,
            freesound::freesound_search,
            freesound::freesound_fetch,
            freesound::write_credits,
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
            video::clip_to_edit,
            video::cancel_export,
            video::open_export_folder,
            youtube::youtube_status,
            youtube::youtube_connect,
            youtube::youtube_cancel_connect,
            youtube::youtube_disconnect,
            youtube::youtube_upload,
            youtube::youtube_scheduled,
            youtube::youtube_uploads,
            youtube::youtube_cancel_upload,
            youtube::youtube_stage_folder,
            youtube::youtube_discard_staged,
            youtube::youtube_files_exist,
            youtube::thumbnail::youtube_keep_thumbnail,
            youtube::thumbnail::youtube_set_thumbnail,
            edit_assets::show_exported_video,
            open_external,
            feedback::send_feedback,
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
