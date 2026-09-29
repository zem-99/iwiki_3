/**
 * 一条命令同时启动前后端（`npm run dev:all`），Ctrl+C 一起退出。
 *
 * 为什么需要它：
 * - 直接 `npm run dev` 里的 `A & B` 在 Windows 的 cmd 下不是后台并发，会先卡住 API；
 * - API 必须跑在 Node 18 上（better-sqlite3 ABI），Web 用当前 Node 即可；
 * - 进程挂在你自己终端的进程树下，不会被别的会话回收（这正是不该由外部代跑的原因）。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const CANDIDATES = [
  process.env.NODE18_PATH,
  'C:\\nvm4w\\nodejs\\node.exe',
  'C:\\Program Files\\nodejs-18\\node.exe',
  '/usr/bin/node18',
  '/usr/local/bin/node18',
].filter(Boolean);

const node18 = Number(process.versions.node.split('.')[0]) === 18
  ? process.execPath
  : CANDIDATES.find((p) => existsSync(p));

const apiEnv = node18
  ? { ...process.env, PATH: `${path.dirname(node18)}${path.delimiter}${process.env.PATH ?? ''}` }
  : process.env;

console.log(`[dev] API 用 Node：${node18 ?? `当前 ${process.versions.node}（可能因 better-sqlite3 ABI 报错，请装 Node 18）`}`);
console.log('[dev] 启动 API(3001) 与 Web(5173) … Ctrl+C 一起退出');

const children = [
  spawn('npm', ['run', 'dev', '-w', 'iwiki-api'], { stdio: 'inherit', shell: true, env: apiEnv }),
  spawn('npm', ['run', 'dev', '-w', 'iwiki-web'], { stdio: 'inherit', shell: true }),
];

let closing = false;
let alive = children.length;
function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* 已退出 */
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
children.forEach((child, index) => {
  const name = index === 0 ? 'API' : 'Web';
  child.on('exit', (code) => {
    alive -= 1;
    console.log(`[dev] ${name} 已退出（code=${code}）`);
    // 单个退出不连坐：常见场景是端口已被别的实例占用（例如另一个终端里已在跑），
    // 此时另一个服务仍应继续可用；只有全部退出才结束本进程。
    if (alive <= 0) shutdown(code ?? 0);
    else console.log('[dev] 另一个服务继续运行；如需全部停止请按 Ctrl+C');
  });
});
