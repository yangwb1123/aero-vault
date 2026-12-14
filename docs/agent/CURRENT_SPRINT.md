# CURRENT_SPRINT — 当前 Sprint 目标

> 更新于: 2026-06-16
> 下个 Sprint 计划见 `docs/ROADMAP.md`

---

## Sprint 目标: 端到端集成验证

本轮 Sprint 聚焦**全服务集成验证与测试覆盖率提升**，确保系统在真实 HTTP 请求流下的正确性。

### 范围

| 领域 | 目标 | 状态 |
|------|------|------|
| 全服务 HTTP 集成测试 | 启动完整服务器（SQLite+local+全协议），验证所有协议互操作 | ✅ 14 测试通过 |
| 协议互操作验证 | REST PUT → S3 GET → MCP list 同对象路径 | ✅ 完成 |
| 测试覆盖率提升 | 整体覆盖率 ≥70% | ✅ 70.2% |
| CI 集成测试门禁 | 全服务测试加入 CI 流程 | ✅ 完成 |

### 集成测试覆盖

新增 `internal/integration/fullserver_test.go` 覆盖：

| 测试 | 验证点 |
|------|--------|
| `Healthz` | 存活检查返回 200 |
| `Readyz` | 就绪检查（含 DB ping）返回 200 |
| `REST_CRUD` | PUT/GET/HEAD/LIST/DELETE + 404 + ETag |
| `Tags` | PUT/GET tags 完整生命周期 |
| `S3Compat` | S3 路径式 PUT/GET/HEAD |
| `SearchDisabled` | AI 未配置时返回 503 |
| `MCP` | JSON-RPC tools/list 返回工具列表 |
| `WebUI` | `/ui` 返回 HTML 内容 |
| `OpenAPI` | `/openapi.json` 返回 200 |
| `CORS` | OPTIONS 预检请求通过 |
| `ProtocolInterop` | REST 写入 → S3 读取 → MCP list 同对象 |
| `RangeRequest` | Range header → 206 Partial Content |
| `AdminEndpoints` | admin API 无 500 错误 |
| `ConcurrentCRUD` | 5 个 goroutine 并发写入和读取 |

### 禁止修改

- `internal/ai/` 中 AI 模型接口（Embedder / LLM / Reranker）
- `internal/storage/storage.go` 的 `Storage` 接口
- `internal/repository/repository.go` 的 `Repository` 接口
- SDK (`sdk/`) 代码
- 数据库迁移文件 (`internal/repository/migrations/`)

### 完成标准

- [x] 全服务集成测试通过
- [x] 协议互操作已验证（REST↔S3↔MCP 同对象）
- [x] 测试覆盖率 ≥70% ✅ 70.2%
- [x] `make check` + `go test ./internal/integration/...` 通过

---

## SPACE-P1A 增量范围：持久化基础限定切片

本增量不改上文 Sprint 目标、历史结果或其他禁止项。授权来自用户对紧邻精确确认问题（Space、成员、历史持久化及事务／租户隔离测试，暂不开 API/UI；仅新增一组四份迁移并同步 Sprint，不提交部署）的“继续”；不是整个个人／团队空间产品的授权。旧只读提案的“未批准／仅设计”标记保留为当时历史，不改写，也不因此重复请求同一精确确认。

### 阶段与允许路径

- **阶段 A（本阶段）：** 只追加本文并新增 `docs/requirements/personal-team-space-foundation-v1.spec.md`，落盘有界需求、准确拟新增 Go 文件子集及编码前 Persistence Design；不改任何 Go、测试或 SQL，不执行迁移，不声称已实现或测试通过。
- **阶段 B（后续，非本阶段操作）：** 仅在阶段 A 两文档范围机械守卫成立后，按该 spec 与本次 `allowed-paths.json` 的交集新增必要领域／具体 SQL 实现及测试文件；不能修改任何既有 Go 实现或测试，不扩宽 `repository.go`、`repository_interface.go` 或 Storage 公共接口。文件清单不足时先报告范围阻断，不静默扩张。
- 上文数据库迁移禁项的**唯一例外**为阶段 B 新增以下四文件；所有旧迁移仍禁止改动／重编，不授权其他编号或同号异名迁移：
  - `internal/repository/migrations/sqlite/0048_spaces_foundation.up.sql`
  - `internal/repository/migrations/sqlite/0048_spaces_foundation.down.sql`
  - `internal/repository/migrations/postgres/0048_spaces_foundation.up.sql`
  - `internal/repository/migrations/postgres/0048_spaces_foundation.down.sql`
- 阶段 A 读取四个目标路径均为不存在，已核对两种方言的 `0047_bucket_access_logs` up/down。当前会话只有文件读写工具，未完成全目录同号异名枚举；阶段 B 动码前机械核对 `0048_*` 占用及新增路径，发现冲突即停止报告，不覆盖、不跳号。

### 仅此切片的合同

- 仅建立未装配的 Space、当前成员、命令历史三类权威关系；完整 SubjectRef（来源、主体类型、稳定 ID）与 tenant 进入关系键／查询，个人关联由数据库唯一键裁决，同名团队可并存。
- Space ID、个人关联、承载桶绑定稳定。必要桶元数据只在未接线 SQL 创建用例中与 Space、初始人类管理员、历史严格同事务新建，拒绝认领已有桶，不复用旧 `CreateBucket` 的忽略冲突语义；测试仅用隔离临时库和 local FS。
- 成员变更先裁决同一根 revision/CAS，再检查最后一名有效人类管理员，成员／revision／历史同事务；不靠事务外计数或进程锁。失败不得留下部分初始化或虚假成功历史。
- 旧 default、其他旧桶／对象／版本／分享、owner 与 StorageKey 零回填、零搬迁；不改已有对象写入、删除、billing/audit 包装链。身份值和角色标签不等于员工资格或应用授权，不自动授予 delete/share/ACL/管理权限。
- **不装配** main/router/FileService/Manager/UI/CLI/协议；不新增 API/OpenAPI、SDK、配置、依赖、provenance、上传会话、接管或移交。P1B 全入口安全边界、P2 产品闭环及其他策略仍不在本次授权内；本基础片不产生可供用户使用的 Space。
- 不改 `AGENTS.md`、`HARNESS.md`、工程门禁／阈值／默认安全及任何其他禁项；不操作 Git 索引／分支，不提交、推送、合入或部署，不访问生产／外部写入，不用 Docker，不延长原截止 `2026-10-17T09:24:09.871261+00:00`。

### 验收状态与后续门禁

- [ ] 阶段 A 文档增量经机械范围／同源守卫确认（本会话仅落盘与回读，未执行机械检查）。
- [ ] 阶段 B 先留新功能失败测试证据，再实现领域、四迁移、SQL 事务、故障／并发／重开回归；缺实现编译失败不称为生产缺陷。
- [ ] 运行新包／SQL 定向普通与 race；随后对同一源码运行 `GOMAXPROCS=4 GOFLAGS=-p=1 make check`、`GOMAXPROCS=4 GOFLAGS=-p=1 python3 cli.py accept`、`GOMAXPROCS=4 GOFLAGS=-p=1 make test-race`（原全范围、count=1、每包 300 秒，不缩减）。
- [ ] 机械阶段执行 `make web-check` → `make build` → `make web-smoke` 确认继承 embed 未退化（不扩大前端修改范围），以及 `git diff --check`、精确范围／同源校验和独立只读验收；失败阻断下游，不放宽预算。
- 所有新增实现、测试及门禁在阶段 A 结束时均**待执行**；不提升上文历史 PASS 为本片结果。真实 PostgreSQL/Qdrant、外部身份／存储／KMS、HTTP2／代理、生产、压力／RSS及登录后浏览器 E2E 不在本片运行验证范围。仅全部机械门禁及独立验收通过才能称基础片完成，仍不构成空间产品交付或继续 P1B/P2 的许可。

### 阶段 B 本轮实际状态（2026-10-17）

上文阶段 A 的“本阶段／后续／待执行”是当时历史；本轮不再请求相同范围批准，也未把旧全产品提案纳入授权。

- [x] 动码前 `preflight` exit 0：与阶段 A 守卫快照完全一致，仅两份文档差异；已机械枚举全部 `0048_*` 及拟新增 Go 路径，均未占用。
- [x] 保留 `red-01/red-02`（exit 1，待实现的新领域／SQL 能力），再新增 spec §6 的准确 21 个 Go 文件及唯一允许的四份 0048；Space／成员／历史三表、严格新桶同事务、完整 SubjectRef、tenant、个人数据库唯一、根 CAS、最后 active user admin 和回滚均已实际实现。
- [x] 最终 `targeted-final-02`／`targeted-race-final-02` 均 exit 0，各 39 顶层新测试；两个独立 Open／连接池竞争、故障回滚、关闭重开、0047→0048 零回填、local Blob 字节及空表手工 down 已在临时库验证。PG 仅静态 DDL／合成错误／rebind，未跑实库。
- [x] 测试后 `source-freeze` exit 0：实际差异只有 21 新 Go + 4 新 SQL + 2 批准文档；原受保护文件内容／类型／模式、旧 Sprint 前缀、HEAD／分支／索引未变。没有覆盖既有脏 Go／测试／旧迁移或继承 Web 资产。
- [ ] 完整 `make check`／`python3 cli.py accept`／整仓 `make test-race`／Web 三步／`git diff --check`／最终 runner 同源范围与独立验收：留返回后的机械阶段执行，不预填 PASS。
- 本轮无 main/router/FileService/Manager/对象链/API/UI/协议接线，无真实旧桶认领、生产或外部写入。员工资格、接管／移交、分享及完整成员授权仍未批准待办；关系表与角色标签不等于可使用 Space。
- 完整实际符号、红绿灯、命令、退出码和未验证边界见 `docs/requirements/personal-team-space-foundation-v1.spec.md` §9；私有证据在本次运行 `implementations/p1a-001/local-stage-b/`，不写 runner 报告文件。

### 新24小时窗口续验（2026-10-17 · opencode-go/deepseek-v4.1-flash、thinking=max）

上文阶段 A/B 及旧失败、旧截止（`2026-10-17T09:24:09.871261+00:00`）均保留为历史；本窗口不重做 21 个 Go／四份 0048，也不扩 API/UI/P1B/P2。本窗口未改任何 Go／测试／SQL／迁移，只做同源验证恢复并追加本节。

- 诊断：同一源码（`code_sha256` 前缀 `9d0af721d5343baa`）完整 repository 包 `-race -count=1 -timeout 300s`、无 `-run/-short`、`GOMAXPROCS=4 GOFLAGS=-p=1`，exit 0，包 247.63s；`TestProbeQueryPlans` 32.66s 且排在全部 P1A internal 测试之后（P1A 占先序 198.66s 中的 40.33s）。余量约 52s，仅说明本次同预算复测通过，不确诊旧失败根因。
- 受控本地完整包级 race `local`（`local-full-race/attempt-001/result.json`）：repository 177.43s + spaces 1.006s，exit 0，39 个顶层新测试全过、无 race／死锁报告，`source_unchanged=true`，与诊断同 `code_sha256`。两次 probe 耗时 32.66s vs 6.64s、包耗时 247.63s vs 177.43s，宿主 I/O 波动大于 P1A 固定占用。
- 夹具复核：10 个 P1A 测试文件的每次 `spaceTestDB` 均有真实用途（失败注入、隔离、重开、真实 0047→0048 迁移），未发现可安全收敛的冗余空 schema 准备，故不改夹具、不新增回归。
- 完整 `make check`／`python3 cli.py accept`／整仓 `make test-race`／Web 三步／`git diff --check`／独立验收仍由后续机械阶段执行，本节不预填 PASS。

### 通知测试夹具单文件例外修复（2026-10-17 · opencode-go/deepseek-v4.1-flash、thinking=max）

上文全部历史（含 PREV 的旧 full-race exit 2、两份文档旧追加、旧“本窗口未改 Go”结论）原样保留；本窗口只执行用户在上一条精确确认后授权的最小单文件修复，不重做 21 个 P1A Go／四份 0048，不扩 API/UI/P1B/P2。

- **例外与基线：** 唯一旧测试例外 `internal/events/notifier_test.go`，动码前与窗口 `baseline/notifier_test.go` 逐字节一致（sha256 `1c9c03861e2492856f5faa156cca947944067f06812292039bba79ac2c51127f`）；另两份获批文档仅末尾追加。生产代码、全部迁移、其他旧测试、连接／PRAGMA／Open／Migrate、公共接口、依赖与配置全部冻结。
- **旧真实红灯（原样保留）：** `make test-race` exit 2；`--- FAIL: TestNotifierDelivery (5.64s)`；`notifier_test.go:149: migrate: begin 0020_bucket_policy: context deadline exceeded`；events 包 149.789s；尚未开始投递。模型汇总百分比不作为通过证明。
- **因果限度：** 旧测试在 `repository.Open`／`Migrate`／`SetBucketNotifications` 之前创建 5 秒 context，慢准备会先行耗尽投递窗口；这证明的是夹具计时边界，不是生产 Notifier 投递缺陷、死锁或 DATA RACE，也不能用一次绿色重跑确诊环境根因。
- **精确修复（本轮合同）：** 真实 `t.TempDir` 磁盘 SQLite、真实完整 Migrate、通知规则写入先在 testing.T context＋总 deadline（可取消、会关闭）内完成并照旧 Fatal；准备成功后才创建原样 5 秒投递 context。`NewNotifier`／`Run`、规则读取、HTTP POST、原事件与接收／超时断言仍在 5 秒内。投递仍 5 秒、包仍 300 秒；不换内存库／盘／sync／PRAGMA、不减迁移、不改其他测量输入。
- **回归矩阵（编码前登记）：**
  1. `TestNotifierDelivery` 原真实路径（磁盘库、完整迁移、httptest、原事件）继续通过；
  2. 新增 `TestNotifierDeliverySlowSetup`：本文件 test-only 受控准备延迟 > 5 秒，断准备实际 > 5 秒且在准备后仍获得完整 5 秒投递窗口并收到原事件；
  3. 反例：临时将同一 5 秒计时器移回准备之前，同一回归必须真实 FAIL；finally 恢复精确字节后须 PASS，保存注入前后 sha256、命令、exit 与日志。
- 新增函数只允许 `notifierTest*`／`TestNotifier*` 前缀；原文件其他既有函数逐字节保持。完整 `make check`／`python3 cli.py accept`／整仓 `make test-race`／Web 三步／`git diff --check`／独立验收在本节登记时均**待执行**，不预填 PASS；实施结果随后追加。

#### 本次修复实际结果与阻断（2026-10-17 11:20–11:45 UTC）

- **动码与恢复证明：** `internal/events/notifier_test.go` 基线 `1c9c0386…` → 最终 `da46ce38…`（仅 TestNotifierDelivery 与 `notifierTest*`／`TestNotifier*` test-only 函数；AST 窄范围检查 exit 0，gofmt 干净，256 行，函数 ≤ 50 行）；两文档仅末尾追加。反例注入 `c47d6570…` 时 `TestNotifierDeliverySlowSetup` exit 1（`notifier_test.go:248: timeout waiting for notification delivery`），finally 恢复后精确等于 `da46ce38…`（`cmp` 逐字节一致）且同回归 exit 0；004 注入与 005 恢复日志均在 `local-verification/`。生产代码 `notifier.go`、原 21 个 P1A Go、四份 0048 与全部迁移哈希与窗口基线逐字节一致。
- **定向红绿灯（GOMAXPROCS=4 GOFLAGS=-p=1、umask 022）：** `go vet ./internal/events/` exit 0；`TestNotifier` 普通 exit 0、race exit 0（原投递与新回归均 PASS）；原 39 项 P1A 普通 exit 0（39 PASS）、race exit 0（39 PASS）。
- **受控完整 local race（attempt-001，唯一一次，exit 4 未通过）：** argv 为 `go test -race -count=1 -timeout 300s -json ./internal/repository/ ./internal/spaces/ ./internal/events/`，无 run/short；`code_sha256=410cb401…`、`source_unchanged=true`、`controller_timed_out=false`、wall 581.945s。`TestNotifierDelivery` 2.54s 与 `TestNotifierDeliverySlowSetup` 7.64s 在 events 包内**通过**，spaces 1.16s 通过。**范围外冻结失败：** repository 包 300.594s 超时（`panic: test timed out after 5m0s`，未完成 `TestListExpiredNonCurrentVersionsPaginatesPastFreshCandidates`）；events 包 272.521s 失败于既有 `TestOutboxRelay_DeliversDeletedFactToL2` 两个子测试（`lease-expiry…` 8s、`receiver contract…` 43.31s，`event_outbox_relay_test.go:638`）。两文件哈希与窗口基线逐字节一致，且 PREV 同码曾通过；5 次负载探针 4 红 1 绿（绿时 IO full avg10=8.77），属主机 I/O 敏感的既有 flake／超时，不在本切片允许修复范围内。
- **阻断与宏门禁状态：** 控制器拒绝同 `code_sha256` 再次 local 尝试；`local-race.py require-local` 实测 exit 4（`same-code complete repository/spaces/events race is required`），因此返回后 runner 的 `run-gates.sh` 将在第一步阻断，`make check`／`accept`／整仓 `make test-race`／Web 三步／`git diff --check`／独立验收均**未由本窗口执行**，须由独立机械阶段实测并保留结果。未修改 local-race.py、冻结测试、包预算或任何控制器产物；旧 full-race 失败与 PREV 报告原文保留。

### SPACE-P1A-TESTBOUNDARY-5：五个旧测试的精确授权合同（2026-10-18）

用户对逐项列明五文件、原预算／租约／输入／断言不变的确认问题回复“继续”，本轮已获实施授权；旧 Proposed 与上述历史原样保留，不据此重复审批。原截止仍为 `2026-10-18T10:55:52.663808+00:00`，不续期。固定第一串行写者 `openai-codex/gpt-6.1-sol`、thinking=max；只改以下四个 repository 测试和两份文档末尾，随后冻结四文件，events 留给第二串行写者。

- `internal/repository/audit_governance_pending_idx_test.go`：Open 成功后、完整 Migrate 前注册 Close；先注册关闭观察、后注册 Close，依 t.Cleanup 的 LIFO 在真实关闭后以数据库 Ping／连接状态观察，不猜 goroutine 数量。新关闭回归附着既有两个有业务用途的数据库生命周期，不增加第三个空用途全迁移夹具；故障注入临时去掉 Close 必须实际红，finally 字节级恢复后同例实际绿。
- `internal/repository/lifecycle_test.go`：将既有 Close 注册前移至 Open 成功后、Migrate 前，保持原 Fatal 语义；只追加 Open／完整 Migrate／Close 的真实阶段耗时。
- `internal/repository/event_outbox_test.go`：原本已在 Migrate 前注册 Close，并无同样遗漏；只追加 Open／完整 Migrate／种数／业务／查询及 rows 消费／收尾 Close 计时，不改事务、审计、事实、payload、回滚、owner/token、终态或 fencing 断言。
- `internal/repository/lifecycle_pagination_test.go`：仅追加原三个用例准备、策略／种数、查询与断言的阶段耗时；fresh 先于 old、limit=1、72h 回溯、GLACIER 标记、精确 old Key／ID、真实对象与删除标记路径全部保持。
- `internal/events/event_outbox_relay_test.go`：本第一写者不修改；第二写者范围仅原三个 L2 子测试的 500 复位、仅请求 #2 压制 echo、原固定批次的被动计时／精确 fact 状态及完成记录观测，并补 always-500／never-echo／恒 echo 反例。原 deliverBatch／observer Claim 次数、50ms 租约、100ms 首 POST 超窗、5s HTTP／投递、1300／2600ms 等待与 MaxAttempts 不变；先直读状态，再保留原 Claim，空 Claim 不等于 delivered。禁止循环重投、额外批次、直接 Complete／Retry 或手改状态求绿。

**全部冻结项：** `pendingProbeNow`、整个 `pendingIdxSeed` 字面量、20 bindings／55,300 行及 ties／draining 分布、ANALYZE、索引／不全扫、原全部测试与断言均不改。库仍是独立磁盘 `t.TempDir()`、真实 Open 和全部 Migrate；不调 PRAGMA／sync／输入／预算，不缓存 schema，不新增项目文件／依赖／配置，不碰 notifier、生产、21 个 P1A Go、任何迁移、公共接口、门禁、Git 分支／索引、提交／推送／部署。新增 helper 小而领域相关；若新增测试，统一 `TestFixtureBoundary*`。所有耗时均在实际阶段结束时计算（defer 用闭包，不能提前计算 time.Since）。

**编码前验收登记（均待实测）：**

- [ ] 保存真正清理后观察的 Close 故障注入红灯、finally 精确源码恢复及绿灯；保留 diff／SHA256／command／exit／log，证据仅写本 RUN 的 `local-repository/`，不修改控制器或旧证据。
- [ ] 第一写者普通与 race 覆盖四文件受影响的全部原例及新回归；所有 Go 命令固定 `GOMAXPROCS=4 GOFLAGS=-p=1`，测试子进程 umask 022、count=1、每包 timeout=300s，不循环刷绿。
- [ ] 返回后控制器另做静态保留守卫、repository vet、索引／关闭重点定向 race 与 source checkpoint；这是补充，不代表四文件／整包通过。第二写者后仍需完整 repository／spaces／events local race，以及同源 `make check` → `python3 cli.py accept` → 原全范围 `make test-race` → `make web-check` → `make build` → `make web-smoke` → `git diff --check`、范围同源封存与独立验收。

确定的 Close 缺陷与累计 300s 根因分开：旧记录是前 17 顶层累计约 297.15s、末例仅约 3s 且停在 Migrate；修复关闭或定向绿色均不证明预算根因消除。不预填后续门禁 PASS，不声称 P1A 已验收、Space 产品已交付或 P1B／P2 获批；真实 PG／Qdrant、外部身份／存储／KMS、生产、压力／RSS与登录后业务 E2E 等仍未验证，费用未知。

#### 第一串行写者实际结果（2026-10-18 03:12–03:21 UTC）

- 两文档合同先追加、再动 Go，`local-repository/documents-before-go.json` 记录旧前缀完整且四 Go 当时未变。最终只改上述四个 repository 测试及两文档；events／notifier／生产／迁移未动。新增关闭回归是原两个 pending-index 生命周期上的清理后检查，没有新增顶层测试或第三个全迁移夹具。
- **真实红绿灯：** `05a-close-removed` exit **1**，两原例均在清理后的观察得到 `ping=<nil> open_connections=1` 而 FAIL；不是编译失败。`finally` 恢复精确源码，SHA256 `a9bde17b28c543d74b0206cb0d2f7b29fa5e34e540f0cfa522b093d61fa288f3` 与注入前逐字节相同；注入 SHA 为 `d5a525a7e8943b1d8f1b5db9a92ef06a6ce3136ae7c5e0df9baf33d32e985f06`。同一命令 `05b-close-restored` exit **0**，两例均在 Close 日志之后观察到 `ping=sql: database is closed open_connections=0`。红灯观察失败后才兜底释放库，不会掩盖遗漏。
- **定向实测：** `06-affected-normal` exit 0、5.535s；`07-affected-race` exit 0、28.810s，均 19 个原顶层用例全 PASS（四文件 18 个＋共享 openTestSQLite 的既有 malformed-JSON 用例），包含两例上的新关闭断言，无 DATA RACE。实际为 `go test [-race] -v -count=1 -timeout 300s ./internal/repository/ -run <affected-tests.json 的完整选择>`，`GOMAXPROCS=4 GOFLAGS=-p=1`、子进程 umask 022；这只是前置定向，不是整包运行。`08-vet` exit 0；`03-test-contracts`／`04-scope-after-go`／`09-local-preservation-and-phases` 均 exit 0，范围差异恰六路径；后者额外核对冻结种子前缀、outbox 原测试及 payload 构造、lifecycle 原业务例字节不变，分页差异仅计时，四 Go 与两次运行哈希一致。
- **实际阶段观测（普通／race）：** 索引夹具完整 Migrate 0.166／0.581s，原种数 0.321／9.094s，ANALYZE 0.032／1.990s，三次 plan 查询／rows／断言合计 0.250／2.213ms，Close 7.44／10.43ms。Outbox 原 20 个夹具完整 Migrate 合计 3.294／11.567s、业务合计 0.201／0.426s、Close 合计 0.117／0.154s。三个分页例准备各 0.173–0.182／0.588–0.594s，种数各 14.19–20.20／19.86–29.31ms，查询／rows 各 0.171–0.432／4.540–4.564ms；断言与 Close 另有日志。子阶段与业务／准备有包含关系，不相加冒充无重叠总耗时；不是旧失败时的 I/O 复现或 300s 根因证明。

全部本地 `.command/.exit/.log`、注入 diff／哈希和 `phase-summary.json` 位于：
`/home/u1/.abr/projects/aero-vault-5c281c8a1991a53d/runs/p1a-dispatch40-sol-flash-20261017T155929Z/implementations/five-tests-20261018T025539Z/local-repository/`。

**仍待返回后独立执行：** 控制器静态守卫／vet／重点 race／source checkpoint、第二写者 events、完整 local 与全部宏门禁及独立验收；没有生成 repository-source／accepted 或预填后续 PASS。关闭修复只证明清理缺陷及回归有辨别力，未证明累计 300s 根因消除；未提交／推送／部署，原截止不延长。

### SPACE-P1A-TESTBOUNDARY-5 第二串行写者实际结果（2026-10-18 · opencode-go/deepseek-v4.1-flash、thinking=max）

上文第一写者结果及全部历史前缀原样保留；本段只追加第二写者的 events 实测，不改四个已封存 repository 测试、notifier、生产、全部迁移、公共接口、依赖、配置或门禁。唯一 Go 改动为 `internal/events/event_outbox_relay_test.go`（test-only），两份文档仅末尾追加。原直接 `relay.deliverBatch` 调用与 observer Claim 次数保持：500=2/2、lease-expiry=2/1、receiver-contract=3/2；50ms 租约、100ms 首发 delay、5s HTTP/等待、1300/2600ms 原 sleep、原 MaxAttempts、payload/factID/退避/fencing 断言均未改。

- **500 子测试：** 仅请求 #1 返回 500，#2 恢复 2xx+echo。首轮同一 fact 精确状态为 `pending`、`attempts=1`、`event_outbox_delivered=0`；1300ms 后重试为 `delivered`、`attempts=2`、完成记录 1。空 Claim 仍是原探针，但不再作为交付证明。
- **lease-expiry：** 首轮 POST 跨过 50ms 租约后为 `inflight`、`attempts=1`、完成记录 0；第二次固定批次 re-claim 后为 `delivered`、`attempts=2`、完成记录 1。本次实测未因 50ms 持久化耗尽而 blocked。
- **receiver-contract：** 仅请求 #2 压制 echo，测试在 #3 前显式恢复的 echo 不再被 wrapper 覆盖；中间为 `pending`、`attempts=2`、完成记录 0，恢复后为 `delivered`、`attempts=3`、完成记录 1。
- **新增正反例：** `TestFixtureBoundaryOutboxRelayL2DeliveryProof` 中 always-500、never-echo 均停在 `pending` 且完成记录 0；恒 echo 为 `delivered` 且 `event_outbox_delivered=1`。新增只读 helper 用明确临时 DSN + 既有 `openRelayTestRepoAt` 直读 `event_outbox` 与 `event_outbox_delivered`，不反射公共接口、不改生产、不驱动额外批次。
- **故障注入（均只改本获批文件，finally 精确恢复）：** 旧 receiver wrapper（`count>=1` 再次压制 #3 echo）exit 1，状态 `failed attempts=3` 且未 delivered；旧 500 不复位 exit 1，状态 `pending attempts=2` 且未 delivered；把 pending/空 Claim 误当 delivered 的注入 exit 1。恢复后最终 SHA256 `c00600d47fd12a4cd4e974f962f5cb3a1a323b9ccad4383a15021b47a072c197`，三次 `cmp` 均 exit 0。
- **定向：** 原 L2 例普通 exit 0（7.03s）；原 L2 例 + 新回归 race exit 0（13.16s，无 DATA RACE）；events 整包普通 exit 0（16.91s）。`test-contracts.go` exit 0；`scope.py verify` exit 0（7 路径）；gofmt 与 `git diff --check` exit 0。
- **完整 local race：** `python3 .../local-race.py local` attempt-001（唯一一次）exit 0，argv 为 `go test -race -count=1 -timeout 300s -json ./internal/repository/ ./internal/spaces/ ./internal/events/`，无 run/short；repository 137.66s + spaces 1.007s + events 26.886s，wall 167.27s，`tests_passed=true`、`source_unchanged=true`、无 failed/unfinished，`code_sha256=6b3befb5792faab773caba274dbed85dfbf9769e6e7d252e25fbf763f4e903ca`。这是完整 repository/spaces/events race 证据，不是宏门禁或独立验收。
- **证据：** `implementations/five-tests-20261018T025539Z/local-events/` 下的 `.command/.exit/.log`、注入 diff/SHA/cmp；完整 local 在 `local-full-race/attempt-001/`。未覆盖 `make check`、`python3 cli.py accept`、完整 `make test-race`、`make web-check` → `make build` → `make web-smoke`、最终同源封存与独立验收；这些均待控制器返回后执行，本段不预填 PASS。
- 本次 50ms 夹具通过不证明生产 30s 租约无缺陷，也不证明旧 repository 累计约 297s／300s 根因已消除；外层状态/计时仍不能拆出每次 fsync／Commit。未提交、推送、部署，原截止不延长。

### SPACE-P1A-LABEL-001：观测标签命名续验（2026-10-18）

- 五测试实现后的完整三包 local race 与 make check 已真实 exit 0；随后 cli.py accept 在 I6 exit 1，原失败保留，后续门禁未执行，不把模型任务完成率当工程通过。
- 原因是既有 I6 全文件子串扫描把三处计时标签 `"assertions"` 误判为断言库导入；实际 imports 仍只有 context/testing/time。仅将 lifecycle_pagination_test.go 三标签同义改为 `"result-checks"`，其余 Go 字节、断言、测量对象、输入、依赖和检查器全部不改。
- Codex 两次网络调用失败且未写源码后，调度 Agent 在 runner 正常独占锁内完成此确定性替换；不换模型、不重做五测试。两文档只追加，原历史与备份保留，原截止 2026-10-18T10:55:52.663808+00:00 不延长。
- 已重现未改 invariants 的预期 exit 1；修改后同命令、原三分页普通/race、新源码完整 local、原七宏门禁及两指定模型独立只读复核均待执行，不预填 PASS。真实外部/生产验证与费用仍未知，不授权 API/UI/P1B/P2 或提交部署。

---

## SPACE-P1B-A-001：已批准六路径绑定探测准备片（2026-10-19）

本段只在末尾追加，上文历史前缀全部保留。用户已对准确六路径、最多四小时、保留完整门禁回复继续；这是本片许可，不重复申请，不以旧 Proposed 否认。P1A 与 P1B 设计已完成，不重做 40 方向、旧实现或旧五测试修复，也不以旧成功抵扣本片当前门禁。

### 本阶段与准确六文件

本阶段仅需求 spec＋本段，四个 Go 保持不存在。返回后须由控制器通过 docs checkpoint，下一阶段才允许新增 Go；本 Agent 不执行检查点、不写私有控制器。唯一合同见 `docs/requirements/personal-team-space-binding-probe-v1.spec.md`。

1. NEW `internal/spaces/binding.go`（后续领域值／窄只读端口）
2. NEW `internal/spaces/binding_test.go`（后续纯值正反例）
3. NEW `internal/repository/sql_spaces_binding.go`（后续一次 SELECT）
4. NEW `internal/repository/sql_spaces_binding_test.go`（后续磁盘 SQLite／错误／兼容）
5. NEW `docs/requirements/personal-team-space-binding-probe-v1.spec.md`（本阶段合同）
6. `docs/agent/CURRENT_SPRINT.md`（仅末尾追加，旧前缀不变）

无第七项目文件；所有旧 Go／测试、0048 及全部迁移、旧 spec、Repository/Storage/九方法 spaces.Store、依赖、配置、安全默认、SDK/AI/UI/协议/装配/门禁继续冻结。无 main/router/FileService/Manager/worker 接线，无授权、身份／员工政策、API、迁移或 P2；不创建生产绑定／桶／Blob，不认领旧桶、不回填，不授角色／ACL／删除权。

### 查询与错误合同（编码前登记）

- 固定新增 `BindingState`、`BindingBound/BindingUnbound`、`BindingResult`、`BindingReader.ProbeSpaceBinding`、`ValidateBindingInput/ValidateBindingResult`；SQL 具体类型独立实现，不扩旧接口。准确签名／字段／NULL 校验见 spec §4–6，后续实现遵守。
- 三态只描述绑定事实：合法 bound/unbound＋nil；fault 为完整零值＋non-nil error，零值／未知 state 不能当 unbound。结果含精确 tenant/bucket、tenant known/raw status、bound 真实非零 canonical UUID 与正 revision，不含 Allowed／成员角色。
- 严格复用现有校验并拒 bucket=`*`；无空键／坏 UTF-8／控制字符／首尾空白，无 default/trim/casefold／通配。一次 SELECT 独立观察 tenant 与精确绑定，不按 spc-前缀猜，不加缓存／锁／事务框架，生产实现只读。
- unknown tenant 也必须实际确认无绑定；unknown＋binding、partial NULL、坏字段均 fault。disabled／其他非 active 原样返回 bound/unbound 与 raw status，不在 probe 强行允许／拒绝；不授 disabled 访问权。原 GetSpaceByBucket 先查 active tenant 的 ErrTenantUnavailable 语义不变。
- DB／Scan／context／收尾／异常 sql.ErrNoRows 都不能伪 absence，保留 Is/As cause；异常 no-row 显式 ErrPersistence，不借旧分类器转 ErrNotFound。I1 每次出现独立编号／实参，SQLite 真执行＋PG 静态不等实库。

### 待执行验证与边界

- [ ] 控制器 docs checkpoint：准确两文档、完整旧前缀、四 Go 不存在；本阶段未执行机械 scope/hash 守卫。
- [ ] 测试先红后实现；严格输入／值、active/unknown/disabled、跨 tenant 同名桶／同 UUID、只读完整事实快照、错误 cause 与原 getter 兼容；真实 t.TempDir 磁盘 SQLite＋完整 Migrate，FK 不关闭。
- [ ] 新 Go 真实故障注入必须断言红而非编译错；保存 before/injected/restored SHA、diff、command/exit/log，finally 精确恢复、同命令绿；不修改旧测试或控制器。
- [ ] 新功能普通／race，独立只读 DeepSeek/max 复核，再当前源完整 repository/spaces/events local race；定向、模型报告、P1A／设计旧成功均不替代本片证据。
- [ ] 同源原七命令：make check → python3 cli.py accept → 原完整 make test-race → make web-check → make build → make web-smoke → git diff --check；范围／同源／旧文档与迁移 hash 守卫及新 Codex/max 独立验收，失败停下游。

所有 Go 子进程固定 GOMAXPROCS=4 GOFLAGS=-p=1、umask 022，本片测试 count=1／每包 300 秒；保留原 make 子目标参数和完整 cmd/server＋internal race，不缩 run/short、不改 PRAGMA/sync／连接／规模／TMPDIR，不用内存库／盘刷绿。每个新 Go ≤500 行、函数 ≤50／复杂度 ≤10；本 spec ≤400 行、本段追加 ≤80 行，不扩豁免。

固定窗口 `2026-10-19T00:50:22Z → 2026-10-19T04:50:22Z`，准备计入，重试／恢复／launch 不续期、不新开 24 小时。已登记备份不重做；失败／拒绝／超时保留现场、不自动回滚、不盲重放。不读凭据，不碰全局 Pi/provider/认证/账户池，不做 Git 索引／分支、提交推送部署、生产或外部写入。

**本阶段未编码、未测试、未故障注入、未运行任何工程门禁；上述全部待执行，不预填通过。** 真实 PG/Qdrant、外部身份／存储／KMS、HTTP2／代理、生产、压力／RSS、登录后业务 E2E 未验，费用 unknown。最终也仅未装配准备能力，不是 Space 权限完成、全 P1B 或 P2 产品交付。

### SPACE-P1B-A-001 第二串行实现写者实测（2026-10-19）

上文文档阶段历史原样保留；完整回读 documents-source.json／spec，确认 runner 已执行 docs checkpoint exit 0 后才新增四 Go。固定合同未改，两文档只追加本次结果。新文件依次 81／100／110／431 行，具体符号及完整证据索引见 binding-probe spec §10。

- 未装配 BindingReader＋成功值／error 三态；一次 SELECT 完整观察 tenant 与精确 binding，raw status 不作授权，异常 NoRows／NULL／Scan／DB／context 均不伪 absence。原九方法 Store、严格 getter 与其他既有 Go／测试／全部迁移、装配／依赖／配置／门禁未改。
- `02-new-feature-red` exit 1 为缺实现编译红；`04-targeted-normal` exit 1 为新夹具 UpdatedAt 期望过旧，仅在新夹具重读完整命令后根修正，原失败保留。最终 `07-final-normal`／`08-final-race` 均 exit 0，9 个新顶层＋4 个原 getter／tenant／snapshot 例全 PASS；两包 vet 与新文件结构／只读 contract 均 exit 0。
- 只读矩阵含 active／旧未登记 tenant＋旧桶／disabled／其他 raw 状态、同 UUID／同名桶隔离；六表完整逻辑行、版本 owner／StorageKey 与三个 local Blob 字节前后相同。真实磁盘 SQLite＋完整 Migrate，未改 FK／PRAGMA／sync／连接／输入规模／TMPDIR。
- 故障注入仅暂改新 SQL Go，把公共 DB fault 返回 unbound,nil；相同 closed_database 回归 before=0、injected=1（真实断言 FAIL）、finally restored=0。before／restored SHA=`8ac2ffba038eab387f0bc1d945e2bd73f8b2ea295804c3ea0627c3951caee744`，injected SHA=`c7ab8f2bf748d56f6c890a4d383649e0e029bbed763fc050937b5799d88e43e3`，diff／command／exit／log 与精确恢复证明保留。
- 唯一一次本 RUN `local-race.py local` exit 0；完整 repository／spaces／events `-race -count=1 -timeout 300s -json`、无 run／short：145.909／1.007／26.970s，248 顶层 PASS，无 failed／unfinished、无源码漂移；code SHA=`b792dc80e38e1a2969639cb94fe44a7121c56da129d9f08012e7705330352250`。所有 Go 子进程固定 GOMAXPROCS=4 GOFLAGS=-p=1、umask 022。
- `scope.py verify` exit 0，准确六路径、旧前缀保留。证据在本 RUN `local-implementation/` 与 `local-full-race/attempt-001/`；这不是宏门禁或 accepted，不用 P1A 旧成功抵扣。
- 返回后仍待新 DeepSeek/max 只读复核、控制器同源复核／原七宏门禁及新 Codex/max 独立验收。真实 PG 未运行（只有静态／rebind／synthetic cause），真实驱动 Close 故障未复现（仅 scanner seam）；外部／生产／业务 E2E 未验。仍只是未装配准备能力，不是 Space 权限或全 P1B 交付，无提交推送部署；截止仍为 2026-10-19T04:50:22Z。

---

## SPACE-P1B Wave-1：scoped chunk cleanup / AI sinks / jobs 合同（2026-10-21 · 文档阶段）

本节仅在末尾追加；上述 Sprint、旧失败／成功及未验边界全部作为历史保留，不抵扣本片证据，不重做 P1A／binding-probe，也不扩大为完整 B 或 P2 许可。

### 本阶段与后续精确范围

- 本阶段只新增 `docs/requirements/personal-team-space-runtime-deny-bound-v1.spec.md` 并追加本文，Go／测试／SQL 均不修改，不运行 Go 测试。完整 B 是该 spec §2 的后续目标，**不是本片实现范围**。
- 本 RUN 为 `p1b-deny-bound-impl-20261021T122830Z`；精确选择见其 `scheduler/plan-revised.md` 的 `WAVE1_A` 18 条＋`WAVE1_B` 17 条，以及新 spec §3 的逐路径表。FOUNDATION 六条为 A 子集，不另增路径；其余 147 候选全部排除。本 docs writer 只有 `work/allow-docs.json` 的两文档权限。
- 先通过 runner docs checkpoint，再进入后续 Go 实施；A FOUNDATION 冻结复制后 B 才开始，B API/source checkpoint 后 A 才做 `cmd/server/ai.go` 最小接缝。不改 `main.go`，不宣称全局启动 fatal/preflight 已完成。
- 追加前历史前缀为 36,493 bytes，SHA256 `aa826fe4031ec033c84f6e9918884ee0b9768e2af60e260a607cfd422cd33258`；checkpoint 必须保留此前缀逐字节不变。此记录仅为文件检查基线，不是工程验收。

### 后续实现固定合同（当前全部待实施）

- `access.ChunkRef` 恰为 TenantID/Bucket/Key string、ObjectID int64；`ValidateChunkRef`、`ScopedChunkCleaner.DeleteScopedObjectChunks` 与 AI `ScopedChunkSink` 的准确 API 见 spec §4。无 VersionID/generation、无授权 grant、不反解析 StorageKey/@v。
- service/reconcile 各实际对象／版本行只走 scoped cleaner；true nil 仍为 AI-off 清除配置，配置 legacy-only/typed-nil 为 fault、零 ID-only fallback。同步失败仍原 warn-and-continue；保护、Blob→DB、配额、用量、审计／Outbox／事件和既有 delete-provider 语义不变。
- Indexer 只用权威对象／完整一致 chunks／精确持久事件／已持久 v2 来源；配置 sink fault 先返回，生产只走 scoped。canonical reread 异常空/mixed 不当 clear，无 sink 正常索引零 reread；ReindexStale 只数 indexed，不吞 fault。
- Qdrant 删除四字段 AND：tenant_id/bucket/object_id/object_key；全部输入先校验再 Delete→PUT。旧缺 scope points 保留，不称已清理。BM25 同锁先验后改，warmup 完整 staging 后替换 tenant；本片不装 Coverage/P0/P1。
- `delete_chunks` v2 持久 schema_version/object_id/tenant_id/bucket/key/event_id 与版本化无歧义 scope+event dedupe，源对象/chunks/Event 消失后仍可精确重试；v1 无证据 unresolved，经原有限 retry→failed，不伪成功。严格 Event JSON reader 和 AI 私有精确复读为必要前置；不改 queue schema／预算／fencing 或外部事实合同。
- **不安装 Space BindingReader/CoverageReader/ResourceBoundary gate；not a complete B / not production / no Space runtime deny-bound。** REST/Manager/分享、Search/Chat/Agent、通知/transport/SSE/thumbnail、aggregation/replay、其他 workers/timers 与完整 root 接线均 deferred，不能用 scoped 身份检查冒充交付。

### 待执行门槛与未验证边界

- [ ] runner docs checkpoint：准确两文档、完整历史前缀、其他项目文件不变、新 Go 仍不存在；未通过不得动 Go。
- [ ] 依 spec §11–12 添加／保留正反例及真实故障注入，gofmt 后普通／race、integration 类型检查、原 cmd/server 包；保留磁盘 SQLite＋完整 Migrate＋local FS、旧断言与原预算。
- [ ] 合并同源的 make check → python3 cli.py accept → 原完整 make test-race，以及保留的 Web 三步、diff/scope/hash 守卫与独立只读验收，由 controller 后续实测；本 writer 不执行或预填 PASS。
- **本阶段未实现、未测试；没有任何当前工程门禁通过声明。** 真实 PG/Qdrant、外部身份／存储／KMS、代理/HTTP2、生产、压力/RSS、登录后业务 E2E 均未验证，费用 unknown；无部署、提交或生产暴露许可。


## PRODUCT-USABILITY-24H — bounded delivery (2026-10-28)

- Continue inherited 72-path Wave7 source without treating old make-check/accept as new acceptance.
- Approved: two isolated Codex/max writers, requirements-first exact slices in `docs/requirements/product-usability-v1.spec.md`; controller-only local commit/fast-forward merge into main AFTER complete gates and read-only review.
- Window 2026-10-28T08:54:43Z → 2026-10-29T08:54:43Z, including preparation; no automatic extension, push or deployment.
- Preserve original gates/budgets/oracles/interfaces/migrations/configuration/dependencies and all earlier history. Controlled frontend bundles are generated and verified, not hand-edited.
- No Space grants/KB/platform expansion. Missing authority faults; UI hints never replace backend authorization.
- Current implementation/results are pending and tracked in the private run ledger, not prefilled PASS here.

## PRODUCT-USABILITY-R03 continuation (2026-10-30)

- User explicitly continued the unfinished third slice after the original 24h window ended. New bounded window 01:23:26Z → 09:23:26Z, preparation counts; no old-window extension or new feature queue.
- Main rounds01/02 are already accepted/merged at `aa60f76`; retained round03 is not accepted. Preserve all old failures and source, using independent Codex/max worktrees and controller-only guarded local integration.
- One repository diagnostic passed unchanged at 275.171s and one focused profile ran. Old cumulative300s cause remains unconfirmed; no source remediation is justified. Repository fixtures/code, budgets and all previous frozen contracts remain unchanged.
- Exact additional correction within original round03: bounded owned-process cleanup in the server/CDP/main E2E scripts and appended tests in their two existing test files. Preserve business flow and old test files as byte prefixes. Prove descendant/pipe/TERM-resistance failures and safe cleanup with an independent owned sentinel; truthful failed evidence, no unconditional stopped claim.
- Full original gates, current-built browser business E2E, new independent review, real precommit and exact-tree ff-only main merge remain pending. No source/gate bypass, credentials, remote fetch/push or deployment. Active main lock is respected; source drift blocks integration.

## R03 thumbnail fixture cleanup exception (2026-10-30)

- User explicitly approved one additional single-Go-file repair; earlier2/2 corrections,16-call cap and09:23:26Z deadline remain unchanged. Scope: `internal/api/rest/thumbnail_test.go` three direct-router MidDecode cancel/post-read cancel/post-read deadline tests, plus these existing two documents append only.
- Register Close after Open and before Migrate; cancel/unblock/join workers before database closure; observe Close errors and actual closed-state Ping with an uncanceled context. Add only necessary small `thumbnailTestFixture*` helpers and closure assertions on the original three lifecycles, no extra full-migration fixture.
- Preserve all old assertions,64×64 input construction, independent physical SQLite/full Open/Migrate,handshakes and5s/100ms/300s budgets. Real Close-suppression assertion red, finally exact restoration and green are required; all other code/fixtures/inputs/schema/PRAGMA/sync/TMPDIR remain frozen.
- Historical300s causality remains unconfirmed; inherited schema seed code is not a new remedy and is not changed. Cleanup may add checkpoint time. Full fresh original gates, current-built business browser, independent review and real precommit precede any local ff-only merge; nothing implemented/accepted is claimed at this document checkpoint.

### Thumbnail cleanup writer actual results — 2026-10-30 06:43 UTC

- Only the three approved direct-router tests now register repository ownership immediately after Open/before Migrate and worker cleanup before launch. Two small `thumbnailTestFixture*` functions execute cancel/unblock/idempotent release/join → actual Close → independent-context closed-sentinel Ping; Close/join failures are not hidden, and a failed observation is recorded before fallback Close. `database/sql` is the only added import, required for an identity-based unexported sentinel from an unconnected, already-closed reference handle; no additional physical/migrated fixture.
- Initial red doubles as the real Close-only fault injection: `05-close-suppressed-red` exit 1, all three fail the missing-Close assertion with Ping=<nil>. Exact inverse restoration is byte-identical: before/restored SHA256 `aea27a0c6c536f4765415697ed0ccba3b5ab4e46ea1d244a793308970de759de`, injected `a8161b35160fe9a2d306e1dc78ebfed7b60fa5b4d90a967c7bfd8109f779e90d`. No compile/timeout/skip red or repeated injection is substituted.
- Restored original-three ordinary (`06-close-restored-normal`) and race (`07-close-restored-race`) both exit 0, package 0.790s/3.276s; `08-rest-vet` and allowed-file `01-gofmt` exit 0. Tests retain count=1/timeout=300s, GOMAXPROCS=4 GOFLAGS=-p=1 GOPROXY=off GOSUMDB=off and subprocess umask 022. `03-ast-guard` exit 0 proves every original test statement/comment/input/handshake/oracle and all other declarations byte-identical after removing only the approved insertions; physical fresh full migrations and all old 5s/100ms timers remain.
- Evidence root: `/home/u1/.abr/projects/aero-vault-5c281c8a1991a53d/runs/product-round03-resume-codex2-20261030T012326Z/cleanup-fix-001/writer/evidence/`; exact commands/logs/exits, `05-close-suppression.diff` and `06-fault-injection-restoration.json` retain the actual red and restoration. Full implementation details/limits are appended in the product-usability spec; both seeded document prefixes remain unchanged.
- Historical cumulative timeout causality is still unconfirmed; closure may add checkpoint time. This writer ran no full-package/macros, browser/business E2E, precommit or merge and claims no product acceptance. Initialization-Fatal, unsuccessful-join and driver-Close-error branches were not separately fault-injected. Controller gates and independent readonly review remain pending; no frontend/script/production/other fixture changes or external verification.


## DELIVERY24 b01-b — 2026-11-04

- Approved bounded slice: Preserve manually entered share-target identity. Exact scope and gates: `docs/requirements/product-delivery24-v1.spec.md`.
- Requirements only; actual implementation/gates/review/local integration pending. Old histories preserved; no push/deploy.

## Web 文件工作台产品化首批 — 2026-11-05

- 用户提出完善 Web 为产品；本轮以现有 API 下的日常文件工作台为首批，需求见 `docs/requirements/web-product-workbench-v1.spec.md`。
- 范围为概览工作入口与准确用量、响应式文件列表、上传目标与确认进度、工作台范围和操作反馈；保留 Iris UI、完整 Key、身份隔离和所有既有业务语义。
- 不修改后端、SDK、数据库、权限、依赖或配置；旧窗口和结果保持历史，不作为本轮验收；无提交、推送或部署。
- 组件实现、前端与 Go 门禁、桌面/窄屏检查、当前构建的本地真实业务浏览器均待本轮实际执行后记录。

### 本轮实际交付结果

- 完成概览快捷入口与准确配额、文件范围与刷新、友好文件类型与精确属性、桌面/手机同 DOM 文件列表、上传目标/大小/确认进度、窄屏侧栏及键盘跳转；旧业务测试与权限/队列/Key 语义保留。
- 当前源 `make web-check` 通过（85 文件、631 测试＋类型/构建），当前二进制 `make build`/`make web-smoke`、39 项业务驱动单测、真实本地业务浏览器与 1440×1050/390×844 视觉检查通过。固定产物后完整 `make check`、`python3 cli.py accept`、`git diff --check` 均通过。
- 初次完整 Go 检查因同期前端重建替换旧哈希资源而 exit 2，原记录保留；固定产物后完整重跑通过。视觉夹具与等待条件修正、实际日志和未验边界见本轮 spec；无 Go/SDK/迁移/依赖/配置变更，无提交推送部署。

## Web 上传任务与分享接收页 — 2026-11-05

- 用户在下一批建议后授权“继续实现”；本轮落实逐文件上传结果/单项重试与分享接收页，合同见 `docs/requirements/web-transfer-share-v1.spec.md`。
- 复用既有接口，HEAD 检查不计次，只有显式读取发送 GET；密码仅请求头，分享页面不发送普通身份凭据。上传不自动重试、不宣称取消回滚或严格防覆盖。
- 保留全部已有工作和旧测试，不扩展后端、数据库、SDK、依赖或权限；无提交推送部署。实现与本轮门禁状态待实际验收后追加。

### 本轮实际交付结果

- 交付逐文件上传状态、原 Key 单项发送/重试、实际任务摘要、已确认记录与本地任务移除；交付匿名分享接收页及创建后的接收链接，HEAD 检查不计次，显式 GET 预览/下载，密码仅请求头。
- 当前源 `make web-check` 通过（92 文件、736 测试＋类型/构建）；当前二进制 `make build`/`make web-smoke`、39 项业务驱动测试、原真实业务回归和新接收/逐项上传浏览器场景通过。中文/emoji/é 密码、次数、撤销、下载字节和桌面/手机布局已本地验证。
- 固定资源后完整 `make check`、`python3 cli.py accept`、`git diff --check`、文件行数检查通过；旧测试/Go/SDK/迁移/依赖未改。测试环境与临时浏览器脚本的早期失败保留，准确修正及边界见本片 spec；证据 `/tmp/aero-vault-web-transfer-u9jT9x/`。无提交、推送或部署。

## Web 查找操作与文件属性编辑 — 2026-11-05

- 用户继续授权 Web 产品化，本片实现前缀查找直达下载/分享、标签/元数据可视化编辑和离开提醒；合同见 `docs/requirements/web-find-edit-v1.spec.md`。
- 保留现有整组替换/权限/Key 语义，无 CAS 承诺；未知写结果先只读核对，不自动重放。查找仍为 default 桶字面前缀和手动分页。
- 不改后端、数据库、SDK、依赖或旧断言，不提交推送部署；本轮实际结果见下。

### 本轮实际交付结果

- 交付查找结果直达下载/分享及范围隔离；交付标签/元数据独立键值编辑、前后值差异确认、单卡服务端复读、未知结果保留草稿并先核对；交付页签/返回/工作台/hash/手动退出的未保存提醒，包含旧身份回调和 A→B→A 分享重现保护。
- 最终 `make web-check` 通过（98 文件、802 项测试及类型/构建），`make build`/`make web-smoke` 通过；当前二进制原业务回归、新 9 步真实业务场景及 5 类原生确认取消通过，桌面/手机截图和字段测量正常。最终新场景证据 `/tmp/aero-vault-web-find-edit-LW8Kxu/find-edit-run-mnq34U/`；最终 JS `index-Ds6eKlTV.js`。
- 固定资源后完整 `make check`、`python3 cli.py accept`、`git diff --check`、资源校验和与文件行数检查通过。早期 red、两次主动中止的门禁和浏览器脚本失败保留，均不计作通过；详见本片 spec 及 `/tmp/aero-vault-web-find-edit-LW8Kxu/`。
- 本轮仅验收本地合成 JWT + SQLite/local；混合特殊 Key 的既有路径编码一致性、属性整组替换缺少 CAS、主包拆分仍为后续项。前两批改动保留，未提交、推送或部署。

## REST 特殊字符 Key 一致性 — 2026-11-06

- 用户再次授权继续实现，本片优先修复上一批真实浏览器发现的 REST RawPath/字面 Key 不一致，合同见 `docs/requirements/rest-literal-key-v1.spec.md`。
- 范围为 REST 内部集中解码、相关调用错误传播、幂等身份对齐、OpenAPI 说明与新增正反例/真实 Web 场景；保持原路由语义、FileService 校验与授权。历史转义名称不迁移、不猜测回退。
- 前三批改动和旧测试断言保留；不改 SDK、迁移、公共 Storage/Repository/AI 接口、认证协议或全局链，不新增依赖/配置、不提交推送部署。实际交付与门禁结果见下。

### 本轮实际交付结果

- 统一 REST wildcard 的一次协议解码与错误传播；幂等 replay 使用同一字面身份，管理 legacy 组合路径整体解析并保留独立二次授权。具名 bucket/tenant 语义和旧子资源分派不变，不重写签名输入；OpenAPI/API/Web 文档同步。
- 新增十个测试文件、25 个顶层测试；普通及 race 通过，相关旧 REST 回归与独立安全复核完成。修复前错读/错写/错删、Deny 下错误 304 和 legacy 组合误删的真实失败保留；无旧 Go 测试或断言修改。
- 当前源 `make web-check` 通过（98 文件、802 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`/`make web-smoke` 通过。原业务浏览器与新的 15 步专项浏览器通过，真实 UI 上传、字面查找、落盘下载字节、206 预览、属性编辑、分享原 Key 和近邻隔离均验证；桌面/手机截图正常。专项报告 `/tmp/aero-vault-literal-key-pfYwza/literal-key-run-GpkFsV/report.json`，旧二进制 RED 同目录下 `literal-key-run-awLdpe/report.json` 保留。
- 固定资源后完整 `make check` 与 `python3 cli.py accept` 通过；最终标准构建的二进制与嵌入资源 SHA256 和真实浏览器验收版本一致。JS/CSS 仍为 `index-Ds6eKlTV.js` / `index-DGEr6Jwy.css`，本轮未另改前端业务源码。详情与完整日志索引见本片 spec。
- 本地合成 JWT + SQLite/local 验证范围不变，未验生产 OIDC、外部存储或多副本；历史编码名称不自动迁移，属性 CAS 与主包拆分仍待后续实施。无提交、推送或部署。

## Web 页面按需加载 — 2026-11-15

- 用户继续授权 Web 产品化；本片落实入口与业务路由按需加载、可访问加载状态和模块失败显式重试，合同见 `docs/requirements/web-page-loading-v1.spec.md`。
- 保留既有路由、身份/权限、未保存提醒和业务请求语义；仅 Web 实现、新测试、嵌入资源与文档，无后端/SDK/迁移/依赖/配置变更，不提交推送部署。
- 旧验收记录不作为本轮结果，本片实际交付见下。

### 本轮实际交付结果

- 登录、公开分享和工作台 13 个业务页面按需加载；加载状态可访问，导入失败可显式重试，普通渲染错误继续交既有边界。保留管理资格判断、路由/身份隔离和未保存编辑守卫，独立只读复核无必修问题。
- 入口 JS 从 527,919 B 降至 362,318 B（减少 31.37%）；浏览器冷分享/概览分别下载 375,518 / 394,765 B，减少 28.87% / 25.22%。全部 JS 总量 536,638 B 略增，收益是减少首次下载；无加载延迟基准或 CSS 分割承诺。
- 新增三文件、8 项测试；三个旧测试仅补异步加载等待，断言/输入/预算保留。`make web-check` 通过（101 文件、810 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`、`make web-smoke`、原真实业务回归和 7 步专项浏览器通过。专项验证冷入口隔离、点击后加载、一次模块故障的显式恢复、上传不重放、迟到模块不恢复旧页、分享次数不消耗与桌面/手机布局。
- 固定资源后完整 `make check`、`python3 cli.py accept`、`git diff --check`、文件行数检查通过；最终二进制和全部嵌入资源 SHA256 与真实浏览器验收一致。入口 `index-CYYk3Z24.js`，CSS 未变；证据 `/tmp/aero-vault-web-lazy-Jd7V1e/`，专项报告 `lazy-run-nDW0zL/report.json`。早期类型与异步等待失败保留，详见本片 spec。
- 验证范围为本地合成 JWT + SQLite/local，未验生产 OIDC、外部存储、跨部署缓存策略或网络性能基准；本轮无后端/SDK/迁移/依赖/配置变更，无提交、推送或部署。

## Web 批量操作确认与结果 — 2026-11-16

- 用户继续授权 Web 产品化，本片落实活动文件批量软删除/标签整组替换的完整选择确认、逐项结果与未知结果提示，合同见 `docs/requirements/web-batch-results-v1.spec.md`。
- 仅 Web、新测试、嵌入资源和文档；保留上一轮按需加载改动与既有回收站恢复。无后端/SDK/迁移/依赖/配置变更，不提交、推送或部署。
- 历史门禁不作为本轮通过依据，实际实现与验收见下。

### 本轮实际交付结果

- 批量删除/标签替换增加完整 Key 预览与确认、实际标签集合快照和整组替换提示；以同步锁阻止重复提交，逐项显示成功、服务端报告失败和结果未确认。缺项/错误回执不再误报全成功；失败选择、刷新和关闭不自动重放写请求。
- `batchResults.ts`、`useBatchActions.ts`、`BatchResultsPanel.tsx` 分离回执校验、动作状态和呈现；目录/视图/身份与 A→B→A 代次隔离通过，恢复流程未改。新增三测试文件、40 项测试，旧断言保持；独立只读复核无剩余必修问题。
- `make web-check` 通过（104 文件、850 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`/`make web-smoke`、原真实业务与 7 步专项浏览器通过。专项核实真实成功/Deny 混合、整组标签替换、取消零写、仅失败项再提交、真实已执行后响应丢失仍未知不重放、迟到响应不污染新范围及桌面/手机布局。报告 `/tmp/aero-vault-web-batch-5brnUk/batch-run-dJGxMB/report.json`；首轮驱动 DTO 字段误判和修正诊断保留，未复用已写数据求绿。
- 固定产物后完整 `make check`、`python3 cli.py accept`、差异格式与文件行数检查通过；最终二进制和全部嵌入资源 SHA256 与浏览器验收一致。入口 `index-C6lHXals.js`，CSS `index-DfxBJ0Wf.css`，前一轮按需加载改动保留，详情见本片 spec。
- 仅本地合成 JWT + SQLite/local 验证，无生产 OIDC、外部存储、多副本或批量原子性验收；无后端/SDK/迁移/依赖/配置变更，无提交、推送或部署。

## Web 本地上传目标冲突检查 — 2026-11-16

- 用户继续授权 Web 产品化；本片阻止本地不同文件意图对相同完整 Key 的隐式顺序覆盖，合同见 `docs/requirements/web-upload-conflicts-v1.spec.md`。
- 限定本地任务冲突提示、发送入口守卫与移除后的重算；不作服务器已有对象或原子防覆盖承诺。保留前两轮工作、原上传身份/取消/幂等与所有旧断言，不改后端/SDK/迁移/依赖/配置，不提交推送部署。
- 不沿用历史通过结果，本轮实际实现与验收见下。

### 本轮实际交付结果

- 上传冲突模型检查所有有 File 引用的未确认任务，覆盖旧前缀 failed/unknown，按完整 Key 与不同 intent 精确分组。UI 显示 Key、任务编号和大小；批量候选涉及冲突时整批零写，单项不能绕过，无冲突单项可继续；移除后保留剩余原 File/Key/幂等身份。
- 新增三测试文件、25 项测试，原上传断言保持；`Shell.test.tsx` 仅补必要的动态模块等待，修复全量首轮过早断言，原输入/断言/timer 不变。最终 `make web-check` 通过（107 文件、875 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`/`make web-smoke`、原业务回归与 7 步专项浏览器通过。独立只读复核无必修问题。
- 专项真实同名 A/B 零 PUT、unique C 独立发送、移除 A 后上传 B 的请求/API/Blob 字节一致；真实上传响应丢失后旧 unknown 不可被新同名任务绕过，旧重试沿用原 Key、File 和幂等键，服务端实际回放；切换 scope 不回灌旧任务。桌面/手机正常，证据 `/tmp/aero-vault-web-upload-conflicts-IFxAhi/upload-run-YvPPQd/report.json`。
- 首轮 `make check` 因未改动 thumbnail short race 套件累计 180s 超时（当前例运行23s、栈位于测试 PNG 编码）exit 2，原记录保留。一次完整同源、同范围、同预算复跑 exit 0（thumbnail 156.941s），`python3 cli.py accept` 通过；未改 Go、旧夹具或门禁，未确定累计耗时根因。详细诊断与日志见本片 spec。
- 最终二进制/HTML/全部资源 SHA256 与浏览器验收一致，差异格式与文件行数检查通过；入口 `index-B0wu1d9u.js`、CSS `index-gKA61_sO.css`。仅本地合成 JWT + SQLite/local 验收，不提供服务器原子防覆盖。保留前两轮工作，无后端/SDK/迁移/依赖/配置变更，无提交、推送或部署。

## Web 已加载文件排序 — 2026-11-16

- 用户继续授权 Web 产品化；本片增加已加载文件按完整 Key、大小、更新时间升降序，合同见 `docs/requirements/web-loaded-file-sort-v1.spec.md`。
- 默认原顺序、选择/游标不变，切模式不请求新页；同范围刷新保留、导航/身份切换重置。仅 Web 与相关测试/资源/文档，不改后端/SDK/迁移/权限/依赖/配置，不提交推送部署。
- 不沿用历史结果，本轮实现与实际门禁见下。

### 本轮实际交付结果

- 文件表增加默认原顺序与完整 Key/大小/更新时间六种升降序，始终说明仅已加载集合；异常值双向末尾、同值稳定，不改变原数组/对象、选择、批量快照、行操作目标或分页游标。父 scope 保存排序，刷新暂卸表格后仍保留；目录/视图/回收站/client 变化及 A→B→A 回默认，不持久化。
- 新增三测试文件、39 项测试，旧断言未改；独立复核无必修。`make web-check` 通过（110 文件、914 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`/`make web-smoke`、原真实业务与 6 步排序专项通过。
- 专项独立种入203平级+1子目录文件，真实首200/has_more、排序切换零网络、原marker单GET续页到203可见行、统一重排/默认恢复、literal Key精确下载字节、同scope刷新保留及目录ABA复位均验证。4张桌面/手机截图正常，浏览器错误/写请求为空、清理成功；报告 `/tmp/aero-vault-web-file-sort-v622qd/sort-run-lJfQRc/report.json`。
- 固定产物后完整 `make check` 和 `python3 cli.py accept` 首轮通过，预算/范围未变，差异格式与文件行数通过；标准交付构建二进制/HTML/全部资源 SHA256 与浏览器验收一致。入口 `index-Daw8Wnr_.js`、CSS `index-DKI4ovpU.css`，详情与日志见本片 spec。
- 仅本地合成 JWT + SQLite/local 验收，不提供全库排序或生产/外部存储验证。前轮改动全部保留，无后端/SDK/迁移/权限/依赖/配置变更，无提交、推送或部署。

## Web 双版本属性与预览并排查看 — 2026-11-16

- 用户继续授权 Web 产品化；本片增加两个明确 Version ID 的属性与现有受限预览并排查看，合同见 `docs/requirements/web-version-compare-v1.spec.md`。
- 选择不预读、显式开始、左右独立状态/错误、无最新回退；比较是只读片段查看，不称全文 diff、恢复或原子快照。旧预览/下载与前轮工作保留；无后端/SDK/迁移/权限/依赖/配置变更，不提交推送部署。
- 不沿用历史通过结果，本轮实际交付与验收见下。

### 本轮实际交付结果

- 对象版本页增加明确左右 Version ID 选择、显式开始、列表属性快照与独立预览；删除标记/歧义重复 ID 不可选，软删除/锁定不直接等于禁读。选中不预读、不回退最新；单侧重试保留另一侧，修改/关闭/刷新/身份或对象切换取消并隔离旧请求。旧单版本预览/下载、PreviewPanel/API/全局资源 hook 及前轮改动保留。
- 新增三测试文件、27 项测试，旧断言未改；独立实现/文档复核完成。最终 `make web-check` 通过（113 文件、941 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`/`make web-smoke`、原 12 步真实业务回归和 5 步版本专项通过。
- 专项独立 API 写入/复读 v1/v2/v3 和权威 ID/字节，验证显式开始的固定 ID/Range/属性、精确版本 GET 的一次注入403与单侧重试、关闭中止/迟到隔离/交换左右。比较阶段共9内容GET、0当前回退/0浏览器写入；默认内容页既有一次current-v3 GET单独记录，不称全流程零当前读取。报告 `/tmp/aero-vault-web-version-compare-ZzOAnx/version-run-DyXcd2/report.json`。
- 首轮人工发现手机预览标题的 UUID 徽标裁切；比较区域局部换行修复后，重新完成全部 Web/原业务/专项浏览器验证，390/1440px截图和标题/徽标布局测量通过。一次原业务驱动误填未安装的浏览器路径在启动前失败，修正后新fixture通过；原日志/首轮视觉证据保留，详情见本片 spec。
- 固定产物后完整 `make check` 和 `python3 cli.py accept` 均首跑通过，未改门禁范围/预算；标准交付构建二进制、HTML 和全部资源 SHA256 与最终浏览器验收一致。入口 `index-6544ga-V.js`、对象页 `ObjectPage-X8-cdfF4.js`、CSS `index-C1kBF6qo.css`，证据 `/tmp/aero-vault-web-version-compare-ZzOAnx/`。
- 仅本地合成 JWT + SQLite/local 验收；单侧403为注入，未验JPEG双栏浏览器、真实OIDC/外部存储/多副本。不提供完整diff、历史tags/metadata、恢复写入或独立硬流量上限。无后端/SDK/迁移/权限/依赖/配置变更，无提交、推送或部署。

## Web 对象详情下载与完整 Key 复制 — 2026-11-16

- 用户继续授权 Web 产品化；补齐详情页直接下载当前文件与精确 Key 复制，合同见 `docs/requirements/web-object-read-actions-v1.spec.md`。
- 复用既有下载 API/hook/交付反馈，不离开当前页签或保存草稿；当前下载与历史版本下载明确区分，软删除详情不提供当前下载。复制只在显式点击后写入 Clipboard API，失败提供原始 Key 手动文本。
- 仅 Web 详情、新组件/测试、样式、嵌入资源和文档，前轮改动全部保留；不改后端/SDK/迁移/权限/共享下载 hook/API/依赖/配置/门禁，不提交推送部署。本轮实际结果见下。

### 本轮实际交付结果 — 2026-11-17

- `ObjectReadHeader` 补齐活动详情“下载当前文件”和通用完整 Key 复制，Header 保留当前页签/元数据草稿与既有返回守卫。原始 Key 只在显式操作时交给下载/Clipboard API；复制仅成功后提示、失败提供只读原文本；同 tick 重复、旧回调、client/Key/deleted/卸载与 A→B→A 隔离均覆盖。软删除详情不提供当前下载，原固定版本下载保持。
- 新增三测试文件、25 项测试；旧断言/共享下载 hook/API/原预览/版本流程均保留，独立实现和文档复核无必修。最终 `make web-check` 通过（116 文件、966 项前端测试、4 项 smoke 驱动测试及类型/构建），`make build`/`make web-smoke`、原12步业务与8步详情浏览器专项通过。
- 专项独立API权威版本/完整字节、8次当前下载请求（含精确注入403、两次取消）、2次固定历史下载与原有预览分类记录；7个实际保存文件逐字节及浏览器建议文件名核对，当前成功下载9526B。真实Clipboard owned-origin读回原Key；复制拒绝/手动原文/显式重试、真实草稿零confirm/零保存、旧200请求取消/Key往返无浏览器交付、已删对象copy/历史读取均通过。browserWrites/dialogs为0、browserFailures/cleanupErrors为空；报告 `/tmp/aero-vault-web-detail-actions-scb9IV/detail-run-oTaKqV/report.json`。
- 手机原页签竖排问题以局部CSS修成完整标签两排；最终1440/390四图与标题/动作/页签/手动原文布局测量通过。能力检查提取降低函数复杂度后，以最终字节重新完成全部Web/业务/专项；原日志与截图保留，详情见本片spec。
- 固定产物后完整 `make check`、`python3 cli.py accept` 均首跑通过，未改门禁范围/预算；标准交付构建的二进制/HTML/全部资源 SHA256 与最终浏览器验收一致，受保护原文件哈希一致。入口 `index-DRxdQLCU.js`、对象页 `ObjectPage-t_XFcOIr.js`、CSS `index-CgRwXLph.css`；证据 `/tmp/aero-vault-web-detail-actions-scb9IV/`。
- 仅本地合成JWT + SQLite/local/Chrome验收；403与一次复制拒绝为精确注入，CR/LF Clipboard参数及原文本为组件测试边界，不验证任意平台剪贴板规范化。无真实OIDC/外部存储/多副本或大文件内存吞吐基准，保留Blob下载且不宣称有界流式；无提交、推送或部署。

## Web 已加载文本预览内查找 — 2026-11-17

- 用户继续授权 Web 产品化，本片在当前/历史/并排文本预览中增加字面查找、高亮和命中导航，合同见 `docs/requirements/web-preview-find-v1.spec.md`。
- 只查已加载文本、操作零网络，两侧独立；最多呈现前200命中并说明上限，不将片段查找称全文搜索或读取内存上限。保留原API/Range/thumbnail/Blob、版本固定与草稿/下载/导航合同。
- 仅Web新模型/组件/测试、文本接线、局部样式、资源和文档；前轮改动与旧测试保留，无后端/SDK/迁移/权限/依赖/配置/门禁变更，无提交推送部署。实际结果见下。

### 本轮实际交付结果 — 2026-11-18

- `previewMatches` 与 `TextPreview` 补齐已加载文本的字面/大小写敏感/非重叠查找、最多200处高亮与明确更多提示、循环定位和清空；IME Enter不跳转、独立关联标签、React原文/转义、范围/新正文/旧回调/ABA及双侧隔离覆盖。PreviewPanel仅添加owner与文本呈现，原API/Range/thumbnail/Blob/资源hook/版本/下载/编辑流程及旧测试保留，独立实现/文档复核无必修。
- 新增4测试文件、36项测试；`make web-check` 通过（120文件、1002项前端测试、4项smoke驱动及类型/构建），构建/冒烟、原12步业务与7步专项通过。API权威三版本5037/5037/5036B及4096B/206前缀、原文/Unicode/字面/循环/焦点、205仅200+更多、4KiB外唯一词无命中不补读、历史/双侧/重开/Key往返与精确版本403重试均验证。30本地操作+5真实标签点击/键盘布局交互均零请求增量；仍有原4当前/8固定版本预览GET，0浏览器写入/下载，异常/清理错误为空，五图1440/390通过。
- 新接线测试首轮Range检测方式误判、首轮浏览器将Iris内部17px文字框误当完整点击区域的失败均保留；未改客户端或降低24px目标阈值，改核对34px原生label关联/真实padding点击/Enter与焦点，冻结脚本原功能断言保持。详情见本片spec。
- 系统Go1.27.2下两次完整 `make check` 均在旧thumbnail short race包累计180s超时：180.115/180.098s，当时用例仅1s/子例0s；源码/旧测试/Makefile/预算不改，未确定原因，不能计作通过。50/60日志与哈希保留。
- 按 `go.mod` 声明1.26.1及CI取版本方式，临时选已安装同分支Go1.26.9（`PATH=/usr/lib/go-1.26/bin:$PATH GOTOOLCHAIN=local`，其余离线/GOMAXPROCS=4/GOFLAGS=-p=1不变），重新构建并以同一冻结脚本/新fixture通过冒烟、原业务和7步专项；再完整 `make check` 与 `python3 cli.py accept` 均exit0。thumbnail short162.612s、REST cache113.841s均在原预算；这不确认Go1.27超时根因或将其失败抹去。
- 最终Go1.26.9标准交付构建的二进制/HTML/全部资源 SHA256 与该浏览器验收一致，受保护原文件及thumbnail全部Go/门禁文件哈希一致；最终证据 `/tmp/aero-vault-web-preview-find-rwZ9at/find-run-xTEiyQ/report.json`，完整日志根目录同上。入口 `index-C0ye2LhP.js`、对象页 `ObjectPage-Bocv8POC.js`、CSS `index-BifpkbWu.css`，最终清单 `delivery-go126.sha256`。
- 浏览器仅合成JWT + SQLite/local/Chrome；IME/client/新正文/迟到边界属于组件回归，无系统输入法/真实OIDC/外部存储/多副本或大文件内存吞吐基准。高亮200上限不改变读取/下载/内存边界。无提交、推送或部署。

## Web 文件夹上传 — 2026-11-26

- 文件工作台提供“选择文件夹”。保留顶层文件夹、相对路径和原始 File，显示完整目标 Key，等待用户明确上传。普通文件和目录文件共用 20 个待上传名额。浏览器能力不足时继续使用普通文件选择，空目录不生成对象。
- 超限或路径无效时整批拒绝本次文件夹选择并保留原队列。拒绝会触发 PUT 子资源分派的 `tags`、`acl` 和 `metadata` 文件名。相同完整 Key 的不同文件继续由原冲突检查拦截。失败重试使用原目标 Key、文件与幂等键。更换身份或目录后旧选择结果失效。
- 本轮新增 36 项回归。`make web-check` 通过，共 123 个测试文件和 1,038 项前端测试。内嵌构建、浏览器冒烟和原业务回归通过。
- 本地 Chrome、SQLite、文件系统及合成 JWT 专项验证原生目录选择、21 文件超限、保留文件名拒绝、四项显式写入和独立 GET/磁盘字节。两次拒绝均保留原队列，选择阶段没有请求。四次 PUT 均收到 201，下一请求在上一成功状态后发送。桌面及手机目录路径显示通过。最终报告 `/tmp/aero-vault-web-folder-upload-xvJaMh/folder-run-DiInvJ/report.json`。
- 首轮专项用响应体完成事件判定串行，导致误报。保留原日志和夹具，新夹具按客户端实际等待的 201 响应事件核对顺序，随后通过全部专项断言。
- Go 1.26.9 下首轮 `make check` 的缩略图 race 套件累计 180.151 秒超时，诊断栈显示 `TestEffectiveDims` 执行约 5 秒并处于 PNG 解码。普通单测与先前的三个 race 包通过。失败日志为 `/tmp/aero-vault-web-folder-upload-xvJaMh/50-make-check.log`，超时原因未确定。
- 同一源码、工具链及预算完整复验一次，仓储 race 套件累计 300.033 秒超时。当时 `TestSetObjectMetaKeysPreservesUnpatchedKeys` 执行约 1 秒。两轮完整门禁均未通过，复验日志为 `/tmp/aero-vault-web-folder-upload-xvJaMh/60-make-check-retry.log`。
- 单独执行原 REST 缓存与缩略图 race 目标，分别在 93.237 秒和 141.346 秒通过。`python3 cli.py accept` 通过。标准 `make build` 后的二进制、HTML 和内嵌资源哈希与浏览器实测一致，文件行数、差异格式和受保护文件哈希检查通过。独立结果与首次通过的仓储 race 记录一并保留，完整 `make check` 合入门禁仍未通过。

## Web 回收站逐项恢复结果 — 2026-11-26

- 回收站确认前列出完整 Key，以确认时的选择快照逐项调用现有恢复接口。结果面板列出每个 Key 的已确认成功、服务端报告失败或结果未确认。只有明确失败项保持选中，刷新列表、重新选择失败项与关闭结果都只影响界面。更换目录、视图或身份后停止尚未发送的请求。
- Web 客户端验证恢复回执的 `status: restored`。网络错误、无效的成功响应和无法确认的服务端错误进入待核对状态。服务器报告失败与对象当前状态分别呈现。
- 新增 49 项前端回归，最终 `make web-check` 通过 1,087 项测试。首次全量运行发现旧命令夹具用空对象模拟成功，按现有响应协议修正夹具后通过。内嵌构建、冒烟和原业务回归通过。
- Chrome 专项验证真实 ACL 拒绝与两条恢复已生效但回执不确定的请求。逐项续发与结果查看符合断言，解除限制后仅重试明确拒绝的完整 Key。四份文件独立 GET 和本地 Blob 字节一致，桌面和手机布局通过。首轮夹具在软删除前设置 ACL，删除时被清理，原失败记录保留。通过报告 `/tmp/aero-vault-web-restore-receipt-Yk3Tuy/restore-run-VCXqqS/report.json`。
- 本轮 Go 1.26.9 完整 `make check` 和 `python3 cli.py accept` 均通过。仓储、对账、审计、缩略图和 REST 缓存 race 分别耗时 260.429、96.058、59.956、147.496、61.208 秒，均在原预算内。标准交付构建的二进制、HTML 和内嵌资源校验和与浏览器验收一致，差异格式和文件行数检查通过。

## Web 已加载文件筛选 — 2026-11-26

- 文件列表和回收站按完整 Key 中的文字和文件类型组合筛选。Key 字面匹配忽略大小写。筛选和排序作用于已加载文件，保留原分页游标，零匹配时仍可手动加载更多。同范围刷新保留筛选，切换目录、视图或身份时清空。
- 筛选隐藏的文件取消选择，清除筛选后仍需重新勾选。全选和批量提交仅使用可见选择。结果面板保留完整历史回执，筛选期间仅可重选当前可见的失败项。
- 新增 31 项筛选模型回归和 8 项工作台回归，`make web-check` 通过 125 个文件共 1,126 项前端测试及 4 项冒烟驱动测试。内嵌构建、浏览器冒烟和现有 12 步业务回归通过。
- 本地 Chrome、SQLite、文件系统与合成 JWT 专项通过 6 步。独立验证 201 个活动对象和 2 个回收站对象，25 次本地交互增加零请求，零匹配时手动加载恰好发送一次原游标 GET。批量确认取消后零浏览器写入。1440 和 390 像素布局通过。最终报告 `/tmp/aero-vault-web-file-filter-Euho57/filter-run-NKCdMx/report.json`。
- 首轮检查截图时发现移动端全选文字仍固定为原标签。修正后可见标签和控件可访问名称都由选择范围决定，新增布局断言复验。修正前的 Go 检查主动停止，保留 `49-make-check-superseded.log`。
- 最终版本在 Go 1.26.9 下的完整 `make check` 通过格式、vet、构建、普通单测和仓储、对账、审计竞态套件。缩略图竞态套件累计 180.111 秒超时，当时 `TestGenerateSourceBytesBound` 已运行约 3 秒。原预算和测试保持不变，超时原因未确定。日志 `/tmp/aero-vault-web-file-filter-Euho57/50-make-check.log`。
- `python3 cli.py accept` 通过。恢复标准构建后的二进制、HTML 及全部内嵌资源的 25 项校验和与最终 Chrome 验收构建一致。
- 独立执行原缩略图与 REST 缓存竞态套件，分别在 137.010 和 101.562 秒通过。CLI 工程检查、文件行数和差异格式检查通过。最终完整 `make check` 记录保留超时状态，合入门禁仍未通过。

## Web 文件列表快速预览 — 2026-11-27

- 活动文件列表的“预览”就地打开完整 Key 对应的内容，复用详情页的授权读取、Range、JPEG 缩略图与文本片段查找。继续排序、勾选或手动分页时，可见对象的预览保持打开。
- 刷新、切换目录或视图、换身份、筛选隐藏目标时关闭预览并中止客户端读取。迟到响应隔离；主动关闭回到原触发按钮。回收站沿用原详情与恢复入口。
- 新增 11 项组件集成回归，`make web-check` 通过 1,137 项前端测试。标准内嵌构建、Chrome 冒烟、原业务回归及 Go 格式、vet 和 integration 类型检查通过。
- 本地 Chrome、SQLite、文件系统及合成 JWT 的 5 步专项通过。独立 PUT 与 GET 确认对象字节，字面 `%2F` 的预览收到 206。关闭会取消挂起的读取，释放旧响应后界面保持关闭或继续显示新目标。1440 和 390 像素布局通过。报告 `/tmp/aero-vault-web-quick-preview-FWm7QR/preview-run-4JKfw7/report.json`。
- `python3 cli.py accept` 通过。恢复后的标准构建与专项二进制及嵌入资源校验和一致。本轮未重跑完整 `make check`。
