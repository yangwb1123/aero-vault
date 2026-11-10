# Web 文件工作台产品化首批

## 目标与范围

以小团队日常文件管理为主线，改善概览、文件列表和上传反馈。复用 Iris UI 与既有 REST 能力，交付可直接操作的工作入口、桌面和窄屏文件列表，以及准确的上传目标与确认进度。

本轮为 2026 年 11 月用户提出的 Web 产品化工作，不延续旧交付窗口、调用预算或历史验收结论。不修改 Go、SDK、协议、权限策略、数据库、依赖或配置；不提交、推送或部署。

## 用户行为

1. 概览提供文件、前缀查找、回收站入口，使用既有路由保留真实范围。容量上限为零时显示未设置上限；有上限时展示带可访问名称的用量进度，超过上限仍显示真实用量。
2. 文件列表展示友好的类型、大小和时间，保留完整字面 Key 及所有既有操作。已加载数量和分页是否结束始终可见。桌面和窄屏使用同一套行、选择框和按钮。
3. 真正空列表、回收站为空、仍有后续页面、游标不可用分别展示准确说明，不将当前页为空解释为全量为空。
4. 上传前显示实际目标前缀、文件数量和总大小；上传期间进度仅表示服务端成功响应确认的文件数。已取消、失败、未确认、未发送仍沿用既有队列语义，不自动重试或声称回滚。
5. 文件工作台提供清晰的当前目录与视图、常驻手动刷新和可被辅助技术读取的操作反馈。更换目录、身份、回收站和查找范围时保留既有请求隔离。

## 实施文件

- 列表：`web/src/pages/files/FileTable.tsx`、新增同目录 `filePresentation.ts`、`FileTable.product.test.tsx`、`filePresentation.test.ts`，以及 `web/src/files.css`。
- 上传：`web/src/pages/files/UploadPanel.tsx`、新增 `UploadPanel.product.test.tsx`、`web/src/upload.css`，在 `web/src/main.tsx` 引入样式。队列和上传网络逻辑保持不变。
- 概览：`web/src/pages/OverviewPage.tsx`、新增 `OverviewPage.product.test.tsx`、`web/src/overview.css`，在 `web/src/main.tsx` 引入样式。
- 组合：`web/src/pages/FilesPage.tsx`、`web/src/Shell.tsx`、`web/src/pages/LoginPage.tsx`、新增 `web/src/workbench.css` 和 `web/src/hooks/useResponsiveSidebar.ts`，按需新增工作台测试并更新 `web/README.md`。登录说明准确描述文件工作台与页面内会话，保留既有登录和开发入口。
- 文档：本需求、`docs/agent/CURRENT_SPRINT.md` 末尾追加本轮记录；构建产物由 Vite 生成至 `internal/webui/static/app/`。

## 不变量与验收

- 完整 Key 不 trim、不改大小写、不重复解码。文件主身份仍可见；`tbody tr` 中完整 Key 的 `strong` 和既有按钮/确认文案、输入 placeholder 保留，便于沿用真实业务回归。
- 文件浏览固定 default；我的文件是归属筛选，页面入口与会话提示不授予权限。Token 仅内存。
- 下载成功继续只表示浏览器接管；取消不等于服务端回滚；只读刷新不触发对象写入。保留分享次数、软删恢复、版本及 ACL 语义。
- 保留全部既有测试和断言，新增有实际用户意义的组件测试；不为纯 CSS 写实现镜像测试。
- 完整前端 `make web-check`、当前 UI 的 `make build`、`make web-smoke`；显式业务驱动单测和当前二进制真实本地浏览器业务回归。
- 实际检查桌面与窄屏布局；检查长 Key、无上限、超额、空列表、未尽分页、取消、失败及旧请求隔离。
- 合入级检查为 `make check`、`python3 cli.py accept` 与 `git diff --check`。记录实际结果，失败不得标为通过。

## 后续产品切片

上传冲突与逐项恢复、写入尾段歧义、多桶日常工作流、结构化搜索、完整 Space 和 AI 索引状态另定需求。当前 REST 条件上传为 Stat 后 Put，不能宣称原子 CAS；PUT/DELETE 的旧子资源尾段需要先确定安全写入合同。

## 本轮实施与验证记录

已实现概览快捷入口、准确配额显示、文件类型与精确属性提示、完整 Key 点击、分页状态与刷新、响应式列表、上传目标与确认数量进度、当前目录摘要、窄屏侧栏和键盘跳转。保留既有请求隔离、业务操作标签与全部旧测试。

- 当前前端 85 个文件、631 项测试通过；TypeScript 与 Vite 生产构建通过。业务浏览器驱动 39 项单测通过。生成的 JS 约 502 kB，Vite 给出 500 kB chunk 警告，未调整警告阈值。
- 当前二进制 `/ui/`、`/ui/app/` 冒烟及本地合成身份的真实上传、预览、逐字节下载、分享次数、撤销、软删恢复、拒绝删除、内存会话回归通过。
- 桌面 1440×1050、手机 390×844 的概览与文件列表已实际检查；使用长 Key、中文文件和多种类型，页面及工作区没有横向溢出。该检查验证界面呈现，不将后端返回 Key 的表现等同于任意特殊路径写入已验收。
- 早期视觉夹具超出既有 Key 长度限制，且临时脚本先后修正了 DOM 返回值、侧栏动画和滚动可见范围的等待条件；原失败均保留。早期 `make check` 在前端资源重建期间引用了被替换的旧哈希资源，exit 2；随后固定产物，串行重跑合入门禁，不改测试预算或断言。
- 固定前端产物后的完整 `make check` exit 0：格式、vet、integration 类型检查、构建、普通单测及既定 race 全部通过。Race 的 repository/reconcile/auditgovernance 为 161.576/65.934/49.248 秒，thumbnail 为 132.031 秒，REST cache 为 43.722 秒；保留原命令、范围和超时。`python3 cli.py accept` exit 0；`git diff --check` 通过。
- 证据目录：`/tmp/aero-vault-web-product-2AhBj7/`。当前结果见 `15-final-web-check.log`、`16-final-make-check.log`、`18-current-business-browser.log`、`19-current-web-smoke.log`、`21-current-visual-visible-viewport.log` 和 `22-accept.log`；最终截图在 `visual-reviewed-final/`。原失败及更早结果均保留。工具链为 Go 1.27.2、Node 26.13.0、pnpm 10.34.5、Chrome 156。

仅验证本地 SQLite、local FS、合成身份和既有业务脚本覆盖范围；真实 OIDC、外部存储、生产、多桶、Space、大文件流式和新增上传冲突流程不在本轮交付内。未提交、推送或部署。
