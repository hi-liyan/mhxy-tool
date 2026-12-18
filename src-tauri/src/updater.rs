//! 应用版本查询与 GitHub Release 页面跳转（更新检查与静默安装由 tauri-plugin-updater 负责）。

use std::ffi::OsStr;
use tauri::AppHandle;

const GITHUB_REPO: &str = "hi-liyan/mhxy-tool";
const LATEST_RELEASE_PAGE: &str = "https://github.com/hi-liyan/mhxy-tool/releases/latest";

#[tauri::command]
pub fn get_app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub fn open_release_page(url: Option<String>) -> Result<(), String> {
    let target = url.unwrap_or_else(|| LATEST_RELEASE_PAGE.to_string());
    let prefix = format!("https://github.com/{GITHUB_REPO}");
    if !target.starts_with(&prefix) {
        return Err("只允许打开本项目的 GitHub Release 页面".into());
    }
    crate::open_with_system(OsStr::new(&target)).map_err(|e| format!("打开浏览器失败: {e}"))
}
