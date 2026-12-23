<div align="center">

# SubRenew

**轻量、自托管的订阅追踪与到期提醒系统**  
运行在 Cloudflare Workers + KV 上，支持 11 种通知渠道，对免费版额度友好。

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Storage](https://img.shields.io/badge/Storage-Workers%20KV-4F46E5)](https://developers.cloudflare.com/kv/)
[![Channels](https://img.shields.io/badge/Notify-11%20Channels-6366F1)](#-通知渠道)
[![License](https://img.shields.io/badge/License-MIT-10B981)](https://opensource.org/licenses/MIT)

[功能特性](#-功能特性) · [界面预览](#-界面预览) · [快速开始](#-快速开始) · [部署](#-部署) · [安全与登录](#-安全与登录) · [使用指南](#-使用指南) · [常见问题](#-常见问题) · [开发](#-开发)

</div>

---

## 🖼️ 界面预览

| 仪表盘 | 订阅列表 |
| :---: | :---: |
| ![仪表盘](screenshots/dashboard.png) | ![订阅列表](screenshots/subscriptions.png) |

| 系统配置 | 通知渠道配置 |
| :---: | :---: |
| ![系统配置](screenshots/config.png) | ![通知渠道配置](screenshots/channels.png) |

| 通知历史 | 深色模式 |
| :---: | :---: |
| ![通知历史](screenshots/notify-logs.png) | ![深色模式](screenshots/dark.png) |

> 以上截图使用演示数据，仅用于展示界面效果。

---

## ✨ 功能特性

| 模块 | 能力 |
|------|------|
| **订阅管理** | 增删改查、启用/停用、克隆、搜索筛选、状态/分类/模式筛选、排序 |
| **周期与续订** | 按天/月/年周期、农历周期、月末选项、季度/半年/一年快捷、自动/手动续订、支付记录 |
| **提醒规则** | 每条订阅多条规则：到期前精确日/小时、到期当天、到期后周期重复 |
| **提醒控制** | 暂停提醒至指定日期、管理链接 / 取消链接、多规则摘要展示 |
| **通知渠道** | Telegram · NotifyX · Webhook · 企业微信 · 邮件(Resend) · Bark · Gotify · Server酱 · PushPlus · ntfy · WPUSH |
| **数据与备份** | JSON 备份/恢复（合并/覆盖）、CSV 导出与分批导入、日历 `.ics` 导出 |
| **仪表盘** | 月/年支出、环比趋势、分类/类型排行、未来 30 天应缴、调度状态与历史 |
| **可观测** | 通知历史（成功/失败/原因）、调度日志、`/debug` 时区与窗口诊断 |
| **界面体验** | 响应式宽屏布局、浅色/深色/跟随系统、统一描边胶囊标签、配置页宽屏双列 |
| **安全** | 默认密码强制修改、前后端一致的改密校验、错误信息脱敏、URL 校验 |

- ✅ **适合**：个人自托管；域名、会员、VPS、账单等到期提醒
- ❌ **不适合**：多用户协作、审批流、复杂企业权限体系

---

## 🚀 快速开始

```text
部署 Worker
  └─▶ 用初始账号 admin / password 登录
        └─▶ 首次登录强制修改密码（先输当前密码，再输两次新密码）
              └─▶ 系统配置：选择时区与允许发送的小时
                    └─▶ 启用至少一种通知渠道，点击「测试」确认可达
                          └─▶ 新增订阅，使用预设提醒规则 7/3/1 天 + 当天
                                └─▶ 到点在「通知历史」与仪表盘查看结果
```

---

## 📦 部署

### 方式一：命令行（推荐）

```bash
git clone https://github.com/Jacky088/Subrenew.git
cd Subrenew
npm install

# Linux / macOS
export CLOUDFLARE_API_TOKEN=你的token
# Windows PowerShell
# $env:CLOUDFLARE_API_TOKEN="你的token"

npm run deploy:safe
```

`deploy:safe` 包含两步：

1. `npm run setup`：若 `wrangler.toml` 已固定 KV 命名空间 `id`，只校验并复用，不会创建或覆盖；未固定时才自动创建并绑定
2. `npm run deploy`：部署 Worker 与 `public/` 下的静态资源（CSS / JS / favicon）

部署完成后终端会输出访问地址。生产 Worker 名保持为 `dingyuetixing`，**修改 Worker 名会改变访问地址**；更换 KV 命名空间 ID 会导致看不到旧数据。

### 方式二：GitHub Actions

1. Fork 本仓库到你的账号
2. 在仓库 **Settings → Secrets and variables → Actions** 添加：

| Secret | 说明 |
|--------|------|
| `CLOUDFLARE_API_TOKEN` | 需要 Workers 编辑 + KV 编辑权限 |
| `CLOUDFLARE_ACCOUNT_ID` | 可选（Token 限定单账号时可不填） |

3. 推送 `main` / `master` 或手动运行 **Deploy** workflow；部署前自动执行依赖审计、类型检查和测试。

### 本地开发

```bash
npm run lint
npm test
npx wrangler dev --config wrangler.dev.toml --local
# 打开 http://127.0.0.1:8787
```

远程调试务必使用 `wrangler.dev.toml`（主配置未设置 `preview_id`，防止误写生产 KV）。

---

## 🔐 安全与登录

| 项目 | 说明 |
|------|------|
| 初始账号 | 用户名 `admin`，密码 `password` |
| 首次登录 | 只要管理员密码仍为 `password`，登录后进入「修改初始密码」页；改密前后台页面重定向、受保护 API 返回 `403` |
| 修改密码 | **先输入当前密码，再输入两次新密码**；成功后轮换 `JWT_SECRET` 并重签 Cookie，旧会话立即失效 |
| 配置页改密 | 系统配置 → 管理员账户，同样需要「当前密码 + 新密码 + 确认新密码」 |

### 新密码规则（前后端一致校验）

- 长度 **8–64 位**
- 必须同时包含 **字母和数字**
- 不能包含空格
- 不能使用默认密码 `password`
- 不能与用户名相同
- 不能与当前密码相同
- 两次输入必须一致

任何一项不符合都无法修改成功。若忘记密码，可到 Cloudflare Dashboard → **Workers & Pages → KV** 编辑 `config` key 的 JSON，修改 `ADMIN_PASSWORD` 后保存。

---

## ⚙️ 系统配置

打开侧边栏 **系统配置**。宽屏下顶部布局为：**左侧「管理员账户」，右上「界面与显示」，右下「时区与通知时段」**；下方依次为通知渠道与时段、通知渠道卡片、数据与备份。

### 1. 时区

- 中国大陆用户选择 **`Asia/Shanghai`（北京时间）**
- 剩余天数、到期判断、通知时段均按此时区计算

### 2. 允许发送的小时

| 填写内容 | 含义 |
|----------|------|
| `08` | 仅在配置时区 **8 点那一小时**允许发送 |
| `08, 20` | 8 点、20 点两个整点检查窗口可发送 |
| 留空 或 `*` | 每个整点都可以发送 |

系统每小时整点检查一次（Cron `0 * * * *`）。填了 `08` 在 19 点查看时显示跳过属于正常现象；配置页下方有实时预览，保存后服务端才生效。

### 3. 通知渠道

勾选渠道 → 填写凭据 → 点击「测试」确认能收到。

| 渠道 | 准备内容 |
|------|----------|
| NotifyX | API Key（默认勾选） |
| Telegram | Bot Token + Chat ID；Forum 群组可选 Topic ID |
| Bark | Device Key；自建服务可填 Server |
| 企业微信 | 群机器人 Webhook |
| ntfy | Server（默认 ntfy.sh）+ Topic；可选 Token |
| WPUSH | API Key；可选 Channel / Topic 编码 |
| Gotify | Server URL + Application Token |
| Server酱 | SendKey（Turbo / Server酱 3 / Max） |
| PushPlus | Token；可选 Topic / Channel |
| 邮件 | Resend API Key + 发件人/收件人 |
| Webhook | HTTP(S) 地址 + 可选请求头与 JSON 模板 |

### 4. 常用可选设置

- **主题模式**：浅色 / 暗黑 / 跟随系统；顶栏和登录页右上角可快捷切换
- **月度报表**：默认关闭；开启后在每月 1 日首次允许时段发送一次汇总（按月份去重）
- **支付历史保留条数**：默认保留最近 100 条，可调 10–1000
- **第三方 API 令牌**：供外部系统调用通知接口
- **数据与备份**：JSON 备份恢复、CSV 导入导出、日历导出

---

## 📋 使用指南

### 订阅列表

| 操作 | 说明 |
|------|------|
| 新增 / 编辑 | 名称、类型、分类、周期、金额、币种、到期日、农历、提醒规则等 |
| 克隆 | 复制订阅并生成「副本」，适合同构订阅 |
| 续订 | 手动延长周期并写入支付记录 |
| 停用 / 启用 | 停用后不再提醒 |
| 测试通知 | 对当前订阅立即发送测试消息 |
| 支付记录 | 查看、编辑、删除支付记录（删除会回退到期日） |
| 删除 | 同时清理提醒规则、去重键与运行时缓存 |
| 筛选 / 排序 | 关键词、循环/重置模式、状态、分类、到期日排序 |

**标签说明：**

- 周期胶囊内带自动续订状态图标（`✓` 自动续订 / `⊘` 不自动续订）
- 订阅模式胶囊自带图标：循环订阅 / 到期重置
- 到期倒计时、状态、提醒规则、分类、公历/农历均以统一描边胶囊展示
- 支持管理链接与取消链接（仅 `http/https`），可在列表中直接打开
- 编辑订阅可设置「暂停提醒至」，期间仅停止规则提醒，自动续订仍执行

### 提醒规则

默认预设：**到期前 7 天、3 天、1 天 + 到期当天**。

> **重要**：「到期前 N 天」只在剩余天数**正好等于 N** 的那天发送一次，不会从第 N 天起每天连发。需要多天提醒请添加多条规则。

其他类型：

- **到期当天**
- **到期后**：每隔 X 小时重复提醒，直到续订 / 手动确认 / 永不停（受允许发送时段约束）

### 订阅模式

| 模式 | 含义 | 示例 |
|------|------|------|
| **循环订阅** | 未过期时从当前到期日往后顺延 | 会员 6/15 到期，6/3 续费 → 新到期约 7/15 |
| **到期重置** | 从支付日重新计算整个周期 | 保号卡按充值日重新起算 180 天 |

周期快捷支持 **季度 / 半年 / 一年**；公历可勾选 **每月最后一天**。周期上限：天 ≤ 36500、月 ≤ 1200、年 ≤ 100。

### 数据导出与备份

| 功能 | 位置 | 说明 |
|------|------|------|
| JSON 备份 | 系统配置 → 数据与备份 | 导出配置、分类、订阅与提醒规则；默认不含密钥 |
| JSON 恢复 | 同上 | 合并（按 ID 覆盖）或覆盖（先清空）；兼容旧版 `substracker-backup` 格式 |
| CSV 导出 | 同上 | UTF-8 BOM 标准表格，可直接用 Excel 打开 |
| CSV 导入 | 同上 | 需包含「名称」「到期日期」；按名称+到期日期去重；自动分批每批 5 行；最多 200 行；仅支持本系统标准格式，不解析支付宝/微信账单 |
| 日历导出 | 同上 | 导出启用中订阅为 `.ics`（全天事件，提前 1 天提醒） |

CSV 可选列：`类型`、`分类`、`计费周期`（如 `1月`/`3月`/`1年`/`30天`）、`金额`、`货币`、`开始日期`、`自动续订`、`启用`、`农历`、`备注`、`管理链接`、`取消链接`、`提醒暂停至`。

> 升级或迁移前建议先导出 JSON 备份。

---

## 🔔 通知机制

```text
每小时整点 Cron
  ├─ 读取配置与订阅
  ├─ 判断当前是否在「允许发送的小时」（按配置时区）
  ├─ 对已过期且开启自动续订的订阅自动推进到期日
  ├─ 匹配启用中订阅的提醒规则（到期前精确日/小时、当天、到期后重复）
  ├─ 按「订阅 × 规则 × 渠道」去重：成功渠道不重发，失败渠道下个整点补发
  ├─ 发送通知并写入通知历史
  └─ 写入调度日志并更新最近日志缓存
```

补充说明：

- 「允许发送的小时」是发送窗口；同一日级规则成功后当天不会重复发送
- 开启月度报表后，每月 1 日首次允许时段最多发送一条汇总
- 暂停提醒只影响规则提醒，不影响自动续订
- 调度日志默认保留 30 天

| 现象 | 通常原因 |
|------|----------|
| 调度日志显示「不在允许发送的小时」 | 当前整点不在配置列表中，属于正常跳过 |
| 允许时段内 sentCount = 0 | 当天未命中规则，或订阅已暂停提醒 |
| 某渠道 failed | 渠道配置错误 / Token 失效 / 网络拒绝，查看通知历史错误详情 |
| 希望一天多次提醒 | 添加多条小时级规则，或使用「到期后每 X 小时」规则 |

---

## ❓ 常见问题

<details>
<summary><b>1. 为什么没有收到通知？</b></summary>

按顺序检查：

1. 系统配置是否启用渠道，「测试」能否收到
2. 「允许发送的小时」是否包含当前小时
3. 时区是否正确（如 `Asia/Shanghai`）
4. 订阅是否启用、是否暂停提醒、规则是否启用
5. 今天是否正好命中「到期前 N 天 / 当天」
6. 打开「通知历史」查看是否 failed 或跳过原因

</details>

<details>
<summary><b>2. 为什么登录后被要求修改密码？</b></summary>

只要管理员密码仍为初始值 `password`，系统就会强制先修改密码：填写当前密码 + 两次符合规则的新密码，修改完成后才能正常进入后台。旧会话在改密后立即失效。

</details>

<details>
<summary><b>3. 忘记密码怎么办？</b></summary>

到 Cloudflare Dashboard → **Workers & Pages → KV** → 打开绑定的命名空间 → 编辑 `config` key 的 JSON，修改 `ADMIN_PASSWORD` 后保存（建议 8 位以上、包含字母和数字）。

</details>

<details>
<summary><b>4. 设置了「到期前 7 天」，为什么第 6～1 天没有通知？</b></summary>

这是精确日设计：只在剩余天数正好等于 7 的那一天发送。需要多天提醒请添加多条规则，或使用预设 7/3/1/当天。

</details>

<details>
<summary><b>5. 系统配置宽屏下如何排版？</b></summary>

宽屏下：左侧「管理员账户」，右上「界面与显示」，右下「时区与通知时段」；下面选项区块与通知渠道卡片按双列网格展示，内容较多的 Webhook 卡片独占整行；窄屏自动恢复单列。

</details>

<details>
<summary><b>6. CSV 导入失败或数据不全？</b></summary>

请先导出 CSV 获取标准表头，至少包含「名称」「到期日期」两列；文件需为 UTF-8、≤ 300KB、总行数 ≤ 200。计费周期无法识别时默认按 1 个月处理；重复项按名称+到期日期跳过；非 http/https 链接会被清空。目前不支持支付宝/微信账单 CSV。

</details>

<details>
<summary><b>7. 备份与迁移需要注意什么？</b></summary>

升级或换账号前先在「系统配置 → 数据与备份」导出 JSON 备份。恢复时合并模式按订阅 ID 覆盖并保留其余，覆盖模式会先清空订阅。新导出格式为 `subrenew-backup`，仍兼容导入旧版 `substracker-backup`。

</details>

<details>
<summary><b>8. 日历 `.ics` 重复导入会产生重复事件吗？</b></summary>

事件 UID 保持历史兼容后缀，同一订阅再次导出时多数日历客户端会识别为同一事件；为稳妥仍建议首次导入到独立日历或先清理旧事件。

</details>

<details>
<summary><b>9. Telegram / ntfy / WPUSH 如何配置？</b></summary>

- **Telegram**：填写 Bot Token 与 Chat ID；Forum 群组话题填写可选 Topic ID（`message_thread_id`）
- **ntfy**：启用渠道 → Server 默认 `https://ntfy.sh` → 填 Topic → 手机订阅同一 Topic → 点击测试；受保护主题填写 Token
- **WPUSH**：在 WPUSH 设置页获取 API Key，可选填 Channel / Topic 编码，返回 `code === 0` 视为成功

</details>

<details>
<summary><b>10. 第三方系统如何调用通知接口？</b></summary>

在系统配置生成「第三方 API 令牌」后：

```bash
# 方式一：令牌放在 URL
curl -X POST "https://你的域名.workers.dev/api/notify/你的令牌" \
  -H "Content-Type: application/json" \
  -d '{"title":"标题","content":"正文"}'

# 方式二：Bearer 请求头
curl -X POST "https://你的域名.workers.dev/api/notify" \
  -H "Authorization: Bearer 你的令牌" \
  -H "Content-Type: application/json" \
  -d '{"title":"标题","content":"正文"}'
```

第三方通知令牌与管理员登录独立，不因默认密码门禁而失效。

</details>

---

## 🔄 升级与兼容

```bash
git pull
npm install
npm run deploy:safe
```

- 首次访问或定时任务会自动执行幂等 KV 迁移
- 升级前建议先导出 JSON 备份
- 通知小时一律按配置的时区理解，可在配置页查看实时预览

**关于改名兼容性：** 项目由原 SubsTracker 更名为 SubRenew，为保证无损升级，以下内部标识保持不变：

- 生产 Worker 名 `dingyuetixing` 与访问地址
- KV key 与数据结构、API 路径与字段
- localStorage 键（主题与设置同步）
- 旧备份格式 `substracker-backup` 导入兼容（新导出为 `subrenew-backup`）
- 日历事件 UID 历史后缀

对外展示的标题、Logo、导出文件名、默认发件人名称和文档已统一为 SubRenew。

---

## 🛠 开发

```bash
npm install
npm test           # Vitest + @cloudflare/vitest-pool-workers
npm run lint       # TypeScript（JSDoc + // @ts-check）
npx wrangler dev --config wrangler.dev.toml --local
```

目录结构：

```text
src/
├── index.js                 # fetch + scheduled 入口
├── app.js                   # Hono 应用与全局中间件
├── core/                    # 时间、农历、补齐计算、货币、认证、密码策略
│   ├── catchup.js           # 有界 O(1) 续订补齐
│   └── password.js          # 管理员密码强度校验
├── data/                    # KV 仓库、迁移、提醒规则、日志缓存
├── services/                # 调度器与通知渠道
│   ├── scheduler.js
│   └── notify/
├── api/                     # 路由与 handler（订阅、配置、备份、导出等）
└── views/                   # 服务端注入外壳的页面模板
public/                      # 静态资源（CSS / JS / favicon）
tests/                       # Vitest + workerd 测试
```

---

## 🔒 安全提醒

1. 首次登录务必修改默认密码，并使用符合规则的强密码
2. 不要把 API Token、Bot Token、Webhook 地址提交到 Git
3. 含敏感配置的 JSON 备份请妥善保管
4. 截图或对话中不要长期暴露 Cloudflare API Token，泄露后立即轮换
5. 公网部署建议定期查看通知历史与调度日志中的异常记录

---

## 🤝 贡献与许可

欢迎 Issue / PR。业务逻辑变更请尽量附带测试。  
本项目基于 [MIT License](https://opensource.org/licenses/MIT) 开源。

---

## 🙏 项目来源与致谢

**SubRenew 修改自 [wangwangit/SubsTracker](https://github.com/wangwangit/SubsTracker)**。
