# Web 双版本属性与预览并排查看

## 目标与范围

用户继续授权 Web 产品化。本轮在对象版本历史中选择两个明确的历史版本，并排查看列表属性和现有受限预览，减少单版本来回切换。复用现有 listVersions/previewVersion，不提供完整内容 diff、恢复或写入。

仅 Web 版本页面、新组件/测试、样式、嵌入资源和文档；保留所有前轮工作，不改后端、SDK、迁移、权限、依赖、配置或工程门禁，不提交、推送或部署。

## 行为契约

- 左右选择初始为空，须为当前列表中的两个不同、明确非空 Version ID。删除标记不可选，重复 ID 整组排除以免身份歧义；软删除版本或保留锁不直接等同于禁读，不推断首项为当前版本。不 trim、解码或改写版本 ID/对象 Key。
- 选择只改草稿，不预读内容；显式“并排查看”才固定两个版本快照并挂载各自 PreviewPanel。展示完整左右 ID、大小、ETag、MIME、更新时间及列表删除/锁定信息，不把当前 tags/metadata 作为历史属性。
- 内容读取始终传明确 Version ID，不回退当前对象。文本沿用 Range `bytes=0-4095` 的请求片段；JPEG 再请求同版本缩略图。现有客户端没有独立硬截流上限，不承诺两侧总流量不超过 8 KiB，也不增加格式解析或称为全文差异分析。
- 每侧独立显示加载、内容、错误和显式重试，一侧失败不清除另一侧，不自动重试或改读最新。属性来自列表快照，两次预览不构成跨版本原子快照；权限仍由服务端逐次判断。
- 修改任一选择立即清除已打开比较，关闭比较保留草稿但卸载预览；同一打开 pair 禁止重复开始。刷新版本、切页签、对象/身份变化或卸载时取消旧请求并隔离迟到结果；A→B→A 不恢复旧 pair。旧单版本预览/下载及原断言保留，开始比较可关闭旧单预览。
- 桌面双列、手机纵向排列；文本按既有纯文本方式展示，Blob URL 沿用组件生命周期释放。没有比较写请求，也不因关闭而撤销服务端事实。

## 验收

新增纯模型和页面/预览回归覆盖有效 distinct pair、marker/重复/空 ID、原样身份、无预取、精确版本请求、单边拒绝与同 ID 重试、修改/关闭/刷新/身份/Key 及 A→B→A 迟到隔离；原单版本预览、下载、缩略图与 Blob URL 回收测试保持。

执行 `make web-check` → `make build` → `make web-smoke`，当前二进制原真实业务回归和版本专项：仅 owned SQLite/local 开版本化，API 独立写 v1/v2/v3、读取权威 ID/字节；用户明确选择才有两次 pinned 读取，不请求当前 v3。验证片段、独立错误、重试/关闭/迟到与零写入，人工查看桌面/手机。固定资源后完整 `make check`、`python3 cli.py accept`、文件行数/差异格式与最终二进制/资源 SHA256 核对，原失败保留、不放宽预算。

仅本地合成 JWT + SQLite/local 验收，不作为生产身份、外部存储、全文 diff 或治理恢复能力交付。

## 实际结果

- 新增版本选择模型、比较控制和属性/预览双栏，原单版本预览、下载、PreviewPanel、API 与全局资源 hook 未改。新增三个测试文件、27 项测试，旧断言保持；独立实现复核无剩余必修问题。
- 最终 `make web-check` 通过（113 文件、941 项 Vitest、4 项 Node smoke 驱动测试及 TypeScript/Vite）；`make build`、`make web-smoke` 和原 12 步真实业务回归通过。原业务报告为 `/tmp/aero-vault-web-version-compare-ZzOAnx/business-e2e-layout/run-wfEMsF/report.json`。一次业务驱动因误填不存在的 `/usr/bin/chromium` 在启动前 exit 2，37 日志保留；改用已安装 `/usr/bin/google-chrome` 后在全新 fixture 首跑通过，未重放已写操作。
- 最终版本专项 5 步通过，报告 `/tmp/aero-vault-web-version-compare-ZzOAnx/version-run-DyXcd2/report.json`。独立 API 写入 v1/v2/v3 并核对权威 ID/完整字节；进入版本页和选择均无比较内容读取，明确开始后只读固定两个版本、文本 Range 正确，属性与源列表一致，文本不执行脚本。比较阶段共 9 次固定版本内容 GET、当前版本回退 0、浏览器写入 0。原对象默认内容页有一次既有 current-v3 GET，单独记录，不称全流程零 current 读取。
- 单侧错误使用精确版本 GET 的一次注入 403，验证另一侧保留、显式重试只读取同一失败 ID；这不是服务端按 Version ID 的独立 ACL 验收。关闭比较取消被挂起的旧 206，迟到响应不回灌，交换左右后的新请求仍固定所选 ID。浏览器异常、清理错误均为空，owned 进程组/管道清理完成。
- 首轮功能专项通过，但人工发现手机预览标题中的长 UUID 徽标裁切。仅在比较栏内调整标题布局并覆盖 Iris 徽标换行，重新完成全套 Web 检查、构建、冒烟、原业务和版本专项。最终 390/1440px 桌面/手机截图已人工检查；预览标题、徽标及徽标内全部文字 glyph 的矩形均在实际卡片内，完整 UUID 可见，无页面溢出。首轮报告、截图与脚本保留，不以其视觉结果作为交付依据。
- 固定资源后的完整 `make check`、`python3 cli.py accept` 均首跑 exit 0。使用 `GOPROXY=off GOSUMDB=off GOMAXPROCS=4 GOFLAGS=-p=1`，未改变范围、输入、预算或超时；定向 race 为 repository 159.407s、reconcile 65.652s、auditgovernance 50.687s、thumbnail short 131.647s、REST cache 39.672s，均通过。CLI 验收后恢复标准 `make build`，二进制、HTML 与全部嵌入资源 SHA256 均与最终浏览器验收版本一致。`git diff --check` 与文件行数检查通过，无 Go/SDK/依赖/环境配置/门禁文件差异，无提交、推送或部署。

本轮证据根目录 `/tmp/aero-vault-web-version-compare-ZzOAnx/`：20 定向模型，30 首轮 Web、31–33 首轮构建/冒烟/原业务，34 最终 Web、35–36 最终构建/冒烟、37 错误浏览器路径、38 最终原业务、40 首轮专项、41 最终专项、50 完整门禁、51 CLI 验收、52 标准交付构建、53 SHA256 核对、54 差异格式、55 文件行数；`delivery.sha256` 为浏览器验收时冻结的清单。最终嵌入入口 `index-6544ga-V.js`、对象页 `ObjectPage-X8-cdfF4.js`、CSS `index-C1kBF6qo.css`。

当前仅验本地合成 JWT + SQLite/local；未验真实 OIDC、外部存储、多副本或额外 JPEG 双栏浏览器场景，原同版本缩略图 API/组件测试仍通过。不交付完整 diff、历史 tags/metadata、恢复写入或独立硬流量上限。
