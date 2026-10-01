/**
 * 用 Node 18 运行 npm 脚本（API 必须跑在 Node 18 上）。
 *
 * 背景：better-sqlite3 原生模块是按 Node 18（NODE_MODULE_VERSION 108）编译的，
 * 用 Node 22 启动 API 会直接 ERR_DLOPEN_FAILED：
 *   "was compiled against a different Node.js version using NODE_MODULE_VERSION 108.
 *    This version of Node.js requires NODE_MODULE_VERSION 127."
 *
 * 这里做三件事：
 * 1) 当前就是 Node 18 → 直接跑；
 * 2) 不是 → 找到本机 Node 18（NODE18_PATH 或 nvm4w 常见路径），把它的目录前置到 PATH 再跑 npm，
 *    这样 npm 及其子进程（tsx watch）都跑在 Node 18 上；
 * 3) 找不到 Node 18 → 打印可复制的修复命令后退出，避免看到一屏 ABI 报错。
 *
 * 用法：node scripts/run-with-node18.mjs run dev -w iwiki-api
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const REQUIRED_MAJOR = 18;
const args = process.argv.slice(2);
const currentMajor = Number(process.versions.node.split('.')[0]);

const CANDIDATES = [
  process.env.NODE18_PATH,
  'C:\\nvm4w\\nodejs\\node.exe',
  'C:\\Program Files\\nodejs-18\\node.exe',
  '/usr/bin/node18',
  '/usr/local/bin/node18',
  '/usr/bin/node',
].filter(Boolean);

function runWithNode18(nodePath) {
  const nodeDir = path.dirname(nodePath);
  const env = {
    ...process.env,
    PATH: `${nodeDir}${path.delimiter}${process.env.PATH ?? ''}`,
  };
  console.log(`[env] 用 Node 18 启动：${nodePath}`);
  const child = spawn('npm', args, { stdio: 'inherit', env, shell: true });
  child.on('exit', (code) => process.exit(code ?? 0));
  child.on('error', (error) => {
    console.error('[env] 启动失败：', error.message);
    process.exit(1);
  });
}

if (currentMajor === REQUIRED_MAJOR) {
  console.log(`[env] 当前 Node ${process.versions.node}，直接用。`);
  runWithNode18(process.execPath);
} else {
  const node18 = CANDIDATES.find((p) => existsSync(p));
  if (!node18) {
    console.error(
      [
        '',
        `[env] 当前 Node 是 v${process.versions.node}，但 API 需要 Node ${REQUIRED_MAJOR}.x`,
        '      （better-sqlite3 原生模块按 Node 18 编译，换版本会 ERR_DLOPEN_FAILED）',
        '',
        '      请任选一种方式：',
        '      1) 安装/切换到 Node 18：nvm install 18 && nvm use 18',
        '      2) 指定已有的 Node 18 路径后重试：',
        '         Git Bash:  NODE18_PATH=/c/nvm4w/nodejs/node.exe npm run dev:api',
        '         PowerShell: $env:NODE18_PATH="C:\\nvm4w\\nodejs\\node.exe"; npm run dev:api',
        '',
      ].join('\n')
    );
    process.exit(1);
  }
  runWithNode18(node18);
}
