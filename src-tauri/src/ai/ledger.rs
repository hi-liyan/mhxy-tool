use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

const DATA_FILE: &str = "data.json";
const AUTH_FILE: &str = "auth_session.json";
const WAN: f64 = 10_000.0;
const YI: f64 = 100_000_000.0;

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub default_selected: bool,
    pub profile: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Pet {
    pub id: String,
    pub name: String,
    pub profile: Option<serde_json::Value>,
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub value: f64,
    pub created_at: i64,
    pub description: Option<String>,
    pub origin: Option<String>,
    pub template_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GoldRecord {
    pub time: i64,
    pub price: f64,
    pub source: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CbgServer {
    pub id: i64,
    pub name: String,
    pub area_name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub coin_per_point: f64,
    pub points_per_hour: f64,
    pub gold_price: f64,
    pub points_per_yuan: f64,
    pub cbg_server: Option<CbgServer>,
    pub gold_history: Vec<GoldRecord>,
    pub windfall_threshold: Option<f64>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            coin_per_point: 30_000.0,
            points_per_hour: 6.0,
            gold_price: 300_000.0,
            points_per_yuan: 10.0,
            cbg_server: None,
            gold_history: Vec::new(),
            windfall_threshold: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Drop {
    Coin {
        id: String,
        time: i64,
        #[serde(default)]
        note: Option<String>,
        coins: f64,
    },
    #[serde(rename_all = "camelCase")]
    Item {
        id: String,
        time: i64,
        #[serde(default)]
        note: Option<String>,
        item_id: String,
        item_name: String,
        qty: f64,
        unit_value: f64,
    },
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AccountSpan {
    pub from: Option<i64>,
    pub to: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionAccount {
    pub id: String,
    pub name: String,
    pub spans: Option<Vec<AccountSpan>>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Session {
    pub id: String,
    pub start_at: i64,
    pub end_at: Option<i64>,
    pub accounts: Vec<SessionAccount>,
    pub points_per_hour: f64,
    pub coin_per_point: f64,
    pub points_override: Option<f64>,
    pub drops: Vec<Drop>,
    pub note: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TodoItem {
    pub id: String,
    pub date: String,
    pub text: String,
    pub done: bool,
    pub created_at: i64,
    pub kind: String,
}

impl TodoItem {
    pub fn normalized_kind(&self) -> &'static str {
        if self.kind == "note" {
            "note"
        } else {
            "reminder"
        }
    }

    pub fn is_reminder(&self) -> bool {
        self.normalized_kind() == "reminder"
    }

    pub fn kind_label(&self) -> &'static str {
        if self.is_reminder() {
            "提醒事项"
        } else {
            "备注项"
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LedgerDB {
    pub version: u32,
    pub settings: Settings,
    pub accounts: Vec<Account>,
    pub pets: Vec<Pet>,
    pub items: Vec<Item>,
    pub builtin_values: HashMap<String, f64>,
    pub sessions: Vec<Session>,
    pub todos: Vec<TodoItem>,
}

#[derive(Debug, Deserialize)]
struct AuthUserRef {
    id: i64,
}

#[derive(Debug, Deserialize)]
struct AuthSessionRef {
    user: AuthUserRef,
}

#[derive(Debug, Deserialize)]
struct CloudStateSnapshot {
    snapshot: LedgerDB,
}

pub fn load_ledger(data_dir: &Path) -> Result<LedgerDB, String> {
    // 登录云同步后，前端只把最新账本写入 cloud_state_<userId>.json 的 snapshot，不更新旧的 data.json
    let auth_path = data_dir.join(AUTH_FILE);
    if auth_path.exists() {
        if let Ok(auth_text) = fs::read_to_string(&auth_path) {
            if let Ok(auth) = serde_json::from_str::<AuthSessionRef>(&auth_text) {
                let cloud_path = data_dir.join(format!("cloud_state_{}.json", auth.user.id));
                if cloud_path.exists() {
                    let text = fs::read_to_string(&cloud_path)
                        .map_err(|e| format!("读取云同步账本缓存失败: {e}"))?;
                    let state: CloudStateSnapshot = serde_json::from_str(&text)
                        .map_err(|e| format!("解析云同步账本缓存失败: {e}"))?;
                    return Ok(state.snapshot);
                }
            }
        }
    }

    let path = data_dir.join(DATA_FILE);
    if !path.exists() {
        return Ok(LedgerDB::default());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取记账数据失败: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("解析记账数据失败: {e}"))
}

// ---------- 格式化 ----------

fn trim_num(n: f64, digits: usize) -> String {
    let s = format!("{n:.digits$}");
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s
    }
}

pub fn fmt_coin(n: f64) -> String {
    let a = n.abs();
    let sign = if n < 0.0 && a.round() > 0.0 { "-" } else { "" };
    if a >= YI {
        format!("{sign}{}亿", trim_num(a / YI, 2))
    } else if a >= WAN {
        let digits = if a >= 1_000.0 * WAN { 0 } else { 1 };
        format!("{sign}{}万", trim_num(a / WAN, digits))
    } else {
        format!("{sign}{}", a.round() as i64)
    }
}

pub fn coin_display(n: f64) -> String {
    format!("{} ({})", n.round() as i64, fmt_coin(n))
}

pub fn fmt_duration(ms: i64) -> String {
    let mins = ((ms.max(0) as f64) / 60_000.0).round() as i64;
    let h = mins / 60;
    let m = mins % 60;
    if h == 0 {
        format!("{m}分钟")
    } else if m == 0 {
        format!("{h}小时")
    } else {
        format!("{h}小时{m}分")
    }
}

// ---------- 本地时间工具（不依赖外部时区库） ----------

fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
    (year, m as u32, d as u32)
}

fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = m as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + (doe as i64) - 719_468
}

pub fn local_ymd_hm(ms: i64, tz_offset_min: i32) -> (i32, u32, u32, u32, u32) {
    let local_sec = ms.div_euclid(1000) + (tz_offset_min as i64) * 60;
    let days = local_sec.div_euclid(86_400);
    let sec_of_day = local_sec.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let hh = (sec_of_day / 3600) as u32;
    let mm = ((sec_of_day % 3600) / 60) as u32;
    (y, m, d, hh, mm)
}

pub fn fmt_local_datetime(ms: i64, tz_offset_min: i32) -> String {
    let (y, m, d, hh, mm) = local_ymd_hm(ms, tz_offset_min);
    format!("{y}-{m:02}-{d:02} {hh:02}:{mm:02}")
}

pub fn fmt_local_date(ms: i64, tz_offset_min: i32) -> String {
    let (y, m, d, _, _) = local_ymd_hm(ms, tz_offset_min);
    format!("{y}-{m:02}-{d:02}")
}

pub fn local_day_start_ms(ms: i64, tz_offset_min: i32) -> i64 {
    let local_ms = ms + (tz_offset_min as i64) * 60_000;
    let day_ms = local_ms.div_euclid(86_400_000) * 86_400_000;
    day_ms - (tz_offset_min as i64) * 60_000
}

pub fn parse_date_start_ms(ymd: &str, tz_offset_min: i32) -> Option<i64> {
    let parts: Vec<&str> = ymd.trim().split('-').collect();
    if parts.len() != 3 {
        return None;
    }
    let y: i32 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    let d: u32 = parts[2].parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let days = days_from_civil(y, m, d);
    Some(days * 86_400_000 - (tz_offset_min as i64) * 60_000)
}

/// 星期几：0 = 周一 .. 6 = 周日
fn weekday_mon0(ms: i64, tz_offset_min: i32) -> i64 {
    let local_sec = ms.div_euclid(1000) + (tz_offset_min as i64) * 60;
    let days = local_sec.div_euclid(86_400);
    // 1970-01-01 是周四 (3)
    (days + 3).rem_euclid(7)
}

// ---------- 场次与在线时长计算（对齐 sessionTime.ts + utils.ts） ----------

fn session_window(s: &Session, now: i64) -> (i64, i64) {
    let end = s.start_at.max(s.end_at.unwrap_or(now));
    (s.start_at, end)
}

fn resolve_spans(s: &Session, a: &SessionAccount, now: i64) -> Vec<(i64, i64)> {
    let (start, end) = session_window(s, now);
    let Some(spans) = &a.spans else {
        return if end > start {
            vec![(start, end)]
        } else {
            vec![]
        };
    };
    let mut out = Vec::new();
    for sp in spans {
        let from = start.max(sp.from.unwrap_or(start));
        let to = end.min(sp.to.unwrap_or(end));
        if to > from {
            out.push((from, to));
        }
    }
    out
}

fn union_intervals(mut list: Vec<(i64, i64)>) -> Vec<(i64, i64)> {
    list.sort_by_key(|x| x.0);
    let mut out: Vec<(i64, i64)> = Vec::new();
    for (a, b) in list {
        if let Some(last) = out.last_mut() {
            if a <= last.1 {
                last.1 = last.1.max(b);
                continue;
            }
        }
        out.push((a, b));
    }
    out
}

fn intervals_len(list: &[(i64, i64)]) -> i64 {
    list.iter().map(|(a, b)| b - a).sum()
}

pub fn session_duration(s: &Session, now: i64) -> i64 {
    let all: Vec<(i64, i64)> = s
        .accounts
        .iter()
        .flat_map(|a| resolve_spans(s, a, now))
        .collect();
    intervals_len(&union_intervals(all))
}

pub fn account_hours(s: &Session, now: i64) -> f64 {
    let total_ms: i64 = s
        .accounts
        .iter()
        .map(|a| intervals_len(&resolve_spans(s, a, now)))
        .sum();
    (total_ms as f64) / 3_600_000.0
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionStats {
    pub duration_ms: i64,
    pub duration_text: String,
    pub points: f64,
    pub cost: f64,
    pub coin_income: f64,
    pub item_income: f64,
    pub income: f64,
    pub profit: f64,
}

pub fn session_stats(s: &Session, now: i64) -> SessionStats {
    let duration_ms = session_duration(s, now);
    let points = s
        .points_override
        .unwrap_or_else(|| account_hours(s, now) * s.points_per_hour);
    let cost = (points * s.coin_per_point).round();
    let mut coin_income = 0.0;
    let mut item_income = 0.0;
    for d in &s.drops {
        match d {
            Drop::Coin { coins, .. } => coin_income += coins,
            Drop::Item {
                qty, unit_value, ..
            } => item_income += qty * unit_value,
        }
    }
    let income = coin_income + item_income;
    SessionStats {
        duration_ms,
        duration_text: fmt_duration(duration_ms),
        points: (points * 10.0).round() / 10.0,
        cost,
        coin_income,
        item_income,
        income,
        profit: income - cost,
    }
}

// ---------- 分析口径（对齐 analysis.ts） ----------

pub fn resolve_windfall_threshold(db: &LedgerDB, now: i64) -> f64 {
    if let Some(t) = db.settings.windfall_threshold {
        return t;
    }
    let mut incomes: Vec<f64> = db
        .sessions
        .iter()
        .filter(|s| s.end_at.is_some())
        .map(|s| session_stats(s, now).income)
        .filter(|&v| v > 0.0)
        .collect();
    if incomes.is_empty() {
        return f64::INFINITY;
    }
    incomes.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let n = incomes.len();
    if n % 2 == 1 {
        incomes[n / 2]
    } else {
        (incomes[n / 2 - 1] + incomes[n / 2]) / 2.0
    }
}

pub fn is_windfall(d: &Drop, threshold: f64) -> bool {
    match d {
        Drop::Item { unit_value, .. } => *unit_value > 0.0 && *unit_value >= threshold,
        _ => false,
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Breakdown {
    pub count: usize,
    pub duration_ms: i64,
    pub duration_text: String,
    pub points: f64,
    pub cost: f64,
    pub coin: f64,
    pub regular: f64,
    pub windfall: f64,
    pub income: f64,
    pub profit: f64,
    pub stable: f64,
}

pub fn compute_breakdown(sessions: &[&Session], threshold: f64, now: i64) -> Breakdown {
    let mut b = Breakdown::default();
    for s in sessions {
        let st = session_stats(s, now);
        b.count += 1;
        b.duration_ms += st.duration_ms;
        b.points += st.points;
        b.cost += st.cost;
        for d in &s.drops {
            match d {
                Drop::Coin { coins, .. } => b.coin += coins,
                Drop::Item {
                    qty, unit_value, ..
                } => {
                    let v = qty * unit_value;
                    if is_windfall(d, threshold) {
                        b.windfall += v;
                    } else {
                        b.regular += v;
                    }
                }
            }
        }
    }
    b.duration_text = fmt_duration(b.duration_ms);
    b.points = (b.points * 10.0).round() / 10.0;
    b.income = b.coin + b.regular + b.windfall;
    b.profit = b.income - b.cost;
    b.stable = b.profit - b.windfall;
    b
}

pub fn bucket_start(ms: i64, gran: &str, tz_offset_min: i32) -> i64 {
    let day = local_day_start_ms(ms, tz_offset_min);
    match gran {
        "week" => {
            let wd = weekday_mon0(day, tz_offset_min);
            day - wd * 86_400_000
        }
        "month" => {
            let (y, m, _, _, _) = local_ymd_hm(day, tz_offset_min);
            parse_date_start_ms(&format!("{y}-{m:02}-01"), tz_offset_min).unwrap_or(day)
        }
        _ => day,
    }
}

pub fn next_bucket(start: i64, gran: &str, tz_offset_min: i32) -> i64 {
    match gran {
        "week" => start + 7 * 86_400_000,
        "month" => {
            let (y, m, _, _, _) = local_ymd_hm(start, tz_offset_min);
            let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
            parse_date_start_ms(&format!("{ny}-{nm:02}-01"), tz_offset_min)
                .unwrap_or(start + 30 * 86_400_000)
        }
        _ => start + 86_400_000,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ItemRank {
    pub item_id: String,
    pub name: String,
    pub qty: f64,
    pub value: f64,
    pub value_display: String,
    pub session_hits: usize,
    pub windfall: bool,
}

pub fn compute_item_ranks(sessions: &[&Session], threshold: f64) -> Vec<ItemRank> {
    let mut map: HashMap<String, ItemRank> = HashMap::new();
    for s in sessions {
        let mut seen = HashSet::new();
        for d in &s.drops {
            if let Drop::Item {
                item_id,
                item_name,
                qty,
                unit_value,
                ..
            } = d
            {
                let entry = map.entry(item_id.clone()).or_insert_with(|| ItemRank {
                    item_id: item_id.clone(),
                    name: item_name.clone(),
                    qty: 0.0,
                    value: 0.0,
                    value_display: String::new(),
                    session_hits: 0,
                    windfall: false,
                });
                entry.qty += qty;
                entry.value += qty * unit_value;
                if is_windfall(d, threshold) {
                    entry.windfall = true;
                }
                if seen.insert(item_id.clone()) {
                    entry.session_hits += 1;
                }
            }
        }
    }
    let mut list: Vec<ItemRank> = map
        .into_values()
        .map(|mut e| {
            e.value_display = coin_display(e.value);
            e
        })
        .collect();
    list.sort_by(|a, b| {
        b.value
            .partial_cmp(&a.value)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn union_intervals_merges_overlapping_spans() {
        let merged = union_intervals(vec![(100, 300), (200, 500), (700, 900)]);
        assert_eq!(merged, vec![(100, 500), (700, 900)]);
        assert_eq!(intervals_len(&merged), 600);
    }

    #[test]
    fn fmt_coin_matches_frontend_units() {
        assert_eq!(fmt_coin(0.0), "0");
        assert_eq!(fmt_coin(151_515.0), "15.2万");
        assert_eq!(fmt_coin(12_340_000.0), "1234万");
        assert_eq!(fmt_coin(123_400_000.0), "1.23亿");
    }

    #[test]
    fn date_roundtrip_utc8() {
        let ms = parse_date_start_ms("2026-12-02", 480).unwrap();
        assert_eq!(fmt_local_datetime(ms, 480), "2026-12-02 00:00");
    }

    #[test]
    fn load_ledger_prefers_cloud_state_when_logged_in() {
        let dir = std::env::temp_dir().join(format!("mhxy-ledger-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        fs::write(
            dir.join(DATA_FILE),
            r#"{"version":1,"sessions":[{"id":"local-old","startAt":1000,"endAt":2000,"note":"旧本地"}]}"#,
        )
        .unwrap();
        fs::write(dir.join(AUTH_FILE), r#"{"user":{"id":42}}"#).unwrap();
        fs::write(
            dir.join("cloud_state_42.json"),
            r#"{"userId":42,"syncedRevision":157,"snapshot":{"version":1,"sessions":[{"id":"cloud-new","startAt":3000,"endAt":4000,"note":"乌鸡国 + 抓鬼31对"}]},"pendingBatches":[]}"#,
        )
        .unwrap();

        let db = load_ledger(&dir).unwrap();
        assert_eq!(db.sessions.len(), 1);
        assert_eq!(db.sessions[0].id, "cloud-new");
        assert_eq!(db.sessions[0].note, "乌鸡国 + 抓鬼31对");

        // 未登录时回退到 data.json
        fs::remove_file(dir.join(AUTH_FILE)).unwrap();
        let local_db = load_ledger(&dir).unwrap();
        assert_eq!(local_db.sessions[0].id, "local-old");

        let _ = fs::remove_dir_all(&dir);
    }
}
