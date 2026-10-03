# C01 工具链与真实基线

> 分支：`codex/research-c01-toolchain-baseline`
>
> 基线起点：`c5771af0d6d1231002647f1372f4b0385c84669b`
>
> 执行环境：Windows PowerShell

## 1. 范围

本任务只验证仓库要求的 Node 版本、按 lockfile 安装依赖、真实 build 与仓库现有测试。没有开发科研业务，没有升级依赖，没有新增 ORM，也没有改写 package scripts。

## 2. Node / npm

| 项目 | 结果 |
|---|---|
| 仓库约束 | 根 `package.json` 要求 Node `18.x`；`.nvmrc` 固定 `18.20.2` |
| 系统默认环境 | Node `v22.19.0`，npm `10.9.3`；不满足仓库 Node 约束 |
| 本机版本管理器 | 未发现可用的 NVM4W、nvm、fnm、Volta、nvs 或 Nodist，也未在仓库脚本列出的常见路径发现 Node 18 |
| C01 使用环境 | Node.js 官方 Windows x64 便携包 `v18.20.2`，内置 npm `10.5.0`；只在 C01 命令进程中前置 `PATH`，没有替换系统 Node |
| 下载来源 | `https://nodejs.org/dist/v18.20.2/node-v18.20.2-win-x64.zip` |
| 校验来源 | `https://nodejs.org/dist/v18.20.2/SHASUMS256.txt` |
| SHA-256 | `1b7dde318fad3110db1d597184e78d327816e61eef340323765d86f7481babe6`，与官方清单匹配 |

验证命令的有效输出：

```text
node --version => v18.20.2
npm --version  => 10.5.0
```

便携工具链位于 C01 worktree 的临时 `.toolchains/`，不属于交付文件且不得提交。

## 3. 依赖安装

仓库根存在 `package-lock.json`。安装使用 lockfile 驱动的 `npm ci`，没有运行 `npm update`，也没有手工修改 package 清单或 lockfile。

执行形式：

```powershell
$nodeRoot = '<C01-worktree>\.toolchains\node-v18.20.2-win-x64'
$env:Path = "$nodeRoot;$env:Path"
& "$nodeRoot\npm.cmd" ci --no-audit --no-fund
```

最终结果：**成功（exit 0）**，`added 482 packages in 3m`。`package.json` 与 `package-lock.json` 均未变化。

安装阶段已观察到以下 lockfile 依赖的 engine 警告：

| 包 | 声明的 Node 要求 | C01 Node |
|---|---|---|
| `@hono/node-server@2.1.1` | `>=20` | `18.20.2` |
| `entities@8.0.0` | `>=20.19.0` | `18.20.2` |
| `happy-dom@18.0.1` | `>=20.0.0` | `18.20.2` |
| `marked@16.4.2` | `>=20` | `18.20.2` |
| `pdfjs-dist@6.3.289` | `>=22.13.0 || >=24` | `18.20.2` |

其中 `happy-dom` 是根开发依赖，`pdfjs-dist` 是 `@sse/ui` 的直接依赖；其余为 lockfile 中的直接或传递依赖。仓库自身同时要求 Node 18，这是一项需要后续维护者处理的版本约束冲突。本任务不升级或降级任何包。

## 4. 已确认的 package scripts

| 范围 | 命令 | 实际脚本 |
|---|---|---|
| 根 | `npm run build` | `npm run build:web && npm run build:api` |
| Web | `npm run build -w iwiki-web` | `vue-tsc -b && vite build` |
| API | `npm run build -w iwiki-api` | `tsc` |
| UI | `npm run build -w @sse/ui` | `vite build && vue-tsc --emitDeclarationOnly` |
| MCP | `npm run typecheck -w @iwiki/iwiki-mcp` | `tsc --noEmit` |
| lint | 无 | 根和各 workspace 均未配置 `lint` script |
| test | 无统一入口 | 根和各 workspace 均未配置 `test` script |

根 `build` 不包含 `@sse/ui` 的独立 build，也不包含 MCP typecheck；它只执行 Web 与 API build。

## 5. Build 基线

执行命令：

```powershell
npm.cmd run build
```

结果：**成功（exit 0）**。

- Web：`vue-tsc -b` 与 `vite build` 均通过。
- API：`tsc` 通过。
- Web build 仅报告现有的 dynamic-import 与 chunk-size 警告，没有编译错误。
- 根 `build` 按脚本定义没有执行 `@sse/ui` 独立 build 或 MCP typecheck；本基线不把未执行项写成通过。

## 6. Test 基线

仓库共发现 11 个 `.test.ts`，没有 `.spec.ts`：

- `apps/iwiki-api/src/services/agent/context-compactor.test.ts`
- `apps/iwiki-api/src/services/agent/run-store.test.ts`
- `apps/iwiki-api/src/services/agent/user-memory.test.ts`
- `apps/iwiki-api/src/services/ai-rag-permission.test.ts`
- `apps/iwiki-api/src/services/permission.test.ts`
- `apps/iwiki-api/src/services/permissions-reset.test.ts`
- `apps/iwiki-web/src/composables/wiki/useYjsCollab.diff.test.ts`
- `apps/iwiki-web/src/services/agent-stream.test.ts`
- `packages/sse-ui/src/markdown/md-roundtrip.test.ts`
- `packages/sse-ui/src/markdown/video-embed.test.ts`
- `packages/sse-ui/src/utils/pm-text-offset.test.ts`

这些测试使用 Node 内置 `node:test`，TypeScript 由仓库已有的 `tsx` 执行。API 的 SQLite 集成测试各自把 `IWIKI_DATA_DIR` 指向系统临时目录，不会使用仓库业务数据库。

从仓库根一次性把 11 个测试路径交给同一个 `node --import tsx --test` 命令时，Web 测试有 1 个文件级失败：根工作目录没有加载 `apps/iwiki-web` 自己的 alias/tsconfig 解析上下文。这不是测试断言失败。改为在每个 workspace 中执行后，结果如下：

| 工作目录 | 命令形式 | 结果 |
|---|---|---|
| `apps/iwiki-api` | `node --import tsx --test src/services/agent/context-compactor.test.ts src/services/agent/run-store.test.ts src/services/agent/user-memory.test.ts src/services/ai-rag-permission.test.ts src/services/permission.test.ts src/services/permissions-reset.test.ts` | **80/80 通过** |
| `apps/iwiki-web` | `node --import tsx --test src/composables/wiki/useYjsCollab.diff.test.ts src/services/agent-stream.test.ts` | **12/12 通过** |
| `packages/sse-ui` | `node --import tsx --test src/markdown/md-roundtrip.test.ts src/markdown/video-embed.test.ts src/utils/pm-text-offset.test.ts` | **15/15 通过** |

合计：**107/107 个测试断言通过，无断言失败**。后续若补统一 test script，应按 workspace 保留各自解析上下文，不能简单地在根目录拼接全部测试路径。

## 7. Lint 基线

根和所有 workspace 都没有 `lint` script，也未发现已配置的统一 lint 命令。因此本任务没有虚构 lint 通过结果，也没有为了 C01 引入 ESLint 或其他工具。

## 8. Git 影响

- `package.json` 与 `package-lock.json` 未由 C01 修改。
- `node_modules/`、构建产物和临时数据库均不进入 commit。
- `.toolchains/` 是经官方 SHA-256 校验的临时 Node 运行时，不进入 commit，并在交付前清理。
- C01 预期只提交本文与 `docs/research-space/handoffs/C01.md`。
- 所有 Git 操作仅限本地；未执行任何 push、远程分支/tag、PR/MR、release 或远程 API 写入。

## 9. 结论与风险

1. Node `18.20.2` 可以通过官方便携发行版精确复现，不需要修改系统 Node。
2. 仓库声明 Node 18，但若干锁定依赖声明 Node 20/22；即使当前 build/test 可以运行，这些 engine 警告也不能忽略。
3. 仓库缺少统一的 `test` 和 `lint` script；后续 Gate 应使用本文记录的显式测试命令，不能把“没有脚本”误报为通过。
4. 当前真实基线是：lockfile 安装成功、根 build 成功、现有测试在正确 workspace 上 107/107 通过；lint 因没有配置而不存在通过结论。
