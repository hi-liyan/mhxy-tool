# 私密笔记与 Vaultwarden 集成设计

> 本文档描述「梦幻记账」中私密笔记（可保存游戏账号、密码、安全码等敏感信息）的端到端加密方案，以及基于自部署 **Vaultwarden** 与官方 **Bitwarden CLI（`bw`）** 的密钥托管与解锁策略设计。

---

## 1. 设计目标与核心原则

1. **存储与同步全密文**：普通笔记保持明文不变；私密笔记在本地 `notes.json` 落盘及云端同步时**始终为密文**。
2. **InMood 云同步零改动**：复用现有 [cloudSync.ts](file:///d:/test-workspace/mhxy-tool/src/cloudSync.ts) 同步通道，不修改 InMood 服务端接口或数据结构，服务端无需感知笔记是否加密。
3. **Vaultwarden 仅托管密钥**：自部署的 Vaultwarden 仅用于安全保管笔记加密密钥（`DEK`），不把大量笔记正文塞进密码库。只要用户的 Vaultwarden 服务可用且知道主密码，即可在任意设备解密。
4. **可配置的解锁生命周期（兼顾个人电脑与公共环境）**：
   - 借鉴 Bitwarden 客户端体验，支持**超时自动锁定**、**关闭私密笔记即失效**、**应用退出失效**。
   - **本机 Windows 凭据管理器（DPAPI）缓存为可选项**，由用户在「设置 → Bitwarden 私密笔记」中按使用环境自行决定。
5. **敏感边界隔离**：明文 `DEK`、`BW_SESSION` 和解密后的笔记明文严禁写入 `data.json`、`notes.json`、`localStorage` 或日志文件；[AI 工具链](file:///d:/test-workspace/mhxy-tool/src-tauri/src/ai/) 严禁读取或索引私密笔记。

---

## 2. 总体架构

```text
┌──────────────────────────────────────────────────────────────────────┐
│                         前端 (React / TypeScript)                      │
│  - 设置页：Vaultwarden 地址、登录态、解锁有效期策略、DPAPI 缓存开关       │
│  - 笔记页：识别密文标记、解锁弹窗（输主密码）、密码字段掩码与剪贴板定时清理   │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ Tauri invoke (仅传递解锁请求/展示用明文)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                         后端 (Rust / Tauri)                           │
│  1. VaultKeyManager (内存态)：持有 DEK、过期时间戳、自动锁定定时器         │
│  2. BwCliAdapter：调用官方 `bw` CLI，管理 `BW_SESSION`（仅内存）         │
│  3. Crypto：AES-256-GCM 加解密（DEK 加密真实标题、标签、正文）           │
│  4. DpapiStore (可选)：仅在用户开启时，用 Windows DPAPI 缓存 DEK        │
└──────────────┬──────────────────────────────────┬────────────────────┘
               │ 读取/写入单条密钥 Item             │ 仅读写密文 Note
               ▼                                  ▼
     自部署 Vaultwarden                   notes.json ◀──▶ InMood 云同步
```

---

## 3. 密文格式与 InMood 同步兼容设计

为避免修改 InMood 服务端校验逻辑，并兼容 [notes.rs](file:///d:/test-workspace/mhxy-tool/src-tauri/src/notes.rs) 中 `MAX_TITLE_CHARS = 120`、`MAX_CONTENT_CHARS = 100_000` 的限制，采用**信封封装（Payload 整体加密进 `content`）**：

### 3.1 数据字段映射

| 字段 | 普通笔记 | 私密笔记（落盘与同步态） | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | 原值 | 原值 | 用于本地索引与云端增量同步 |
| `title` | 真实标题 | 固定占位符（如 `"🔒 私密笔记"`） | 防止标题泄露账号信息，同时满足 `<= 120` 字符限制 |
| `category` | 正常分类 | 正常分类（默认 `"memo"`） | 保留列表筛选能力，不涉及敏感正文 |
| `tags` | 真实标签 | `[]`（真实标签随正文加密） | 避免标签泄露角色/区服等敏感信息 |
| `content` | 明文 Markdown | `__MHXY_ENC_V1__:<iv_b64>:<cipher_b64>` | 使用 `DEK` + `AES-256-GCM` 加密 JSON |
| `pinned` | 原值 | 原值 | 保留置顶排序 |
| `createdAt` / `updatedAt` | 原值 | 原值 | 保留多端 LWW 冲突合并能力 |

### 3.2 加密载荷结构（加密前）

```json
{
  "v": 1,
  "title": "五开大号账号记录",
  "tags": ["账号", "主力"],
  "content": "账号：...\n密码：...\n将军令备注：..."
}
```

- **算法**：`AES-256-GCM`（Rust `aes-gcm` crate），每次保存生成全新 96-bit 随机 `IV`（`nonce`）。
- **长度控制**：加密前校验明文总长度（建议限制明文 `<= 60,000` 字符），确保 Base64 编码后仍远低于 `100,000` 字符上限，**禁止在加密后做字符截断**。
- **兼容性**：未升级客户端或 InMood 后端只看到一条正文为 `__MHXY_ENC_V1__:...` 的普通笔记，同步、备份均不受影响。

---

## 4. 官方 `bw` CLI 集成方案

### 4.1 依赖与环境探测

- 依赖官方 Bitwarden CLI（Windows 下为 `bw.exe`）。
- 探测顺序：
  1. 用户在设置页自定义的 `bw` 可执行文件路径；
  2. 应用内置随包目录或系统 `PATH` 中的 `bw`。
- **关键约束**：
  - 所有 `bw` 命令均通过 Rust `std::process::Command`（或 `tokio::process::Command`）在后台异步执行，**Windows 下需设置 `CREATE_NO_WINDOW` 标志避免闪烁黑框**。
  - **禁止在命令行参数中直接拼接主密码**：主密码通过环境变量或 `stdin`（`bw unlock --passwordenv ...` / `--raw`）传入，避免出现在进程列表日志中。
  - `BW_SESSION` 只保存在 Rust 内存结构体中，**绝不落盘**。

### 4.2 Vaultwarden 服务器与登录流程

1. **配置服务器地址**：
   - 执行 `bw config server <vaultwarden_url>`（仅在地址变更或首次配置时调用）。
   - 注意若此前已登录其他服务器，需先执行 `bw logout` 再切换。
2. **账号登录态（`bw status`）**：
   - 状态为 `unauthenticated`：引导用户在设置页或解锁弹窗输入 Vaultwarden 邮箱 + 主密码（及可选两步验证码），执行 `bw login <email> --passwordenv ... --raw` 获取 `BW_SESSION`。
   - 状态为 `locked`（本机已记住登录账号）：解锁时只需输入**主密码**，执行 `bw unlock --passwordenv ... --raw` 获取 `BW_SESSION`。
   - 状态为 `unlocked`：直接使用当前会话。

### 4.3 `DEK` 在 Vaultwarden 中的存取约定

- **条目名称**：固定约定为 `mhxy-tool-private-note-key`（类型：`Secure Note` / 安全笔记）。
- **条目内容**：JSON 格式存储密钥元数据，例如：
  ```json
  {
    "version": 1,
    "alg": "AES-256-GCM",
    "dek": "<base64_encoded_32bytes_key>",
    "createdAt": 1766040000000
  }
  ```
- **先查后建（防多设备冲突）**：
  1. 解锁 `bw` 后先执行 `bw sync`，再搜索 `mhxy-tool-private-note-key`。
  2. **若存在**：读取并解析 `dek` 加载到 Rust 内存。
  3. **若不存在**：本地使用密码学安全随机数生成器（CSPRNG）生成 32 字节 `DEK`，构造模板 JSON 通过 `bw encode` + `bw create item` 写入 Vaultwarden，并执行一次 `bw sync` 确保立即可用。

---

## 5. 解锁策略与本机缓存（个人电脑 vs 公共环境）

本方案**不强求完全无感**，而是提供与 Bitwarden 一致的精细化解锁策略，由用户在「设置 → 私密笔记与 Bitwarden」中配置：

### 5.1 解锁超时策略（内存态有效期）

`VaultKeyManager` 在 Rust 后端维护 `dek: Option<Zeroizing<[u8; 32]>>` 与 `expires_at: Option<Instant>`：

| 策略选项 | 适用场景 | 行为说明 |
| :--- | :--- | :--- |
| **关闭私密笔记即失效**（最严格） | **公共电脑 / 网吧 / 共享设备** | 离开当前私密笔记视图、关闭编辑弹窗或切换侧边栏页面时，前端立即通知 Rust `lock_vault()` 清零内存中的 `DEK`；下次打开必须重输主密码 |
| **短时有效**（5 分钟 / 15 分钟 / 1 小时 / 4 小时） | **临时使用 / 兼顾安全与便利** | 解锁后在有效期内可自由查看、编辑、新建多条私密笔记；每次读写私密笔记可选择“顺延计时”或“固定过期”，超时自动清零内存 |
| **本次启动有效（直到退出应用）** | **家庭个人电脑** | 解锁一次后，直到从托盘彻底退出应用前均保持可用；重启应用后需重新解锁 |
| **本机持久化免密（DPAPI 缓存）** | **高度信任的私人专属电脑** | 见下方 5.2 节，重启应用后仍自动恢复，无需重复输入主密码 |

> 注：当系统锁屏或进入休眠时，也可作为扩展选项触发自动锁定。

### 5.2 可选的 Windows 凭据管理器（DPAPI）缓存

- **默认关闭**（偏向安全优先），用户在设置页明确勾选 **「记住本机解锁密钥（仅限个人电脑）」** 后启用。
- **实现方式**：
  - 开启时：Rust 将 `DEK` 通过 Windows DPAPI（`CryptProtectData`）或 Windows Credential Manager（`keyring` crate，服务名 `mhxy-tool-private-note`）加密保存于当前 Windows 用户空间。
  - 关闭该选项或点击「清除本机密钥缓存」时：立即删除凭据库中的条目，并清空内存 `DEK`。
  - **公共环境防护**：在公共电脑上用户保持该选项关闭，配合「关闭私密笔记即失效」，可确保硬盘、凭据库、内存均不残留任何可解密凭据。

---

## 6. 用户交互流程

### 6.1 设置页配置（Bitwarden / Vaultwarden）

在 [SettingsPage.tsx](file:///d:/test-workspace/mhxy-tool/src/pages/SettingsPage.tsx) 新增「私密笔记（Vaultwarden）」卡片：
1. **服务连接**：
   - `bw` CLI 状态检测（已就绪 / 未找到，支持手动指定 `bw.exe` 路径）。
   - Vaultwarden 服务器地址输入框（如 `https://vault.example.com`）。
   - 登录账号展示、登录 / 切换账号 / 退出登录按钮。
2. **安全与解锁策略**：
   - 解锁超时下拉选择：`关闭笔记立即锁定`、`15 分钟`、`1 小时`、`4 小时`、`直到退出应用`。
   - 开关：`允许在本机 Windows 凭据库中缓存密钥（仅限个人电脑）`。
   - 操作按钮：`立即锁定`、`清除本机缓存密钥`。

### 6.2 笔记页交互（查看、编辑与密码字段增强）

在 [NotesPage.tsx](file:///d:/test-workspace/mhxy-tool/src/pages/NotesPage.tsx) 与 [NoteEditor.tsx](file:///d:/test-workspace/mhxy-tool/src/components/NoteEditor.tsx) 中：
1. **新建 / 转换**：支持新建「私密笔记」，或将现有普通笔记加密转为私密笔记（若当前未解锁，先弹出解锁框）。
2. **未解锁态**：
   - 列表中私密笔记显示锁定图标与占位标题 `"🔒 私密笔记"`，不展示正文预览。
   - 点击时弹出「解锁私密笔记」弹窗，仅需输入 **Bitwarden 主密码**（若从未登录 Vaultwarden，则引导完成登录）。
   - 解锁成功后，Rust 拉取/取出 `DEK` 解密当前笔记并返回明文给编辑器。
3. **关闭即失效联动**：
   - 当策略设为 `关闭笔记立即锁定` 时，用户关闭编辑器、切换到其他普通笔记或离开笔记页面，立即触发 `vault_lock` 销毁内存密钥。
4. **账号密码使用细节**：
   - 建议在编辑器/预览区支持快捷插入或识别密码块，提供 **一键复制** 并在 **30 秒后自动清空剪贴板**（仅当剪贴板内容仍为刚才复制的密码时清空）。

---

## 7. 主密码变更与服务器迁移 / 密钥轮换

由于采用“笔记由 `DEK` 加密，Vaultwarden 仅托管 `DEK`”的两层架构，主密码变更与服务器迁移的处理方式如下：

### 7.1 Bitwarden 主密码变更（同一台服务器）

- **无需任何笔记迁移或重加密**。
- 修改 Vaultwarden 主密码时，Vaultwarden 会自动用新主密码重新封装库内所有条目（包括 `mhxy-tool-private-note-key`），其中存储的 **`DEK` 本身保持不变**。
- 客户端仅需在下次解锁时输入新主密码重新获取 `BW_SESSION`，拉取回来的仍是同一把 `DEK`，历史密文笔记可直接正常解密。

### 7.2 切换 Vaultwarden 服务器（或更换账号）

1. **新服务器导入了旧库数据（推荐）**：
   - 通过 Bitwarden 官方导出/导入功能将旧库条目（含 `mhxy-tool-private-note-key`）迁入新服务器后，客户端退出旧账号、修改服务器地址并登录新账号即可无缝继续使用，**无需重加密笔记**。
2. **新服务器为空白库（应用内换绑与批量重加密）**：
   - 在设置页提供 **「换绑服务器并重加密迁移」** 流程：
     1. 确保当前本机已处于解锁状态（内存持有 `旧 DEK`）；
     2. 退出旧 Vaultwarden 账号，配置新服务器地址并登录，生成并写入 `新 DEK`；
     3. 在 Rust 内存中逐条用 `旧 DEK` 解密全部私密笔记 → 立即用 `新 DEK` 重新加密 → 原子写入 `notes.json` 并通过 `cloudSync` 同步新密文到 InMood；
     4. 全部成功后清除内存及可选 DPAPI 中的 `旧 DEK`。
   - **密钥轮换（主动更换 `DEK`）**复用同一套“本地内存批量重加密 + 更新 Vaultwarden 条目”流程。

> **防丢底线**：若旧服务器彻底失联、本机未缓存 `DEK` 且无 Vaultwarden 备份，则历史密文不可恢复。因此切换新服务器前应先保持本机已解锁状态，或提前做好 Vaultwarden 备份。

---

## 8. 桌面端与浏览器预览边界

- **桌面端（Tauri）**：完整支持 `bw` CLI 调用、Rust AES-256-GCM 加解密、内存定时锁定及可选 DPAPI 缓存。
- **浏览器预览（`pnpm dev`）**：无原生进程调用与系统凭据库，检测到非 Tauri 环境时，私密笔记列表仍可正常展示密文占位项，但点击解密或新建私密笔记时给出中文提示：**「私密笔记加解密需在桌面端应用中使用」**，避免在浏览器环境降级破坏安全性。

---

## 9. 后续实施拆分建议

若确认按本设计落地，建议分三步实施：
1. **Phase 1（后端基建）**：Rust 引入 `aes-gcm`、`base64`、`zeroize`（及可选 `keyring`），实现 `VaultKeyManager`、密文格式编解码与 `bw` CLI 封装命令。
2. **Phase 2（笔记读写与 AI 隔离）**：改造 `notes.rs` 识别 `__MHXY_ENC_V1__:` 前缀，确保加密后不截断；在 `src-tauri/src/ai/` 笔记工具中过滤 `is_encrypted` 记录。
3. **Phase 3（前端设置与交互）**：完善设置页 Vaultwarden 配置与策略切换、笔记页解锁弹窗、离开自动锁定及剪贴板定时清理。
