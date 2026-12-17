//! 应用内更新：查询 GitHub Releases、流式下载安装包、校验 SHA-256 并启动安装。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
#[cfg(desktop)]
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

const GITHUB_REPO: &str = "hi-liyan/mhxy-tool";
const LATEST_RELEASE_API: &str = "https://api.github.com/repos/hi-liyan/mhxy-tool/releases/latest";
const LATEST_RELEASE_PAGE: &str = "https://github.com/hi-liyan/mhxy-tool/releases/latest";
const CHECKSUM_ASSET_NAME: &str = "SHA256SUMS.txt";
pub const UPDATE_PROGRESS_EVENT: &str = "update-progress";

#[derive(Debug, Serialize, Clone)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub published_at: Option<String>,
    pub notes: String,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub download_url: Option<String>,
    pub checksum_url: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct UpdateProgress {
    pub stage: String,
    pub downloaded: u64,
    pub total: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    size: u64,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    published_at: Option<String>,
    body: Option<String>,
    draft: Option<bool>,
    prerelease: Option<bool>,
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Semver {
    major: u64,
    minor: u64,
    patch: u64,
}

fn parse_semver(raw: &str) -> Option<Semver> {
    let trimmed = raw.trim();
    let without_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let core = without_v.split(['-', '+']).next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(Semver {
        major,
        minor,
        patch,
    })
}

fn clean_version_tag(tag: &str) -> String {
    let trimmed = tag.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
        .to_string()
}

fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

fn select_windows_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    assets
        .iter()
        .find(|a| a.name.to_ascii_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
        })
        .or_else(|| {
            assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
        })
}

fn parse_sha256_for_asset(content: &str, asset_name: &str) -> Option<String> {
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(raw_name) = parts.next() else {
            continue;
        };
        let file_name = raw_name.trim_start_matches('*');
        if file_name == asset_name
            && hash.len() == 64
            && hash.chars().all(|c| c.is_ascii_hexdigit())
        {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn is_allowed_github_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host_lower = host.to_ascii_lowercase();
    host_lower == "github.com"
        || host_lower.ends_with(".githubusercontent.com")
        || host_lower == "githubusercontent.com"
}

fn valid_installer_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 128 {
        return false;
    }
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".exe") || lower.ends_with(".msi")
}

fn build_http_client(app: &AppHandle, timeout: Duration) -> Result<reqwest::Client, String> {
    let ua = format!("mhxy-tools/{}", app.package_info().version);
    reqwest::Client::builder()
        .user_agent(ua)
        .timeout(timeout)
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

fn emit_progress(app: &AppHandle, stage: &str, downloaded: u64, total: Option<u64>) {
    let _ = app.emit(
        UPDATE_PROGRESS_EVENT,
        UpdateProgress {
            stage: stage.to_string(),
            downloaded,
            total,
        },
    );
}

#[tauri::command]
pub fn get_app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let client = build_http_client(&app, Duration::from_secs(15))?;
    let resp = client
        .get(LATEST_RELEASE_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("检查更新失败，请检查网络或代理设置: {e}"))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateInfo {
            current_version: current_version.clone(),
            latest_version: current_version,
            has_update: false,
            release_url: LATEST_RELEASE_PAGE.to_string(),
            published_at: None,
            notes: String::new(),
            asset_name: None,
            asset_size: None,
            download_url: None,
            checksum_url: None,
        });
    }

    if !resp.status().is_success() {
        return Err(format!(
            "获取 GitHub Release 信息失败（HTTP {}）",
            resp.status().as_u16()
        ));
    }

    let release: GithubRelease = resp
        .json()
        .await
        .map_err(|e| format!("解析版本信息失败: {e}"))?;

    if release.draft.unwrap_or(false) || release.prerelease.unwrap_or(false) {
        return Ok(UpdateInfo {
            current_version: current_version.clone(),
            latest_version: current_version,
            has_update: false,
            release_url: release.html_url,
            published_at: release.published_at,
            notes: String::new(),
            asset_name: None,
            asset_size: None,
            download_url: None,
            checksum_url: None,
        });
    }

    let latest_version = clean_version_tag(&release.tag_name);
    let has_update = is_newer_version(&current_version, &latest_version);
    let asset = select_windows_asset(&release.assets);
    let checksum_asset = release
        .assets
        .iter()
        .find(|a| a.name == CHECKSUM_ASSET_NAME);

    Ok(UpdateInfo {
        current_version,
        latest_version,
        has_update,
        release_url: release.html_url,
        published_at: release.published_at,
        notes: release.body.unwrap_or_default(),
        asset_name: asset.map(|a| a.name.clone()),
        asset_size: asset.map(|a| a.size),
        download_url: asset.map(|a| a.browser_download_url.clone()),
        checksum_url: checksum_asset.map(|a| a.browser_download_url.clone()),
    })
}

async fn fetch_expected_sha256(
    client: &reqwest::Client,
    checksum_url: &str,
    asset_name: &str,
) -> Result<String, String> {
    if !is_allowed_github_url(checksum_url) {
        return Err("校验文件地址不受信任".into());
    }
    let resp = client
        .get(checksum_url)
        .send()
        .await
        .map_err(|e| format!("下载校验文件失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "下载校验文件失败（HTTP {}）",
            resp.status().as_u16()
        ));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取校验文件失败: {e}"))?;
    parse_sha256_for_asset(&text, asset_name)
        .ok_or_else(|| format!("校验文件中未找到 {asset_name} 的 SHA-256 记录"))
}

fn spawn_installer(path: &Path) -> Result<(), String> {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    #[cfg(target_os = "windows")]
    {
        if lower.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .arg("/i")
                .arg(path)
                .spawn()
                .map_err(|e| format!("启动 MSI 安装程序失败: {e}"))?;
        } else {
            std::process::Command::new(path)
                .spawn()
                .map_err(|e| format!("启动安装程序失败: {e}"))?;
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = lower;
        crate::open_with_system(path.as_os_str()).map_err(|e| format!("打开安装包失败: {e}"))
    }
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
    checksum_url: Option<String>,
) -> Result<(), String> {
    if !is_allowed_github_url(&download_url) {
        return Err("安装包下载地址不受信任".into());
    }
    if !valid_installer_name(&asset_name) {
        return Err("安装包文件名不合法".into());
    }

    let client = build_http_client(&app, Duration::from_secs(300))?;

    let expected_sha256 = match checksum_url.as_deref() {
        Some(url) if !url.trim().is_empty() => {
            Some(fetch_expected_sha256(&client, url, &asset_name).await?)
        }
        _ => None,
    };

    let update_dir: PathBuf = std::env::temp_dir().join("mhxy-ledger-updates");
    fs::create_dir_all(&update_dir).map_err(|e| format!("创建临时更新目录失败: {e}"))?;
    let part_path = update_dir.join(format!("{asset_name}.part"));
    let final_path = update_dir.join(&asset_name);

    let mut resp = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("下载安装包失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载安装包失败（HTTP {}）", resp.status().as_u16()));
    }

    let total = resp.content_length();
    let mut file = File::create(&part_path).map_err(|e| format!("创建临时安装包失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    emit_progress(&app, "downloading", 0, total);

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取下载流失败: {e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入安装包失败: {e}"))?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) {
            emit_progress(&app, "downloading", downloaded, total);
            last_emit = Instant::now();
        }
    }
    file.flush()
        .map_err(|e| format!("刷新安装包文件失败: {e}"))?;
    drop(file);

    emit_progress(&app, "verifying", downloaded, total);

    if let Some(expected) = expected_sha256 {
        let actual = format!("{:x}", hasher.finalize());
        if actual != expected {
            let _ = fs::remove_file(&part_path);
            return Err("安装包 SHA-256 校验未通过，请重试或前往 GitHub 手动下载".into());
        }
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| format!("保存安装包失败: {e}"))?;

    emit_progress(&app, "launching", downloaded, total);

    spawn_installer(&final_path)?;

    #[cfg(desktop)]
    let _ = app.save_window_state(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED);

    // 稍作等待让前端收到 launching 状态，再退出当前进程以便覆盖安装
    tokio::time::sleep(Duration::from_millis(250)).await;
    app.exit(0);
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison() {
        assert!(is_newer_version("0.16.0", "0.16.1"));
        assert!(is_newer_version("0.16.0", "v0.17.0"));
        assert!(is_newer_version("0.16.0", "1.0.0"));
        assert!(!is_newer_version("0.16.0", "0.16.0"));
        assert!(!is_newer_version("0.16.1", "0.16.0"));
        assert!(!is_newer_version("1.0.0", "0.99.99"));
        assert!(!is_newer_version("0.16.0", "invalid"));
    }

    #[test]
    fn parse_sha256_matches_exact_asset() {
        let content = "\
a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2  mhxy-ledger_0.16.1_windows_x86_64-setup.exe
0000000000000000000000000000000000000000000000000000000000000000  mhxy-ledger_0.16.1_windows_x86_64.msi
";
        assert_eq!(
            parse_sha256_for_asset(content, "mhxy-ledger_0.16.1_windows_x86_64-setup.exe"),
            Some("a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2".to_string())
        );
        assert_eq!(parse_sha256_for_asset(content, "other.exe"), None);
    }

    #[test]
    fn asset_selection_prefers_setup_exe() {
        let assets = vec![
            GithubAsset {
                name: "mhxy-ledger_0.16.1_windows_x86_64.msi".into(),
                size: 100,
                browser_download_url:
                    "https://github.com/hi-liyan/mhxy-tool/releases/download/v0.16.1/a.msi".into(),
            },
            GithubAsset {
                name: "mhxy-ledger_0.16.1_windows_x86_64-setup.exe".into(),
                size: 200,
                browser_download_url:
                    "https://github.com/hi-liyan/mhxy-tool/releases/download/v0.16.1/a.exe".into(),
            },
        ];
        assert_eq!(
            select_windows_asset(&assets).map(|a| a.name.as_str()),
            Some("mhxy-ledger_0.16.1_windows_x86_64-setup.exe")
        );
    }

    #[test]
    fn url_and_filename_validation() {
        assert!(is_allowed_github_url(
            "https://github.com/hi-liyan/mhxy-tool/releases/download/v0.16.1/a.exe"
        ));
        assert!(is_allowed_github_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        ));
        assert!(!is_allowed_github_url("http://github.com/a.exe"));
        assert!(!is_allowed_github_url("https://evil.example.com/a.exe"));
        assert!(valid_installer_name(
            "mhxy-ledger_0.16.1_windows_x86_64-setup.exe"
        ));
        assert!(!valid_installer_name("../evil.exe"));
        assert!(!valid_installer_name("evil.bat"));
    }
}
