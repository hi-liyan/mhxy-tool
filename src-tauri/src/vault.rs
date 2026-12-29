use crate::data_dir;
use crate::notes::{load_notes, save_notes, Note};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use zeroize::Zeroizing;

pub const ENC_PREFIX: &str = "__MHXY_ENC_V1__:";
pub const MAX_PRIVATE_PLAINTEXT_CHARS: usize = 60_000;

const VAULT_CONFIG_FILE: &str = "vault_config.json";
const BW_ITEM_NAME: &str = "mhxy-tool-private-note-key";
#[cfg(not(all(desktop, debug_assertions, feature = "mcp")))]
const KEYRING_SERVICE: &str = "mhxy-tool-private-note";
#[cfg(all(desktop, debug_assertions, feature = "mcp"))]
const KEYRING_SERVICE: &str = "mhxy-tool-private-note-mcp";
const KEYRING_USER: &str = "vault-dek";

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultLockPolicy {
    OnClose,
    #[serde(rename = "15m")]
    #[default]
    Minutes15,
    #[serde(rename = "1h")]
    Hours1,
    #[serde(rename = "4h")]
    Hours4,
    UntilExit,
}

impl VaultLockPolicy {
    fn duration(self) -> Option<Duration> {
        match self {
            Self::OnClose | Self::UntilExit => None,
            Self::Minutes15 => Some(Duration::from_secs(15 * 60)),
            Self::Hours1 => Some(Duration::from_secs(60 * 60)),
            Self::Hours4 => Some(Duration::from_secs(4 * 60 * 60)),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultConfig {
    #[serde(default)]
    pub server_url: Option<String>,
    #[serde(default)]
    pub bw_path: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub lock_policy: VaultLockPolicy,
    #[serde(default)]
    pub cache_dek_dpapi: bool,
}

impl Default for VaultConfig {
    fn default() -> Self {
        Self {
            server_url: None,
            bw_path: None,
            email: None,
            lock_policy: VaultLockPolicy::Minutes15,
            cache_dek_dpapi: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivateNotePayload {
    pub v: u32,
    pub title: String,
    pub tags: Vec<String>,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BwKeyNoteJson {
    version: u32,
    alg: String,
    dek: String,
    #[serde(rename = "createdAt")]
    created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub unlocked: bool,
    pub has_cached_dek: bool,
    pub bw_available: bool,
    pub bw_resolved_path: Option<String>,
    pub bw_auth_status: String,
    pub bw_server_url: Option<String>,
    pub bw_user_email: Option<String>,
    pub expires_in_secs: Option<u64>,
    pub config: VaultConfig,
}

#[derive(Default)]
struct VaultMemoryState {
    dek: Option<Zeroizing<[u8; 32]>>,
    bw_session: Option<Zeroizing<String>>,
    expires_at: Option<Instant>,
}

static VAULT_MEM: OnceLock<Mutex<VaultMemoryState>> = OnceLock::new();

fn mem_lock() -> Result<std::sync::MutexGuard<'static, VaultMemoryState>, String> {
    VAULT_MEM
        .get_or_init(|| Mutex::new(VaultMemoryState::default()))
        .lock()
        .map_err(|_| "密钥管理器锁异常".to_string())
}

pub fn is_encrypted_content(content: &str) -> bool {
    content.starts_with(ENC_PREFIX)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn load_vault_config(dir: &Path) -> Result<VaultConfig, String> {
    let path = dir.join(VAULT_CONFIG_FILE);
    if !path.exists() {
        return Ok(VaultConfig::default());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取保险库配置失败: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("解析保险库配置失败: {e}"))
}

pub fn save_vault_config_file(dir: &Path, cfg: &VaultConfig) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("序列化配置失败: {e}"))?;
    let path = dir.join(VAULT_CONFIG_FILE);
    let tmp = dir.join(format!("{VAULT_CONFIG_FILE}.tmp"));
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入配置临时文件失败: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("保存保险库配置失败: {e}"))?;
    Ok(())
}

fn dpapi_save_dek(dek: &[u8; 32]) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("访问系统凭据库失败: {e}"))?;
    let encoded = Zeroizing::new(B64.encode(dek));
    entry
        .set_password(&encoded)
        .map_err(|e| format!("保存密钥到系统凭据库失败: {e}"))
}

fn dpapi_load_dek() -> Result<Option<Zeroizing<[u8; 32]>>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("访问系统凭据库失败: {e}"))?;
    match entry.get_password() {
        Ok(raw) => {
            let raw_z = Zeroizing::new(raw);
            let bytes = B64
                .decode(raw_z.trim())
                .map_err(|_| "系统凭据库中的密钥格式已损坏".to_string())?;
            if bytes.len() != 32 {
                return Err("系统凭据库中的密钥长度无效".into());
            }
            let mut arr = Zeroizing::new([0u8; 32]);
            arr.copy_from_slice(&bytes);
            Ok(Some(arr))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("读取系统凭据库失败: {e}")),
    }
}

fn dpapi_clear_dek() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("访问系统凭据库失败: {e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("清除系统凭据库密钥失败: {e}")),
    }
}

fn dpapi_has_dek() -> bool {
    matches!(dpapi_load_dek(), Ok(Some(_)))
}

fn set_mem_dek(
    dek: Zeroizing<[u8; 32]>,
    bw_session: Option<Zeroizing<String>>,
    policy: VaultLockPolicy,
) -> Result<(), String> {
    let mut guard = mem_lock()?;
    guard.dek = Some(dek);
    if bw_session.is_some() {
        guard.bw_session = bw_session;
    }
    guard.expires_at = policy.duration().map(|d| Instant::now() + d);
    Ok(())
}

/// 获取当前可用的 DEK（会校验过期时间；若开启了 DPAPI 缓存则尝试静默恢复）
pub fn get_active_dek(dir: &Path) -> Result<Zeroizing<[u8; 32]>, String> {
    let cfg = load_vault_config(dir)?;
    let mut guard = mem_lock()?;
    if let Some(exp) = guard.expires_at {
        if Instant::now() >= exp {
            guard.dek = None;
            guard.bw_session = None;
            guard.expires_at = None;
        }
    }
    if let Some(dek) = guard.dek.clone() {
        if let Some(dur) = cfg.lock_policy.duration() {
            guard.expires_at = Some(Instant::now() + dur);
        }
        return Ok(dek);
    }
    drop(guard);

    if cfg.cache_dek_dpapi {
        if let Some(cached) = dpapi_load_dek()? {
            set_mem_dek(cached.clone(), None, cfg.lock_policy)?;
            return Ok(cached);
        }
    }
    Err("加密笔记未解锁，请先输入 Bitwarden 主密码解锁".into())
}

pub fn is_vault_unlocked(dir: &Path) -> bool {
    get_active_dek(dir).is_ok()
}

pub fn lock_vault_memory() -> Result<(), String> {
    let mut guard = mem_lock()?;
    guard.dek = None;
    guard.bw_session = None;
    guard.expires_at = None;
    Ok(())
}

pub fn encrypt_payload(dek: &[u8; 32], payload: &PrivateNotePayload) -> Result<String, String> {
    let total_chars = payload.title.chars().count() + payload.content.chars().count();
    if total_chars > MAX_PRIVATE_PLAINTEXT_CHARS {
        return Err(format!(
            "加密笔记明文过长（最多 {MAX_PRIVATE_PLAINTEXT_CHARS} 字符）"
        ));
    }
    let json = serde_json::to_vec(payload).map_err(|e| format!("序列化加密笔记失败: {e}"))?;
    let cipher = Aes256Gcm::new_from_slice(dek).map_err(|_| "初始化加密器失败".to_string())?;
    let mut iv_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut iv_bytes);
    let nonce = Nonce::from_slice(&iv_bytes);
    let ciphertext = cipher
        .encrypt(nonce, json.as_slice())
        .map_err(|_| "加密加密笔记失败".to_string())?;
    Ok(format!(
        "{ENC_PREFIX}{}:{}",
        B64.encode(iv_bytes),
        B64.encode(ciphertext)
    ))
}

pub fn decrypt_payload(
    dek: &[u8; 32],
    encrypted_content: &str,
) -> Result<PrivateNotePayload, String> {
    let rest = encrypted_content
        .strip_prefix(ENC_PREFIX)
        .ok_or_else(|| "非法的密文格式".to_string())?;
    let Some((iv_b64, cipher_b64)) = rest.split_once(':') else {
        return Err("密文结构不完整".into());
    };
    let iv_bytes = B64
        .decode(iv_b64.trim())
        .map_err(|_| "密文 IV 解码失败".to_string())?;
    if iv_bytes.len() != 12 {
        return Err("密文 IV 长度无效".into());
    }
    let cipher_bytes = B64
        .decode(cipher_b64.trim())
        .map_err(|_| "密文数据解码失败".to_string())?;
    let cipher = Aes256Gcm::new_from_slice(dek).map_err(|_| "初始化解密器失败".to_string())?;
    let nonce = Nonce::from_slice(&iv_bytes);
    let plaintext = cipher
        .decrypt(nonce, cipher_bytes.as_slice())
        .map_err(|_| "解密失败：密钥不匹配或密文已损坏".to_string())?;
    serde_json::from_slice::<PrivateNotePayload>(&plaintext)
        .map_err(|e| format!("解析解密内容失败: {e}"))
}

fn resolve_bw_executable(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(raw);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            #[cfg(target_os = "windows")]
            let bundled = parent.join("bw.exe");
            #[cfg(not(target_os = "windows"))]
            let bundled = parent.join("bw");
            if bundled.is_file() {
                return Some(bundled);
            }
        }
    }
    #[cfg(target_os = "windows")]
    let candidates = ["bw.exe", "bw"];
    #[cfg(not(target_os = "windows"))]
    let candidates = ["bw"];

    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in candidates {
                let full = dir.join(name);
                if full.is_file() {
                    return Some(full);
                }
            }
        }
    }
    None
}

const BW_TIMEOUT_SECS: u64 = 25;

fn build_bw_cmd(bw_exe: &Path, args: &[&str], envs: &[(&str, &str)]) -> Command {
    let mut cmd = Command::new(bw_exe);
    cmd.arg("--nointeraction");
    cmd.args(args);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn run_bw(
    bw_exe: &Path,
    args: &[&str],
    envs: &[(&str, &str)],
    stdin_data: Option<&str>,
) -> Result<String, String> {
    let mut cmd = build_bw_cmd(bw_exe, args, envs);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    if stdin_data.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 Bitwarden CLI (bw) 失败: {e}"))?;
    if let Some(input) = stdin_data {
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(input.as_bytes())
                .map_err(|e| format!("写入 bw 标准输入失败: {e}"))?;
        }
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = stdout_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = stderr_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + Duration::from_secs(BW_TIMEOUT_SECS);
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_handle.join();
                    let _ = err_handle.join();
                    return Err(format!(
                        "连接 Vaultwarden 超时（{BW_TIMEOUT_SECS} 秒），请检查服务器地址、网络或 bw 状态"
                    ));
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("等待 bw 执行失败: {e}"));
            }
        }
    };

    let stdout_bytes = out_handle.join().unwrap_or_default();
    let stderr_bytes = err_handle.join().unwrap_or_default();
    let stdout = String::from_utf8_lossy(&stdout_bytes).trim().to_string();
    let stderr = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
    if !status.success() {
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("bw 执行失败: {msg}"));
    }
    Ok(stdout)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BwStatusRaw {
    status: String,
    #[serde(default)]
    server_url: Option<String>,
    #[serde(default)]
    user_email: Option<String>,
}

fn query_bw_status(bw_exe: &Path, session: Option<&str>) -> Result<BwStatusRaw, String> {
    let mut envs = Vec::new();
    if let Some(s) = session {
        envs.push(("BW_SESSION", s));
    }
    let out = run_bw(bw_exe, &["status"], &envs, None)?;
    serde_json::from_str::<BwStatusRaw>(&out).map_err(|e| format!("解析 bw status 失败: {e}"))
}

fn ensure_bw_server(
    bw_exe: &Path,
    target_url: &str,
    current_status: &BwStatusRaw,
) -> Result<(), String> {
    let clean = target_url.trim().trim_end_matches('/');
    if clean.is_empty() {
        return Err("请先配置 Vaultwarden 服务器地址".into());
    }
    let current = current_status
        .server_url
        .as_deref()
        .map(|s| s.trim().trim_end_matches('/'));
    if current == Some(clean) {
        return Ok(());
    }
    if current_status.status != "unauthenticated" {
        let _ = run_bw(bw_exe, &["logout"], &[], None);
    }
    run_bw(bw_exe, &["config", "server", clean], &[], None)?;
    Ok(())
}

fn is_two_factor_error(msg: &str) -> bool {
    let lower = msg.to_lowercase();
    lower.contains("code is required")
        || lower.contains("two-step")
        || lower.contains("two-factor")
        || lower.contains("two factor")
        || lower.contains("2fa")
        || lower.contains("authenticator")
        || lower.contains("verification code")
}

fn bw_login_with_password(
    bw_exe: &Path,
    email: &str,
    master_password: &str,
    two_factor_code: Option<&str>,
) -> Result<Zeroizing<String>, String> {
    let mail = email.trim();
    if mail.is_empty() {
        return Err("首次连接需要输入 Vaultwarden 登录邮箱".into());
    }
    let mut args = vec!["login", mail, "--passwordenv", "BW_PASSWORD", "--raw"];
    let code_owned = two_factor_code.map(str::trim).unwrap_or("").to_string();
    if !code_owned.is_empty() {
        args.push("--method");
        args.push("0");
        args.push("--code");
        args.push(&code_owned);
    }
    match run_bw(bw_exe, &args, &[("BW_PASSWORD", master_password)], None) {
        Ok(session) => {
            if session.is_empty() {
                Err("登录 Vaultwarden 未获取到会话凭证".into())
            } else {
                Ok(Zeroizing::new(session))
            }
        }
        Err(err) => {
            if code_owned.is_empty() && is_two_factor_error(&err) {
                Err("NEED_2FA:该账号已开启两步验证，请输入 6 位动态验证码".into())
            } else {
                Err(err)
            }
        }
    }
}

fn bw_login_or_unlock(
    bw_exe: &Path,
    server_url: &str,
    email: &str,
    master_password: &str,
    two_factor_code: Option<&str>,
) -> Result<Zeroizing<String>, String> {
    let st = query_bw_status(bw_exe, None)?;
    ensure_bw_server(bw_exe, server_url, &st)?;
    let st_after = query_bw_status(bw_exe, None)?;

    if st_after.status == "unauthenticated" {
        return bw_login_with_password(bw_exe, email, master_password, two_factor_code);
    }

    // 若已登录但账号不一致，则切换账号
    if let Some(existing_mail) = st_after.user_email.as_deref() {
        let mail = email.trim();
        if !mail.is_empty() && !existing_mail.eq_ignore_ascii_case(mail) {
            let _ = run_bw(bw_exe, &["logout"], &[], None);
            return bw_login_with_password(bw_exe, mail, master_password, two_factor_code);
        }
    }

    let session = run_bw(
        bw_exe,
        &["unlock", "--passwordenv", "BW_PASSWORD", "--raw"],
        &[("BW_PASSWORD", master_password)],
        None,
    )?;
    if session.is_empty() {
        return Err("解锁 Vaultwarden 失败，请检查主密码".into());
    }
    Ok(Zeroizing::new(session))
}

#[derive(Debug, Deserialize)]
struct BwItemRaw {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, rename = "type")]
    item_type: u32,
    #[serde(default)]
    notes: Option<String>,
}

fn fetch_or_create_dek_in_bw(bw_exe: &Path, session: &str) -> Result<Zeroizing<[u8; 32]>, String> {
    let envs = [("BW_SESSION", session)];
    run_bw(bw_exe, &["sync"], &envs, None)?;
    let list_json = run_bw(
        bw_exe,
        &["list", "items", "--search", BW_ITEM_NAME],
        &envs,
        None,
    )?;
    let items: Vec<BwItemRaw> = serde_json::from_str(&list_json)
        .map_err(|e| format!("解析 Vaultwarden 条目列表失败: {e}"))?;

    if let Some(found) = items
        .into_iter()
        .find(|it| it.item_type == 2 && it.name.as_deref() == Some(BW_ITEM_NAME))
    {
        let notes_raw = found
            .notes
            .ok_or_else(|| "Vaultwarden 中的密钥条目缺少内容".to_string())?;
        let parsed: BwKeyNoteJson = serde_json::from_str(&notes_raw)
            .map_err(|e| format!("解析 Vaultwarden 密钥条目失败: {e}"))?;
        let bytes = B64
            .decode(parsed.dek.trim())
            .map_err(|_| "Vaultwarden 中的 DEK Base64 格式无效".to_string())?;
        if bytes.len() != 32 {
            return Err("Vaultwarden 中的 DEK 长度无效".into());
        }
        let mut dek = Zeroizing::new([0u8; 32]);
        dek.copy_from_slice(&bytes);
        return Ok(dek);
    }

    // 不存在则新建
    create_new_dek_in_bw(bw_exe, session)
}

fn create_new_dek_in_bw(bw_exe: &Path, session: &str) -> Result<Zeroizing<[u8; 32]>, String> {
    let mut dek = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(&mut *dek);
    let note_payload = BwKeyNoteJson {
        version: 1,
        alg: "AES-256-GCM".to_string(),
        dek: B64.encode(*dek),
        created_at: now_ms(),
    };
    let notes_str = serde_json::to_string(&note_payload).map_err(|e| e.to_string())?;
    let item_json = serde_json::json!({
        "type": 2,
        "name": BW_ITEM_NAME,
        "notes": notes_str,
        "secureNote": { "type": 0 }
    })
    .to_string();

    let envs = [("BW_SESSION", session)];
    let encoded = run_bw(bw_exe, &["encode"], &envs, Some(&item_json))?;
    run_bw(bw_exe, &["create", "item", &encoded], &envs, None)?;
    let _ = run_bw(bw_exe, &["sync"], &envs, None);
    Ok(dek)
}

fn build_status(dir: &Path) -> Result<VaultStatus, String> {
    let cfg = load_vault_config(dir)?;
    let unlocked = is_vault_unlocked(dir);
    let expires_in_secs = {
        let guard = mem_lock()?;
        if unlocked {
            guard
                .expires_at
                .map(|exp| exp.saturating_duration_since(Instant::now()).as_secs())
        } else {
            None
        }
    };

    let bw_exe = resolve_bw_executable(cfg.bw_path.as_deref());
    let bw_resolved_path = bw_exe.as_ref().map(|p| p.display().to_string());
    let mut bw_auth_status = "unavailable".to_string();
    let mut bw_server_url = cfg.server_url.clone();
    let mut bw_user_email = cfg.email.clone();

    if let Some(exe) = bw_exe.as_ref() {
        let session_opt = {
            let guard = mem_lock()?;
            guard.bw_session.as_ref().map(|s| s.to_string())
        };
        if let Ok(st) = query_bw_status(exe, session_opt.as_deref()) {
            bw_auth_status = st.status;
            if st.server_url.is_some() {
                bw_server_url = st.server_url;
            }
            if st.user_email.is_some() {
                bw_user_email = st.user_email;
            }
        }
    }

    Ok(VaultStatus {
        unlocked,
        has_cached_dek: dpapi_has_dek(),
        bw_available: bw_exe.is_some(),
        bw_resolved_path,
        bw_auth_status,
        bw_server_url,
        bw_user_email,
        expires_in_secs,
        config: cfg,
    })
}

#[tauri::command]
pub async fn vault_status(app: AppHandle) -> Result<VaultStatus, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || build_status(&dir))
        .await
        .map_err(|e| format!("查询保险库状态失败: {e}"))?
}

#[tauri::command]
pub async fn vault_save_config(app: AppHandle, config: VaultConfig) -> Result<VaultStatus, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        let prev = load_vault_config(&dir)?;
        let mut next = config;
        next.server_url = next
            .server_url
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty());
        next.bw_path = next
            .bw_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        next.email = next
            .email
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        save_vault_config_file(&dir, &next)?;

        // 处理 DPAPI 缓存开关变化
        if prev.cache_dek_dpapi && !next.cache_dek_dpapi {
            dpapi_clear_dek()?;
        } else if !prev.cache_dek_dpapi && next.cache_dek_dpapi {
            if let Ok(dek) = get_active_dek(&dir) {
                dpapi_save_dek(&dek)?;
            }
        }

        // 刷新内存过期时间
        let mut guard = mem_lock()?;
        if guard.dek.is_some() {
            guard.expires_at = next.lock_policy.duration().map(|d| Instant::now() + d);
        }
        drop(guard);

        build_status(&dir)
    })
    .await
    .map_err(|e| format!("保存保险库配置失败: {e}"))?
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultUnlockInput {
    #[serde(default)]
    pub server_url: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    pub master_password: String,
    #[serde(default)]
    pub two_factor_code: Option<String>,
}

#[tauri::command]
pub async fn vault_unlock(app: AppHandle, input: VaultUnlockInput) -> Result<VaultStatus, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        let mut cfg = load_vault_config(&dir)?;
        if let Some(url) = input
            .server_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            cfg.server_url = Some(url.trim_end_matches('/').to_string());
        }
        if let Some(mail) = input
            .email
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            cfg.email = Some(mail.to_string());
        }
        let server_url = cfg
            .server_url
            .clone()
            .ok_or_else(|| "请先在设置中填写 Vaultwarden 服务器地址".to_string())?;
        let bw_exe = resolve_bw_executable(cfg.bw_path.as_deref()).ok_or_else(|| {
            "未找到官方 Bitwarden CLI (bw)，请先安装并在设置中配置路径".to_string()
        })?;

        let email = cfg.email.clone().unwrap_or_default();
        let session = bw_login_or_unlock(
            &bw_exe,
            &server_url,
            &email,
            &input.master_password,
            input.two_factor_code.as_deref(),
        )?;
        let dek = fetch_or_create_dek_in_bw(&bw_exe, &session)?;

        if cfg.cache_dek_dpapi {
            dpapi_save_dek(&dek)?;
        }
        save_vault_config_file(&dir, &cfg)?;
        set_mem_dek(dek, Some(session), cfg.lock_policy)?;
        build_status(&dir)
    })
    .await
    .map_err(|e| format!("解锁加密笔记失败: {e}"))?
}

#[tauri::command]
pub async fn vault_lock(app: AppHandle) -> Result<VaultStatus, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        lock_vault_memory()?;
        build_status(&dir)
    })
    .await
    .map_err(|e| format!("锁定失败: {e}"))?
}

#[tauri::command]
pub async fn vault_clear_cached_dek(app: AppHandle) -> Result<VaultStatus, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        dpapi_clear_dek()?;
        lock_vault_memory()?;
        build_status(&dir)
    })
    .await
    .map_err(|e| format!("清除缓存密钥失败: {e}"))?
}

#[tauri::command]
pub async fn vault_bw_logout(app: AppHandle) -> Result<VaultStatus, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        let cfg = load_vault_config(&dir)?;
        if let Some(bw_exe) = resolve_bw_executable(cfg.bw_path.as_deref()) {
            let _ = run_bw(&bw_exe, &["logout"], &[], None);
        }
        dpapi_clear_dek()?;
        lock_vault_memory()?;
        build_status(&dir)
    })
    .await
    .map_err(|e| format!("退出 Vaultwarden 失败: {e}"))?
}

#[tauri::command]
pub fn vault_decrypt_note(app: AppHandle, content: String) -> Result<PrivateNotePayload, String> {
    let dir = data_dir(&app)?;
    let dek = get_active_dek(&dir)?;
    decrypt_payload(&dek, &content)
}

#[tauri::command]
pub fn vault_encrypt_note(
    app: AppHandle,
    title: String,
    tags: Vec<String>,
    content: String,
) -> Result<String, String> {
    let dir = data_dir(&app)?;
    let dek = get_active_dek(&dir)?;
    let payload = PrivateNotePayload {
        v: 1,
        title: title.trim().to_string(),
        tags,
        content,
    };
    encrypt_payload(&dek, &payload)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultMigrateInput {
    pub new_server_url: String,
    pub new_email: String,
    pub new_master_password: String,
    #[serde(default)]
    pub two_factor_code: Option<String>,
}

/// 换绑新 Vaultwarden 服务器并批量重加密迁移现有加密笔记
#[tauri::command]
pub async fn vault_migrate_server(
    app: AppHandle,
    input: VaultMigrateInput,
) -> Result<Vec<Note>, String> {
    let dir = data_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        let old_dek = get_active_dek(&dir)
            .map_err(|_| "请先在旧服务器解锁加密笔记后再执行迁移".to_string())?;
        let mut cfg = load_vault_config(&dir)?;
        let bw_exe = resolve_bw_executable(cfg.bw_path.as_deref())
            .ok_or_else(|| "未找到官方 Bitwarden CLI (bw)".to_string())?;

        let new_url = input
            .new_server_url
            .trim()
            .trim_end_matches('/')
            .to_string();
        if new_url.is_empty() {
            return Err("新服务器地址不能为空".into());
        }
        let new_email = input.new_email.trim().to_string();
        if new_email.is_empty() {
            return Err("新服务器登录邮箱不能为空".into());
        }

        // 登出旧会话并登录新服务器
        let _ = run_bw(&bw_exe, &["logout"], &[], None);
        let new_session = bw_login_or_unlock(
            &bw_exe,
            &new_url,
            &new_email,
            &input.new_master_password,
            input.two_factor_code.as_deref(),
        )?;
        let new_dek = fetch_or_create_dek_in_bw(&bw_exe, &new_session)?;

        // 内存中批量解密并重加密所有加密笔记
        let mut notes = load_notes(&dir)?;
        for note in notes.iter_mut() {
            if is_encrypted_content(&note.content) {
                let plain = decrypt_payload(&old_dek, &note.content)?;
                note.content = encrypt_payload(&new_dek, &plain)?;
                note.updated_at = now_ms();
            }
        }
        save_notes(&dir, &notes)?;

        cfg.server_url = Some(new_url);
        cfg.email = Some(new_email);
        save_vault_config_file(&dir, &cfg)?;
        if cfg.cache_dek_dpapi {
            dpapi_save_dek(&new_dek)?;
        }
        set_mem_dek(new_dek, Some(new_session), cfg.lock_policy)?;
        Ok(notes)
    })
    .await
    .map_err(|e| format!("迁移失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_encrypt_decrypt() {
        let mut dek = [0u8; 32];
        OsRng.fill_bytes(&mut dek);
        let payload = PrivateNotePayload {
            v: 1,
            title: "主力五开账号".into(),
            tags: vec!["账号".into(), "保密".into()],
            content: "账号: demo@mhxy\n密码: S3cr3t!".into(),
        };
        let enc = encrypt_payload(&dek, &payload).unwrap();
        assert!(is_encrypted_content(&enc));
        assert!(!enc.contains("demo@mhxy"));
        assert!(!enc.contains("S3cr3t"));

        let dec = decrypt_payload(&dek, &enc).unwrap();
        assert_eq!(dec.title, payload.title);
        assert_eq!(dec.tags, payload.tags);
        assert_eq!(dec.content, payload.content);

        let wrong_dek = [7u8; 32];
        assert!(decrypt_payload(&wrong_dek, &enc).is_err());
    }
}
