use super::ledger::{
    bucket_start, coin_display, compute_breakdown, compute_item_ranks, fmt_local_date,
    fmt_local_datetime, is_windfall, load_ledger, local_day_start_ms, next_bucket,
    parse_date_start_ms, resolve_windfall_threshold, session_stats, Drop, LedgerDB, Session,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)]
pub enum ToolAccess {
    ReadOnly,
    ConfirmRequired,
}

#[derive(Debug, Clone)]
pub struct ToolDefinition {
    pub name: &'static str,
    pub description: &'static str,
    pub parameters: Value,
    pub access: ToolAccess,
}

pub struct ToolContext<'a> {
    pub data_dir: &'a Path,
    pub now_ms: i64,
    pub tz_offset_min: i32,
    pub builtin_names: &'a HashMap<String, String>,
}

pub struct ToolRegistry {
    tools: Vec<ToolDefinition>,
}

impl ToolRegistry {
    pub fn default_agent() -> Self {
        Self {
            tools: vec![
                ToolDefinition {
                    name: "get_overview",
                    description: "获取当前账本概览：账号列表、当前金价与点卡设置、今日统计、当前是否正在刷本、总场次/物品/待办数量。",
                    parameters: json!({
                        "type": "object",
                        "properties": {},
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "query_sessions",
                    description: "按条件检索历史刷本场次（按开始时间倒序），返回匹配场次的汇总统计与场次列表摘要。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "from_date": { "type": "string", "description": "起始日期 YYYY-MM-DD（含）" },
                            "to_date": { "type": "string", "description": "结束日期 YYYY-MM-DD（含）" },
                            "keyword": { "type": "string", "description": "按场次备注或掉落物品名称关键词过滤" },
                            "only_loss": { "type": "boolean", "description": "是否仅查看净收益为负的亏损场次" },
                            "include_active": { "type": "boolean", "description": "是否包含正在进行的场次，默认 true" },
                            "limit": { "type": "integer", "description": "返回条数上限，默认 20，最大 50" },
                            "offset": { "type": "integer", "description": "分页偏移量，默认 0" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "get_session_detail",
                    description: "根据 session_id 获取单场刷本的完整明细，包括参与账号、各号在线时段、每笔金币与物品掉落记录。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "session_id": { "type": "string", "description": "场次 ID" }
                        },
                        "required": ["session_id"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "query_analysis",
                    description: "获取周期统计分析（与统计分析页口径一致）：总收益、点卡成本、净收益、常规收益 vs 偶然高价值收益、分桶趋势、物品掉落排行。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "range": {
                                "type": "string",
                                "enum": ["7d", "30d", "90d", "1y", "all"],
                                "description": "预设时间范围，默认 30d；若提供 from_date/to_date 则优先按自定义日期"
                            },
                            "granularity": {
                                "type": "string",
                                "enum": ["day", "week", "month"],
                                "description": "分桶粒度：day / week / month"
                            },
                            "from_date": { "type": "string", "description": "自定义起始日期 YYYY-MM-DD（含）" },
                            "to_date": { "type": "string", "description": "自定义结束日期 YYYY-MM-DD（含）" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "query_items",
                    description: "查询物品库与个人估值（含用户自定义物品和已设置估值的系统物品）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "keyword": { "type": "string", "description": "物品名称关键词" },
                            "limit": { "type": "integer", "description": "返回条数上限，默认 50，最大 150" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "query_todos_and_gold",
                    description: "查询日历待办事项与金价变动历史记录。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "only_pending": { "type": "boolean", "description": "是否仅返回未完成待办，默认 false" },
                            "date": { "type": "string", "description": "按待办日期 YYYY-MM-DD 过滤" },
                            "gold_limit": { "type": "integer", "description": "返回最近多少条金价记录，默认 20" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
            ],
        }
    }

    pub fn definitions(&self) -> &[ToolDefinition] {
        &self.tools
    }

    pub fn execute(
        &self,
        ctx: &ToolContext<'_>,
        name: &str,
        args: &Value,
    ) -> Result<Value, String> {
        let Some(spec) = self.tools.iter().find(|t| t.name == name) else {
            return Err(format!("未知工具: {name}"));
        };
        if spec.access != ToolAccess::ReadOnly {
            return Err("该写操作工具需要用户确认后才能执行".into());
        }
        let db = load_ledger(ctx.data_dir)?;
        match name {
            "get_overview" => exec_get_overview(ctx, &db),
            "query_sessions" => exec_query_sessions(ctx, &db, args),
            "get_session_detail" => exec_get_session_detail(ctx, &db, args),
            "query_analysis" => exec_query_analysis(ctx, &db, args),
            "query_items" => exec_query_items(ctx, &db, args),
            "query_todos_and_gold" => exec_query_todos_and_gold(ctx, &db, args),
            _ => Err(format!("未实现的工具: {name}")),
        }
    }
}

fn exec_get_overview(ctx: &ToolContext<'_>, db: &LedgerDB) -> Result<Value, String> {
    let today_start = local_day_start_ms(ctx.now_ms, ctx.tz_offset_min);
    let today_sessions: Vec<&Session> = db
        .sessions
        .iter()
        .filter(|s| s.start_at >= today_start)
        .collect();
    let threshold = resolve_windfall_threshold(db, ctx.now_ms);
    let today_bd = compute_breakdown(&today_sessions, threshold, ctx.now_ms);
    let active = db.sessions.iter().find(|s| s.end_at.is_none());

    let unit_price = if db.settings.gold_price > 0.0 {
        10_000.0 / db.settings.gold_price
    } else {
        0.0
    };

    Ok(json!({
        "now": fmt_local_datetime(ctx.now_ms, ctx.tz_offset_min),
        "accounts": db.accounts.iter().map(|a| json!({
            "id": a.id,
            "name": a.name,
            "defaultSelected": a.default_selected,
        })).collect::<Vec<_>>(),
        "settings": {
            "goldPrice": db.settings.gold_price,
            "goldPriceDisplay": format!("1 元 = {}", coin_display(db.settings.gold_price)),
            "unitPriceYuanPerWan": ((unit_price * 10000.0).round() / 10000.0),
            "pointsPerYuan": db.settings.points_per_yuan,
            "pointsPerHour": db.settings.points_per_hour,
            "coinPerPoint": db.settings.coin_per_point,
            "coinPerPointDisplay": coin_display(db.settings.coin_per_point),
            "cbgServer": db.settings.cbg_server.as_ref().map(|s| format!("{} · {}", s.area_name, s.name)),
            "windfallThreshold": if threshold.is_finite() { Some(coin_display(threshold)) } else { None },
        },
        "today": {
            "sessionCount": today_bd.count,
            "duration": today_bd.duration_text,
            "points": today_bd.points,
            "costDisplay": coin_display(today_bd.cost),
            "incomeDisplay": coin_display(today_bd.income),
            "profitDisplay": coin_display(today_bd.profit),
        },
        "activeSession": active.map(|s| {
            let st = session_stats(s, ctx.now_ms);
            json!({
                "id": s.id,
                "startAt": fmt_local_datetime(s.start_at, ctx.tz_offset_min),
                "duration": st.duration_text,
                "accounts": s.accounts.iter().map(|a| &a.name).collect::<Vec<_>>(),
                "dropsCount": s.drops.len(),
                "incomeDisplay": coin_display(st.income),
                "profitDisplay": coin_display(st.profit),
                "note": s.note,
            })
        }),
        "totals": {
            "sessionsCount": db.sessions.len(),
            "customItemsCount": db.items.len(),
            "builtinValuedCount": db.builtin_values.len(),
            "pendingTodosCount": db.todos.iter().filter(|t| !t.done).count(),
        }
    }))
}

fn exec_query_sessions(
    ctx: &ToolContext<'_>,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let from_ms = args
        .get("from_date")
        .and_then(|v| v.as_str())
        .and_then(|s| parse_date_start_ms(s, ctx.tz_offset_min));
    let to_ms = args
        .get("to_date")
        .and_then(|v| v.as_str())
        .and_then(|s| parse_date_start_ms(s, ctx.tz_offset_min))
        .map(|ms| ms + 86_400_000);
    let keyword = args
        .get("keyword")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let only_loss = args
        .get("only_loss")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let include_active = args
        .get("include_active")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(20)
        .clamp(1, 50) as usize;
    let offset = args.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;

    let mut matched: Vec<&Session> = db
        .sessions
        .iter()
        .filter(|s| {
            if !include_active && s.end_at.is_none() {
                return false;
            }
            if let Some(f) = from_ms {
                if s.start_at < f {
                    return false;
                }
            }
            if let Some(t) = to_ms {
                if s.start_at >= t {
                    return false;
                }
            }
            if let Some(kw) = &keyword {
                let note_hit = s.note.to_lowercase().contains(kw);
                let drop_hit = s.drops.iter().any(|d| match d {
                    Drop::Item {
                        item_name, note, ..
                    } => {
                        item_name.to_lowercase().contains(kw)
                            || note
                                .as_deref()
                                .map(|n| n.to_lowercase().contains(kw))
                                .unwrap_or(false)
                    }
                    Drop::Coin { note, .. } => note
                        .as_deref()
                        .map(|n| n.to_lowercase().contains(kw))
                        .unwrap_or(false),
                });
                if !note_hit && !drop_hit {
                    return false;
                }
            }
            !(only_loss && session_stats(s, ctx.now_ms).profit >= 0.0)
        })
        .collect();

    matched.sort_by_key(|a| std::cmp::Reverse(a.start_at));
    let threshold = resolve_windfall_threshold(db, ctx.now_ms);
    let summary = compute_breakdown(&matched, threshold, ctx.now_ms);
    let total = matched.len();

    let items: Vec<Value> = matched
        .into_iter()
        .skip(offset)
        .take(limit)
        .map(|s| {
            let st = session_stats(s, ctx.now_ms);
            json!({
                "id": s.id,
                "startAt": fmt_local_datetime(s.start_at, ctx.tz_offset_min),
                "endAt": s.end_at.map(|e| fmt_local_datetime(e, ctx.tz_offset_min)),
                "status": if s.end_at.is_none() { "进行中" } else { "已结束" },
                "duration": st.duration_text,
                "accounts": s.accounts.iter().map(|a| &a.name).collect::<Vec<_>>(),
                "points": st.points,
                "costDisplay": coin_display(st.cost),
                "incomeDisplay": coin_display(st.income),
                "profitDisplay": coin_display(st.profit),
                "dropsCount": s.drops.len(),
                "note": s.note,
            })
        })
        .collect();

    Ok(json!({
        "totalMatched": total,
        "offset": offset,
        "returned": items.len(),
        "summary": {
            "count": summary.count,
            "duration": summary.duration_text,
            "points": summary.points,
            "costDisplay": coin_display(summary.cost),
            "incomeDisplay": coin_display(summary.income),
            "profitDisplay": coin_display(summary.profit),
            "regularDisplay": coin_display(summary.regular),
            "windfallDisplay": coin_display(summary.windfall),
            "stableProfitDisplay": coin_display(summary.stable),
        },
        "sessions": items,
    }))
}

fn exec_get_session_detail(
    ctx: &ToolContext<'_>,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let sid = args
        .get("session_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 session_id".to_string())?;
    let s = db
        .sessions
        .iter()
        .find(|s| s.id == sid)
        .ok_or_else(|| format!("找不到场次: {sid}"))?;
    let st = session_stats(s, ctx.now_ms);
    let threshold = resolve_windfall_threshold(db, ctx.now_ms);

    let drops: Vec<Value> = s
        .drops
        .iter()
        .map(|d| match d {
            Drop::Coin {
                id,
                time,
                note,
                coins,
            } => json!({
                "id": id,
                "kind": "coin",
                "time": fmt_local_datetime(*time, ctx.tz_offset_min),
                "amountDisplay": coin_display(*coins),
                "note": note,
            }),
            Drop::Item {
                id,
                time,
                note,
                item_id,
                item_name,
                qty,
                unit_value,
            } => json!({
                "id": id,
                "kind": "item",
                "time": fmt_local_datetime(*time, ctx.tz_offset_min),
                "itemId": item_id,
                "itemName": item_name,
                "qty": qty,
                "unitValueDisplay": coin_display(*unit_value),
                "totalValueDisplay": coin_display(qty * unit_value),
                "isWindfall": is_windfall(d, threshold),
                "note": note,
            }),
        })
        .collect();

    Ok(json!({
        "id": s.id,
        "startAt": fmt_local_datetime(s.start_at, ctx.tz_offset_min),
        "endAt": s.end_at.map(|e| fmt_local_datetime(e, ctx.tz_offset_min)),
        "pointsPerHour": s.points_per_hour,
        "coinPerPoint": s.coin_per_point,
        "pointsOverride": s.points_override,
        "note": s.note,
        "stats": {
            "duration": st.duration_text,
            "points": st.points,
            "costDisplay": coin_display(st.cost),
            "coinIncomeDisplay": coin_display(st.coin_income),
            "itemIncomeDisplay": coin_display(st.item_income),
            "incomeDisplay": coin_display(st.income),
            "profitDisplay": coin_display(st.profit),
        },
        "accounts": s.accounts.iter().map(|a| json!({
            "id": a.id,
            "name": a.name,
            "spans": a.spans.as_ref().map(|list| list.iter().map(|sp| json!({
                "from": sp.from.map(|t| fmt_local_datetime(t, ctx.tz_offset_min)),
                "to": sp.to.map(|t| fmt_local_datetime(t, ctx.tz_offset_min)),
            })).collect::<Vec<_>>()),
        })).collect::<Vec<_>>(),
        "drops": drops,
    }))
}

fn exec_query_analysis(
    ctx: &ToolContext<'_>,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let range = args.get("range").and_then(|v| v.as_str()).unwrap_or("30d");
    let gran = args
        .get("granularity")
        .and_then(|v| v.as_str())
        .unwrap_or(match range {
            "90d" => "week",
            "1y" | "all" => "month",
            _ => "day",
        });

    let today_end = local_day_start_ms(ctx.now_ms, ctx.tz_offset_min) + 86_400_000;
    let custom_from = args
        .get("from_date")
        .and_then(|v| v.as_str())
        .and_then(|s| parse_date_start_ms(s, ctx.tz_offset_min));
    let custom_to = args
        .get("to_date")
        .and_then(|v| v.as_str())
        .and_then(|s| parse_date_start_ms(s, ctx.tz_offset_min))
        .map(|ms| ms + 86_400_000);

    let to = custom_to.unwrap_or(today_end);
    let from = custom_from.unwrap_or_else(|| match range {
        "7d" => to - 7 * 86_400_000,
        "30d" => to - 30 * 86_400_000,
        "90d" => to - 90 * 86_400_000,
        "1y" => to - 365 * 86_400_000,
        _ => db
            .sessions
            .iter()
            .map(|s| s.start_at)
            .min()
            .unwrap_or(to - 86_400_000),
    });

    let threshold = resolve_windfall_threshold(db, ctx.now_ms);
    let ranged: Vec<&Session> = db
        .sessions
        .iter()
        .filter(|s| s.end_at.is_some() && s.start_at >= from && s.start_at < to)
        .collect();
    let total = compute_breakdown(&ranged, threshold, ctx.now_ms);

    let mut buckets = Vec::new();
    let mut b_start = bucket_start(from, gran, ctx.tz_offset_min);
    while b_start < to {
        let b_end = next_bucket(b_start, gran, ctx.tz_offset_min);
        let in_b: Vec<&Session> = ranged
            .iter()
            .copied()
            .filter(|s| s.start_at >= b_start && s.start_at < b_end)
            .collect();
        if !in_b.is_empty() {
            let bd = compute_breakdown(&in_b, threshold, ctx.now_ms);
            buckets.push(json!({
                "period": format!("{} ~ {}", fmt_local_date(b_start, ctx.tz_offset_min), fmt_local_date(b_end - 1, ctx.tz_offset_min)),
                "count": bd.count,
                "duration": bd.duration_text,
                "costDisplay": coin_display(bd.cost),
                "incomeDisplay": coin_display(bd.income),
                "profitDisplay": coin_display(bd.profit),
                "stableProfitDisplay": coin_display(bd.stable),
                "windfallDisplay": coin_display(bd.windfall),
            }));
        }
        b_start = b_end;
    }

    let item_ranks: Vec<Value> = compute_item_ranks(&ranged, threshold)
        .into_iter()
        .take(20)
        .map(|r| {
            json!({
                "name": r.name,
                "qty": r.qty,
                "valueDisplay": r.value_display,
                "sessionHits": r.session_hits,
                "windfall": r.windfall,
            })
        })
        .collect();

    Ok(json!({
        "fromDate": fmt_local_date(from, ctx.tz_offset_min),
        "toDate": fmt_local_date(to - 1, ctx.tz_offset_min),
        "granularity": gran,
        "windfallThresholdDisplay": if threshold.is_finite() { Some(coin_display(threshold)) } else { None },
        "total": {
            "count": total.count,
            "duration": total.duration_text,
            "points": total.points,
            "costDisplay": coin_display(total.cost),
            "coinDisplay": coin_display(total.coin),
            "regularDisplay": coin_display(total.regular),
            "windfallDisplay": coin_display(total.windfall),
            "incomeDisplay": coin_display(total.income),
            "profitDisplay": coin_display(total.profit),
            "stableProfitDisplay": coin_display(total.stable),
        },
        "nonEmptyBuckets": buckets,
        "topItems": item_ranks,
    }))
}

fn exec_query_items(ctx: &ToolContext<'_>, db: &LedgerDB, args: &Value) -> Result<Value, String> {
    let keyword = args
        .get("keyword")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(50)
        .clamp(1, 150) as usize;

    let mut rows: Vec<Value> = Vec::new();
    for it in &db.items {
        if let Some(kw) = &keyword {
            if !it.name.to_lowercase().contains(kw) {
                continue;
            }
        }
        rows.push(json!({
            "id": it.id,
            "name": it.name,
            "origin": it.origin.as_deref().unwrap_or("user"),
            "valueDisplay": coin_display(it.value),
            "value": it.value,
        }));
    }

    let mut sys_ids: Vec<(&String, &f64)> = db.builtin_values.iter().collect();
    sys_ids.sort_by(|a, b| a.0.cmp(b.0));
    for (id, val) in sys_ids {
        let name = ctx
            .builtin_names
            .get(id)
            .cloned()
            .unwrap_or_else(|| id.clone());
        if let Some(kw) = &keyword {
            if !name.to_lowercase().contains(kw) && !id.to_lowercase().contains(kw) {
                continue;
            }
        }
        rows.push(json!({
            "id": id,
            "name": name,
            "origin": "system",
            "valueDisplay": coin_display(*val),
            "value": val,
        }));
    }

    let total = rows.len();
    rows.truncate(limit);
    Ok(json!({
        "totalMatched": total,
        "items": rows,
    }))
}

fn exec_query_todos_and_gold(
    ctx: &ToolContext<'_>,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let only_pending = args
        .get("only_pending")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let date_filter = args
        .get("date")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let gold_limit = args
        .get("gold_limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(20)
        .clamp(1, 50) as usize;

    let mut todos: Vec<Value> = db
        .todos
        .iter()
        .filter(|t| {
            if only_pending && t.done {
                return false;
            }
            if let Some(df) = &date_filter {
                if &t.date != df {
                    return false;
                }
            }
            true
        })
        .map(|t| {
            json!({
                "id": t.id,
                "date": t.date,
                "text": t.text,
                "done": t.done,
            })
        })
        .collect();
    todos.truncate(80);

    let gold_history: Vec<Value> = db
        .settings
        .gold_history
        .iter()
        .take(gold_limit)
        .map(|g| {
            let unit = if g.price > 0.0 {
                10_000.0 / g.price
            } else {
                0.0
            };
            json!({
                "time": fmt_local_datetime(g.time, ctx.tz_offset_min),
                "price": g.price,
                "priceDisplay": format!("1 元 = {}", coin_display(g.price)),
                "unitPriceYuanPerWan": (unit * 10000.0).round() / 10000.0,
                "source": g.source,
            })
        })
        .collect();

    Ok(json!({
        "todos": todos,
        "goldHistory": gold_history,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn registry_executes_overview_on_empty_dir() {
        let dir = std::env::temp_dir().join(format!(
            "mhxy-ai-tools-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let reg = ToolRegistry::default_agent();
        let names = HashMap::new();
        let ctx = ToolContext {
            data_dir: &dir,
            now_ms: 1_764_633_600_000,
            tz_offset_min: 480,
            builtin_names: &names,
        };
        let res = reg.execute(&ctx, "get_overview", &json!({})).unwrap();
        assert_eq!(res["totals"]["sessionsCount"], 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
