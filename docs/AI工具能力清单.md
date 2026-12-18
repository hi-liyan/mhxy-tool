# 梦幻记账 — AI 工具能力清单

本文档梳理了「梦幻记账」内置 AI 助手（Agent 模式）当前提供的全部工具能力，方便用户了解 AI 可以协助完成的查询、计算与本地写入操作，也便于开发者在增改工具时同步维护前后端映射。

## 机制说明

- **只读工具（`ReadOnly`）**：AI 可在对话中直接调用，用于读取本地账本、笔记、角色档案、联网查询藏宝阁金价或进行修炼/帮派技能数值计算。
- **写操作工具（`ConfirmRequired`）**：AI 不能直接修改本地数据。调用写操作工具时，后端会暂停工具执行并向前端发送确认事件，由用户在界面中核对后**在本地执行写入**，再将实际结果回传给 AI。
- **角色档案本地草稿**：`update_character_profile` 会在本地计算当前档案与提案的差异，展示「当前值 → 拟修改值」，支持用户勾选部分字段或在卡片内直接微调数值后再本地写入。

---

## 一、只读查询与计算工具（13 个）

### 1. 账本、场次与物品

| 工具函数名 | 前端中文名 | 主要参数 | 能力说明 |
| :--- | :--- | :--- | :--- |
| `get_overview` | 查询账本概览 | 无 | 获取账号列表、当前金价与点卡设置、今日统计、当前是否正在刷本及总场次/物品/日历提醒与备注数量 |
| `query_sessions` | 检索刷本场次 | `from_date`、`to_date`、`keyword`、`only_loss`、`include_active`、`limit`、`offset` | 按日期范围、关键词或亏损状态检索历史刷本场次（倒序），返回汇总与场次摘要 |
| `get_session_detail` | 查询场次明细 | `session_id`（必填） | 获取单场刷本的完整明细，包括参与账号、各号在线时段、每笔金币与物品掉落 |
| `query_analysis` | 统计分析数据 | `range`（`7d/30d/90d/1y/all`）、`granularity`（`day/week/month`）、`from_date`、`to_date` | 获取与统计分析页一致的周期数据：总收益、点卡成本、净收益、常规 vs 偶然高价值收益、分桶趋势与掉落排行 |
| `query_items` | 查询物品估值 | `keyword`、`include_unvalued`、`limit` | 查询用户自定义物品与系统内置物品目录（支持包含未估值内置物品） |
| `query_todos_and_gold` | 查询日历事项与金价 | `kind`（`all/reminder/note`）、`only_pending`、`date`、`gold_limit` | 查询日历提醒事项、日历备注项与本地金价变动历史 |
| `get_cbg_gold_price` | 查询藏宝阁实时金价 | `server_id`（可选） | 联网查询藏宝阁实时梦幻币最低价与中位数（需已在设置中登录藏宝阁） |

### 2. 笔记与角色档案

| 工具函数名 | 前端中文名 | 主要参数 | 能力说明 |
| :--- | :--- | :--- | :--- |
| `search_notes` | 检索笔记 | `query`、`category`、`limit` | 按关键词或分类检索本地备忘录/攻略/提升计划等笔记摘要 |
| `get_note` | 读取笔记详情 | `note_id`（必填） | 读取指定笔记的完整正文内容 |
| `get_character_profiles` | 查询角色档案 | `account_id`、`account_name`（均可选） | 获取多开账号绑定的角色档案（基础与资产、修炼、师门/帮派/剧情技能、经脉、法宝、装备灵饰） |

### 3. 梦幻西游数值计算

| 工具函数名 | 前端中文名 | 主要参数 | 能力说明 |
| :--- | :--- | :--- | :--- |
| `calc_character_xiulian` | 计算人物修炼花费 | `xiulian_type`、`current_level`、`target_level`、`gold_price`（可选） | 计算人物修炼升级逐级明细与总消耗（修炼经验、点修次数、角色等级要求、需达帮贡、资材、金钱及折算人民币） |
| `calc_pet_xiulian` | 计算宠修花费 | `xiulian_type`、`current_level`、`target_level`、`fruit_price_wan`（可选）、`gold_price`（可选） | 计算召唤兽修炼升级所需经验、角色等级要求、修炼果数量与天数，支持折算梦幻币与人民币 |
| `calc_gang_skill` | 计算帮派技能花费 | `skill_key`、`current_level`、`target_level`、`fee_index`（可选）、`gold_price`（可选） | 计算强身、冥想、强壮、神速及生活技能升级消耗（经验、帮贡、帮贡门槛、等级要求、资材、金钱及折算人民币） |

---

## 二、需用户确认的本地写操作工具（9 个）

| 工具函数名 | 前端中文名 | 主要参数 | 能力与确认方式 |
| :--- | :--- | :--- | :--- |
| `add_todo` | 添加日历事项 | `date`、`text`（必填）、`kind`（`reminder/note`） | 弹出确认卡片展示日历日期、类型（提醒事项/备注项）与内容，确认后本地写入日历 |
| `update_todo` | 更新日历事项 | `id`（必填）、`date`、`text`、`done`、`kind` | 弹出确认卡片展示原事项与变更内容，确认后在本地修改日期、内容、完成状态或类型 |
| `delete_todo` | 删除日历事项 | `id`（必填） | 弹出确认卡片展示待删除的日历提醒或备注，确认后从本地日历移除 |
| `set_item_value` | 设置物品估值 | `value_wan`（必填）、`item_id` / `item_name`、`note` | 弹出确认卡片展示目标物品与新估值（万），确认后更新系统内置估值或自定义物品估值并记录改价历史 |
| `record_gold_price` | 更新金价设置 | `coins_per_yuan`（必填）、`source` | 弹出确认卡片展示新金价（1 元 = 多少梦幻币及每万单价），确认后本地更新金价设置并记录历史 |
| `create_note` | 新建笔记 | `title`、`content`、`category`、`tags`、`pinned` | 弹出确认卡片展示新建笔记分类与标题，确认后本地创建笔记 |
| `update_note` | 更新笔记 | `note_id`（必填）、`title`、`category`、`tags`、`content`、`append_content`、`pinned` | 弹出确认卡片展示目标笔记与操作类型（修改/追加内容），确认后本地更新 |
| `delete_note` | 删除笔记 | `note_id`（必填） | 弹出确认卡片提示删除不可恢复，确认后本地删除指定笔记 |
| `update_character_profile` | 更新角色档案 | `account_id` / `account_name`、`patch`（必填） | 支持单个或多个字段增量更新；前端在本地生成**角色档案修改草稿卡片**，逐项展示「旧值 → 新值」，用户可勾选/取消勾选或直接修改数值后在本地落盘 |

---

## 三、开发者维护位置

新增或修改 AI 工具时，请同步检查以下文件：

1. **工具注册与权限定义**：`src-tauri/src/ai/tools.rs`
   - 在 `ToolRegistry::default_agent` 注册工具名称、描述、JSON Schema 参数与 `ToolAccess`。
   - 写操作需在 `describe_confirm_action` 中补充确认摘要校验逻辑；只读工具需在 `execute` / `execute_async` 中实现执行逻辑。
2. **确认中断与事件派发**：`src-tauri/src/ai/agent.rs`
   - `ToolAccess::ConfirmRequired` 工具会触发 `AiStreamEvent::ToolConfirm` 并挂起等待前端确认。
3. **前端中文映射与本地执行**：`src/pages/AiPage.tsx`
   - 在 `TOOL_LABELS` 中补充工具的中文显示名（缺省会回退显示英文函数名）。
   - 在 `handleConfirmTool` / `handleConfirmProfileDraft` 中完成本地写入逻辑。
4. **角色档案草稿对比与微调**：`src/profileDraft.ts`、`src/components/ProfileDraftConfirm.tsx`
   - 若 `CharacterProfile` 新增字段，需同步更新 `buildProfileDraft` 与 `applyProfileDraft` 的字段映射。
