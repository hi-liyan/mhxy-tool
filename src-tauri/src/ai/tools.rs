use super::ledger::{
    bucket_start, coin_display, compute_breakdown, compute_item_ranks, fmt_local_date,
    fmt_local_datetime, is_windfall, load_ledger, local_day_start_ms, next_bucket,
    parse_date_start_ms, resolve_windfall_threshold, session_stats, Drop, LedgerDB, Session,
};
use crate::notes::{
    category_label, get_note as load_note_by_id, normalize_category,
    search_notes as query_notes_store, NoteSearchQuery,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use tauri::AppHandle;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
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
                    description: "获取当前账本概览：账号列表、当前金价与点卡设置、今日统计、当前是否正在刷本、总场次/物品/日历提醒与备注数量。",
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
                    description: "查询物品库与系统物品目录（含用户自定义物品、已估值和未估值的系统内置物品）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "keyword": { "type": "string", "description": "物品名称关键词" },
                            "include_unvalued": { "type": "boolean", "description": "是否包含尚未设置个人估值的系统内置物品；传入关键词时默认 true，未传关键词时默认 false" },
                            "limit": { "type": "integer", "description": "返回条数上限，默认 50，最大 150" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "query_todos_and_gold",
                    description: "查询日历提醒事项、日历备注项与本地金价变动历史记录。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "kind": {
                                "type": "string",
                                "enum": ["all", "reminder", "note"],
                                "description": "事项类型过滤：all(全部，默认) / reminder(提醒事项) / note(备注项)"
                            },
                            "only_pending": { "type": "boolean", "description": "是否仅返回未完成的提醒事项（会自动排除备注项），默认 false" },
                            "date": { "type": "string", "description": "按日历日期 YYYY-MM-DD 过滤" },
                            "gold_limit": { "type": "integer", "description": "返回最近多少条金价记录，默认 20" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "get_cbg_gold_price",
                    description: "联网查询藏宝阁实时梦幻币金价（最低价与中位数）。默认使用设置中绑定的区服，也可指定 server_id；需已在设置中登录藏宝阁。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "server_id": { "type": "integer", "description": "可选，藏宝阁服务器 ID；不传则使用当前绑定的区服" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "cbg_get_pet_detail",
                    description: "解析藏宝阁召唤兽商品链接并抓取完整属性（造型、等级、价格、在售/公示期、资质、成长、技能、特殊技能、灵性、赐福、内丹、装备等）。需已在设置中登录藏宝阁。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "url": { "type": "string", "description": "藏宝阁召唤兽商品链接（支持桌面端/移动端链接）" }
                        },
                        "required": ["url"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "cbg_analyze_pet_market",
                    description: "检索藏宝阁同类在售与公示期召唤兽，按相似度匹配与 IQR 去噪算法评估市场价值（支持本服、全服及双维度对比）。需已在设置中登录藏宝阁。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "url": { "type": "string", "description": "目标藏宝阁召唤兽商品链接" },
                            "scope": {
                                "type": "string",
                                "enum": ["server", "all", "both"],
                                "description": "比价范围：server(仅本服) / all(仅全服) / both(本服与全服双维度对比，默认)"
                            },
                            "server_id": { "type": "integer", "description": "可选，指定本服比价的服务器 ID；不传则优先使用设置中绑定的区服，其次使用链接所属区服" },
                            "include_fair_show": { "type": "boolean", "description": "是否包含公示期样本，默认 true" }
                        },
                        "required": ["url"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "add_todo",
                    description: "添加一条日历提醒事项或日历备注项（执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "date": { "type": "string", "description": "日历日期 YYYY-MM-DD" },
                            "text": { "type": "string", "description": "事项内容" },
                            "kind": {
                                "type": "string",
                                "enum": ["reminder", "note"],
                                "description": "类型：reminder(提醒事项，默认，可勾选完成) / note(备注项，纯记录)"
                            }
                        },
                        "required": ["date", "text"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "update_todo",
                    description: "修改指定的日历提醒事项或日历备注项（如内容、日期、完成状态或类型，执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "id": { "type": "string", "description": "日历事项 ID（可通过 query_todos_and_gold 获取）" },
                            "date": { "type": "string", "description": "可选，新的日历日期 YYYY-MM-DD" },
                            "text": { "type": "string", "description": "可选，新的事项内容" },
                            "done": { "type": "boolean", "description": "可选，是否已完成（仅提醒事项有效）" },
                            "kind": {
                                "type": "string",
                                "enum": ["reminder", "note"],
                                "description": "可选，修改类型：reminder(提醒事项) / note(备注项)"
                            }
                        },
                        "required": ["id"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "delete_todo",
                    description: "删除指定的日历提醒事项或日历备注项（执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "id": { "type": "string", "description": "日历事项 ID（可通过 query_todos_and_gold 获取）" }
                        },
                        "required": ["id"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "set_item_value",
                    description: "设置系统物品或已有自定义物品的个人估值（执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "item_id": { "type": "string", "description": "物品 ID（如 system:0001），优先精确匹配" },
                            "item_name": { "type": "string", "description": "物品名称（未传 item_id 时按名称精确匹配）" },
                            "value_wan": { "type": "number", "description": "估值（单位：万梦幻币，例如 12.5 表示 12.5 万）" }
                        },
                        "required": ["value_wan"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "record_gold_price",
                    description: "更新当前金价设置并记入金价变动历史（执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "coins_per_yuan": { "type": "number", "description": "1 元可买多少梦幻币（原值，例如 150000 表示 15 万）" },
                            "source": { "type": "string", "enum": ["manual", "cbg"], "description": "来源：manual 或 cbg，默认 manual" }
                        },
                        "required": ["coins_per_yuan"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "search_notes",
                    description: "检索用户本地笔记（备忘录、角色提升、游戏攻略、经商物价等）。返回匹配笔记的标题、分类、标签、更新时间和正文命中片段，不返回全文；需要全文时请再调用 get_note。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "keyword": { "type": "string", "description": "关键词（支持空格分隔多个词）" },
                            "category": {
                                "type": "string",
                                "enum": ["memo", "character", "guide", "economy", "other"],
                                "description": "按分类筛选：memo(备忘录)/character(角色提升)/guide(游戏攻略)/economy(经商物价)/other(其他)"
                            },
                            "tag": { "type": "string", "description": "按标签精确筛选" },
                            "pinned_only": { "type": "boolean", "description": "是否仅返回置顶笔记" },
                            "limit": { "type": "integer", "description": "返回条数上限，默认 15，最大 30" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "get_note",
                    description: "根据 note_id 获取单篇笔记的完整 Markdown 正文与元信息。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "note_id": { "type": "string", "description": "笔记 ID" }
                        },
                        "required": ["note_id"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "create_note",
                    description: "新建一条本地笔记（执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "title": { "type": "string", "description": "笔记标题" },
                            "content": { "type": "string", "description": "笔记正文（支持 Markdown）" },
                            "category": {
                                "type": "string",
                                "enum": ["memo", "character", "guide", "economy", "other"],
                                "description": "分类，默认 memo"
                            },
                            "tags": {
                                "type": "array",
                                "items": { "type": "string" },
                                "description": "标签列表"
                            },
                            "pinned": { "type": "boolean", "description": "是否置顶，默认 false" }
                        },
                        "required": ["title", "content"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "update_note",
                    description: "更新已有笔记（执行前会弹出确认卡片由用户确认）。支持替换全文（content）或在末尾追加内容（append_content）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "note_id": { "type": "string", "description": "要修改的笔记 ID" },
                            "title": { "type": "string", "description": "新标题（不修改可省略）" },
                            "category": {
                                "type": "string",
                                "enum": ["memo", "character", "guide", "economy", "other"],
                                "description": "新分类（不修改可省略）"
                            },
                            "tags": {
                                "type": "array",
                                "items": { "type": "string" },
                                "description": "新的完整标签列表（不修改可省略）"
                            },
                            "content": { "type": "string", "description": "替换后的完整 Markdown 正文（与 append_content 二选一）" },
                            "append_content": { "type": "string", "description": "追加到笔记末尾的内容（记录进度时推荐使用）" },
                            "pinned": { "type": "boolean", "description": "是否置顶（不修改可省略）" }
                        },
                        "required": ["note_id"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "delete_note",
                    description: "删除一条本地笔记（执行前会弹出确认卡片由用户确认）。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "note_id": { "type": "string", "description": "要删除的笔记 ID" }
                        },
                        "required": ["note_id"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "calc_character_xiulian",
                    description: "计算《梦幻西游》电脑版人物修炼从当前等级升到目标等级的逐级明细与总计消耗（修炼经验、点修次数、角色等级要求、需达帮贡、消耗资材、消耗金钱及按当前金价折算的人民币）。用户询问人物点修消耗时必须调用此工具，勿自行估算。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "xiulian_type": {
                                "type": "string",
                                "enum": ["attack", "spell", "defense", "anti_spell", "hunting"],
                                "description": "人物修炼类型：attack(攻击修炼)/spell(法术修炼)/defense(防御修炼)/anti_spell(抗法修炼)/hunting(猎术修炼)"
                            },
                            "current_level": {
                                "type": "integer",
                                "description": "当前修炼等级（0~24）"
                            },
                            "target_level": {
                                "type": "integer",
                                "description": "目标修炼等级（1~25，须大于当前等级）"
                            },
                            "gold_price": {
                                "type": "number",
                                "description": "可选，1 元可买多少梦幻币（原值，例如 150000 表示 15 万）；不传则自动读取账本当前金价设置"
                            }
                        },
                        "required": ["xiulian_type", "current_level", "target_level"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "calc_pet_xiulian",
                    description: "计算《梦幻西游》电脑版召唤兽修炼（宠修）从当前等级升到目标等级的逐级明细与总计消耗（所需经验、角色等级要求、修炼果数量与天数），并支持按修炼果单价折算梦幻币及人民币价格（未传金价时自动使用账本当前设置的金价）。用户询问宠修或修炼果花费时必须调用此工具，勿自行估算。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "xiulian_type": {
                                "type": "string",
                                "enum": ["attack", "defense", "spell", "anti_spell"],
                                "description": "召唤兽修炼类型：attack(攻击控制力)/defense(防御控制力)/spell(法术控制力)/anti_spell(抗法控制力)"
                            },
                            "current_level": {
                                "type": "integer",
                                "description": "当前修炼等级（0~24）"
                            },
                            "target_level": {
                                "type": "integer",
                                "description": "目标修炼等级（1~25，须大于当前等级）"
                            },
                            "fruit_price_wan": {
                                "type": "number",
                                "description": "可选，修炼果单价（单位：万梦幻币，例如 75 表示 75 万）；传入后会折算所需梦幻币和人民币"
                            },
                            "gold_price": {
                                "type": "number",
                                "description": "可选，1 元可买多少梦幻币（原值，例如 150000 表示 15 万）；不传则自动读取账本当前金价设置"
                            }
                        },
                        "required": ["xiulian_type", "current_level", "target_level"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "calc_gang_skill",
                    description: "计算《梦幻西游》电脑版高频帮派技能（强身术、冥想、强壮、神速、烹饪、炼药、打造、裁缝、炼金、灵石技巧、暗器、巧匠、养生、健身）从当前等级升到目标等级的逐级明细与总计消耗（经验、帮贡、帮贡门槛、角色等级要求、资材、金钱及按当前金价折算的人民币），支持调整帮派学费指数（5~20，默认 10）。用户询问帮派技能升级消耗时必须调用此工具，勿自行估算。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "skill_key": {
                                "type": "string",
                                "enum": ["qiangshen", "mingxiang", "qiangzhuang", "shensu", "pengren", "zhongyao", "dazao", "caifeng", "lianjin", "lingshi", "anqi", "qiaojiang", "yangsheng", "jianshen"],
                                "description": "帮派技能标识：qiangshen(强身术)/mingxiang(冥想)/qiangzhuang(强壮)/shensu(神速)/pengren(烹饪技巧)/zhongyao(中药医理)/dazao(打造技巧)/caifeng(裁缝技巧)/lianjin(炼金术)/lingshi(灵石技巧)/anqi(暗器技巧)/qiaojiang(巧匠之术)/yangsheng(养生之道)/jianshen(健身术)"
                            },
                            "current_level": {
                                "type": "integer",
                                "description": "当前技能等级"
                            },
                            "target_level": {
                                "type": "integer",
                                "description": "目标技能等级（须大于当前等级）"
                            },
                            "fee_index": {
                                "type": "integer",
                                "description": "可选，帮派学费指数（5~20），默认 10"
                            },
                            "gold_price": {
                                "type": "number",
                                "description": "可选，1 元可买多少梦幻币（原值，例如 150000 表示 15 万）；不传则自动读取账本当前金价设置"
                            }
                        },
                        "required": ["skill_key", "current_level", "target_level"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "get_character_profiles",
                    description: "获取多开账号绑定的角色档案（等级、门派、流派、三界功绩、储备金、人物/召唤兽修炼、师门/帮派/剧情技能、乾元丹与经脉、法宝灵宝、装备灵饰）。可按 account_id 或 account_name 筛选，不传则返回全部账号。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "account_id": { "type": "string", "description": "可选，账号 ID" },
                            "account_name": { "type": "string", "description": "可选，账号名称（如 1号）" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "update_character_profile",
                    description: "更新指定多开账号的角色档案（执行前会在本地弹出草稿确认卡片，展示每项属性的旧值→新值，由用户核对、勾选或微调后写入）。支持修改单个或多个属性，只需传入需要修改的板块与字段，未传入的字段保持不变。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "account_id": { "type": "string", "description": "账号 ID（与 account_name 二选一）" },
                            "account_name": { "type": "string", "description": "账号名称，如 1号" },
                            "patch": {
                                "type": "object",
                                "description": "要更新的角色档案片段（局部增量更新）。字段说明：basic({nickname, level, sect, school, stage: normal|ascended|tribulation|saint, sanJie, sanJieCap, reserveCoin(梦幻币原值), cashCoin(梦幻币原值), gangContrib, gangHistoryContrib})；charCultivation({attack, defense, magic, magicDefense, hunting})；petCultivation({attack, defense, magic, magicDefense})；sectSkills([{name, level, isMain?}])；gangSkills({qiangShen, mingXiang, qiangZhuang, shenSu, yangSheng, jianShen, lifeSkills:[{name, level}]})；storySkills({availablePoints, learned:[{name, level}]})；meridian({danCount, activeSchool, nodes:[7个整数]})；treasures([{name, tier: 1|2|3|4|'lingbao', level, element?, equipped?, note?}])；equipments([{slot: weapon|helmet|necklace|armor|belt|boots|ring|earring|pendant|bracelet, level?, gemType?, gemLevel?, mainStats?, subStats?, specialSkill?, specialEffect?, runes?, setEffect?}])；petIds([召唤兽ID数组])"
                            }
                        },
                        "required": ["patch"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
                ToolDefinition {
                    name: "get_pet_profiles",
                    description: "获取本地召唤兽档案（造型、用途分类、等级、类型、资质成长、认证/特殊/常规/赐福技能、进阶灵性与特性、内丹、面板属性、召唤兽装备）以及携带角色列表。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "pet_id": { "type": "string", "description": "可选，召唤兽 ID" },
                            "keyword": { "type": "string", "description": "可选，按名称或造型关键词筛选" },
                            "account_name": { "type": "string", "description": "可选，按携带角色名称筛选" }
                        },
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ReadOnly,
                },
                ToolDefinition {
                    name: "update_pet_profile",
                    description: "新增或增量更新本地召唤兽档案（执行前会在本地弹出确认卡片）。支持录入或修改造型、等级、资质成长、技能、进阶内丹、面板属性与召唤兽装备。",
                    parameters: json!({
                        "type": "object",
                        "properties": {
                            "pet_id": { "type": "string", "description": "可选，已有召唤兽 ID；不传且未匹配到 pet_name 时将新建召唤兽" },
                            "pet_name": { "type": "string", "description": "召唤兽显示名称（如 全力童子）" },
                            "patch": {
                                "type": "object",
                                "description": "召唤兽档案增量片段：basic({species, category, level, carryLevel?, petType, element?, lifespan?, addPointMode?, equipSetSkill?, serverName?, lockStatus?})；aptitude({attackApt, defenseApt, hpApt, manaApt, speedApt, dodgeApt, growth, yuanxiaoCount?, lianshouCount?})；skills({skillCount?, certifiedSkill?, specialSkills?, regularSkills?, blessingSkills?})；advance({isAdvanced?, lingxing?, historyLingxing?, trait?, traitEnabled?, traitDesc?, highNeidan?, highNeidanLayer?, lowNeidanItems?})；stats({hp?, mana?, attack?, defense?, speed?, magicPower?, magicDefense?})；equipments([{slot: collar|armor|bracer, styleName?, level?, mainStats?, bonusAttrs?, gemAttr?, gemLevel?, setSkill?}])"
                            }
                        },
                        "required": ["patch"],
                        "additionalProperties": false
                    }),
                    access: ToolAccess::ConfirmRequired,
                },
            ],
        }
    }

    pub fn definitions(&self) -> &[ToolDefinition] {
        &self.tools
    }

    pub fn access_of(&self, name: &str) -> Option<ToolAccess> {
        self.tools.iter().find(|t| t.name == name).map(|t| t.access)
    }

    #[allow(dead_code)]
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
        if name == "search_notes" {
            return exec_search_notes(ctx, args);
        }
        if name == "get_note" {
            return exec_get_note(ctx, args);
        }
        if name == "calc_character_xiulian" {
            return exec_calc_character_xiulian(ctx, args);
        }
        if name == "calc_pet_xiulian" {
            return exec_calc_pet_xiulian(ctx, args);
        }
        if name == "calc_gang_skill" {
            return exec_calc_gang_skill(ctx, args);
        }
        let db = load_ledger(ctx.data_dir)?;
        match name {
            "get_overview" => exec_get_overview(ctx, &db),
            "query_sessions" => exec_query_sessions(ctx, &db, args),
            "get_session_detail" => exec_get_session_detail(ctx, &db, args),
            "query_analysis" => exec_query_analysis(ctx, &db, args),
            "query_items" => exec_query_items(ctx, &db, args),
            "query_todos_and_gold" => exec_query_todos_and_gold(ctx, &db, args),
            "get_character_profiles" => exec_get_character_profiles(&db, args),
            "get_pet_profiles" => exec_get_pet_profiles(&db, args),
            _ => Err(format!("未实现的同步工具: {name}")),
        }
    }

    pub async fn execute_async(
        &self,
        app: Option<&AppHandle>,
        ctx: &ToolContext<'_>,
        name: &str,
        args: &Value,
    ) -> Result<Value, String> {
        match name {
            "get_cbg_gold_price" => {
                let db = load_ledger(ctx.data_dir)?;
                let app = app.ok_or_else(|| "当前环境不支持查询藏宝阁".to_string())?;
                return exec_get_cbg_gold_price(app, &db, args).await;
            }
            "cbg_get_pet_detail" => {
                let app = app.ok_or_else(|| "当前环境不支持查询藏宝阁".to_string())?;
                return exec_cbg_get_pet_detail(app, args).await;
            }
            "cbg_analyze_pet_market" => {
                let db = load_ledger(ctx.data_dir)?;
                let app = app.ok_or_else(|| "当前环境不支持查询藏宝阁".to_string())?;
                return exec_cbg_analyze_pet_market(app, &db, args).await;
            }
            _ => {}
        }
        self.execute(ctx, name, args)
    }
}

pub fn describe_confirm_action(
    data_dir: &Path,
    name: &str,
    args: &Value,
    builtin_names: &HashMap<String, String>,
) -> Result<String, String> {
    match name {
        "add_todo" => {
            let date = args
                .get("date")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少日历日期")?;
            let text = args
                .get("text")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少事项内容")?;
            let kind_label = match args.get("kind").and_then(|v| v.as_str()) {
                Some("note") => "日历备注",
                _ => "日历提醒",
            };
            Ok(format!("添加{kind_label}：{date}「{text}」"))
        }
        "update_todo" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少日历事项 ID")?;
            let db = load_ledger(data_dir)?;
            let existing = db
                .todos
                .iter()
                .find(|t| t.id == id)
                .ok_or_else(|| format!("未找到 ID 为 {id} 的日历事项"))?;
            let mut changes = Vec::new();
            if let Some(d) = args.get("date").and_then(|v| v.as_str()).map(str::trim) {
                if !d.is_empty() && d != existing.date {
                    changes.push(format!("日期 {} → {}", existing.date, d));
                }
            }
            if let Some(t) = args.get("text").and_then(|v| v.as_str()).map(str::trim) {
                if !t.is_empty() && t != existing.text {
                    changes.push(format!("内容「{}」→「{}」", existing.text, t));
                }
            }
            if let Some(done) = args.get("done").and_then(|v| v.as_bool()) {
                if done != existing.done {
                    changes.push(
                        if done {
                            "标记为已完成"
                        } else {
                            "标记为未完成"
                        }
                        .to_string(),
                    );
                }
            }
            if let Some(k) = args.get("kind").and_then(|v| v.as_str()) {
                let next_kind = if k == "note" { "note" } else { "reminder" };
                if next_kind != existing.normalized_kind() {
                    changes.push(format!(
                        "类型 {} → {}",
                        existing.kind_label(),
                        if next_kind == "note" {
                            "备注项"
                        } else {
                            "提醒事项"
                        }
                    ));
                }
            }
            if changes.is_empty() {
                return Err("未提供需要修改的字段".into());
            }
            Ok(format!(
                "修改{}（{}「{}」）：{}",
                existing.kind_label(),
                existing.date,
                existing.text,
                changes.join("；")
            ))
        }
        "delete_todo" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少日历事项 ID")?;
            let db = load_ledger(data_dir)?;
            let existing = db
                .todos
                .iter()
                .find(|t| t.id == id)
                .ok_or_else(|| format!("未找到 ID 为 {id} 的日历事项"))?;
            Ok(format!(
                "删除{}：{}「{}」",
                existing.kind_label(),
                existing.date,
                existing.text
            ))
        }
        "set_item_value" => {
            let item_id = args.get("item_id").and_then(|v| v.as_str()).unwrap_or("");
            let item_name = args
                .get("item_name")
                .and_then(|v| v.as_str())
                .or_else(|| builtin_names.get(item_id).map(String::as_str))
                .unwrap_or(item_id);
            let value_wan = args
                .get("value_wan")
                .and_then(|v| v.as_f64())
                .filter(|v| v.is_finite() && *v >= 0.0)
                .ok_or("物品估值必须为非负数")?;
            if item_name.trim().is_empty() {
                return Err("缺少 item_id 或 item_name".into());
            }
            Ok(format!("将「{item_name}」的估值设置为 {value_wan} 万"))
        }
        "record_gold_price" => {
            let coins = args
                .get("coins_per_yuan")
                .and_then(|v| v.as_f64())
                .filter(|v| v.is_finite() && *v > 0.0)
                .ok_or("金价必须大于 0")?;
            let unit = 10_000.0 / coins;
            Ok(format!(
                "更新金价为 1 元 = {}（约 {:.4} 元/万）",
                coin_display(coins),
                unit
            ))
        }
        "create_note" => {
            let title = args
                .get("title")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少笔记标题")?;
            let cat = args
                .get("category")
                .and_then(|v| v.as_str())
                .map(normalize_category)
                .unwrap_or_else(|| "memo".into());
            Ok(format!("新建{}笔记：「{title}」", category_label(&cat)))
        }
        "update_note" => {
            let note_id = args
                .get("note_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少笔记 ID")?;
            let existing = load_note_by_id(data_dir, note_id)?;
            if crate::vault::is_encrypted_content(&existing.content) {
                return Err("该笔记为加密笔记，AI 助手无权修改。".into());
            }
            let action = if args
                .get("append_content")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
            {
                "追加内容到"
            } else {
                "修改"
            };
            Ok(format!("{action}笔记：「{}」", existing.title))
        }
        "update_character_profile" => {
            let acc_id = args
                .get("account_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            let acc_name = args
                .get("account_name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            if acc_id.is_empty() && acc_name.is_empty() {
                return Err("缺少 account_id 或 account_name".into());
            }
            let patch = args
                .get("patch")
                .and_then(|v| v.as_object())
                .ok_or("缺少有效的 patch 对象")?;
            if patch.is_empty() {
                return Err("patch 不能为空".into());
            }
            let db = load_ledger(data_dir)?;
            let matched = db
                .accounts
                .iter()
                .find(|a| {
                    (!acc_id.is_empty() && a.id == acc_id)
                        || (!acc_name.is_empty() && a.name == acc_name)
                })
                .ok_or_else(|| {
                    format!(
                        "未找到匹配账号（{}）",
                        if !acc_name.is_empty() {
                            acc_name
                        } else {
                            acc_id
                        }
                    )
                })?;
            let section_labels: Vec<&str> = patch
                .keys()
                .map(|k| match k.as_str() {
                    "basic" => "基础与资产",
                    "charCultivation" => "人物修炼",
                    "petCultivation" => "召唤兽修炼",
                    "sectSkills" => "师门技能",
                    "gangSkills" => "帮派技能",
                    "storySkills" => "剧情技能",
                    "meridian" => "乾元丹与经脉",
                    "treasures" => "法宝与灵宝",
                    "equipments" => "装备与灵饰",
                    "petIds" => "关联召唤兽",
                    other => other,
                })
                .collect();
            Ok(format!(
                "更新「{}」的角色档案（{}）",
                matched.name,
                section_labels.join("、")
            ))
        }
        "update_pet_profile" => {
            let pet_id = args
                .get("pet_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            let pet_name = args
                .get("pet_name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            let patch = args
                .get("patch")
                .and_then(|v| v.as_object())
                .ok_or("缺少有效的 patch 对象")?;
            if patch.is_empty() {
                return Err("patch 不能为空".into());
            }
            let db = load_ledger(data_dir)?;
            let matched = db.pets.iter().find(|p| {
                (!pet_id.is_empty() && p.id == pet_id)
                    || (!pet_name.is_empty() && p.name == pet_name)
            });
            let species = patch
                .get("basic")
                .and_then(|b| b.get("species"))
                .and_then(|s| s.as_str())
                .unwrap_or("");
            let target_label = matched
                .map(|p| p.name.as_str())
                .or_else(|| {
                    if !pet_name.is_empty() {
                        Some(pet_name)
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    if !species.is_empty() {
                        Some(species)
                    } else {
                        None
                    }
                })
                .unwrap_or("新召唤兽");
            let section_labels: Vec<&str> = patch
                .keys()
                .map(|k| match k.as_str() {
                    "basic" => "基础信息",
                    "aptitude" => "资质与成长",
                    "skills" => "技能配置",
                    "advance" => "进阶与内丹",
                    "stats" => "面板属性",
                    "equipments" => "召唤兽装备",
                    other => other,
                })
                .collect();
            let action = if matched.is_some() {
                "更新"
            } else {
                "新建并录入"
            };
            Ok(format!(
                "{action}召唤兽「{target_label}」（{}）",
                section_labels.join("、")
            ))
        }
        "delete_note" => {
            let note_id = args
                .get("note_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("缺少笔记 ID")?;
            let existing = load_note_by_id(data_dir, note_id)?;
            if crate::vault::is_encrypted_content(&existing.content) {
                return Err("该笔记为加密笔记，AI 助手无权删除。".into());
            }
            Ok(format!(
                "删除笔记：「{}」（删除后不可恢复）",
                existing.title
            ))
        }
        _ => Err(format!("未知确认工具: {name}")),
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
            "pendingRemindersCount": db.todos.iter().filter(|t| t.is_reminder() && !t.done).count(),
            "calendarNotesCount": db.todos.iter().filter(|t| !t.is_reminder()).count(),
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
    let include_unvalued = args
        .get("include_unvalued")
        .and_then(|v| v.as_bool())
        .unwrap_or(keyword.is_some());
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
            "valued": it.value > 0.0,
            "valueDisplay": coin_display(it.value),
            "value": it.value,
        }));
    }

    let mut seen_sys: HashSet<String> = HashSet::new();
    let mut sys_ids: Vec<(&String, &f64)> = db.builtin_values.iter().collect();
    sys_ids.sort_by(|a, b| a.0.cmp(b.0));
    for (id, val) in sys_ids {
        seen_sys.insert(id.clone());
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
            "valued": *val > 0.0,
            "valueDisplay": coin_display(*val),
            "value": val,
        }));
    }

    if include_unvalued {
        let mut rest: Vec<(&String, &String)> = ctx
            .builtin_names
            .iter()
            .filter(|(id, _)| !seen_sys.contains(*id))
            .collect();
        rest.sort_by(|a, b| a.0.cmp(b.0));
        for (id, name) in rest {
            if let Some(kw) = &keyword {
                if !name.to_lowercase().contains(kw) && !id.to_lowercase().contains(kw) {
                    continue;
                }
            }
            rows.push(json!({
                "id": id,
                "name": name,
                "origin": "system",
                "valued": false,
                "valueDisplay": "未估值",
                "value": 0.0,
            }));
        }
    }

    let total = rows.len();
    rows.truncate(limit);
    Ok(json!({
        "totalMatched": total,
        "items": rows,
    }))
}

async fn exec_get_cbg_gold_price(
    app: &AppHandle,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let server_id = args
        .get("server_id")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32)
        .or_else(|| db.settings.cbg_server.as_ref().map(|s| s.id as u32))
        .ok_or_else(|| "尚未在设置中绑定藏宝阁区服，且未传入 server_id".to_string())?;

    let quote = crate::cbg::fetch_gold_price(app, server_id).await?;
    let best_unit = if quote.best > 0.0 {
        10_000.0 / quote.best
    } else {
        0.0
    };
    let median_unit = if quote.median > 0.0 {
        10_000.0 / quote.median
    } else {
        0.0
    };
    Ok(json!({
        "serverId": quote.server_id,
        "serverName": quote.server_name,
        "bestCoinsPerYuan": quote.best.round(),
        "bestDisplay": format!("1 元 = {}", coin_display(quote.best)),
        "bestUnitPriceYuanPerWan": (best_unit * 10000.0).round() / 10000.0,
        "medianCoinsPerYuan": quote.median.round(),
        "medianDisplay": format!("1 元 = {}", coin_display(quote.median)),
        "medianUnitPriceYuanPerWan": (median_unit * 10000.0).round() / 10000.0,
        "listingsCount": quote.listings.len(),
        "totalPages": quote.total_pages,
        "fetchedAt": quote.fetched_at,
    }))
}

async fn exec_cbg_get_pet_detail(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let url = args
        .get("url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "缺少藏宝阁商品链接 url".to_string())?;
    let detail = crate::cbg_pet::fetch_pet_detail(app, url).await?;
    serde_json::to_value(detail).map_err(|e| e.to_string())
}

async fn exec_cbg_analyze_pet_market(
    app: &AppHandle,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let url = args
        .get("url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "缺少藏宝阁商品链接 url".to_string())?;
    let scope = match args.get("scope").and_then(|v| v.as_str()).unwrap_or("both") {
        "server" => crate::cbg_pet::MarketScope::Server,
        "all" => crate::cbg_pet::MarketScope::All,
        _ => crate::cbg_pet::MarketScope::Both,
    };
    let local_server_id = args
        .get("server_id")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32)
        .or_else(|| db.settings.cbg_server.as_ref().map(|s| s.id as u32));
    let include_fair_show = args
        .get("include_fair_show")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let report =
        crate::cbg_pet::analyze_pet_market(app, url, scope, local_server_id, include_fair_show)
            .await?;
    serde_json::to_value(report).map_err(|e| e.to_string())
}

fn exec_get_character_profiles(db: &LedgerDB, args: &Value) -> Result<Value, String> {
    let acc_id = args
        .get("account_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let acc_name = args
        .get("account_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let accounts: Vec<Value> = db
        .accounts
        .iter()
        .filter(|a| {
            if let Some(id) = acc_id {
                return a.id == id;
            }
            if let Some(name) = acc_name {
                return a.name == name;
            }
            true
        })
        .map(|a| {
            let linked_pets: Vec<Value> = a
                .profile
                .as_ref()
                .and_then(|p| p.get("petIds"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str())
                        .filter_map(|pid| db.pets.iter().find(|p| p.id == pid))
                        .map(|p| {
                            let basic = p.profile.as_ref().and_then(|pr| pr.get("basic"));
                            json!({
                                "id": p.id,
                                "name": p.name,
                                "species": basic.and_then(|b| b.get("species")).and_then(|v| v.as_str()),
                                "level": basic.and_then(|b| b.get("level")).and_then(|v| v.as_u64()),
                                "category": basic.and_then(|b| b.get("category")).and_then(|v| v.as_str()),
                                "petType": basic.and_then(|b| b.get("petType")).and_then(|v| v.as_str()),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            json!({
                "id": a.id,
                "name": a.name,
                "defaultSelected": a.default_selected,
                "hasProfile": a.profile.is_some(),
                "profile": a.profile,
                "linkedPets": linked_pets
            })
        })
        .collect();

    Ok(json!({
        "count": accounts.len(),
        "accounts": accounts
    }))
}

fn exec_get_pet_profiles(db: &LedgerDB, args: &Value) -> Result<Value, String> {
    let pet_id = args
        .get("pet_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let kw = args
        .get("keyword")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let acc_name = args
        .get("account_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let pets: Vec<Value> = db
        .pets
        .iter()
        .filter_map(|p| {
            if let Some(pid) = pet_id {
                if p.id != pid {
                    return None;
                }
            }
            let species = p
                .profile
                .as_ref()
                .and_then(|pr| pr.get("basic"))
                .and_then(|b| b.get("species"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if let Some(k) = kw {
                let kl = k.to_lowercase();
                if !p.name.to_lowercase().contains(&kl) && !species.to_lowercase().contains(&kl) {
                    return None;
                }
            }
            let carried_by: Vec<String> = db
                .accounts
                .iter()
                .filter(|a| {
                    a.profile
                        .as_ref()
                        .and_then(|pr| pr.get("petIds"))
                        .and_then(|v| v.as_array())
                        .map(|arr| arr.iter().any(|x| x.as_str() == Some(p.id.as_str())))
                        .unwrap_or(false)
                })
                .map(|a| a.name.clone())
                .collect();
            if let Some(an) = acc_name {
                if !carried_by.iter().any(|n| n == an) {
                    return None;
                }
            }
            Some(json!({
                "id": p.id,
                "name": p.name,
                "carriedBy": carried_by,
                "profile": p.profile
            }))
        })
        .collect();

    Ok(json!({
        "count": pets.len(),
        "pets": pets
    }))
}

fn exec_query_todos_and_gold(
    ctx: &ToolContext<'_>,
    db: &LedgerDB,
    args: &Value,
) -> Result<Value, String> {
    let kind_filter = args.get("kind").and_then(|v| v.as_str()).unwrap_or("all");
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
            if kind_filter == "reminder" && !t.is_reminder() {
                return false;
            }
            if kind_filter == "note" && t.is_reminder() {
                return false;
            }
            if only_pending && (!t.is_reminder() || t.done) {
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
                "kind": t.normalized_kind(),
                "kindLabel": t.kind_label(),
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

fn exec_search_notes(ctx: &ToolContext<'_>, args: &Value) -> Result<Value, String> {
    let query = NoteSearchQuery {
        keyword: args
            .get("keyword")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        category: args
            .get("category")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        tag: args.get("tag").and_then(|v| v.as_str()).map(str::to_string),
        pinned_only: args
            .get("pinned_only")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        limit: args
            .get("limit")
            .and_then(|v| v.as_u64())
            .unwrap_or(15)
            .clamp(1, 30) as usize,
    };
    let (total, hits) = query_notes_store(ctx.data_dir, &query)?;
    let notes: Vec<Value> = hits
        .into_iter()
        .map(|h| {
            json!({
                "id": h.id,
                "title": h.title,
                "category": h.category,
                "categoryLabel": h.category_label,
                "tags": h.tags,
                "pinned": h.pinned,
                "snippet": h.snippet,
                "updatedAt": fmt_local_datetime(h.updated_at, ctx.tz_offset_min),
            })
        })
        .collect();
    Ok(json!({
        "totalMatched": total,
        "returned": notes.len(),
        "notes": notes,
    }))
}

fn exec_get_note(ctx: &ToolContext<'_>, args: &Value) -> Result<Value, String> {
    let note_id = args
        .get("note_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 note_id".to_string())?;
    let note = load_note_by_id(ctx.data_dir, note_id)?;
    if crate::vault::is_encrypted_content(&note.content) {
        return Err("该笔记为加密笔记，AI 助手无权读取。".into());
    }
    Ok(json!({
        "id": note.id,
        "title": note.title,
        "category": note.category,
        "categoryLabel": category_label(&note.category),
        "tags": note.tags,
        "pinned": note.pinned,
        "content": note.content,
        "createdAt": fmt_local_datetime(note.created_at, ctx.tz_offset_min),
        "updatedAt": fmt_local_datetime(note.updated_at, ctx.tz_offset_min),
    }))
}

fn resolve_gold_price(ctx: &ToolContext<'_>, args: &Value) -> f64 {
    match args.get("gold_price").and_then(|v| v.as_f64()) {
        Some(g) if g.is_finite() && g > 0.0 => g,
        _ => load_ledger(ctx.data_dir)
            .map(|db| db.settings.gold_price)
            .unwrap_or(0.0),
    }
}

fn exec_calc_character_xiulian(ctx: &ToolContext<'_>, args: &Value) -> Result<Value, String> {
    let xiulian_type = args
        .get("xiulian_type")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 xiulian_type".to_string())?;
    let current_level = args
        .get("current_level")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "缺少 current_level".to_string())?;
    let target_level = args
        .get("target_level")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "缺少 target_level".to_string())?;
    let gold_price = resolve_gold_price(ctx, args);
    super::xiulian::calc_character_xiulian(xiulian_type, current_level, target_level, gold_price)
}

fn exec_calc_pet_xiulian(ctx: &ToolContext<'_>, args: &Value) -> Result<Value, String> {
    let xiulian_type = args
        .get("xiulian_type")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 xiulian_type".to_string())?;
    let current_level = args
        .get("current_level")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "缺少 current_level".to_string())?;
    let target_level = args
        .get("target_level")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "缺少 target_level".to_string())?;
    let fruit_price_wan = args.get("fruit_price_wan").and_then(|v| v.as_f64());
    let gold_price = resolve_gold_price(ctx, args);
    super::xiulian::calc_pet_xiulian(
        xiulian_type,
        current_level,
        target_level,
        fruit_price_wan,
        gold_price,
    )
}

fn exec_calc_gang_skill(ctx: &ToolContext<'_>, args: &Value) -> Result<Value, String> {
    let skill_key = args
        .get("skill_key")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 skill_key".to_string())?;
    let current_level = args
        .get("current_level")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "缺少 current_level".to_string())?;
    let target_level = args
        .get("target_level")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "缺少 target_level".to_string())?;
    let fee_index = args.get("fee_index").and_then(|v| v.as_i64()).unwrap_or(10);
    let gold_price = resolve_gold_price(ctx, args);
    super::gang_skill::calc_gang_skill(
        skill_key,
        current_level,
        target_level,
        fee_index,
        gold_price,
    )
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

        let char_res = reg
            .execute(
                &ctx,
                "calc_character_xiulian",
                &json!({ "xiulian_type": "attack", "current_level": 0, "target_level": 20, "gold_price": 150000 }),
            )
            .unwrap();
        assert_eq!(char_res["total"]["exp"], 37_200);
        assert_eq!(char_res["total"]["costCoin"], 111_600_000);
        assert_eq!(char_res["total"]["costRmb"], 744.0);

        let gang_res = reg
            .execute(
                &ctx,
                "calc_gang_skill",
                &json!({ "skill_key": "qiangshen", "current_level": 0, "target_level": 140, "fee_index": 5, "gold_price": 150000 }),
            )
            .unwrap();
        assert_eq!(gang_res["total"]["banggongCost"], 9_870);
        assert!(gang_res["total"]["costRmb"].as_f64().unwrap() > 0.0);

        let pet_res = reg
            .execute(
                &ctx,
                "calc_pet_xiulian",
                &json!({
                    "xiulian_type": "attack",
                    "current_level": 0,
                    "target_level": 20,
                    "fruit_price_wan": 75,
                    "gold_price": 150000
                }),
            )
            .unwrap();
        assert_eq!(pet_res["total"]["fruits"], 248);
        assert_eq!(pet_res["total"]["costRmb"], 1240.0);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
