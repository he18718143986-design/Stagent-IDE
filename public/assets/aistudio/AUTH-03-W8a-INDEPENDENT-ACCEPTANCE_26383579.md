# AUTH-03 + W8a 独立验收报告

- 审查仓库：`he18718143986-design/Stagent-IDE`
- 审查基线：`2a4347ba037cdc3be460a05103316d57236b6771`
- 基线提交：`feat(daemon): enforce system path restrictions and container isolation for previews`
- 提交时间：`2026-12-29T13:11:06Z`
- 审查方式：GitHub 真实文件只读读取、Commit/Actions 元数据检查、调用链与测试源码静态核验
- 仓库写操作：无
- Commit / PR / Merge：均未执行
- 本地测试执行：BLOCKED（当前执行环境无法解析 github.com，无法取得可执行工作副本）

## 1. 总体结论

**AUTH-03：FAIL**

**W8a：FAIL**

**本次证据补齐任务：PARTIALLY COMPLETED；实际负向运行测试、类型检查、Lint、Build 均 BLOCKED / NOT EXECUTED。**

本次确认的主要问题：

1. `readFileFor()` 只检查用户提供的逻辑相对路径是否含 `.git` / `.stagent`，不检查符号链接最终解析目标。仓库内符号链接别名可指向 `.git` 或 `.stagent`，存在读取受保护目录的路径。
2. `real-preview-server.ts` 只进行词法路径包含性检查，后续 `statSync` / `createReadStream` 会跟随符号链接。静态 Preview 存在读取静态根目录之外文件的风险。
3. `attachUrl` 只限制为 loopback HTTP(S)，没有验证该服务是否属于当前候选。任意本机回环服务可能被登记为 `RUNNING`。
4. 真实应用 Preview 的 `waitReady()` 调用没有传 `expectedHeader`；`identityHeader` 也是可选，真实调用没有传入。候选身份校验没有接入实际调用链。
5. `stopAppPreview()` 捕获并吞掉容器停止异常，无法提供停止失败的明确故障证据。
6. `tests/unit/app-preview-runner.test.ts` 中至少四个真实启动场景调用 `startAppPreview()` 时没有传入 `containerHost`，按当前实现会在容器启动前抛 `E_PREVIEW_CONTAINER_BLOCKED`，无法进入这些测试原本想覆盖的探活和停止断言。
7. 当前 HEAD 对应 CI run `52527804233` 失败。Lint、Typecheck、Unit tests、Slow tests 等主要步骤均因 `actions/setup-node@v4` 失败而跳过，不能视为源码测试结果。
8. 根目录未发现 `package-lock.json`、`npm-shrinkwrap.json`、`pnpm-lock.yaml` 或 `bun.lock`；CI 使用 `setup-node` 的 npm cache 并运行 `npm ci`。缺锁文件是 CI 环境配置风险，但由于本次无法取得 job log，不能把它认定为 `setup-node` 失败的已证实根因。

## 2. 基线与证据完整性

### 2.1 Commit 基线

GitHub `main` HEAD 与任务指定 SHA 一致：

`2a4347ba037cdc3be460a05103316d57236b6771`

提交信息：

`feat(daemon): enforce system path restrictions and container isolation for previews`

Commit URL：

https://github.com/he18718143986-design/Stagent-IDE/commit/2a4347ba037cdc3be460a05103316d57236b6771

本报告以下代码判断均绑定该 Commit，不将其他分支或后续提交证据混入。

### 2.2 关键文件 Blob SHA

| 文件 | Blob SHA |
|---|---|
| `daemon/server.ts` | `ea991b8384f62c55be4c97584ddf378c2899b6b4` |
| `daemon/editor/worktree-files.ts` | `6eac350ba266687f0bb020c3de2a97b5441c7a8b` |
| `daemon/mcp/path-resolver.ts` | `98bbfacca3142703e4d1aea464534eeeeb0736fc` |
| `daemon/mcp/http-server.ts` | `a393521436a3d48beec256bba89cf3b511a76729` |
| `daemon/supervisor/preview/types.ts` | `e2bcf4ba68135d3ef73b2b29c275a95dd5ef8d11` |
| `daemon/supervisor/preview/app-runner.ts` | `1bfe8df2ec1a22d6e3faaf40ef6aa30911b43845` |
| `daemon/supervisor/preview/real-preview-server.ts` | `d18aabd507c57297573c362c25dc3795e6bc42b0` |
| `tests/daemon/worktree-files.test.ts` | `96ed6910ca7fe1182fdcc36c7dbf8dfeb67ffd55` |
| `tests/daemon/server.test.ts` | `1b480d8f11fb5401585f9a4b034021e6f48c6052` |
| `tests/unit/mcp-http-endpoint.test.ts` | `9100997b4ab630c64b5cea0f5fda1d1b6990e01e` |
| `tests/unit/app-preview-runner.test.ts` | `4834dc2060ea6818120bae8538b4b09846418023` |
| `.github/workflows/ci.yml` | `e29b6607acfe60f31783c055074fe1400b738bbf` |
| `src/lib/daemon-api.ts` | `66d0881b057d9bf107888a7b44f7d5f4b7f83a8a` |
| `src/components/layout/OpenProjectEntry.tsx` | `239d3ad17afd34e12540e563f13034d7fdcb752e` |

## 3. AUTH-03 文件与调用入口验收

### A03-01：Session Relaunch 停用

**状态：代码 PASS；负向测试 NOT VERIFIED**

证据：

- `daemon/server.ts:4696-4711`（handler）
- `daemon/server.ts:5934-5941`（HTTP 路由）
- `src/lib/daemon-api.ts:445-460`（前端 API stub）

当前 POST 返回 410 和 `E_SESSION_RELAUNCH_DISABLED`；其他方法返回 405。handler 不返回 session token 或 launchUrl。

前端 `relaunchCurrentSession()` 也不发起请求，而是直接抛出 410 错误。

未发现针对真实 Daemon HTTP 路由的专门负向测试，因此不把“代码可见”提升为端到端测试 PASS。

### A03-02：Health / Status

**状态：代码 PASS；测试部分 PASS**

证据：

- `daemon/server.ts:5903-5929`
- `tests/daemon/server.test.ts:100-125`

`GET /health` 只返回 `{ status }`；`GET /api/status` 在返回 pid、port、repoRoot、branch 和 activeContracts 前要求主 Session Bearer。现有 server 测试覆盖了无 token 401 和有效 token 成功。

尚未发现错误 token、query token 的完整负向组合测试。

### A03-03：主 Session Bearer 校验

**状态：代码 PASS；负向矩阵 NOT VERIFIED**

证据：

- `daemon/server.ts:2618-2630`：`isAuthorized()` 只读取 Authorization Bearer，不接受 query token。
- `daemon/server.ts:7055-7064`：`/api/worktree/files` 路由先执行 `isAuthorized()`。
- `daemon/server.ts:3635-3695`：读写处理器。

GET 和 POST 都在进入文件处理器前经过主 Session 鉴权。

### A03-04：`.git` / `.stagent` 读取保护

**状态：FAIL**

证据：

- `daemon/editor/worktree-files.ts:12-13`：系统目录名清单。
- `daemon/editor/worktree-files.ts:91-108`：`readFileFor()`。
- `daemon/mcp/path-resolver.ts:180-300`：符号链接检查只保证最终路径留在 Worktree 内。
- `tests/daemon/worktree-files.test.ts:25-80`：测试只覆盖直接写 `.git/config`、越界写入和普通读取，没有覆盖受保护目录读取及符号链接别名。

`readFileFor()` 的顺序：

1. `resolveSafeWorktreePath(root, target)`。
2. 检查返回的 `relativePath` 是否直接含 `.git` 或 `.stagent`。
3. 对 `absolutePath` 调用 `statSync()` 和 `readFileSync()`。

路径解析器允许指向 Worktree 内部的符号链接。若：

```text
repo/
  .git/config
  safe-alias -> .git
```

读取 `safe-alias/config` 时，逻辑 `relativePath` 不含 `.git`，但文件系统读取会跟随链接到 `.git/config`。

对 `.stagent` 存在同类风险。

此外，读取拒绝分支没有像写入拒绝那样调用 `recordViolation()`。当前无法证明该读取违规会产生所要求的审计记录。

必须以临时测试夹具实际复现；本次因不能运行代码，运行时利用结果为 NOT EXECUTED，但静态实现缺陷足以判定 FAIL。

### A03-05：路径解析器越界保护

**状态：代码部分 PASS；受保护目录别名隔离 FAIL**

证据：

- `daemon/mcp/path-resolver.ts:18-20`：Worktree 包含性。
- `daemon/mcp/path-resolver.ts:27-115`：符号链接目标检查、循环和最大跳数。
- `daemon/mcp/path-resolver.ts:140-300`：绝对路径、`..`、路径段遍历与链接检查。

该实现主要解决“不能逃出 Worktree”，并不等价于“不能通过内部符号链接别名读取 `.git/.stagent`”。

因此不能把路径解析器的越界防护 PASS 当作系统目录保护 PASS。

### A03-06：MCP Bearer 与权限隔离

**状态：生产代码接线 PASS；端到端负向证据 NOT VERIFIED**

证据：

- `daemon/server.ts:2618-2655`：`isAuthorized()` 与 `isMcpAuthorized()`。
- `daemon/server.ts:760-764`：生产构造 `McpHttpServer` 时注入 `isMcpAuthorized`。
- `daemon/server.ts:6670-6682`：`/api/mcp` 路由执行 MCP Bearer 验证。
- `daemon/mcp/http-server.ts:180-230`：只允许已注册工具；Gateway 不存在时返回 `E_MCP_GATEWAY_UNAVAILABLE`。
- `tests/unit/mcp-http-endpoint.test.ts:450-553`：测试了模拟双轨认证、MCP token 不得访问管理 API，以及 worker adapter 注入 MCP token。

注意：测试中管理 API 双轨验证使用模拟 HTTP server，不是完整的真实 Daemon 路由端到端测试。生产代码本身存在主路由鉴权，但还需要真实 Daemon 测试证明权限边界。

### A03-07：MCP CORS

**状态：代码 PASS；负向测试 NOT VERIFIED**

证据：

- `daemon/mcp/http-server.ts:55-90`：默认 allowlist 为空。
- `daemon/mcp/http-server.ts:260-310`：未知 Origin 的普通请求和 OPTIONS 返回 403；不反射 Origin；无 Origin 的请求继续 Bearer 鉴权。

未找到明确覆盖未知 Origin、OPTIONS、无 Origin + 缺失 Bearer 的测试。

### A03-08：前端重开入口

**状态：部分代码 PASS；旧入口完全移除 NOT VERIFIED**

证据：

- `src/lib/daemon-api.ts:445-460`：无钥匙 relaunch API stub 直接抛 410。
- `src/components/layout/OpenProjectEntry.tsx:55-65`：展示本机 CLI 命令。
- `src/components/layout/OpenProjectEntry.tsx:100-130`：带现有 token 的打开项目流程调用 `openWorkspaceByPath()`，再使用返回的 launchUrl 导航。
- `src/components/layout/OpenProjectEntry.tsx:260-290`：无 token 时显示已停用说明和复制 CLI 命令控件。

说明：`launchUrl` 仍用于已鉴权的打开工作区流程，不等同于旧的无钥匙 `/api/session/relaunch`。但没有找到测试证明旧 API 不会从其他前端调用路径被调用，因此“所有旧入口已清除”仍 NOT VERIFIED。

## 4. W8a 文件与调用入口验收

### W8A-01：镜像 Digest 校验

**状态：代码 PASS；负向测试 NOT VERIFIED**

证据：

- `daemon/supervisor/preview/types.ts:15-43`

实现要求不可变 `@sha256:<64 hex>` digest，并拒绝 `ide-verification` 镜像。

未发现对 null、空值、tag、错误长度和 verification 镜像的实际负向运行记录。

### W8A-02：无容器宿主时 fail-closed

**状态：代码 PASS**

证据：

- `daemon/supervisor/preview/app-runner.ts:250-330`

`startAppPreview()` 在没有 `containerHost` 时抛出 `PreviewContainerBlockedError`，digest 不合规也会阻断；没有宿主机 spawn fallback。

### W8A-03：真实 Daemon 调用链

**状态：fail-closed 代码 PASS；容器执行能力未完成；身份绑定 FAIL**

证据：

- `daemon/server.ts:1800-1945`。
- `daemon/server.ts:1868-1895`：真实应用路径调用 `startAppPreview()` 时只传 `contractId`、`worktreeDir`、`port`，没有 `containerHost`。
- `daemon/server.ts:1896-1900`：`waitReady()` 只传 `getStderr`，没有 `expectedHeader`。
- `daemon/supervisor/preview/app-runner.ts:275-325`：容器宿主缺失会先抛错。

当前真实应用启动路径应当返回 `ERROR` 并广播错误状态；没有容器宿主时不会进入探活阶段。这符合 W8a fail-closed 的基本目标，但不代表 W8b 的容器执行能力已经落地。

同时，未来容器宿主接入后，真实调用仍未传候选身份 Header，因此身份校验依旧不成立。

### W8A-04：停止失败的可观测性

**状态：FAIL**

证据：

- `daemon/supervisor/preview/app-runner.ts:405-435`

`stopAppPreview()` 对容器停止和宿主进程停止异常均使用空 `catch`。容器停止失败会被吞掉，调用者无法获知停止失败或确认资源已回收。

### W8A-05：静态 Preview 符号链接越界

**状态：FAIL**

证据：

- `daemon/supervisor/preview/real-preview-server.ts:75-100`：只做 `path.resolve()` 词法包含性判断。
- `daemon/supervisor/preview/real-preview-server.ts:260-305`：使用 `existsSync()`、`statSync()` 和 `createReadStream()`，会跟随文件系统符号链接。
- `daemon/server.ts:1920-1932`：没有启动脚本时使用静态目录回退并挂载静态 Preview。

例如静态根目录内 `exposed -> /outside/static-root`，请求 `/exposed/secret.txt` 时，词法路径仍在静态根目录内，但 `statSync` 和读取流可能访问根目录之外的目标。

### W8A-06：attachUrl 候选身份绑定

**状态：FAIL**

证据：

- `daemon/supervisor/preview/real-preview-server.ts:105-130`：只限制 `http(s)` 和 loopback 主机。
- `daemon/supervisor/preview/real-preview-server.ts:210-235`：attach 成功后直接登记 `RUNNING`。
- `daemon/server.ts:1808-1818`：显式 `attachUrl` 路径直接调用挂载。

没有检查该回环服务是否属于当前候选，也没有要求候选身份 Header。因此本机其他服务可以被误登记为候选 Preview。

### W8A-07：现有 app-runner 测试与实现不兼容

**状态：FAIL（静态调用兼容性）；实际运行 NOT EXECUTED**

证据：

- `tests/unit/app-preview-runner.test.ts:340-480`。
- `daemon/supervisor/preview/app-runner.ts:275-315`。

至少四个测试场景（正常启动、启动超时、外来 200 监听、停止后端口释放）调用 `startAppPreview()` 时未传入 `containerHost`。

按当前实现，这些测试在 `startAppPreview()` 内先抛 `E_PREVIEW_CONTAINER_BLOCKED`，不会进入它们期望测试的 `waitReady()` 或停止路径。

“无脚本”测试在选择命令阶段先抛 `E_APP_PREVIEW_NO_COMMAND`，与 containerHost 无关。

本次未执行 Vitest，因此未报告实际失败数。

## 5. 负向测试矩阵状态

状态说明：

- `FAIL`：源码检查已确认不满足验收条件。
- `NOT VERIFIED`：缺少可执行测试证据。
- `BLOCKED`：本次环境无法执行。

### AUTH-03

| Test ID | 项目 | 状态 | 说明 |
|---|---|---|---|
| N-A03-01 | 无 token POST `/api/session/relaunch` | NOT VERIFIED | handler 静态返回 410；无真实路由负向运行记录 |
| N-A03-02 | GET/PUT/DELETE relaunch | NOT VERIFIED | handler 静态返回 405；无运行记录 |
| N-A03-03 | 错误 token / query token `/api/status` | NOT VERIFIED | 代码只认 Bearer；现有测试只覆盖缺失 token 与有效 token |
| N-A03-04 | 无 token GET worktree files | 部分 PASS | 现有测试覆盖 401 |
| N-A03-05 | 直接读取 `.git/config` | NOT VERIFIED | 测试覆盖写入，不覆盖读取 |
| N-A03-06 | 直接读取 `.stagent` | NOT VERIFIED | 无读取负向测试 |
| N-A03-07 | 符号链接别名读取 `.git` | FAIL | 逻辑路径黑名单可绕过 |
| N-A03-08 | 符号链接别名读取 `.stagent` | FAIL | 同上 |
| N-A03-09 | `../` / 绝对路径读取 | NOT VERIFIED | 当前测试覆盖写入路径，不是读取路径 |
| N-A03-10 | 外部 / 悬空 / 循环符号链接读取 | NOT VERIFIED | 路径解析器有静态防护；缺少读入口实际测试 |
| N-A03-11 | MCP 缺失 / 错误 Bearer | 部分 PASS | 服务层单测覆盖；真实 Daemon 路由需补测 |
| N-A03-12 | MCP token 访问管理 API | 部分 PASS | 有模拟双轨测试；需真实 Daemon 端到端测试 |
| N-A03-13 | 未授权 Origin / OPTIONS | NOT VERIFIED | 未找到对应 CORS 负向测试 |
| N-A03-14 | 无 Origin 仍要求 Bearer | NOT VERIFIED | 代码路径成立，缺少运行证据 |

### W8a

| Test ID | 项目 | 状态 | 说明 |
|---|---|---|---|
| N-W8A-01 | containerHost 缺失 | 代码 PASS；运行 NOT VERIFIED | 静态逻辑抛 `E_PREVIEW_CONTAINER_BLOCKED` |
| N-W8A-02 | digest 缺失 | NOT VERIFIED | 校验逻辑存在 |
| N-W8A-03 | digest 非法 | NOT VERIFIED | 校验逻辑存在 |
| N-W8A-04 | verification 镜像 | NOT VERIFIED | 校验逻辑存在 |
| N-W8A-05 | Docker 不可用 | BLOCKED | 本次未执行容器环境测试 |
| N-W8A-06 | HTTP 非 2xx | NOT VERIFIED | 探活逻辑静态检查为 2xx |
| N-W8A-07 | 外来 200 无身份 Header | FAIL | 真实调用未传 expectedHeader |
| N-W8A-08 | 候选身份不匹配 | FAIL | 真实调用未传 expectedHeader |
| N-W8A-09 | 候选身份 Header 缺失 | FAIL | 真实调用未传 expectedHeader |
| N-W8A-10 | 静态文件符号链接越界 | FAIL | 词法路径检查不防符号链接 |
| N-W8A-11 | 静态目录符号链接越界 | FAIL | 同上 |
| N-W8A-12 | 非回环 attachUrl | 代码 PASS；运行 NOT VERIFIED | 静态检查限制 loopback |
| N-W8A-13 | attach 到其他本机服务 | FAIL | 仅验证 loopback，不验证候选身份 |
| N-W8A-14 | 启动失败 / 停止失败资源回收 | FAIL | 停止异常被吞；实际容器资源测试未执行 |

## 6. 现有测试兼容性

| 测试文件 | 已有覆盖 | 缺口 |
|---|---|---|
| `tests/daemon/worktree-files.test.ts` | 无 token GET 401；直接写 `.git` 被拒；越界写入被拒 | 系统目录读取、符号链接别名、外部读取 |
| `tests/daemon/server.test.ts` | `/health` 最小响应；`/api/status` 无 token 401 | relaunch 负向矩阵 |
| `tests/unit/mcp-http-endpoint.test.ts` | 服务层 Bearer；模拟 MCP token / Session token 权限隔离；worker token 注入 | CORS；真实 Daemon 完整路由 |
| `tests/unit/app-preview-runner.test.ts` | 旧进程启动、探活 Header、超时、外来监听和停止逻辑的测试设计 | 调用未传 `containerHost`，与新 fail-closed 实现不兼容 |

## 7. CI / Build / Lint / Typecheck 证据

### 7.1 GitHub Actions

当前 HEAD 对应 CI run：

https://github.com/he18718143986-design/Stagent-IDE/actions/runs/52527804233

- Run ID：`52527804233`
- Workflow：`CI`
- Event：`push`
- Branch：`main`
- Commit：`2a4347ba037cdc3be460a05103316d57236b6771`
- Conclusion：`failure`
- Created：`2026-12-29T13:11:09Z`
- Updated：`2026-12-29T13:21:34Z`

关键 Job：

| Job | 结果 | 关键步骤 |
|---|---|---|
| Detect code changes | success | 分类成功 |
| Docs check | failure | `actions/setup-node@v4` 失败；npm install / docs check 跳过 |
| Lint (ubuntu-latest) | failure | `actions/setup-node@v4` 失败；Lint 跳过 |
| Typecheck (ubuntu-latest) | failure | `actions/setup-node@v4` 失败；Typecheck 跳过 |
| Unit tests (ubuntu-latest) | failure | `actions/setup-node@v4` 失败；Unit tests 跳过 |
| Slow tests (ubuntu-latest) | failure | `actions/setup-node@v4` 失败；Slow tests 跳过 |
| macOS validation | failure | setup-node 失败；测试步骤跳过；聚合步骤失败 |
| Windows Lint / Unit / Slow / Typecheck | failure | setup-node 失败；对应执行步骤跳过 |
| Candidate archive + Draft 2020-12 conformance | success | 与本次 AUTH-03/W8a 无关 |

Job 链接示例：

- Ubuntu Lint：https://github.com/he18718143986-design/Stagent-IDE/actions/runs/52527804233/job/162513333384
- Ubuntu Typecheck：https://github.com/he18718143986-design/Stagent-IDE/actions/runs/52527804233/job/162513333461
- Ubuntu Unit tests：https://github.com/he18718143986-design/Stagent-IDE/actions/runs/52527804233/job/162513333465
- macOS validation：https://github.com/he18718143986-design/Stagent-IDE/actions/runs/52527804233/job/162513333471

本次可读取到 job step 状态，但不能读取原始 job log，因此无法确认 `setup-node` 的具体错误文本。

### 7.2 包管理与锁文件

已读取 `package.json`，脚本包括：

- `test`: `vitest run`
- `lint`: `eslint .`
- `typecheck`: `tsc --noEmit`
- `build`: `vite build`

`.github/workflows/ci.yml` 使用：

- `actions/setup-node@v4`，`node-version: 22`，`cache: npm`
- `npm ci`

GitHub 根目录列表未发现：

- `package-lock.json`
- `npm-shrinkwrap.json`
- `pnpm-lock.yaml`
- `bun.lock`

这与 `cache: npm` 和 `npm ci` 的工作流配置存在锁文件前置条件风险。由于无法读取 `setup-node` 原始日志，根因只能标记 NOT VERIFIED，不能认定已证实。

### 7.3 本次实际执行能力

尝试在审查容器中获取只读工作副本：

`git clone --depth 1 --branch main https://github.com/he18718143986-design/Stagent-IDE.git /tmp/stagent-ide-audit`

实际结果：

`fatal: unable to access 'https://github.com/he18718143986-design/Stagent-IDE.git/': Could not resolve host: github.com`

因此：

- Vitest：BLOCKED / NOT EXECUTED
- TypeScript typecheck：BLOCKED / NOT EXECUTED
- ESLint：BLOCKED / NOT EXECUTED
- Build：BLOCKED / NOT EXECUTED
- 本地 Docker / Preview 负向测试：BLOCKED / NOT EXECUTED

没有编造任何退出码、测试数量或测试通过记录。

## 8. FAIL 清单

### AUTH-03

- `FAIL-A03-01`：内部符号链接别名可绕过 `.git` / `.stagent` 逻辑路径黑名单。
- `FAIL-A03-02`：读取系统保护目录的拒绝审计记录未得到证明；当前读取拒绝路径没有调用 `recordViolation()`。

### W8a

- `FAIL-W8A-01`：候选身份 Header 未接入真实 `waitReady()` 调用。
- `FAIL-W8A-02`：静态 Preview 路径没有符号链接最终目标包含性校验。
- `FAIL-W8A-03`：loopback `attachUrl` 未验证是否属于当前候选。
- `FAIL-W8A-04`：`stopAppPreview()` 吞掉容器停止异常，资源回收失败不可观测。
- `FAIL-W8A-05`：现有 runner 测试启动调用未注入必需 `containerHost`，与当前实现不兼容。

## 9. BLOCKED / NOT VERIFIED 清单

### BLOCKED

- 无法在当前容器中 clone GitHub 仓库。
- 无法执行 Vitest、Typecheck、Lint、Build。
- 无法运行真实 Docker Preview、端口探活、资源回收和符号链接 HTTP 负向测试。
- 无法取得 GitHub Actions job 原始日志。

### NOT VERIFIED

- relaunch 路由全部 HTTP 方法的真实响应矩阵。
- 错误 token / query token 的完整 API 负向矩阵。
- `.git/.stagent` 直接读取拒绝及审计记录。
- 路径解析器在 Windows 上的真实行为。
- MCP CORS 的实际 Origin / OPTIONS 行为。
- MCP token 在真实 Daemon 管理路由上的端到端隔离。
- Preview digest 所有负向输入的实际运行结果。
- 非 2xx、身份 Header 缺失和不匹配的实际探活运行结果。
- Preview 真实容器停止失败时的资源残留状态。
- 当前 CI `setup-node` 失败的具体错误原因。
- Build 结果。

## 10. 最小后续修复建议（不构成实施授权）

以下仅作为问题定位建议，不授权修改：

1. 文件读取：对最终解析目标实施系统目录保护；不能只检查逻辑相对路径。同步处理符号链接替换竞态，并为读取拒绝增加可审计事件。
2. 静态 Preview：在打开文件前校验最终 realpath 与静态根目录的包含关系；对目录和文件符号链接采用一致策略。
3. 候选身份：将候选 SHA / 身份值从候选启动配置一路绑定到容器环境和探活响应；真实调用必须强制传入 `expectedHeader`，不得允许身份校验静默缺省。
4. attachUrl：限制 loopback 之外，还要证明目标端口与当前候选实例绑定；不能仅凭回环地址和 2xx 登记 RUNNING。
5. 停止资源：停止失败必须传播或写入明确的 BLOCKED / CLEANUP_FAILED 证据，不得吞异常。
6. 测试：更新测试设计以注入受控 PreviewContainerHost mock，并确保测试实际进入探活阶段；补齐系统目录符号链接和静态 Preview 越界负向测试。
7. CI：先确认缺失锁文件与 `setup-node` 失败的关系，再恢复可重复依赖安装和真实 CI 测试。

## 11. 最终验收决定

**AUTH-03 = FAIL**

**W8a = FAIL**

**Phase 0 / Release 状态不因本报告而解除 BLOCKED。**

本报告只确认本次只读静态审查所得结论。实际负向运行测试、macOS 真机、Docker 容器、完整 CI 仍需后续独立证据。

未修改任何仓库文件；未创建 Commit、PR；未批准、合并或发布。
