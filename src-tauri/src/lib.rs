use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

mod ai;
mod cbg;
#[cfg(desktop)]
mod cixin_capture;
#[cfg(desktop)]
mod cixin_watcher;
mod data_path;
#[cfg(desktop)]
mod desktop;
mod hardware;
mod model_manager;
mod notes;
mod ocr;
mod updater;
mod vault;
mod vision;
mod zhuagui;

const DATA_FILE: &str = "data.json";
const REPORT_DIR: &str = if cfg!(all(desktop, debug_assertions, feature = "mcp")) {
    "梦幻记账-MCP"
} else {
    "梦幻记账"
};

pub(crate) fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().data_dir().map_err(|e| e.to_string())?;
    #[cfg(all(desktop, debug_assertions, feature = "mcp"))]
    let base = base.join(&app.config().identifier);
    data_path::resolve_data_dir(&base).map_err(|e| format!("访问数据目录失败: {e}"))
}

/// 读取数据文件，不存在时返回 None
#[tauri::command]
fn load_data(app: AppHandle) -> Result<Option<String>, String> {
    let path = data_dir(&app)?.join(DATA_FILE);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("读取数据失败: {e}"))
}

/// 原子写入：先写临时文件再 rename，避免写一半崩溃导致数据损坏
#[tauri::command]
fn save_data(app: AppHandle, content: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&content)
        .map_err(|e| format!("数据不是合法 JSON: {e}"))?;
    let dir = data_dir(&app)?;
    let path = dir.join(DATA_FILE);
    let tmp = dir.join(format!("{DATA_FILE}.tmp"));
    fs::write(&tmp, content.as_bytes()).map_err(|e| format!("写入数据失败: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("保存数据失败: {e}"))?;
    Ok(())
}

/// 把当前数据及抓鬼日志/阶段数据复制一份到 backups/ 目录，返回备份文件路径
#[tauri::command]
fn backup_data(app: AppHandle, stamp: String) -> Result<String, String> {
    if stamp.is_empty() || !stamp.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("非法的备份标识".into());
    }
    let dir = data_dir(&app)?;
    let src = dir.join(DATA_FILE);
    let backup_dir = dir.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|e| e.to_string())?;
    let zhuagui_dst = backup_dir.join(format!("zhuagui-{stamp}"));
    let zg_copied = zhuagui::copy_zhuagui_backup(&dir, &zhuagui_dst)?;
    if !src.exists() && zg_copied == 0 {
        return Err("还没有数据可以备份".into());
    }
    if src.exists() {
        let target = backup_dir.join(format!("data-{stamp}.json"));
        fs::copy(&src, &target).map_err(|e| format!("备份失败: {e}"))?;
        return Ok(target.display().to_string());
    }
    Ok(zhuagui_dst.display().to_string())
}

#[tauri::command]
fn get_data_dir(app: AppHandle) -> Result<String, String> {
    Ok(data_dir(&app)?.display().to_string())
}

/// 用系统默认程序打开目录或网址（目录用文件管理器，网址用默认浏览器）
pub(crate) fn open_with_system(target: &OsStr) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let program = "xdg-open";
    std::process::Command::new(program).arg(target).spawn()?;
    Ok(())
}

/// 在系统文件管理器中打开目录
fn open_in_file_manager(dir: &Path) -> Result<(), String> {
    open_with_system(dir.as_os_str()).map_err(|e| format!("打开目录失败: {e}"))
}

#[tauri::command]
fn open_data_dir(app: AppHandle) -> Result<(), String> {
    open_in_file_manager(&data_dir(&app)?)
}

/// 战报图片保存目录：系统「图片」文件夹下的 梦幻记账/
fn report_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let pictures = app
        .path()
        .picture_dir()
        .map_err(|e| format!("找不到图片文件夹: {e}"))?;
    Ok(pictures.join(REPORT_DIR))
}

fn valid_report_name(name: &str) -> bool {
    name.len() <= 64
        && name.ends_with(".png")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !name.contains("..")
}

/// 保存战报 PNG。请求体是原始图片字节，文件名放在 x-file-name 请求头中。
#[tauri::command]
fn save_report_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("图片数据格式不正确".into());
    };
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("图片数据不是 PNG".into());
    }
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .filter(|n| valid_report_name(n))
        .ok_or("非法的文件名")?;
    let dir = report_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败: {e}"))?;
    let path = dir.join(name);
    fs::write(&path, bytes).map_err(|e| format!("保存图片失败: {e}"))?;
    Ok(path.display().to_string())
}

#[tauri::command]
fn open_report_dir(app: AppHandle) -> Result<(), String> {
    let dir = report_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败: {e}"))?;
    open_in_file_manager(&dir)
}

fn valid_aux_name(name: &str) -> bool {
    if name == "auth_session.json" {
        return true;
    }
    if let Some(rest) = name.strip_prefix("cloud_state_") {
        if let Some(digits) = rest.strip_suffix(".json") {
            return !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit());
        }
    }
    false
}

/// 读取登录凭证或云端同步缓存文件（与 data.json 分开存放，不进入备份）
#[tauri::command]
fn load_aux_file(app: AppHandle, name: String) -> Result<Option<String>, String> {
    if !valid_aux_name(&name) {
        return Err("非法的辅助文件名".into());
    }
    let path = data_dir(&app)?.join(name);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("读取文件失败: {e}"))
}

/// 原子写入辅助文件（临时文件 + rename）
#[tauri::command]
fn save_aux_file(app: AppHandle, name: String, content: String) -> Result<(), String> {
    if !valid_aux_name(&name) {
        return Err("非法的辅助文件名".into());
    }
    serde_json::from_str::<serde_json::Value>(&content)
        .map_err(|e| format!("数据不是合法 JSON: {e}"))?;
    let dir = data_dir(&app)?;
    let path = dir.join(&name);
    let tmp = dir.join(format!("{name}.tmp"));
    fs::write(&tmp, content.as_bytes()).map_err(|e| format!("写入文件失败: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("保存文件失败: {e}"))?;
    Ok(())
}

/// 删除辅助文件
#[tauri::command]
fn delete_aux_file(app: AppHandle, name: String) -> Result<(), String> {
    if !valid_aux_name(&name) {
        return Err("非法的辅助文件名".into());
    }
    let path = data_dir(&app)?.join(name);
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("删除文件失败: {e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(all(desktop, debug_assertions, feature = "mcp"))]
    assert_eq!(
        context.config().identifier,
        "com.iyucode.mhxy-ledger-mcp",
        "MCP 调试必须使用独立配置，请通过 pnpm dev:mcp 启动"
    );
    let builder = tauri::Builder::default()
        .manage(ai::AiState::default())
        .manage(model_manager::ModelManagerState::default());

    #[cfg(desktop)]
    let builder = builder
        .manage(cixin_watcher::WatcherState::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            desktop::show_main_window(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .setup(|app| {
            desktop::setup(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if desktop::on_close_requested(window) {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_data,
            save_data,
            backup_data,
            get_data_dir,
            open_data_dir,
            save_report_image,
            open_report_dir,
            load_aux_file,
            save_aux_file,
            delete_aux_file,
            cbg::cbg_servers,
            cbg::cbg_status,
            cbg::cbg_open_login,
            cbg::cbg_capture,
            cbg::cbg_logout,
            cbg::cbg_gold_price,
            ai::ai_get_config,
            ai::ai_save_config,
            ai::ai_test_connection,
            ai::ai_list_models,
            ai::ai_list_sessions,
            ai::ai_get_session,
            ai::ai_create_session,
            ai::ai_rename_session,
            ai::ai_delete_session,
            ai::ai_compact_session,
            ai::ai_chat_send,
            ai::ai_chat_cancel,
            ai::ai_regenerate,
            ai::ai_tool_confirm,
            ai::ai_running_sessions,
            notes::notes_list,
            notes::notes_get,
            notes::notes_create,
            notes::notes_update,
            notes::notes_delete,
            notes::notes_replace_all,
            vault::vault_status,
            vault::vault_save_config,
            vault::vault_unlock,
            vault::vault_lock,
            vault::vault_clear_cached_dek,
            vault::vault_bw_logout,
            vault::vault_decrypt_note,
            vault::vault_encrypt_note,
            vault::vault_migrate_server,
            desktop::tray_update,
            desktop::main_show,
            desktop::main_toggle,
            desktop::cixin_overlay_show,
            desktop::cixin_overlay_hide,
            desktop::zhuagui_overlay_show,
            desktop::zhuagui_overlay_hide,
            desktop::zhuagui_overlay_resize,
            ocr::zhuagui_ocr,
            vision::zhuagui_embed,
            vision::zhuagui_unload_models,
            vision::zhuagui_runtime_status,
            vision::zhuagui_benchmark_vision,
            hardware::detect_system_hardware,
            model_manager::model_list_installed,
            model_manager::model_download,
            model_manager::model_cancel_download,
            model_manager::model_remove,
            model_manager::model_open_dir,
            zhuagui::zhuagui_load_log,
            zhuagui::zhuagui_save_log,
            zhuagui::zhuagui_load_ocr_profile,
            zhuagui::zhuagui_save_ocr_profile,
            zhuagui::zhuagui_load_templates,
            zhuagui::zhuagui_save_templates,
            zhuagui::zhuagui_load_combat_profiles,
            zhuagui::zhuagui_save_combat_profiles,
            zhuagui::zhuagui_save_combat_session,
            zhuagui::zhuagui_list_combat_sessions,
            zhuagui::zhuagui_load_combat_session,
            zhuagui::zhuagui_delete_combat_session,
            zhuagui::zhuagui_open_combat_sessions_dir,
            zhuagui::zhuagui_append_combat_round,
            zhuagui::zhuagui_load_combat_rounds,
            zhuagui::zhuagui_append_event,
            zhuagui::zhuagui_save_sample,
            zhuagui::zhuagui_samples_stats,
            zhuagui::zhuagui_clear_samples,
            zhuagui::zhuagui_open_samples_dir,
            zhuagui::zhuagui_ai_calibrate,
            cixin_watcher::cixin_pick_dir,
            cixin_watcher::cixin_resolve_dirs,
            cixin_watcher::cixin_watch_start,
            cixin_watcher::cixin_watch_stop,
            cixin_watcher::cixin_watch_status,
            cixin_watcher::cixin_read_latest,
            cixin_watcher::cixin_ocr_hud,
            cixin_capture::cixin_list_capture_sources,
            cixin_capture::cixin_capture_frame,
            updater::get_app_version,
            updater::open_release_page
        ]);

    #[cfg(not(desktop))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        load_data,
        save_data,
        backup_data,
        get_data_dir,
        open_data_dir,
        save_report_image,
        open_report_dir,
        load_aux_file,
        save_aux_file,
        delete_aux_file,
        cbg::cbg_servers,
        cbg::cbg_status,
        cbg::cbg_open_login,
        cbg::cbg_capture,
        cbg::cbg_logout,
        cbg::cbg_gold_price,
        ai::ai_get_config,
        ai::ai_save_config,
        ai::ai_test_connection,
        ai::ai_list_models,
        ai::ai_list_sessions,
        ai::ai_get_session,
        ai::ai_create_session,
        ai::ai_rename_session,
        ai::ai_delete_session,
        ai::ai_compact_session,
        ai::ai_chat_send,
        ai::ai_chat_cancel,
        ai::ai_regenerate,
        ai::ai_tool_confirm,
        ai::ai_running_sessions,
        notes::notes_list,
        notes::notes_get,
        notes::notes_create,
        notes::notes_update,
        notes::notes_delete,
        notes::notes_replace_all,
        vault::vault_status,
        vault::vault_save_config,
        vault::vault_unlock,
        vault::vault_lock,
        vault::vault_clear_cached_dek,
        vault::vault_bw_logout,
        vault::vault_decrypt_note,
        vault::vault_encrypt_note,
        vault::vault_migrate_server,
        updater::get_app_version,
        updater::open_release_page
    ]);

    #[cfg(all(desktop, debug_assertions, feature = "mcp"))]
    let builder = builder.plugin(
        tauri_plugin_mcp_bridge::Builder::new()
            .bind_address("127.0.0.1")
            .build(),
    );

    builder.run(context).expect("启动应用失败");
}
