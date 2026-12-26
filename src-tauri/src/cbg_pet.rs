//! 藏宝阁召唤兽查询、相似度匹配与市场估值模块。
//!
//! 安全与防风控设计：
//! - 复用 `cbg_session.json` 中的真实用户登录会话，不存储密码、不绕过验证码；
//! - 全局串行节流（每次请求间隔 >= 1.6s + 随机抖动），单次分析严格限制翻页上限；
//! - 5 分钟内存短时缓存，避免重复发包；
//! - 遇到 `SESSION_TIMEOUT`、403/429 或非 JSON 风控页立即熔断。

use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Url};
use tokio::sync::Mutex;

use crate::cbg::{as_u64, err, http, load_session, now_ms, CbgSession, CBG_ORIGIN};

const RECOMMD_ORIGIN: &str = "https://recommd.xyq.163.com/";
const MIN_REQUEST_INTERVAL_MS: u64 = 1600;
const REQUEST_JITTER_MS: u64 = 600;
const CACHE_TTL_SECS: u64 = 300;
const MAX_SERVER_PAGES: u32 = 2;
const MAX_ALL_PAGES: u32 = 3;

type Res<T> = Result<T, String>;

// ---------------- 防风控节流与短时缓存 ----------------

static REQUEST_GATE: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
static PET_CACHE: OnceLock<Mutex<HashMap<String, CacheEntry>>> = OnceLock::new();

#[derive(Clone)]
struct CacheEntry {
    stored_at: Instant,
    payload: Value,
}

async fn cbg_throttle() {
    let gate = REQUEST_GATE.get_or_init(|| Mutex::new(None));
    let mut last = gate.lock().await;
    if let Some(prev) = *last {
        let jitter = rand::thread_rng().gen_range(0..=REQUEST_JITTER_MS);
        let min_gap = Duration::from_millis(MIN_REQUEST_INTERVAL_MS + jitter);
        let elapsed = prev.elapsed();
        if elapsed < min_gap {
            tokio::time::sleep(min_gap - elapsed).await;
        }
    }
    *last = Some(Instant::now());
}

async fn cache_get<T: for<'de> Deserialize<'de>>(key: &str) -> Option<T> {
    let cache = PET_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = cache.lock().await;
    if let Some(entry) = map.get(key) {
        if entry.stored_at.elapsed() < Duration::from_secs(CACHE_TTL_SECS) {
            return serde_json::from_value(entry.payload.clone()).ok();
        }
        map.remove(key);
    }
    None
}

async fn cache_set<T: Serialize>(key: String, value: &T) {
    let Ok(payload) = serde_json::to_value(value) else {
        return;
    };
    let cache = PET_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = cache.lock().await;
    if map.len() >= 64 {
        let ttl = Duration::from_secs(CACHE_TTL_SECS);
        map.retain(|_, v| v.stored_at.elapsed() < ttl);
    }
    map.insert(
        key,
        CacheEntry {
            stored_at: Instant::now(),
            payload,
        },
    );
}

// ---------------- 链接解析 ----------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CbgPetRef {
    pub server_id: u32,
    pub ordersn: String,
    pub canonical_url: String,
}

fn is_cbg_host(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    h == "cbg.163.com" || h.ends_with(".cbg.163.com")
}

fn infer_server_from_ordersn(ordersn: &str) -> Option<u32> {
    // 藏宝阁 ordersn 常见格式：<timestamp>-<server_id>-<suffix>
    let parts: Vec<&str> = ordersn.split('-').collect();
    if parts.len() >= 3 {
        return parts[1].parse::<u32>().ok();
    }
    None
}

/// 从藏宝阁商品链接中提取 `server_id` 和 `ordersn`
pub fn parse_cbg_pet_url(raw: &str) -> Res<CbgPetRef> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("藏宝阁链接不能为空".into());
    }
    let normalized = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let url = Url::parse(&normalized).map_err(|_| "藏宝阁链接格式不合法".to_string())?;
    let host = url.host_str().ok_or("链接缺少域名")?;
    if !is_cbg_host(host) {
        return Err("仅支持网易藏宝阁（*.cbg.163.com）链接".into());
    }

    let mut server_id: Option<u32> = None;
    let mut ordersn: Option<String> = None;

    for (k, v) in url.query_pairs() {
        let val = v.trim();
        if val.is_empty() {
            continue;
        }
        match k.as_ref() {
            "s" | "server_id" | "serverid" => {
                if server_id.is_none() {
                    server_id = val.parse::<u32>().ok();
                }
            }
            "eid" | "ordersn" | "game_ordersn" | "equip_id" if ordersn.is_none() => {
                ordersn = Some(val.to_string());
            }
            _ => {}
        }
    }

    // 兜底：部分移动端 URL 把参数放在 fragment（#?s=...&eid=...）
    if (server_id.is_none() || ordersn.is_none()) && url.fragment().is_some() {
        if let Some(frag) = url.fragment() {
            let q = frag.split_once('?').map(|(_, r)| r).unwrap_or(frag);
            if let Ok(dummy) = Url::parse(&format!("https://xyq.cbg.163.com/?{q}")) {
                for (k, v) in dummy.query_pairs() {
                    let val = v.trim();
                    if val.is_empty() {
                        continue;
                    }
                    match k.as_ref() {
                        "s" | "server_id" | "serverid" if server_id.is_none() => {
                            server_id = val.parse::<u32>().ok();
                        }
                        "eid" | "ordersn" | "game_ordersn" | "equip_id" if ordersn.is_none() => {
                            ordersn = Some(val.to_string());
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let ordersn = ordersn.ok_or("无法从链接中识别商品编号（缺少 eid / ordersn）")?;
    let server_id = server_id
        .or_else(|| infer_server_from_ordersn(&ordersn))
        .ok_or("无法从链接中识别服务器编号（缺少 server_id / s）")?;

    Ok(CbgPetRef {
        server_id,
        canonical_url: format!("{CBG_ORIGIN}equip?s={server_id}&eid={ordersn}"),
        ordersn,
    })
}

async fn resolve_pet_ref(session: &CbgSession, raw_url: &str) -> Res<CbgPetRef> {
    if let Ok(parsed) = parse_cbg_pet_url(raw_url) {
        return Ok(parsed);
    }
    let trimmed = raw_url.trim();
    let url = Url::parse(trimmed).map_err(|_| "藏宝阁链接格式不合法".to_string())?;
    let host = url.host_str().ok_or("链接缺少域名")?;
    if !is_cbg_host(host) {
        return Err("仅支持网易藏宝阁（*.cbg.163.com）链接".into());
    }

    // 短链场景：跟随一次重定向解析最终 URL
    cbg_throttle().await;
    let resp = http(&session.user_agent)?
        .get(url)
        .header("Cookie", &session.cookie)
        .header("Referer", CBG_ORIGIN)
        .send()
        .await
        .map_err(err("解析藏宝阁短链失败"))?;
    parse_cbg_pet_url(resp.url().as_str())
}

// ---------------- 召唤兽数据结构与解析 ----------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ListingStatus {
    InStock,
    FairShow,
    Unknown,
}

impl ListingStatus {
    pub fn label(self) -> &'static str {
        match self {
            ListingStatus::InStock => "在售",
            ListingStatus::FairShow => "公示期",
            ListingStatus::Unknown => "未知",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PetRole {
    Physical,
    Magic,
    Tank,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CbgPetListing {
    pub ordersn: String,
    pub server_id: u32,
    pub server_name: String,
    pub url: String,
    pub species: String,
    pub level: u32,
    pub price_fen: u64,
    pub price_yuan: f64,
    pub status: ListingStatus,
    pub role: PetRole,
    pub attack_apt: u32,
    pub def_apt: u32,
    pub hp_apt: u32,
    pub magic_apt: u32,
    pub speed_apt: u32,
    pub dodge_apt: u32,
    pub growth: f64,
    pub skills: Vec<String>,
    pub special_skills: Vec<String>,
    pub red_skill_count: usize,
    pub blessing_count: usize,
    pub lingxing: u32,
    pub characteristic: String,
    pub high_neidan_max_layer: u32,
    pub neidan_names: Vec<String>,
    pub has_equip: bool,
    pub equip_count: usize,
}

const SPECIAL_SKILLS: &[&str] = &[
    "须弥真言",
    "出其不意",
    "善恶有报",
    "力劈华山",
    "净台妙谛",
    "诸天正法",
    "欣欣向荣",
    "死亡召唤",
    "法术防御",
    "浮云神马",
    "凝光炼彩",
    "无赦魔决",
    "剑荡四方",
    "壁垒击破",
    "夜舞倾城",
    "惊心一剑",
    "力破千钧",
    "苍鸾怒击",
    "灵山禅语",
    "风起龙游",
    "克敌先机",
    "进击法暴",
    "神出鬼没",
    "观照万象",
    "嗜血追击",
    "上古灵符",
];

const MAGIC_MARKERS: &[&str] = &[
    "须弥真言",
    "泰山压顶",
    "地狱烈火",
    "水漫金山",
    "奔雷咒",
    "魔之心",
    "高级魔之心",
    "法术暴击",
    "高级法术暴击",
    "法术波动",
    "高级法术波动",
    "上古灵符",
    "观照万象",
];

const PHYSICAL_MARKERS: &[&str] = &[
    "连击",
    "高级连击",
    "必杀",
    "高级必杀",
    "偷袭",
    "高级偷袭",
    "善恶有报",
    "力劈华山",
    "壁垒击破",
    "诸天正法",
    "嗜血追击",
    "惊心一剑",
];

fn as_f64(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_u64().map(|n| n as f64))
        .or_else(|| v.as_str()?.trim().parse::<f64>().ok())
}

fn as_u32(v: &Value) -> Option<u32> {
    as_u64(v).map(|n| n as u32)
}

fn parse_nested_json(v: &Value) -> Option<Value> {
    if v.is_object() {
        return Some(v.clone());
    }
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if trimmed.starts_with('{') {
            return serde_json::from_str(trimmed).ok();
        }
    }
    None
}

fn extract_skills(desc: &Value, root: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let mut push_skill = |raw: &str| {
        let name = raw.trim();
        if !name.is_empty() && !out.iter().any(|s| s == name) {
            out.push(name.to_string());
        }
    };

    for candidate in [
        &desc["all_skill"],
        &desc["skills"],
        &desc["skill_list"],
        &root["all_skill"],
    ] {
        if let Some(arr) = candidate.as_array() {
            for item in arr {
                if let Some(s) = item.as_str() {
                    push_skill(s);
                } else if let Some(s) = item["name"].as_str() {
                    push_skill(s);
                }
            }
        } else if let Some(s) = candidate.as_str() {
            for part in s.split(['|', ',', '，', ';', '、', '/']) {
                push_skill(part);
            }
        }
    }

    // 赐福技能也可能是独立字段
    if let Some(sp) = desc["sp_skill"].as_str() {
        for part in sp.split(['|', ',', '，', ';', '、']) {
            push_skill(part);
        }
    }

    out
}

fn classify_pet_role(skills: &[String], attack_apt: u32, magic_apt: u32) -> PetRole {
    let has_magic = skills.iter().any(|s| MAGIC_MARKERS.contains(&s.as_str()));
    let has_physical = skills
        .iter()
        .any(|s| PHYSICAL_MARKERS.contains(&s.as_str()));
    if has_magic && !has_physical {
        return PetRole::Magic;
    }
    if has_physical && !has_magic {
        return PetRole::Physical;
    }
    if has_magic && skills.iter().any(|s| s == "须弥真言") {
        return PetRole::Magic;
    }
    if has_physical {
        return PetRole::Physical;
    }
    if magic_apt >= 2200 && magic_apt > attack_apt {
        PetRole::Magic
    } else if attack_apt >= 1350 {
        PetRole::Physical
    } else {
        PetRole::Tank
    }
}

fn is_red_skill(skill: &str) -> bool {
    skill.starts_with("高级")
        || SPECIAL_SKILLS.contains(&skill)
        || matches!(
            skill,
            "泰山压顶" | "地狱烈火" | "水漫金山" | "奔雷咒" | "认证泰山压顶"
        )
}

fn parse_listing_status(root: &Value, desc: &Value) -> ListingStatus {
    // 藏宝阁常见：status == 1 为公示期，status == 2 为上架在售；或 fair_show_end_time > 0
    if let Some(st) = as_u64(&root["status"]).or_else(|| as_u64(&desc["status"])) {
        if st == 1 {
            return ListingStatus::FairShow;
        }
        if st == 2 {
            return ListingStatus::InStock;
        }
    }
    if let Some(fs) = root["is_fair_show"]
        .as_bool()
        .or_else(|| desc["is_fair_show"].as_bool())
    {
        return if fs {
            ListingStatus::FairShow
        } else {
            ListingStatus::InStock
        };
    }
    if let Some(fair_end) = root["fair_show_end_time"]
        .as_str()
        .or_else(|| desc["fair_show_end_time"].as_str())
    {
        if !fair_end.trim().is_empty() && fair_end.trim() != "0" {
            return ListingStatus::FairShow;
        }
    }
    ListingStatus::InStock
}

/// 解析单条藏宝阁召唤兽 JSON（兼容列表项与详情接口返回）
pub fn parse_pet_from_value(
    root: &Value,
    fallback_server_id: Option<u32>,
) -> Option<CbgPetListing> {
    let equip_obj = if root["equip"].is_object() {
        &root["equip"]
    } else {
        root
    };
    let desc = parse_nested_json(&equip_obj["other_info"])
        .or_else(|| parse_nested_json(&equip_obj["equip_desc"]))
        .or_else(|| parse_nested_json(&root["other_info"]))
        .unwrap_or_else(|| equip_obj.clone());

    let ordersn = equip_obj["game_ordersn"]
        .as_str()
        .or_else(|| equip_obj["ordersn"].as_str())
        .or_else(|| equip_obj["eid"].as_str())
        .or_else(|| root["eid"].as_str())?
        .trim()
        .to_string();
    if ordersn.is_empty() {
        return None;
    }

    let server_id = as_u32(&equip_obj["serverid"])
        .or_else(|| as_u32(&equip_obj["server_id"]))
        .or_else(|| as_u32(&root["serverid"]))
        .or_else(|| infer_server_from_ordersn(&ordersn))
        .or(fallback_server_id)?;

    let server_name = equip_obj["server_name"]
        .as_str()
        .or_else(|| root["server_name"].as_str())
        .unwrap_or_default()
        .to_string();

    let price_fen = as_u64(&equip_obj["price"])
        .or_else(|| as_u64(&root["price"]))
        .filter(|&p| p > 0)?;

    let species = desc["pet_name"]
        .as_str()
        .or_else(|| desc["type_name"].as_str())
        .or_else(|| equip_obj["equip_name"].as_str())
        .or_else(|| desc["name"].as_str())
        .unwrap_or("未知造型")
        .trim()
        .to_string();

    let level = as_u32(&desc["grade"])
        .or_else(|| as_u32(&desc["level"]))
        .or_else(|| as_u32(&equip_obj["equip_level"]))
        .unwrap_or(0);

    let attack_apt = as_u32(&desc["attack_aptitude"])
        .or_else(|| as_u32(&desc["gongji_zizhi"]))
        .unwrap_or(0);
    let def_apt = as_u32(&desc["defence_aptitude"])
        .or_else(|| as_u32(&desc["fangyu_zizhi"]))
        .unwrap_or(0);
    let hp_apt = as_u32(&desc["physical_aptitude"])
        .or_else(|| as_u32(&desc["tili_zizhi"]))
        .unwrap_or(0);
    let magic_apt = as_u32(&desc["magic_aptitude"])
        .or_else(|| as_u32(&desc["fali_zizhi"]))
        .unwrap_or(0);
    let speed_apt = as_u32(&desc["speed_aptitude"])
        .or_else(|| as_u32(&desc["sudu_zizhi"]))
        .unwrap_or(0);
    let dodge_apt = as_u32(&desc["avoid_aptitude"])
        .or_else(|| as_u32(&desc["duoshan_zizhi"]))
        .unwrap_or(0);

    let raw_growth = as_f64(&desc["growth"])
        .or_else(|| as_f64(&desc["chengzhang"]))
        .unwrap_or(0.0);
    // 藏宝阁有时以千分整数存储成长（如 1264 -> 1.264）
    let growth = if raw_growth > 10.0 {
        raw_growth / 1000.0
    } else {
        raw_growth
    };

    let skills = extract_skills(&desc, equip_obj);
    let special_skills: Vec<String> = skills
        .iter()
        .filter(|s| SPECIAL_SKILLS.contains(&s.as_str()))
        .cloned()
        .collect();
    let red_skill_count = skills.iter().filter(|s| is_red_skill(s)).count();

    let blessing_count = as_u32(&desc["cifu_num"])
        .or_else(|| as_u32(&desc["blessing_count"]))
        .map(|n| n as usize)
        .or_else(|| desc["cifu_skills"].as_array().map(|a| a.len()))
        .unwrap_or(0);

    let lingxing = as_u32(&desc["lingxing"])
        .or_else(|| as_u32(&desc["jinjie"]["lx"]))
        .unwrap_or(0);

    let characteristic = desc["texing"]
        .as_str()
        .or_else(|| desc["jinjie"]["core_close"].as_str())
        .or_else(|| desc["characteristic"].as_str())
        .unwrap_or_default()
        .trim()
        .to_string();

    let mut neidan_names = Vec::new();
    let mut high_neidan_max_layer = 0u32;
    if let Some(arr) = desc["neidan"].as_array() {
        for item in arr {
            if let Some(name) = item["name"].as_str() {
                neidan_names.push(name.to_string());
            }
            if let Some(layer) = as_u32(&item["level"]).or_else(|| as_u32(&item["layer"])) {
                if layer > high_neidan_max_layer {
                    high_neidan_max_layer = layer;
                }
            }
        }
    } else if let Some(layer) = as_u32(&desc["high_neidan_layer"]) {
        high_neidan_max_layer = layer;
    }

    let equip_count = desc["equip_list"]
        .as_array()
        .map(|arr| arr.iter().filter(|e| !e.is_null()).count())
        .or_else(|| as_u32(&desc["equip_count"]).map(|n| n as usize))
        .unwrap_or(0);

    let role = classify_pet_role(&skills, attack_apt, magic_apt);
    let status = parse_listing_status(equip_obj, &desc);

    Some(CbgPetListing {
        url: format!("{CBG_ORIGIN}equip?s={server_id}&eid={ordersn}"),
        ordersn,
        server_id,
        server_name,
        species,
        level,
        price_fen,
        price_yuan: price_fen as f64 / 100.0,
        status,
        role,
        attack_apt,
        def_apt,
        hp_apt,
        magic_apt,
        speed_apt,
        dodge_apt,
        growth,
        skills,
        special_skills,
        red_skill_count,
        blessing_count,
        lingxing,
        characteristic,
        high_neidan_max_layer,
        neidan_names,
        has_equip: equip_count > 0,
        equip_count,
    })
}

/// 从藏宝阁详情页 HTML 中提取内嵌的 `var equip = {...};` JSON
pub fn parse_pet_from_html(html: &str, fallback_server_id: Option<u32>) -> Option<CbgPetListing> {
    let marker = "var equip =";
    let start = html.find(marker)?;
    let rest = html[start + marker.len()..].trim_start();
    let brace_start = rest.find('{')?;
    let bytes = rest.as_bytes();
    let mut depth = 0i32;
    let mut in_str = false;
    let mut escaped = false;
    let mut end_idx = None;
    for (i, &b) in bytes.iter().enumerate().skip(brace_start) {
        if in_str {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_str = false;
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    end_idx = Some(i + 1);
                    break;
                }
            }
            _ => {}
        }
    }
    let json_str = &rest[brace_start..end_idx?];
    let val: Value = serde_json::from_str(json_str).ok()?;
    parse_pet_from_value(&val, fallback_server_id)
}

fn check_cbg_response(status: reqwest::StatusCode, text: &str) -> Res<Value> {
    if status.as_u16() == 403 || status.as_u16() == 429 {
        return Err("藏宝阁触发访问频率限制，请稍后再试或重新登录".into());
    }
    if !status.is_success() {
        return Err(format!("藏宝阁请求返回异常状态码: {}", status.as_u16()));
    }
    let body: Value = serde_json::from_str(text)
        .map_err(|_| "藏宝阁返回非 JSON 内容（可能需要重新登录或完成人机验证）".to_string())?;
    match body["status_code"].as_str().unwrap_or_default() {
        "OK" | "" => Ok(body),
        "SESSION_TIMEOUT" => Err("藏宝阁登录已过期，请到设置中重新登录".into()),
        other => Err(format!(
            "藏宝阁返回异常：{other} {}",
            body["msg"].as_str().unwrap_or_default()
        )),
    }
}

/// 获取单个藏宝阁召唤兽链接的完整属性
pub async fn fetch_pet_detail(app: &AppHandle, raw_url: &str) -> Res<CbgPetListing> {
    let session = load_session(app)?.ok_or("请先在设置中登录藏宝阁")?;
    let pet_ref = resolve_pet_ref(&session, raw_url).await?;
    let cache_key = format!("detail:{}:{}", pet_ref.server_id, pet_ref.ordersn);
    if let Some(cached) = cache_get::<CbgPetListing>(&cache_key).await {
        return Ok(cached);
    }

    // 先尝试详情 JSON 接口
    cbg_throttle().await;
    let api_url = format!(
        "{CBG_ORIGIN}cgi-bin/api.py?act=get_equip_detail&serverid={}&ordersn={}&_={}",
        pet_ref.server_id,
        pet_ref.ordersn,
        now_ms()
    );
    let client = http(&session.user_agent)?;
    let resp = client
        .get(&api_url)
        .header("Cookie", &session.cookie)
        .header("Referer", &pet_ref.canonical_url)
        .send()
        .await
        .map_err(err("请求藏宝阁商品详情失败"))?;
    let status = resp.status();
    let text = resp.text().await.map_err(err("读取藏宝阁响应失败"))?;

    if let Ok(body) = check_cbg_response(status, &text) {
        if let Some(pet) = parse_pet_from_value(&body, Some(pet_ref.server_id)) {
            cache_set(cache_key, &pet).await;
            return Ok(pet);
        }
    } else if status.as_u16() == 403 || status.as_u16() == 429 {
        return Err("藏宝阁触发访问频率限制，请稍后再试".into());
    }

    // 兜底：抓取商品详情页 HTML 并解析 var equip
    cbg_throttle().await;
    let html_resp = client
        .get(&pet_ref.canonical_url)
        .header("Cookie", &session.cookie)
        .header("Referer", CBG_ORIGIN)
        .send()
        .await
        .map_err(err("请求藏宝阁详情页失败"))?;
    if html_resp.status().as_u16() == 403 || html_resp.status().as_u16() == 429 {
        return Err("藏宝阁触发访问频率限制，请稍后再试".into());
    }
    let html = html_resp.text().await.map_err(err("读取详情页失败"))?;
    if html.contains("show_login") && !html.contains("var equip") {
        return Err("藏宝阁登录已过期，请到设置中重新登录".into());
    }
    let pet = parse_pet_from_html(&html, Some(pet_ref.server_id))
        .ok_or("未能从藏宝阁页面解析出召唤兽属性（请确认链接对应的是召唤兽商品）")?;
    cache_set(cache_key, &pet).await;
    Ok(pet)
}

// ---------------- 同类检索与市场估值算法 ----------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarketScope {
    Server,
    All,
    Both,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComparableSample {
    pub ordersn: String,
    pub server_name: String,
    pub url: String,
    pub species: String,
    pub level: u32,
    pub price_yuan: f64,
    pub status: String,
    pub similarity: f64,
    pub skill_count: usize,
    pub attack_apt: u32,
    pub magic_apt: u32,
    pub hp_apt: u32,
    pub speed_apt: u32,
    pub growth: f64,
    pub lingxing: u32,
    pub has_equip: bool,
    pub diff_notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeValuation {
    pub scope_label: String,
    pub raw_fetched: usize,
    pub comparable_count: usize,
    pub outliers_removed: usize,
    pub in_stock_count: usize,
    pub fair_show_count: usize,
    pub min_yuan: Option<f64>,
    pub p25_yuan: Option<f64>,
    pub median_yuan: Option<f64>,
    pub weighted_avg_yuan: Option<f64>,
    pub premium_rate_pct: Option<f64>,
    pub cross_server_note: Option<String>,
    pub top_samples: Vec<ComparableSample>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PetMarketReport {
    pub target: CbgPetListing,
    pub local_server: Option<ScopeValuation>,
    pub all_servers: Option<ScopeValuation>,
}

pub fn level_bracket(level: u32) -> (u32, u32) {
    match level {
        0..=69 => (0, 69),
        70..=89 => (70, 89),
        90..=109 => (90, 109),
        110..=129 => (110, 129),
        130..=159 => (130, 159),
        _ => (160, 180),
    }
}

/// 硬条件初筛：同等级段、核心特殊技能一致、技能格数 ±1
pub fn is_comparable(target: &CbgPetListing, cand: &CbgPetListing) -> bool {
    if target.ordersn == cand.ordersn {
        return false;
    }
    if level_bracket(target.level) != level_bracket(cand.level) {
        return false;
    }
    let t_spec: BTreeSet<&str> = target.special_skills.iter().map(String::as_str).collect();
    let c_spec: BTreeSet<&str> = cand.special_skills.iter().map(String::as_str).collect();
    if t_spec != c_spec {
        return false;
    }
    let t_skills = target.skills.len();
    let c_skills = cand.skills.len();
    t_skills.abs_diff(c_skills) <= 1
}

fn ratio_score(a: f64, b: f64, scale: f64) -> f64 {
    if a <= 0.0 || b <= 0.0 {
        return 0.7;
    }
    let diff = (a - b).abs() / scale.max(1.0);
    (1.0 - diff).clamp(0.0, 1.0)
}

/// 计算候选样本与目标召唤兽的综合相似度（0 ~ 100）
pub fn compute_similarity(target: &CbgPetListing, cand: &CbgPetListing) -> f64 {
    let mut score = 0.0;

    // 1. 造型与技能格数（最高 20 分）
    if target.species == cand.species {
        score += 12.0;
    } else {
        score += 4.0;
    }
    if target.skills.len() == cand.skills.len() {
        score += 8.0;
    } else {
        score += 2.0;
    }

    // 2. 按定位加权资质与成长（最高 45 分）
    let apt_score = match target.role {
        PetRole::Physical => {
            0.35 * ratio_score(target.attack_apt as f64, cand.attack_apt as f64, 300.0)
                + 0.25 * ratio_score(target.growth, cand.growth, 0.08)
                + 0.15 * ratio_score(target.speed_apt as f64, cand.speed_apt as f64, 300.0)
                + 0.15 * ratio_score(target.hp_apt as f64, cand.hp_apt as f64, 1000.0)
                + 0.10 * ratio_score(target.def_apt as f64, cand.def_apt as f64, 300.0)
        }
        PetRole::Magic => {
            0.30 * ratio_score(target.magic_apt as f64, cand.magic_apt as f64, 500.0)
                + 0.25 * ratio_score(target.growth, cand.growth, 0.08)
                + 0.20 * ratio_score(target.speed_apt as f64, cand.speed_apt as f64, 300.0)
                + 0.15 * ratio_score(target.hp_apt as f64, cand.hp_apt as f64, 1000.0)
                + 0.10 * ratio_score(target.def_apt as f64, cand.def_apt as f64, 300.0)
        }
        PetRole::Tank => {
            0.35 * ratio_score(target.hp_apt as f64, cand.hp_apt as f64, 1200.0)
                + 0.25 * ratio_score(target.speed_apt as f64, cand.speed_apt as f64, 300.0)
                + 0.20 * ratio_score(target.def_apt as f64, cand.def_apt as f64, 300.0)
                + 0.20 * ratio_score(target.growth, cand.growth, 0.08)
        }
    };
    score += 45.0 * apt_score;

    // 3. 技能重合度与红书成色（最高 20 分）
    let t_set: BTreeSet<&str> = target.skills.iter().map(String::as_str).collect();
    let c_set: BTreeSet<&str> = cand.skills.iter().map(String::as_str).collect();
    let union = t_set.union(&c_set).count();
    let inter = t_set.intersection(&c_set).count();
    let jaccard = if union == 0 {
        1.0
    } else {
        inter as f64 / union as f64
    };
    let red_diff = target.red_skill_count.abs_diff(cand.red_skill_count) as f64;
    let red_score = (1.0 - red_diff / 4.0).clamp(0.0, 1.0);
    score += 12.0 * jaccard + 8.0 * red_score;

    // 4. 进阶灵性、赐福与内丹（最高 15 分）
    let lx_score = if (target.lingxing >= 110) == (cand.lingxing >= 110) {
        1.0 - (target.lingxing.abs_diff(cand.lingxing) as f64 / 110.0).min(0.6)
    } else {
        0.3
    };
    let cifu_score =
        (1.0 - target.blessing_count.abs_diff(cand.blessing_count) as f64 / 4.0).clamp(0.0, 1.0);
    let neidan_score = (1.0
        - target
            .high_neidan_max_layer
            .abs_diff(cand.high_neidan_max_layer) as f64
            / 5.0)
        .clamp(0.0, 1.0);
    score += 7.0 * lx_score + 4.0 * cifu_score + 4.0 * neidan_score;

    (score * 10.0).round() / 10.0
}

fn build_diff_notes(target: &CbgPetListing, cand: &CbgPetListing) -> Vec<String> {
    let mut notes = Vec::new();
    if target.species != cand.species {
        notes.push(format!("造型不同（{}）", cand.species));
    }
    let skill_diff = cand.skills.len() as isize - target.skills.len() as isize;
    if skill_diff != 0 {
        notes.push(format!("技能数 {:+}", skill_diff));
    }
    match target.role {
        PetRole::Physical => {
            let d = cand.attack_apt as i32 - target.attack_apt as i32;
            if d.abs() >= 30 {
                notes.push(format!("攻资 {:+}", d));
            }
        }
        PetRole::Magic => {
            let d = cand.magic_apt as i32 - target.magic_apt as i32;
            if d.abs() >= 80 {
                notes.push(format!("法资 {:+}", d));
            }
        }
        PetRole::Tank => {
            let d = cand.hp_apt as i32 - target.hp_apt as i32;
            if d.abs() >= 150 {
                notes.push(format!("体资 {:+}", d));
            }
        }
    }
    let g_diff = cand.growth - target.growth;
    if g_diff.abs() >= 0.015 {
        notes.push(format!("成长 {:+.3}", g_diff));
    }
    if (target.lingxing >= 110) != (cand.lingxing >= 110) {
        notes.push(format!("灵性 {}", cand.lingxing));
    }
    if cand.has_equip && !target.has_equip {
        notes.push(format!("带 {} 件宝宝装", cand.equip_count));
    }
    notes
}

fn percentile_sorted(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let pos = p * (sorted.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    if lo == hi {
        sorted[lo]
    } else {
        sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo as f64)
    }
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// 对一组候选样本执行相似筛选、IQR 离群剔除并生成市场估值摘要
pub fn evaluate_market(
    target: &CbgPetListing,
    candidates: &[CbgPetListing],
    scope_label: &str,
    cross_server_note: Option<String>,
) -> ScopeValuation {
    let mut scored: Vec<(f64, &CbgPetListing)> = candidates
        .iter()
        .filter(|c| is_comparable(target, c))
        .map(|c| (compute_similarity(target, c), c))
        .collect();

    // 按相似度降序、价格升序取 Top 30
    scored.sort_by(|a, b| {
        b.0.total_cmp(&a.0)
            .then_with(|| a.1.price_yuan.total_cmp(&b.1.price_yuan))
    });
    scored.truncate(30);

    if scored.is_empty() {
        return ScopeValuation {
            scope_label: scope_label.to_string(),
            raw_fetched: candidates.len(),
            comparable_count: 0,
            outliers_removed: 0,
            in_stock_count: 0,
            fair_show_count: 0,
            min_yuan: None,
            p25_yuan: None,
            median_yuan: None,
            weighted_avg_yuan: None,
            premium_rate_pct: None,
            cross_server_note,
            top_samples: Vec::new(),
        };
    }

    let mut prices: Vec<f64> = scored.iter().map(|(_, c)| c.price_yuan).collect();
    prices.sort_by(f64::total_cmp);

    let (lo_bound, hi_bound) = if prices.len() >= 4 {
        let q1 = percentile_sorted(&prices, 0.25);
        let q3 = percentile_sorted(&prices, 0.75);
        let iqr = q3 - q1;
        ((q1 - 1.5 * iqr).max(0.0), q3 + 1.5 * iqr)
    } else {
        (0.0, f64::INFINITY)
    };

    let total_comparable = scored.len();
    let filtered: Vec<(f64, &CbgPetListing)> = scored
        .into_iter()
        .filter(|(_, c)| c.price_yuan >= lo_bound && c.price_yuan <= hi_bound)
        .collect();
    let outliers_removed = total_comparable.saturating_sub(filtered.len());

    let mut clean_prices: Vec<f64> = filtered.iter().map(|(_, c)| c.price_yuan).collect();
    clean_prices.sort_by(f64::total_cmp);

    let min_yuan = clean_prices.first().copied().map(round2);
    let p25_yuan =
        (!clean_prices.is_empty()).then(|| round2(percentile_sorted(&clean_prices, 0.25)));
    let median_yuan =
        (!clean_prices.is_empty()).then(|| round2(percentile_sorted(&clean_prices, 0.50)));

    let mut weight_sum = 0.0;
    let mut weighted_price_sum = 0.0;
    let mut in_stock_count = 0usize;
    let mut fair_show_count = 0usize;

    for (sim, c) in &filtered {
        let w = (*sim / 100.0).max(0.1).powi(2);
        weight_sum += w;
        weighted_price_sum += c.price_yuan * w;
        match c.status {
            ListingStatus::InStock => in_stock_count += 1,
            ListingStatus::FairShow => fair_show_count += 1,
            ListingStatus::Unknown => {}
        }
    }

    let weighted_avg_yuan = (weight_sum > 0.0).then(|| round2(weighted_price_sum / weight_sum));
    let premium_rate_pct = median_yuan
        .filter(|&m| m > 0.0)
        .map(|m| round2((target.price_yuan - m) / m * 100.0));

    let top_samples = filtered
        .into_iter()
        .take(8)
        .map(|(sim, c)| ComparableSample {
            ordersn: c.ordersn.clone(),
            server_name: c.server_name.clone(),
            url: c.url.clone(),
            species: c.species.clone(),
            level: c.level,
            price_yuan: round2(c.price_yuan),
            status: c.status.label().to_string(),
            similarity: sim,
            skill_count: c.skills.len(),
            attack_apt: c.attack_apt,
            magic_apt: c.magic_apt,
            hp_apt: c.hp_apt,
            speed_apt: c.speed_apt,
            growth: c.growth,
            lingxing: c.lingxing,
            has_equip: c.has_equip,
            diff_notes: build_diff_notes(target, c),
        })
        .collect();

    ScopeValuation {
        scope_label: scope_label.to_string(),
        raw_fetched: candidates.len(),
        comparable_count: clean_prices.len(),
        outliers_removed,
        in_stock_count,
        fair_show_count,
        min_yuan,
        p25_yuan,
        median_yuan,
        weighted_avg_yuan,
        premium_rate_pct,
        cross_server_note,
        top_samples,
    }
}

async fn search_pet_candidates(
    session: &CbgSession,
    target: &CbgPetListing,
    server_id: Option<u32>,
    include_fair_show: bool,
    max_pages: u32,
) -> Res<Vec<CbgPetListing>> {
    let (lv_min, lv_max) = level_bracket(target.level);
    let skill_min = target.skills.len().saturating_sub(1);
    let scope_key = server_id
        .map(|id| format!("s:{id}"))
        .unwrap_or_else(|| "all".to_string());
    let cache_key = format!(
        "search:{scope_key}:{}:{lv_min}-{lv_max}:{skill_min}:{include_fair_show}",
        target.species
    );
    if let Some(cached) = cache_get::<Vec<CbgPetListing>>(&cache_key).await {
        return Ok(cached);
    }

    let client = http(&session.user_agent)?;
    let mut results = Vec::new();
    let mut seen = BTreeSet::new();

    for page in 1..=max_pages {
        cbg_throttle().await;
        let mut url = if let Some(sid) = server_id {
            format!(
                "{RECOMMD_ORIGIN}cgi-bin/recommend.py?act=recommd_by_role&server_id={sid}\
                 &search_type=search_pet&view_loc=equip_list&level_min={lv_min}&level_max={lv_max}\
                 &skill_num={skill_min}&order_by=price%20ASC&page={page}&count=15&_={}",
                now_ms()
            )
        } else {
            format!(
                "{RECOMMD_ORIGIN}cgi-bin/recommend.py?act=recommd_by_role\
                 &search_type=overall_search_pet&view_loc=overall_search&level_min={lv_min}\
                 &level_max={lv_max}&skill_num={skill_min}&order_by=price%20ASC&page={page}&count=15&_={}",
                now_ms()
            )
        };
        if include_fair_show {
            url.push_str("&fair_show_status=1");
        }

        let referer = match server_id {
            Some(sid) => format!("{CBG_ORIGIN}cgi-bin/query.py?act=query&server_id={sid}"),
            None => format!("{CBG_ORIGIN}cgi-bin/overall_search.py?act=overall_search_pet"),
        };

        let resp = client
            .get(&url)
            .header("Cookie", &session.cookie)
            .header("Referer", referer)
            .send()
            .await
            .map_err(err("检索藏宝阁召唤兽列表失败"))?;
        let status = resp.status();
        let text = resp.text().await.map_err(err("读取藏宝阁列表失败"))?;
        let body = check_cbg_response(status, &text)?;

        let Some(list) = body["equip_list"].as_array() else {
            break;
        };
        if list.is_empty() {
            break;
        }
        for item in list {
            if let Some(pet) = parse_pet_from_value(item, server_id) {
                if !include_fair_show && pet.status == ListingStatus::FairShow {
                    continue;
                }
                if seen.insert(pet.ordersn.clone()) {
                    results.push(pet);
                }
            }
        }
        let total_pages = as_u64(&body["total_pages"]).unwrap_or(1) as u32;
        if page >= total_pages {
            break;
        }
    }

    cache_set(cache_key, &results).await;
    Ok(results)
}

/// 综合分析藏宝阁召唤兽市场价值（支持本服 / 全服 / 双维度对比，含在售与公示期）
pub async fn analyze_pet_market(
    app: &AppHandle,
    raw_url: &str,
    scope: MarketScope,
    local_server_id: Option<u32>,
    include_fair_show: bool,
) -> Res<PetMarketReport> {
    let session = load_session(app)?.ok_or("请先在设置中登录藏宝阁")?;
    let target = fetch_pet_detail(app, raw_url).await?;

    let local_server = match scope {
        MarketScope::Server | MarketScope::Both => {
            let sid = local_server_id.unwrap_or(target.server_id);
            let cands = search_pet_candidates(
                &session,
                &target,
                Some(sid),
                include_fair_show,
                MAX_SERVER_PAGES,
            )
            .await?;
            Some(evaluate_market(
                &target,
                &cands,
                &format!("本服（server_id={sid}）"),
                None,
            ))
        }
        MarketScope::All => None,
    };

    let all_servers = match scope {
        MarketScope::All | MarketScope::Both => {
            let cands =
                search_pet_candidates(&session, &target, None, include_fair_show, MAX_ALL_PAGES)
                    .await?;
            Some(evaluate_market(
                &target,
                &cands,
                "全服（含跨服参考）",
                Some("全服比价不含跨服手续费；若跨服购买需额外计入藏宝阁跨服交易费。".into()),
            ))
        }
        MarketScope::Server => None,
    };

    Ok(PetMarketReport {
        target,
        local_server,
        all_servers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_pet(
        ordersn: &str,
        price_yuan: f64,
        magic_apt: u32,
        growth: f64,
        skills: &[&str],
        status: ListingStatus,
    ) -> CbgPetListing {
        let skill_vec: Vec<String> = skills.iter().map(|s| s.to_string()).collect();
        let special_skills = skill_vec
            .iter()
            .filter(|s| SPECIAL_SKILLS.contains(&s.as_str()))
            .cloned()
            .collect();
        let red_skill_count = skill_vec.iter().filter(|s| is_red_skill(s)).count();
        CbgPetListing {
            ordersn: ordersn.to_string(),
            server_id: 159,
            server_name: "珍宝阁".to_string(),
            url: format!("https://xyq.cbg.163.com/equip?s=159&eid={ordersn}"),
            species: "画魂".to_string(),
            level: 119,
            price_fen: (price_yuan * 100.0) as u64,
            price_yuan,
            status,
            role: PetRole::Magic,
            attack_apt: 1100,
            def_apt: 1200,
            hp_apt: 3800,
            magic_apt,
            speed_apt: 1150,
            dodge_apt: 1000,
            growth,
            skills: skill_vec,
            special_skills,
            red_skill_count,
            blessing_count: 2,
            lingxing: 110,
            characteristic: "顺势".to_string(),
            high_neidan_max_layer: 5,
            neidan_names: vec!["催心浪".to_string()],
            has_equip: false,
            equip_count: 0,
        }
    }

    #[test]
    fn parses_desktop_and_mobile_cbg_urls() {
        let u1 =
            parse_cbg_pet_url("https://xyq.cbg.163.com/equip?s=159&eid=20250101-159-ABC").unwrap();
        assert_eq!(u1.server_id, 159);
        assert_eq!(u1.ordersn, "20250101-159-ABC");

        let u2 = parse_cbg_pet_url(
            "https://xyq-m.cbg.163.com/cgi-bin/equipquery.py?act=buy_show_equip_info&ordersn=20250101-816-XYZ",
        )
        .unwrap();
        assert_eq!(u2.server_id, 816);
        assert_eq!(u2.ordersn, "20250101-816-XYZ");

        let u3 = parse_cbg_pet_url("https://xyq-m.cbg.163.com/#?server_id=2&eid=20250101-2-DEF")
            .unwrap();
        assert_eq!(u3.server_id, 2);
        assert_eq!(u3.ordersn, "20250101-2-DEF");

        assert!(parse_cbg_pet_url("https://example.com/equip?s=1&eid=2").is_err());
        assert!(parse_cbg_pet_url("https://xyq.cbg.163.com/equip?s=1").is_err());
    }

    #[test]
    fn parses_pet_from_json_and_html() {
        let body = json!({
            "status_code": "OK",
            "equip": {
                "game_ordersn": "20250101-159-PET1",
                "serverid": 159,
                "server_name": "珍宝阁",
                "price": 288800,
                "status": 1,
                "other_info": r#"{"pet_name":"泪妖","grade":119,"magic_aptitude":2650,"speed_aptitude":1180,"physical_aptitude":3600,"defence_aptitude":1200,"growth":1264,"lingxing":110,"cifu_num":3,"all_skill":"须弥真言|高级魔之心|高级法术暴击|高级法术波动|高级敏捷|泰山压顶"}"#
            }
        });
        let pet = parse_pet_from_value(&body, None).unwrap();
        assert_eq!(pet.species, "泪妖");
        assert_eq!(pet.price_yuan, 2888.0);
        assert_eq!(pet.status, ListingStatus::FairShow);
        assert_eq!(pet.role, PetRole::Magic);
        assert!((pet.growth - 1.264).abs() < 1e-6);
        assert_eq!(pet.special_skills, vec!["须弥真言"]);
        assert_eq!(pet.blessing_count, 3);

        let html = r#"<html><script>var equip = {"game_ordersn":"20250101-159-PET2","serverid":159,"price":150000,"status":2,"equip_desc":"{\"pet_name\":\"童子\",\"grade\":180,\"attack_aptitude\":1550,\"growth\":1.277,\"all_skill\":[\"高级连击\",\"高级必杀\",\"高级偷袭\",\"高级夜战\"]}"};</script></html>"#;
        let pet2 = parse_pet_from_html(html, None).unwrap();
        assert_eq!(pet2.species, "童子");
        assert_eq!(pet2.role, PetRole::Physical);
        assert_eq!(pet2.status, ListingStatus::InStock);
        assert_eq!(pet2.red_skill_count, 4);
    }

    #[test]
    fn similarity_and_iqr_valuation_work() {
        let target = sample_pet(
            "T0",
            3200.0,
            2600,
            1.26,
            &[
                "须弥真言",
                "高级魔之心",
                "高级法术暴击",
                "高级法术波动",
                "泰山压顶",
            ],
            ListingStatus::InStock,
        );
        let c1 = sample_pet(
            "C1",
            2800.0,
            2580,
            1.258,
            &[
                "须弥真言",
                "高级魔之心",
                "高级法术暴击",
                "高级法术波动",
                "泰山压顶",
            ],
            ListingStatus::InStock,
        );
        let c2 = sample_pet(
            "C2",
            2900.0,
            2550,
            1.25,
            &[
                "须弥真言",
                "高级魔之心",
                "高级法术暴击",
                "高级法术波动",
                "泰山压顶",
            ],
            ListingStatus::FairShow,
        );
        let c3 = sample_pet(
            "C3",
            3000.0,
            2620,
            1.262,
            &[
                "须弥真言",
                "高级魔之心",
                "高级法术暴击",
                "高级敏捷",
                "泰山压顶",
            ],
            ListingStatus::InStock,
        );
        let c4 = sample_pet(
            "C4",
            3100.0,
            2640,
            1.265,
            &[
                "须弥真言",
                "高级魔之心",
                "高级法术暴击",
                "高级法术波动",
                "泰山压顶",
            ],
            ListingStatus::InStock,
        );
        // 极端传家宝高价离群样本
        let outlier = sample_pet(
            "C5",
            18000.0,
            2610,
            1.26,
            &[
                "须弥真言",
                "高级魔之心",
                "高级法术暴击",
                "高级法术波动",
                "泰山压顶",
            ],
            ListingStatus::InStock,
        );
        // 缺少核心特殊技能，不应进入可比样本
        let non_xumi = sample_pet(
            "C6",
            500.0,
            2600,
            1.26,
            &[
                "高级魔之心",
                "高级法术暴击",
                "高级法术波动",
                "泰山压顶",
                "高级敏捷",
            ],
            ListingStatus::InStock,
        );

        let report = evaluate_market(&target, &[c1, c2, c3, c4, outlier, non_xumi], "全服", None);
        assert_eq!(report.comparable_count, 4);
        assert_eq!(report.outliers_removed, 1);
        assert_eq!(report.in_stock_count, 3);
        assert_eq!(report.fair_show_count, 1);
        assert_eq!(report.min_yuan, Some(2800.0));
        assert_eq!(report.median_yuan, Some(2950.0));
        assert!(report.weighted_avg_yuan.unwrap() < 3100.0);
        assert!(report.premium_rate_pct.unwrap() > 0.0);
    }
}
