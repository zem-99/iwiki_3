#!/usr/bin/env node
/**
 * 分开部署打包
 *   npm run pack:split           # 默认包含 apps/iwiki-api/data（若存在）
 *   npm run pack:split -- --no-data  # 不含数据库
 *   npm run pack:split -- --no-data --skip-build  # CI 已单独构建后仅组装发布包
 */
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const withData = !process.argv.includes('--no-data');
const skipBuild = process.argv.includes('--skip-build');
const apiOut = join(root, 'deploy', 'split-out', 'api');
const webOut = join(root, 'deploy', 'split-out', 'web');

function run(cmd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { cwd: root, stdio: 'inherit' });
}

console.log('=== 编译 ===');
if (skipBuild) {
  for (const output of [join(root, 'apps', 'iwiki-web', 'dist'), join(root, 'apps', 'iwiki-api', 'dist')]) {
    if (!existsSync(output)) throw new Error(`--skip-build requires an existing build output: ${output}`);
  }
  console.log('已使用现有 dist（--skip-build）');
} else {
  run('npm run build -w iwiki-web');
  run('npm run build -w iwiki-api');
}

console.log('=== 后端包 ===');
if (existsSync(apiOut)) rmSync(apiOut, { recursive: true, force: true });
mkdirSync(join(apiOut, 'data'), { recursive: true });

cpSync(join(root, 'apps', 'iwiki-api', 'dist'), join(apiOut, 'dist'), { recursive: true });
mkdirSync(join(apiOut, 'scripts'), { recursive: true });
cpSync(
  join(root, 'apps', 'iwiki-api', 'src', 'scripts', 'research-space-snapshot.py'),
  join(apiOut, 'scripts', 'research-space-snapshot.py')
);
mkdirSync(join(apiOut, 'seed'), { recursive: true });
cpSync(
  join(root, 'docs', 'research-space', 'data', 'c16-test-site-snapshot.json'),
  join(apiOut, 'seed', 'c16-test-site-snapshot.json')
);
cpSync(
  join(root, 'docs', 'research-space', 'data'),
  join(apiOut, 'research-data'),
  { recursive: true }
);

const runtimeBase = JSON.parse(
  readFileSync(join(root, 'deploy', 'package.runtime.json'), 'utf8')
);
const apiPkg = JSON.parse(
  readFileSync(join(root, 'apps', 'iwiki-api', 'package.json'), 'utf8')
);
writeFileSync(
  join(apiOut, 'package.json'),
  JSON.stringify(
    { ...runtimeBase, dependencies: apiPkg.dependencies },
    null,
    2
  ) + '\n',
  'utf8'
);
console.log('package.json 依赖已从 iwiki-api/package.json 同步');
cpSync(join(root, 'deploy', 'split', 'api', 'Dockerfile'), join(apiOut, 'Dockerfile'));
cpSync(join(root, 'deploy', 'split', 'api', 'docker-compose.yml'), join(apiOut, 'docker-compose.yml'));
cpSync(join(root, 'deploy', 'split', 'api', '.env.example'), join(apiOut, '.env.example'));
cpSync(join(root, 'deploy', 'docker', 'daemon.json.example'), join(apiOut, 'daemon.json.example'));
cpSync(join(root, 'deploy', 'split', 'nginx-iwiki-api.conf.snippet'), join(apiOut, 'nginx-iwiki-api.conf.snippet'));

const localData = join(root, 'apps', 'iwiki-api', 'data');
if (withData && existsSync(localData)) {
  cpSync(localData, join(apiOut, 'data'), { recursive: true });
  console.log('已包含本地 data/（含 iwiki.db）');
} else {
  writeFileSync(join(apiOut, 'data', '.gitkeep'), '', 'utf8');
  console.log('data/ 为空目录，请把 iwiki.db 放到服务器 data/ 下');
}

mkdirSync(join(apiOut, 'upload'), { recursive: true });
writeFileSync(join(apiOut, 'upload', '.gitkeep'), '', 'utf8');
const localUpload = join(root, 'apps', 'iwiki-api', 'upload');
if (withData && existsSync(localUpload)) {
  cpSync(localUpload, join(apiOut, 'upload'), { recursive: true });
  console.log('已包含本地 upload/');
}

writeFileSync(
  join(apiOut, 'README.txt'),
  `sse-iwiki 后端（单独部署）
==================

目录:
  dist/       编译后的 API
  data/       SQLite（iwiki.db 放这里，与 IWIKI_DATA_DIR 对应）
  upload/     上传图片（compose 挂载 ./upload → /app/upload）
  .env        配置文件

方式一 Docker（推荐）
  cp .env.example .env && 编辑 .env
  mkdir -p data upload
  docker compose up -d

方式二 直接 Node
  cp .env.example .env && 编辑 .env
  npm install --omit=dev
  node dist/index.js

.env 要点:
  IWIKI_DATA_DIR    指向本目录下 data（容器内默认 /app/data）
  IWIKI_UPLOAD_DIR  指向本目录下 upload（容器内默认 /app/upload，需 volume 持久化）
  OAUTH_REDIRECT_URI  路径模式: https://ssemarket.cn/iwiki/oauth/callback
  OAUTH_REDIRECT_URIS  追加子域: https://iwiki.ssemarket.cn/oauth/callback（OAuth 控制台须登记）
  PUBLIC_WEB_URL       邮件链接根地址，迁移子域后改为 https://iwiki.ssemarket.cn

健康检查: curl http://127.0.0.1:3001/api/health
`,
  'utf8'
);

console.log('=== 前端包 ===');
if (existsSync(webOut)) rmSync(webOut, { recursive: true, force: true });
mkdirSync(webOut, { recursive: true });

cpSync(join(root, 'apps', 'iwiki-web', 'dist'), join(webOut, 'html'), { recursive: true });
cpSync(join(root, 'deploy', 'split', 'web', 'nginx.conf'), join(webOut, 'nginx.conf'));
cpSync(join(root, 'deploy', 'split', 'web', 'nginx-ssemarket-iwiki.conf.snippet'), join(webOut, 'nginx-ssemarket-iwiki.conf.snippet'));
cpSync(join(root, 'deploy', 'split', 'web', 'nginx-iwiki-subdomain.conf.snippet'), join(webOut, 'nginx-iwiki-subdomain.conf.snippet'));

writeFileSync(
  join(webOut, 'README.txt'),
  `sse-iwiki 前端（单独部署）
==================

目录:
  html/         静态文件（给 Nginx root 用）
  nginx.conf    参考配置（/api 反代到后端 3001）

Nginx 部署:
  1. 把 html/ 拷到 /usr/share/nginx/html 或 /opt/iwiki-web
  2. 修改 nginx.conf 里 server_name、proxy_pass
  3. sudo cp nginx.conf /etc/nginx/conf.d/iwiki.conf
  4. sudo nginx -t && sudo systemctl reload nginx

OAuth:
  OAUTH_REDIRECT_URI 填 https://你的前端域名/oauth/callback

注意: 前端请求走同域 /api，由 Nginx 转发到后端，无需改前端代码。
`,
  'utf8'
);

console.log('\n完成:');
console.log(`  后端 → ${apiOut}`);
console.log(`  前端 → ${webOut}`);
if (!withData) console.log('  提示: 需要 data 时直接 npm run pack:split（默认会带上 data/）');
