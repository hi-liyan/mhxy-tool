# 梦幻记账（mhxy-tool）与心迹（InMood）数据同步及资产关联完整设计

> 本文档覆盖 `mhxy-tool` 客户端与 `InMood` 服务端之间的**全量同步现状核查、数据流向与同步时机、多端防丢数并发机制、梦幻资产关联模型**，以及**本次需要追加的代码改造清单**。

---

## 一、总体架构与数据主权（SSOT）划分

两个系统在用户工作流中各自承担不同职责，设计上应保持清晰的**单一事实来源（Single Source of Truth, SSOT）**：

| 数据域 | 所属系统（SSOT） | 同步方式 | 说明 |
| :--- | :--- | :--- | :--- |
| **刷本记账数据**（场次、掉落、金价、物品估值与改价历史、待办、账号与角色档案） | `mhxy-tool` ↔ `InMood`（双向云同步） | 乐观锁增量同步（`revision` + `opId` 幂等）+ SSE 实时通知 | 本地 `data.json` 为热存储，云端 `mhxy_*` 表为多端共享真相 |
| **游戏笔记**（`notes.json`：备忘录、角色提升、攻略、经商物价） | `mhxy-tool` ↔ `InMood`（双向云同步） | 纳入同一 `revision` 增量同步体系（`UpsertNote` / `DeleteNote`） | 本地仍独立存 `notes.json`，变更时经统一同步队列上行，按 `updatedAt` 合并冲突 |
| **个人资产账本**（购入成本、RMB 估值曲线、卖出变现交易、按揭/标签） | `InMood`（`asset_entries` 表） | `mhxy-tool` 通过 REST API 按需拉取/推送 | **财务主数据只在 InMood 维护**，`mhxy-tool` 仅保存 `assetUuid` 引用与只读缓存 |
| **隐私/环境数据**（`cbg_session.json`、AI API Key 与本地会话） | 仅 `mhxy-tool` 本地 | **不同步** | 涉及第三方 Cookie 与个人密钥，严格留在本地 |

---

## 二、当前同步对齐核查清单

### 1. 尚未对齐 / 存在丢失风险的项目

1. **角色信息档案（`Account.profile` / `CharacterProfile`）—— 高优先级缺口**
   - **现状**：`mhxy-tool` 已在 `Account` 中新增 `profile?: CharacterProfile`（含基础属性、人物/宝宝修炼、师门/帮派/剧情技能、经脉、法宝灵宝、装备灵饰及 `updatedAt`），并通过 `replaceAccounts` 上传。
   - **缺口**：InMood 后端 `MhxyAccount`（`server/src/models/mhxy.rs`）和 `mhxy_accounts` 表（`20261208000000_add_mhxy_ledger_tables.sql`）仅包含 `id`、`name`、`default_selected`。服务端反序列化时会**静默丢弃 `profile`**，拉取快照时返回不含 `profile` 的账号；客户端首次登录执行 `mergeDBs` 时若以云端为准，会直接导致本地 `profile` 丢失。
2. **记事本（`Note` / `notes.json`）—— 本次纳入云同步**
   - **现状**：`mhxy-tool` 已有完整笔记功能（`src-tauri/src/notes.rs`，字段含 `id`、`title`、`category`、`tags`、`content`、`pinned`、`createdAt`、`updatedAt`），本地独立存储在 `notes.json`（浏览器预览为 localStorage），当前 `SyncOp` 与 InMood 后端均未包含笔记同步。
   - **同步方案**：
     - 保持 `notes.json` 本地独立存储结构不变（兼容桌面端 Rust `notes.rs` 与 AI 工具读写），在云同步层将其与 `DB` 一起纳入 `MhxyLedgerDB.notes` 与 `MhxySyncOp`（`upsertNote` / `deleteNote`）。
     - 当 `notes.create` / `notes.update` / `notes.remove` 触发更新事件（或 AI 工具修改笔记）时，由同步层计算 `notes` 差异并推入 `pendingBatches`；远端 `revision` 更新拉取快照时，同步将云端 `notes` 写回本地 `notes.json`。
3. **Web 端类型细节**
   - InMood `web-user/src/features/mhxy-stats/types.ts` 的 `MhxySettings` 省略了 `hotkeys`（仅只读展示，影响较小），`MhxyAccount` 缺少 `profile`。

### 2. 已对齐的项目
- `settings`（含 `goldPrice`、`goldHistory`、`cbgServer`、`windfallThreshold`、`hotkeys`）
- `builtinValues`（系统内置物品个人估值）
- `items`（自定义物品，大图超 512KB 自动剥离）
- `sessions` & `drops`（刷本场次与掉落明细）
- `todos`（游戏每日待办）
- `itemPriceHistory`（物品改价历史）

---

## 三、客户端与 InMood 服务端的数据流向与同步时机

### 1. 核心数据流向图

```mermaid
flowchart LR
  subgraph Client["mhxy-tool 客户端"]
    UI["页面操作 (update)"] --> LocalDB["data.json (原子写)"]
    UI --> Diff["diffDBToSyncOps()"]
    Diff --> Queue["cloud_state_uid.json<br/>(snapshot + pendingBatches)"]
  end

  subgraph Server["InMood 服务端"]
    API["/api/mhxy/sync<br/>/api/mhxy/bootstrap"] --> Tx["MySQL 单事务<br/>revision 乐观锁 + opId 幂等"]
    Tx --> DB[("mhxy_* 表")]
    Tx --> Hub["SSE Broadcast Hub"]
    AssetAPI["/api/assets"] --> AssetDB[("asset_entries 表<br/>domain_code='mhxy'")]
  end

  Queue -- "POST 增量批次 (带 baseRevision, opId)" --> API
  Hub -- "GET /api/mhxy/events (SSE 推送新 revision)" --> Client
  Client -- "检测到远端 revision > 本地时 GET /api/mhxy/ledger" --> API
  Client -- "绑定/建档/查估值" --> AssetAPI
```

### 2. 同步触发时机（全生命周期）

| 触发时机 | 客户端动作 | 服务端动作 | 目的 |
| :--- | :--- | :--- | :--- |
| **1. 本地产生变更** | `useStore().update()` 立即原子写 `data.json`，防抖后计算 `diffDBToSyncOps(prev, next)` 生成 `PendingBatch` 并持久化到 `cloud_state_<uid>.json` | — | 保证断网或应用崩溃时操作不丢失 |
| **2. 队列消费上行** | 取 `pendingBatches[0]` 调用 `POST /api/mhxy/sync`（携带 `baseRevision` 与 `opId`） | 校验 `opId` 幂等 → 校验 `baseRevision == current_revision` → 事务写入并 `revision + 1` → 广播新 `revision` | 保证网络重试不重复执行，并发写入可被乐观锁拦截 |
| **3. 启动 / 重连 / SSE 通知** | 收到 SSE `/api/mhxy/events` 的 `revision > syncedRevision`，且本地 `pendingBatches` 为空时，拉取 `GET /api/mhxy/ledger` 更新本地 | 返回最新 `revision` 与全量 `MhxyLedgerDB` | 实现多端实时准同步（秒级感知） |
| **4. 首次登录或切换账号** | 若本地非空且云端非空，弹出 `FirstLoginMergeModal` 由用户选择：**智能合并 / 本地覆盖云端 / 云端覆盖本地** | `bootstrap` 支持 `force` 强制覆盖或初始建账 | 防止新设备登录误覆盖老设备云端账本 |
| **5. 资产关联/估值刷新** | 打开账号管理/角色档案页，或手动点击“同步估值”时调用 `GET /api/assets?domainCode=mhxy` | 返回 InMood 资产列表及最新估值 | 获取最新的 RMB 成本与估值以计算回本率 |

---

## 四、多客户端并发同步与防丢数机制设计

针对多台电脑登录同一个 InMood 账号的场景，重点解决当前实现中的两个潜在丢数风险：

### 1. 现有冲突处理的隐患
当前 `cloudSync.ts` 中：
1. `accounts` 使用整组替换指令 `replaceAccounts`：A 电脑改 `1号` 档案，B 电脑改 `2号` 默认勾选，后提交者触发 `409 Conflict`。
2. 冲突恢复时执行 `mergeDBs(local, cloud)`：对同 ID 的 `Account` 直接取 `cloud.accounts`（`mergeById(cloud.accounts, local.accounts)`），导致 **B 电脑对已有账号的修改被静默覆盖**；同理 `Session` 的元数据（`endAt`、`note`、`pointsOverride`）在同 ID 冲突时也会丢弃本地未提交的修改。

### 2. 改进后的防丢数机制（符合主流局部状态/LWW 模型）

1. **账号同步细粒度化 + `updatedAt` 保护**
   - 将 `Account` 的同步从粗粒度 `replaceAccounts` 升级为 **`upsertAccount` / `deleteAccount` / `reorderAccounts`**（或保留 `replaceAccounts` 兼容，但优先发细粒度 op）。
   - 为 `Account` 增加 `updatedAt: number`（与 `CharacterProfile.updatedAt` 协同）。
   - 在 `mergeDBs(local, cloud)` 中合并同 ID 账号时，**不再无条件取 `cloud`**：
     - 比较 `local.profile?.updatedAt` 与 `cloud.profile?.updatedAt`，保留时间戳更新的一方；
     - `assetLink` 若仅一方存在，则自动保留（防止另一端未绑定时把绑定关系抹掉）。

2. **三方合并（Three-Way Merge）思维处理 `409 Conflict`**
   - 客户端在 `cloud_state_<uid>.json` 中已保存了上次同步成功的基线 `snapshot`（即 `base`）。
   - 当 `POST /api/mhxy/sync` 返回 `409` 时，客户端同时拥有 `base`（同步前基线）、`local`（当前本地状态）、`cloud`（拉取到的最新云端状态）：
     - **仅本地改过的字段/记录**（`local != base` 且 `cloud == base`）：保留 `local` 的修改并重新生成 `SyncOp`；
     - **仅云端改过的字段/记录**（`cloud != base` 且 `local == base`）：采用 `cloud` 的最新值；
     - **双方都改了同一条记录**（`local != base` 且 `cloud != base`）：
       - `Session.drops`：按 `drop.id` 取并集（双方新增的掉落都保留）；
       - `Note`（游戏笔记）：同 ID 笔记严格比较 `local.updatedAt` 与 `cloud.updatedAt`，保留较新版本（LWW），不同 ID 笔记取并集；
       - `Session` 元数据 / `Account` / `Item` / `Todo`：按 `updatedAt` 取较新者（LWW），若均无时间戳则以 `cloud` 为主并弹出非阻塞提示告知用户。

3. **未完成批次的断点续传**
   - 任何本地修改在发出 HTTP 请求前必须先写入 `cloud_state_<uid>.json` 的 `pendingBatches`。
   - 若请求超时或服务端已提交但客户端未收到响应，重启后重发相同 `opId`，服务端通过 `mhxy_sync_ops(user_id, op_id)` 唯一键直接返回 `{ revision, deduplicated: true }`，**既不丢操作，也不重复写入**。

4. **同步版本号（`revision`）协议与 UI 展示解耦**
   - **底层协议保持单调递增**：`mhxy_ledgers.revision` 是并发乐观锁与 SSE 版本比对的基石，**不可重置、不可取模回绕**，否则会导致多端并发校验失效。
   - **前端展示去掉长数字**：目前侧边栏（`App.tsx` 调用 `formatSyncStatusLabel`）直接展示 `云端已同步 (v${revision})`，设置页（`CloudSyncCard.tsx`）展示 `云端版本：v${syncedRevision}`，随着使用时间增长会导致侧边栏变宽、换行。
   - **优化方式**：
     - 侧边栏固定显示简洁状态 **`云端已同步`**（或带最近同步时间 **`已同步 · HH:mm`**），长度恒定不溢出；
     - 将精确版本号 `v${syncedRevision}` 与上次同步时间戳放入按钮 `title` 悬停提示或设置页次要信息中（或按需在设置页折叠展示）。

---

## 五、梦幻记账客户端与 InMood 资产关联设计

### 1. 数据模型与 InMood 原生引用体系（`asset_relations`）

InMood 资产表 `asset_entries` 已原生支持 `domain_code = 'mhxy'`（角色 `character`、装备 `equipment`、灵饰 `ling_shi` 等）。为了同时满足 **`mhxy-tool` 同步联动** 与 **InMood 自身通用资产之间的组合/引用管理**（例如：角色↔装备/灵饰/召唤兽、电脑主机↔显卡/内存、相机机身↔镜头），在 InMood 引入原生的 **`asset_relations` 资产关系表**：

```sql
CREATE TABLE IF NOT EXISTS asset_relations (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '自增主键',
    uuid CHAR(36) NOT NULL COMMENT '关系记录UUID',
    user_id BIGINT NOT NULL COMMENT '所属用户ID',
    parent_asset_uuid CHAR(36) NOT NULL COMMENT '父资产UUID（如角色、主机、机身）',
    child_asset_uuid CHAR(36) NOT NULL COMMENT '子资产UUID（如装备、灵饰、显卡、镜头）',
    relation_type VARCHAR(32) NOT NULL DEFAULT 'accessory' COMMENT '关系类型：equipped-穿戴装备，pet-携带召唤兽，accessory-配件/组件，bundle-组合资产',
    slot_key VARCHAR(32) NOT NULL DEFAULT '' COMMENT '槽位标识（如 weapon/earring，通用资产可为空字符串）',
    source VARCHAR(16) NOT NULL DEFAULT 'manual' COMMENT '来源：manual-InMood手动维护，mhxy_sync-梦幻客户端同步维护',
    note VARCHAR(255) NULL DEFAULT NULL COMMENT '关系备注',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_asset_rel_uuid (uuid),
    UNIQUE KEY uk_asset_rel_parent_child_slot (user_id, parent_asset_uuid, child_asset_uuid, relation_type, slot_key),
    INDEX idx_asset_rel_parent (user_id, parent_asset_uuid),
    INDEX idx_asset_rel_child (user_id, child_asset_uuid),
    CONSTRAINT fk_asset_rel_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='InMood 通用资产组合与引用关系表';
```

**核心设计要点**：
1. **纳入 InMood 统一“引用”体系**：
   - 在 `AssetDetailResponse` 中返回 `childRelations`（名下挂载的子资产列表）、`parentRelations`（归属的父资产列表，例如“装备于：175化生寺 AS-000012”）以及 `bundleSummary`（本体 + 子资产的合计购入成本与合计估值）。
   - 禁止自引用（`parent_asset_uuid != child_asset_uuid`）及环路引用（A→B→A）；对于 `relation_type = 'equipped'`，业务层校验同一件装备同一时间仅可穿戴在一个角色资产上（若换号穿戴需先解绑或迁移）。
2. **`mhxy-tool` 侧外键引用**：
   - **账号 ↔ 角色资产**：`Account` 挂载 `assetLink?: InMoodAssetLink`（含 `assetUuid`、`accountBookUuid`、`bizId` 与只读估值缓存）。InMood `mhxy_accounts` 同步落库时，同时写入 `asset_uuid` 索引列（便于按资产反查游戏账号）和 `asset_link_json`。
   - **装备/灵饰 ↔ 装备资产**：`CharacterEquipment` 挂载 `inmoodAssetUuid?: string`。
3. **同步联动规则（`source` 隔离保护）**：
   - 当 `mhxy-tool` 同步账号且该账号已绑定 `characterAssetUuid` 时，InMood 服务端在同一事务中对比 `profile.equipments[].inmoodAssetUuid`，仅增删改 `asset_relations` 中 `parent_asset_uuid = characterAssetUuid AND source = 'mhxy_sync'` 的记录。
   - **绝对不触碰用户在 InMood Web/App 端手动创建的 `source = 'manual'` 关系**（例如用户在 InMood 手动挂给角色的召唤兽、锦衣祥瑞或普通配件）。

### 2. 存量角色与新建角色的 3 种关联路径

> **核心约束**：
> 1. **严格手动关联，绝不自动绑定**：多开账号常有相似昵称或同门派同等级角色，系统绝不按名称/等级自动静默绑定。只能将疑似匹配项排在列表前列供参考，**必须由用户核对资产编号（`bizId`）、区服、角色 ID 等信息后手动点击确认绑定**；同时校验同一个 `assetUuid` 不能被重复绑定到多个账号，确保关联关系 100% 可靠。
> 2. **InMood 同步服务只存关联关系，不修改资产数据**：`/api/mhxy/sync` 仅在 `mhxy_accounts.asset_link_json` 中保存 `Account ↔ assetUuid` 的关联指针，**绝不在后台同步时自动改写 `asset_entries` 表中的任何资产数据**（包括名称、属性、购入价、估值、状态等）。只有在用户主动点击“一键建档”或“手动推送属性”按钮时，才显式调用资产接口。

```mermaid
flowchart TD
  Start["用户在角色档案/账号管理操作"] --> Check{"该角色在两边<br/>的存在状态？"}
  Check -- "两端都已存在" --> Bind["路径 A：关联已有 InMood 资产<br/>(拉取列表 + 昵称/门派/等级智能推荐)"]
  Bind --> Strategy{"属性冲突处理策略"}
  Strategy --> S1["1. 仅建立绑定 (默认)"]
  Strategy --> S2["2. 客户端档案覆盖 InMood domainAttributes<br/>(保留 InMood 财务字段不动)"]
  Strategy --> S3["3. 从 InMood 补全区服/角色ID"]

  Check -- "仅 mhxy-tool 存在" --> Create["路径 B：一键建档到 InMood<br/>(补充账本/购入日期/购入价/估值)"]
  Create --> PostAsset["POST /api/assets<br/>自动回填 assetUuid 到 assetLink"]

  Check -- "仅 InMood 存在" --> Import["路径 C：从 InMood 角色资产导入<br/>新建 Account + 初始化 CharacterProfile"]
```

### 3. 字段映射规范（`CharacterProfile` ↔ InMood `character` 资产）

InMood `mhxySchema.ts` 中 `character` 分类的字段与 `mhxy-tool` `CharacterProfile` 对应关系如下：

| InMood `domainAttributes` 字段 | `mhxy-tool` 来源字段 | 映射规则 |
| :--- | :--- | :--- |
| `domainSubCategory` | `basic.sect` | 门派 → 种族分类（`人族角色` / `魔族角色` / `仙族角色`） |
| `roleName` | `basic.nickname` | 角色昵称（若空则回退 `Account.name`） |
| `sect` | `basic.sect` | 门派全称（如 `化生寺`、`无底洞`） |
| `level` | `basic.level` | 等级数字 |
| `realm` | `basic.stage` | `normal`→未飞升、`ascended`→飞升、`tribulation`→渡劫、`saint`→化圣 |
| `humanCultivation` | `charCultivation` | 格式化为 `攻X/防X/法X/抗X` |
| `petCultivation` | `petCultivation` | 格式化为 `攻X/防X/法X/抗X` |
| `schoolSkills` | `sectSkills` | 汇总主技能/平均等级描述（如 `7个180`） |
| `lifeSkills` | `gangSkills` | 汇总强身/神速/强壮等（如 `强身140/神速40/强壮40`） |
| `qianyuandan` | `meridian.danCount` | 乾元丹数量 |
| `carrySummary` | `basic.cashCoin` + `basic.reserveCoin` | 现金/储备金摘要 |

> **财务字段保护原则**：从 `mhxy-tool` 更新已绑定的 InMood 资产时，仅更新 `domainSubCategory` 和 `domainAttributes`，**严禁覆盖** InMood 侧的 `purchasePrice`、`purchaseDate`、`estimatedValue`、`status`、`soldPrice` 等财务记录。

### 4. 关联后的核心业务价值
1. **单号 / 五开整组 ROI（回本率）分析**：`mhxy-tool` 统计每个账号参与场次的历史净收益（按当时金价或当前金价折算 RMB），对比其绑定角色及装备资产的总投入（`purchasePrice`）或当前净值（`estimatedValue`），直接算出回本进度与年化收益。
2. **生命周期联动**：当角色或装备在 InMood 被标记为 `sold`（已卖出）时，`mhxy-tool` 刷新资产状态后可在账号旁提示“关联资产已卖出”，引导用户解绑或换绑新角色。

---

## 六、InMood AI 助手能力扩展设计

InMood 现有的 `services/ai_tools/mhxy.rs` 已覆盖场次、掉落、待办、金价、物品与改价历史查询。本次追加以下只读查询工具，使 AI 助手能够完整感知**角色档案、游戏笔记**以及通过 **`asset_relations`** 串联起来的**角色装备资产体系**：

### 1. 新增 AI 工具：`query_mhxy_characters`（查询角色档案与关联资产）
- **输入参数**：`accountId?: string`、`keyword?: string`（按账号名/昵称/门派匹配）、`includeEquipments?: boolean`（默认 `true`）、`includeSkills?: boolean`（默认 `false`，避免单次返回过长）。
- **数据来源与聚合逻辑**：
  1. 从 `MhxyRepository::load_snapshot` 读取 `accounts` 及其 `profile`、`asset_link`。
  2. 若账号关联了 InMood 角色资产（`assetUuid`），进一步查询：
     - 该角色资产本体的购入价、当前估值、状态（`asset_entries`）；
     - 该角色资产在 `asset_relations` 中挂载的所有子资产（`equipped` 装备/灵饰、`pet` 召唤兽等）及其 `asset_entries` 价值明细，自动汇总**角色裸号 + 装备/宝宝总投入与总估值**。
  3. 结合 `sessions` 统计该角色参与场次的累计净收益（折算 RMB），一并返回给 AI 用于回答“我哪个号底子最好 / 化生寺号全身装备值多少钱 / 哪个号回本最快”等问题。

### 2. 新增 AI 工具：`query_mhxy_notes`（检索游戏笔记）
- **输入参数**：`keyword?: string`（匹配标题、正文、标签）、`category?: "memo" | "character" | "guide" | "economy" | "other"`、`tag?: string`、`pinnedOnly?: boolean`、`limit?: number`（默认 20）。
- **返回结构**：匹配笔记列表（含 `id`、`title`、`category`、`tags`、`pinned`、关键词上下文摘要或截断正文、`updatedAt`），支持 AI 回答“我之前记的无底洞固伤提升计划是什么 / 查一下我记的须弥宝宝挑选笔记”。

### 3. 通用资产 AI 工具增强（`asset_relations` 感知）
- 在 InMood 现有的资产查询/详情 AI 工具中，补充读取 `asset_relations`：
  - 查询某件装备（或任意配件资产）时，返回其 `parentRelations`（如“当前装备于：175化生寺 AS-000012”）；
  - 查询某个角色（或任意父资产）时，返回其 `childRelations` 及组合总估值。

---

## 七、本次需要追加的修改清单

### 1. InMood 服务端（`D:\test-workspace\InMood\server`）
1. **数据库迁移**：新增迁移文件：
   - 为 `mhxy_accounts` 表增加 `asset_uuid CHAR(36) NULL`（索引列）、`profile_json JSON NULL` 与 `asset_link_json JSON NULL`；
   - 新增 `mhxy_notes` 表（`user_id`、`note_id`、`title`、`category`、`tags_json`、`content MEDIUMTEXT`、`pinned`、`created_at`、`updated_at`、`deleted_at`）；
   - 新增 `asset_relations` 表（通用资产父子组合与引用关系表，含 `parent_asset_uuid`、`child_asset_uuid`、`relation_type`、`slot_key`、`source`）。
2. **模型、仓储与接口**：
   - `models/mhxy.rs`、`repositories/mhxy_repository.rs`、`services/mhxy_service.rs`：在同步账号时同步维护 `asset_relations` 中 `source = 'mhxy_sync'` 的装备绑定关系（不动 `manual` 关系）。
   - `models/asset_entry.rs`、`handlers/assets.rs`、`services/asset_service.rs`：新增通用资产关系 CRUD 接口（`GET/POST/DELETE /api/assets/{uuid}/relations`），并在 `AssetDetailResponse` 中返回 `parentRelations` / `childRelations` / `bundleSummary`。
   - `services/ai_tools/mhxy.rs` 与工具注册表：注册 `query_mhxy_characters` 与 `query_mhxy_notes`，并在资产 AI 工具中透出 `asset_relations`。

### 2. 梦幻记账客户端（`d:\test-workspace\mhxy-tool`）
1. **类型与数据层（`src/types.ts`、`src/storage.ts`）**：
   - `Account` 新增 `assetLink?: InMoodAssetLink`、`updatedAt?: number`；`CharacterEquipment` 新增 `inmoodAssetUuid?: string`；`Settings` 或云状态支持记录 `inmoodBookUuid?: string`。
   - `normalize()` 兼容旧数据缺省值。
2. **门派映射（`src/characterData.ts`）**：
   - `SectMeta` 补充 `race: "人族" | "魔族" | "仙族"`，用于一键建档时生成 `domainSubCategory` 和 `domainAttributes.race`。
3. **同步引擎（`src/cloudSync.ts`、`src/store.tsx`）**：
   - `diffDBToSyncOps` 支持单账号级增量 `upsertAccount` / `deleteAccount`（或在检测到 `profile` / `assetLink` 变化时触发），并支持 `notes` 差异计算生成 `upsertNote` / `deleteNote`（同时监听 `notes.EVENT` 事件触发防抖同步，云端下行拉取后自动回写 `notes.json`）。
   - `mergeDBs` 升级为按 `profile?.updatedAt` 与 `note.updatedAt` 进行 LWW 合并，并保留双方互补的 `assetLink`，彻底杜绝冲突时丢失角色档案或笔记。
   - 新增 InMood 资产 API 封装（`fetchInMoodBooks`、`fetchInMoodMhxyAssets`、`createInMoodMhxyAsset`、`updateInMoodMhxyAssetAttrs`）。
4. **界面交互（`src/components/CloudSyncCard.tsx`、`src/pages/CharactersPage.tsx`、`src/pages/SettingsPage.tsx`）**：
   - **同步状态展示优化**：`formatSyncStatusLabel` 移除 `v${revision}` 长数字，改为 `云端已同步`（或 `已同步 · HH:mm`），`CloudSyncCard` 改为展示最近同步时间并将精确 `v${syncedRevision}` 放入悬停提示或次要信息。
   - 角色档案页顶部增加“InMood 资产关联卡片”（未绑定时提供 **“关联已有资产”** / **“一键建档到 InMood”**；已绑定时展示资产编号、购入价、当前估值、刷本累计收益及回本率，并提供“同步属性到 InMood”、“刷新估值”、“解绑”按钮）。
   - 账号管理页支持“从 InMood 角色资产导入”。

### 3. InMood Web 端（`D:\test-workspace\InMood\web-user`）
1. 更新 `src/features/mhxy-stats/types.ts` 中的 `MhxyAccount`，补齐 `profile?: unknown` 与 `assetLink?: unknown`（及按需展示角色概览）。
