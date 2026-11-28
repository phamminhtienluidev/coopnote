pub mod commands;
pub mod state;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            use tauri::Manager;

            // Cấu hình app-wide nằm ở app data dir, không phụ thuộc vault.
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("app.coopnote.desktop"));
            app.manage(AppState::new(data_dir.clone()));

            // Mobile: vault cố định trong app data (OS không cho chọn thư mục tuỳ ý).
            #[cfg(mobile)]
            {
                let state = app.state::<AppState>();
                if let Err(err) = commands::vault_open_default(app.handle().clone(), state) {
                    eprintln!("mở vault mobile thất bại: {err}");
                }
            }

            // Chế độ dev/automation: mở sẵn vault, khỏi phải bấm chọn thư mục.
            if let Ok(path) = std::env::var("COOPNOTE_DEV_VAULT") {
                if !path.trim().is_empty() {
                    let state = app.state::<AppState>();
                    if let Err(err) =
                        commands::vault_open(app.handle().clone(), state, path.clone())
                    {
                        eprintln!("COOPNOTE_DEV_VAULT={path} mở thất bại: {err}");
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_open,
            commands::vault_open_default,
            commands::vault_import_files,
            commands::vault_export_bundle,
            commands::vault_export_zip,
            commands::vault_info,
            commands::vault_tree,
            commands::index_status,
            commands::index_sync,
            commands::index_rebuild,
            commands::note_read,
            commands::note_create,
            commands::note_rename,
            commands::note_delete,
            commands::note_duplicate,
            commands::trash_list,
            commands::trash_restore,
            commands::trash_purge,
            commands::trash_empty,
            commands::tag_index,
            commands::notes_by_tag,
            commands::note_save,
            commands::note_set_prop,
            commands::note_remove_prop,
            commands::asset_save,
            commands::asset_find,
            commands::table_page,
            commands::search,
            commands::backlinks,
            commands::note_links,
            commands::sync_status,
            commands::sync_bind,
            commands::sync_personal_setup,
            commands::sync_bind_personal,
            commands::sync_pull,
            commands::sync_check,
            commands::sync_push,
            commands::sync_conflicts,
            commands::sync_resolve,
            commands::sync_finish_merge,
            commands::sync_abort,
            commands::sync_events_start,
            commands::auth_state,
            commands::settings_get,
            commands::settings_set_api_url,
            commands::auth_check_backend,
            commands::auth_register,
            commands::auth_login,
            commands::auth_verify,
            commands::auth_logout,
            commands::auth_forgot,
            commands::auth_reset,
            commands::auth_me,
            commands::auth_devices,
            commands::team_list,
            commands::team_create,
            commands::team_get,
            commands::team_invite,
            commands::team_member_remove,
            commands::team_member_role,
            commands::team_transfer_owner,
            commands::team_repo_setup,
            commands::team_repo_set,
            commands::team_invites,
            commands::invite_cancel,
            commands::me_invites,
            commands::invite_accept,
            commands::invite_decline,
            commands::user_lookup,
            commands::markdown_lossless,
            commands::markdown_canonical,
            commands::git_status,
            commands::git_init,
            commands::git_commit,
            commands::git_log,
            commands::git_file_history,
            commands::git_file_at,
            commands::git_restore,
            commands::git_integrity,
        ])
        .run(tauri::generate_context!())
        .expect("không khởi động được coopnote");
}
