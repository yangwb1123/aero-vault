# Web 已加载文本预览内查找

## 目标与范围

在当前对象、固定历史版本和双版本并排文本预览中查找已加载内容，减少日志、配置与文档片段中的人工定位。添加单行字面查询、命中高亮、上一处/下一处与清空；复用现有读取，不新增全文搜索、AI、diff 或完整内容下载。

仅 Web 文本呈现、新模型/组件/测试、样式、嵌入资源与文档；保留前轮所有未提交工作。后端、SDK、迁移、鉴权、API/Range/thumbnail/Blob 读取、共享资源/下载 hook、原版本与编辑流程、依赖、配置和门禁均不修改；旧测试断言保留，不提交推送部署。

## 行为契约

- 仅在文本已加载后提供查找，空查询不高亮；区分大小写、不 trim、不使用正则或 Unicode 归一化，按从左到右非重叠字面命中。原文换行、空白与 Unicode 保留，React 文本/mark 渲染不解释 HTML。
- 最多保存与呈现前200处匹配，只额外探测一处确定是否仍有更多。显示当前/已显示命中数；超限明确“还有更多匹配，仅显示前200处”，不报告未知的完整总数。清空恢复无高亮原文；无命中说明仅已加载范围，不据此推断整个文件无匹配。
- 非空匹配默认定位第一处，上一处/下一处及输入框内 Enter/Shift+Enter 循环跳转；仅滚动对应预览的活动 mark，不抢走输入焦点，不截获全局快捷键。IME 组合输入中的 Enter 不触发跳转或阻止选字。
- 查找、命中跳转与清空均不发请求，不获取后续内容、不调用 AI、不改变当前/历史 Version ID 或触发写入。输入、结果提示与 pre 原文分离，空文件占位文本不是可查找的文件内容。
- client、完整 Key、Version ID、具体预览结果或文本变化时立即清空该视图的查询与位置；旧回调、迟到资源及 A→B→A 不恢复旧查询。并排两侧独立；只改变一侧，不改变另一侧查询或内容。关闭、刷新、重开预览沿用原取消与资源生命周期。
- 保持原 Range `bytes=0-4095`、JPEG 同版本 thumbnail、片段标记和下载/草稿/页签语义。既有客户端仍可能缓冲更大的正文；200处高亮上限不是读取/网络/RSS上限，也不改变下载的 Blob 路径。
- 保留 Iris UI，当前/历史/并排及桌面/手机控件与命中可读。每个查找输入具有独立 ID/关联标签和可访问结果提示，不嵌套原生 label；不支持非文本内联格式的原说明保持。

## 验收

纯模型覆盖字面符号、大小写、空白、Unicode/代理对边界、非重叠、0/200/201与大重复文本上限；组件覆盖初始/无结果/循环/清空/空文、焦点、IME、转义、原文保持、范围/迟到/旧回调/ABA及双侧隔离。真实 VaultClient/PreviewPanel 接线测试核对精确版本/Range/身份、旧请求隔离与本地查找零网络；旧原预览/版本/下载/草稿回归保留。

运行 `make web-check` → `make build` → `make web-smoke`、当前二进制原业务和独立文本专项浏览器；专项由 owned SQLite/local + 合成 JWT 经 API 写入/复读权威版本和字节，核对实际206文本、4KiB外唯一词无结果且零内容续读、字面/高亮上限/循环/焦点、历史切换与并排独立及桌面/手机。固定源和资源后完整 `make check` → `python3 cli.py accept`，恢复标准构建并核对浏览器验收二进制与全部资源 SHA256；核对原文件哈希、差异格式、行数。失败保留，不改输入、预算或超时求绿。

## 实际结果

- 新增 `previewMatches.ts` 与 `TextPreview.tsx`，原 PreviewPanel 只增加文本视图 owner 和呈现接线；原读取、取消、JPEG/Blob URL、版本、下载和编辑流程不改。独立只读复核无必修，生产函数行数与分支量符合工程约定。
- 新增四个测试文件、36项测试（模型13、文本组件15、scope5、真实接线3）。模型覆盖字面/非重叠、200/201、大重复文本和代理对边界；界面覆盖原文/转义、空文件、IME isComposing/229、焦点/滚动、独立ID标签、旧回调/新正文/范围/ABA和双侧。完整 `make web-check` exit0（120文件、1002项Vitest、4项Node smoke驱动测试及TypeScript/Vite），`make build`、`make web-smoke` 与原12步业务回归通过，原业务报告 `/tmp/aero-vault-web-preview-find-rwZ9at/business-e2e/run-4DX218/report.json`。
- 新接线测试首轮用 `new Headers(...).get('Range')` 得到null而失败；改为核对fetcher收到的原始Record字段 `.Range` 后3项通过，仍要求确切 `bytes=0-4095`，鉴权/Key/Version ID断言保持，未改客户端或旧测试。原24失败和25通过日志保留。全量测试中的Node localStorage ExperimentalWarning保留，没有添加持久化文件或修改工具参数抑制警告。
- 7步真实浏览器专项通过，首个完整报告 `/tmp/aero-vault-web-preview-find-rwZ9at/find-run-OvT35P/report.json`。独立API写入/复读3个权威版本（5037/5037/5036 B），这3个版本的正常内容预览实际为4096 B/206；混合字面Key保持，原文与其真实UTF-8前缀解码逐字核对。字面符号、大小写、空白、Unicode、非重叠、脚本文本纯文本展示、Enter/Shift+Enter与循环焦点均通过。片段之外唯一 `OUTSIDE_ONLY` 没有命中且不补读内容；205个可见范围内匹配仅高亮200处，显示“还有更多”而不报未知总数。
- 历史 v1→v2 清空查询、并排两侧互不影响、关闭重开为空，以及已有A查询→B不同查询→A不恢复旧状态均验证。一次精确历史预览GET注入403，没有自动重试，显式重试仍固定同一Version ID并以空查询开始；这不是服务端按版本ACL的新增验收。client身份/新正文重渲染/迟到读取及IME保护属于组件回归，未模拟真实重新登录、线上覆盖或系统输入法。
- 30条本地查找/命中导航/清空/选择操作记录的请求账本增量均为0，另5次布局交互的真实鼠标点击标签内边距+键盘Enter也确认零网络和输入聚焦。专项内容预览GET仅4次当前、8次固定版本（含精确一次403），均保留原Range；browserWrites/nativeDownloads为0，browserFailures/cleanupErrors为空，owned进程组及代理清理完成。
- 首轮专项在截图前误以内部native input的17px文字高度作为完整点击目标而失败。源码和控件未改，驱动改为核对原生关联label的34px实际点击区域（阈值仍≥24px）、input边界/label.control，且以CDP真实点击padding和Enter核对焦点与匹配推进；其余功能、网络、原文和错误断言保持。40失败、首轮脚本与fixture `find-run-6f5TZD` 保留，41以新fixture通过。
- 1440/390下五张当前/双栏截图已人工检查；查找控件、关联输入区域、状态文字与已选命中均可见，边界和横向页面溢出检查通过。垂直预览滚动保持，不把截图测量扩成所有断点或全文排版保证。
- 系统Go1.27.2下，首轮完整 `make check` 在未改动的 thumbnail short race 套件累计180s时超时（包180.115s），exit2；当时 `TestGenerateSourceCapBoundaryPins` 仅运行1s，栈位于 JPEG 解码及原测试第57行。此前 repository/reconcile/auditgovernance race 为238.047/69.337/55.660s并通过，但首轮未完成后续门禁，不能计完整通过。唯一一次同源、同环境、同范围/预算完整60复验仍累计超时（180.098s），当时 `TestSourceCapRecorderUnit` 仅1s、子例 `probe_single-shot` 0s；前置race为234.758/112.465/69.037s并通过。50/60两次失败均保留，没有修改Go/旧测试/Makefile/预算，也未确定累计耗时根因。
- 另核对 `go.mod` 声明1.26.1、CI `actions/setup-go` 从 `go.mod` 取版本后，使用已安装的同分支Go1.26.9做项目工具链基线验证。仅命令临时设置 `PATH=/usr/lib/go-1.26/bin:$PATH GOTOOLCHAIN=local`，GOPROXY/GOSUMDB仍off、GOMAXPROCS=4、GOFLAGS=-p=1；不更改仓库配置、测试范围或超时，也不把工具链差异认定为根因。70标准构建确认二进制go1.26.9，71冒烟、72原12步业务与73同一冻结330行专项脚本均通过；最终浏览器报告 `/tmp/aero-vault-web-preview-find-rwZ9at/find-run-xTEiyQ/report.json`，最终原业务 `/tmp/aero-vault-web-preview-find-rwZ9at/business-e2e-go126/run-B7ikSC/report.json`。脚本/源/资源/断言均未变，各自新fixture，五图与相同7步/局部零网络证据复验通过。
- Go1.26.9下完整 `make check`（74）和 `python3 cli.py accept`（75）均exit0，包含新工具链重新运行的完整普通单测；定向race依次177.262/65.038/48.181s，thumbnail short162.612s、REST cache113.841s，均在原180/300s预算内。CLI后用同一工具链恢复标准 `make build`（76），二进制、HTML和全部资源与该二进制浏览器验收时的 `delivery-go126.sha256` 逐字节一致；原共享预览/资源/下载/版本/旧详情文件，以及thumbnail全部Go/Makefile/go.mod/go.sum/工程阈值哈希均一致。差异格式与文件行数检查通过，Go/SDK/API/共享hook/依赖/配置/门禁文件无差异。默认Go1.27.2的两次完整门禁仍为失败记录，未确认根因，不能将基线通过表述成其已修复。

证据根目录 `/tmp/aero-vault-web-preview-find-rwZ9at/`：20/21模型定向/类型，22/23组件及原回归/类型，24/25接线首轮失败/修正通过；30 Web全量、31构建、32冒烟、33原业务、40首轮专项失败、41首个专项通过；50/60系统工具链完整门禁失败，70–73基线构建/冒烟/原业务/专项，74基线完整门禁、75验收、76标准构建、77交付SHA256、78源哈希、79差异格式、80文件行数。`delivery.sha256` 保留原系统工具链的浏览器构建哈希，最终交付绑定 `delivery-go126.sha256`；同一前端资源未改，入口 `index-C0ye2LhP.js`、对象页 `ObjectPage-Bocv8POC.js`、CSS `index-BifpkbWu.css`。

仅本地合成JWT + SQLite/local/Chrome验收，无真实OIDC、外部存储、多副本、系统输入法或大文件内存/吞吐基准。200处高亮上限不证明成功/错误正文、thumbnail、分享或下载有界，原Blob读取保留；未提交、推送或部署。
