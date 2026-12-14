# Web 本地上传目标冲突检查

## 目标与范围

用户继续授权完善 Web。本轮阻止当前页面两个不同本地文件意图隐式顺序写入相同 Key，展示冲突来源及解决入口。既有任务按 File + Key 保留独立幂等身份，不同 File 同名不会去重，当前队列会按顺序提交到同一对象。

仅修改 Web 上传相关源码、新增测试、嵌入构建资源和文档；对既有懒加载回归可补必要的模块等待，保留原输入与断言。保留前两轮未提交的按需加载与批量操作工作。不修改后端、SDK、迁移、权限、依赖、配置或门禁，不提交、推送或部署。

## 行为契约

- 对所有仍保留 File 引用且尚未确认成功的本地任务，按完整 task.key 精确分组；同 Key 有多个不同 intentKey 时产生冲突。包括 retained failed/unknown 与原前缀任务，不仅检查当前文件选择。确认历史与已无 File 引用的任务不参与。
- 同一 File + Key 的重复选择继续合并；不同 File 同名保留独立任务和幂等键，不自动丢弃、改名、选择覆盖顺序或跳过冲突项。不 trim/解码/规范化 task.key，大小写、空白、Unicode、字面百分号均保留区别。
- 批量待发快照涉及任何冲突则整批零请求；单项发送/重试也不能绕过同 Key 的另一未确认任务。无冲突的单项可以独立发送。UI 禁用相应按钮，同时在创建上传 controller 和发送前执行同一检查。
- 显示完整冲突 Key、各任务编号/名称/大小，关联任务行标识冲突，保留本地移除入口。移除不请求服务端、不撤销可能已生效的上传；调整前缀后重新计算，两个同名文件一起改前缀仍冲突，需保留一个或分次选择不同目标。
- 保持原 File/Key 幂等键、顺序发送、首错停止、20 文件限制、取消及身份/目录隔离。冲突阻止不改变任务结果、不把 unknown 改为失败、不自动重试；已确认任务不重放。
- 这是本地任务之间的检查，不读取或判断服务器已有对象，也不提供原子防覆盖、CAS、跨页面队列、后台上传或刷新续传。用户移除本地记录后，服务器对象仍按既有上传语义处理。

## 验收

新增纯模型与页面/handler 测试：same File 去重、不同 File 同名、旧 failed/unknown、精确 Key 近邻、确认历史排除、批量/单项双入口守卫、无冲突单项继续、移除零请求及剩余原 bytes/幂等身份、前缀重算和身份/目录变更。保留原上传测试断言。

执行 `make web-check` → `make build` → `make web-smoke`，当前二进制原业务浏览器回归及专项真实文件选择、冲突零 PUT、本地移除、剩余文件字节、真实已执行响应丢失与旧 Key 冲突验证，人工核对桌面/手机。资源固定后执行完整 `make check`、`python3 cli.py accept`、文件行数与差异格式检查；最终二进制及嵌入资源与浏览器版本一致。

## 实际结果

`uploadConflicts.ts` 按 exact Key 与不同 intent 识别冲突，并保留冲突组全部任务 ID，防止重复代表项漏拦。`useFileUpload` 向界面提供同一模型的分组/阻止状态，并在创建 controller 前再次核对实际发送快照。`UploadConflictNotice`、UploadTaskList 和样式展示完整 Key、任务编号及大小，关联发送按钮禁用、移除仍可用。独立只读复核未发现必修问题。

证据目录为 `/tmp/aero-vault-web-upload-conflicts-IFxAhi/`。新增三测试文件、25 项测试：模型 12 项、呈现 4 项、页面/直接 handler 9 项。模型与呈现 16 项定向通过（`21-upload-conflict-ui-focused.log`）。首次完整 `make web-check`（`30-web-check.log`）因旧 Shell 渲染错误恢复测试仅等待一个 timer tick、未等待 Services 模块而失败，874 项通过；在 `Shell.test.tsx` 的既有 flush helper 只追加 `vi.dynamicImportSettled()`，未改原断言、输入或 timer 后，完整重跑通过（`31-web-check-final.log`）：107 文件、875 项前端测试、4 项 smoke 驱动测试及 TypeScript/Vite 构建。

`make build` / `make web-smoke`（`32`/`33` 日志）通过，原真实业务浏览器通过（`34-business-e2e.log`，`business-e2e/run-mQbADF/`）。最终差异检查发现新增 CSS 的 EOF 空白行，删除后重建（`35-whitespace-web-build.log`、`36-whitespace-build.log`），`37-whitespace-hash-check.log` 证明二进制、HTML 和全部嵌入资源与前次通过浏览器的版本逐字节一致。

专项浏览器首轮通过（`40-upload-conflicts-browser-first.log`，`upload-run-YvPPQd/report.json`），三个独立无痕上下文完成 7 步：

- 从两个目录真实选择同名不同内容的 File，保留独立任务、显示完整冲突 Key 与任务编号，批量和冲突单项禁用，零 PUT。另加唯一文件可单项发送；移除 A 不发送请求，随后一次 PUT 上传剩余 B。请求体 SHA256、独立 API 读回与 local Blob 都对应 B 的 37 字节。
- 首次 A 上传真实成功后丢失响应，保留 unknown 原任务及 File。移除选择、调整前缀并重新选择不同 B 到旧 Key，仍识别 retained unknown 冲突，未发出绕过写入。移除新 pending 后显式重试旧任务，原 Key、22 字节 A 与幂等键保持一致，服务端实际返回 `Idempotency-Replayed: true`。
- 切换范围清除冲突；另一个上传在服务端完成而响应被暂扣时离开，客户端取消后旧任务未回灌。共 5 次明确触发的 PUT（含一次幂等回放），没有自动重试。响应丢失和 scope 取消按具体请求单列预期诊断，其他浏览器失败为空，进程清理成功。
- 4 张桌面/手机截图人工复核通过，任务编号可区分同名文件，390/1440 宽度无横向溢出。

首轮完整 `make check`（`50-make-check.log`）在既有 `internal/thumbnail` short race 套件累计 180 秒时超时，exit 2；当前 `TestGenerate16BitPNGWithinBound` 已运行 23 秒，栈位于 `realDepth16PNG` 的标准库 PNG 编码。此前格式、vet、integration 类型检查、构建、全量普通测试及仓储/对账/审计治理 race 均通过；REST 缓存 race 和其后步骤未由首轮执行。Go 源码、既有测试、Makefile 与预算均无改动，不能由此超时认定新上传功能失败，也不把它当作门禁通过。保留原失败，在源码/产物固定下按原命令、范围和预算进行一次完整复跑（`51-make-check-rerun.log`），结果待实际结束后记录；不缩减套件或调大超时。

原范围、原预算的完整复跑 `make check`（`51-make-check-rerun.log`）exit 0：仓储/对账/审计治理 race 为 242.716s / 78.484s / 63.038s，thumbnail 为 156.941s，REST 缓存为 50.629s。没有修改 Go/旧夹具/Makefile/阈值；首轮超时仍保留，不能据复跑通过声称已确定或修复累计耗时根因。只读事实与源码等同 HEAD 的 SHA256 记录在 `52-thumbnail-timeout-readonly.json`，未采样分析 host load、GC 或工具链根因。

`python3 cli.py accept`（`60-cli-accept.log`）exit 0。该命令使用不同链接参数构建后，执行标准 `make build`（`61-delivery-build.log`）恢复交付产物；`delivery.sha256` 核对二进制、HTML 和全部嵌入资源与真实浏览器验收时逐字节一致（`62-delivery-hash-check.log`）。最终文件行数与 `git diff --check` 通过。

当前入口 `index-B0wu1d9u.js`、CSS `index-gKA61_sO.css`。浏览器仅验证本地合成 JWT + SQLite/local，不作为生产身份、外部存储或原子防覆盖验收。保留所有既有改动，未提交、推送或部署。
