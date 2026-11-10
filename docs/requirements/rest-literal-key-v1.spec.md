# REST 特殊字符 Key 一致性

## 问题与交付范围

Web 按真实斜线分段并用 `encodeURIComponent` 编码 Key。chi 在 `RawPath` 存在时使用转义路径，否则使用已解码的 `URL.Path`；原 REST wildcard 直接作为对象 Key 使用，可能将转义名称写入数据库，或使按字面 Key 查找、读取、属性操作指向不同对象。上一轮混合中文、`%2F`、`+`、`?`、`#` 的浏览器夹具已复现该问题。

本轮统一 REST 对象 wildcard 到字面 Key 的解析，覆盖同一 helper 的文件读取/写入、属性、版本、缩略图、预签名、恢复、目录和管理删除。保留 FileService 唯一对象入口与原有权限、子资源分派、条件请求和幂等契约。用户继续授权实现，本片允许必要的 REST 内部修改及新增测试；不改 SDK、数据库迁移、Repository/Storage/AI 公共接口、认证协议或全局中间件链，不增加依赖/配置，不提交、推送或部署。

## 解析与兼容契约

- 仅对请求路径进行一次协议解码。区分 chi 已解码 wildcard 与来自 RawPath 的 wildcard，验证非空 RawPath 与 URL.Path 一致；来源不一致、无效转义返回客户端错误，不使用猜测性查找。
- 只派生 Key，不重写 `URL.Path`、`RawPath`、请求 URI 或 chi 参数。签名继续绑定原请求路径；JSON、表单与 query 中的 Key 不走第二次解码。
- 路径中的 `+` 和 `%2B` 均表示字面加号，不采用 query 解码；`%252F` 表示字面 `%2F`，与 `%2F` 表示的真实斜线不同。大小写、Unicode、空格及字面百分号保持不变。
- 不剥除对象值的前导斜线，不 trim 或正规化 Key。`%2Fsecret` 解码为 `/secret`，必须由既有 FileService/Storage 规则拒绝，不能别名到 `secret`；编码的路径穿越同理。解析器不新建业务 Key 校验规则。
- 子资源的后缀分发和裁剪使用同一字面身份。保持旧 PUT/DELETE 的保留后缀分派，不把本轮描述为这些路径的无歧义写入；GET/HEAD 的 `representation=content|thumbnail`、非空 version pin 及旧 thumbnail 优先规则保持不变。
- 幂等首次执行与 replay 授权身份一致，保留现有 fingerprint 格式、缓存记录校验、重新授权及不重复执行。跨修复前后的旧记录若身份不匹配，应失败而非复用到其他对象。
- 历史已存在的转义名称保留其数据库 Key，不自动迁移、重命名或同时尝试另一编码形式。用户可按列表返回的完整原名操作；找不到字面对象时不得回退到编码近邻。
- 管理删除的既有 legacy 路径在组合 bucket 段与 wildcard 后整体解析，防止拼接转义段与字面段形成错误 Key；仍只在 NotFound 时尝试既有兼容路径，并对回退对象独立重新授权。具名 bucket/tenant 参数本身的既有语义保持不变，本轮不泛化命名空间解码。
- 分享/公开资源的 token、slug，以及 S3/WebDAV/MCP 的独立解析不在修改范围。相同 FileService 身份/授权规则继续适用。

## 验收

新增测试先复现旧行为，独立通过 FileService/JSON 路径创建相似 Key，验证内容、返回 DTO 与数据库身份，而非只证明同一路径 PUT/GET 自洽。覆盖规范与 JS 编码、RawPath/已解码路径、literal `%2F` 与斜线、加号与空格、保留后缀、非法前导斜线与穿越、错误 RawPath、幂等和管理/目录操作。

安全测试覆盖 ACL Deny、租户隔离/停用、provider 故障、预签名读取及篡改、精确删除、缩略图缓存身份；保留原测试断言，不用新规则弱化旧授权。运行时 OpenAPI 更新 Key 编码说明。

本地真实浏览器通过现有 UI 上传混合特殊 Key，再按字面前缀查找、下载并比较实际落盘字节、预览、编辑标签/元数据和创建分享；同时验证 literal `%2F` 与真实目录斜线的不同对象互不影响。浏览器继续使用合成 JWT、SQLite/local、独立 profile 和自有进程清理，不改 driver 编码来绕开产品问题。

执行定向普通/race 回归；最终 `make web-check` → `make build` → `make web-smoke`，固定嵌入产物后 `make check` → `python3 cli.py accept`。文档记录实际结果，未验证生产 OIDC、外部存储、Postgres/Qdrant、多副本或第三方代理重写；属性整组覆盖的 CAS 与主包拆分仍是后续工作。

## 本轮实现与验证记录 — 2026-11-06

实现集中在 `internal/api/rest/object_key_path.go` 及其调用方，幂等 replay 使用相同解码来源，运行时 OpenAPI、`docs/api.md` 和 `web/README.md` 同步说明字面 Key 契约。本轮未修改前端业务源码，沿用前三批已实现的 Web 界面与分段编码；旧 Go 测试和断言保持原样，新增十个测试文件、25 个顶层测试。独立安全复核完成，未发现剩余必修问题。

证据根目录为 `/tmp/aero-vault-literal-key-pfYwza/`，保留真实失败、修复和最终验证记录：

- `01-parser-api-red.log` 在旧解析器上复现错读、错写和错删编码近邻；`20-security-red.log` 复现目标被 Deny 时返回近邻的 304；`08-admin-legacy-red.log` 复现旧管理兼容路径组合身份错误。编译失败 `02-parser-api-green.log` 与测试夹具修正过程另行保留，不计为功能 red 或通过。
- 原相关 REST 回归 `07-related-rest-regression.log` 通过；最终新测试及旧管理/幂等定向回归 `10-literal-key-frozen-green.log` 通过。25 个新顶层测试全部通过 race（`30-literal-key-race.log`，4.978s），涵盖对象近邻隔离、错误路径、访问拒绝、租户、预签名、缩略图、幂等和管理回退。
- `31-web-check.log` 通过：98 个测试文件、802 项前端测试、4 项 smoke 驱动测试，以及类型检查和构建。`32-build.log` 与 `33-web-smoke.log` 通过。嵌入资源为 `index-Ds6eKlTV.js` / `index-DGEr6Jwy.css`；Vite 主包超过 500 kB 的既有建议告警保留，未放宽阈值。
- 原业务浏览器回归通过：`34-business-e2e.log`，报告目录 `business-e2e/run-w1Xfz4/`。专项脚本 `literal-key-browser.mjs` 在旧二进制上真实 UI 上传即失败，报告 `literal-key-run-awLdpe/report.json` 显示返回 Key 为转义名称；相同冻结脚本在当前二进制上一次通过，报告 `literal-key-run-GpkFsV/report.json`。
- 专项浏览器完成 15 步：三个对象全部经真实文件选择上传，独立核对返回与列表 Key；混合中文、空白、`%2F`、`+`、`?`、`#` 完整链路正常，`a%2Fb.txt` 与 `a/b.txt` 保持独立。三个实际下载文件字节、206 预览、标签/元数据写后复读与隔离、分享 JSON 原 Key 和零读取计数均通过。90 个已登记请求全部完成，无浏览器或清理错误；1440×1050 与 390×844 截图人工核对通过，无横向溢出。

固定资源后完整 `make check`（`35-make-check.log`）与 `python3 cli.py accept`（`36-cli-accept.log`）均 exit 0。全量普通 REST 测试 75.067s；仓储、对账、审计治理、缩略图及 REST 缓存的规定 race 门禁全部通过，未改变旧测试、预算或阈值。验收工具使用不同链接选项重建二进制后，执行标准 `make build`（`37-delivery-build.log`）恢复交付构建；`delivery.sha256` 核对二进制、嵌入 HTML/JS/CSS 与先前真实浏览器验收时逐字节一致。

浏览器验证使用本地合成 JWT + SQLite/local，不作为生产 OIDC、外部存储或多副本验收；未自动迁移历史编码名称，未提交、推送或部署。
