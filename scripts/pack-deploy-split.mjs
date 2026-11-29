#!/usr/bin/env node
/**
 * 分开部署打包
 *   npm run pack:split           # 默认包含 apps/iwiki-api/data（若存在）
 *   npm run pack:split -- --no-data  # 不含数据库
 */
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const withData = !process.argv.includes('--no-data');
const apiOut = join(root, 'deploy', 'split-out', 'api');
const webOut = join(root, 'deploy', 'split-out', 'web');

function run(cmd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { cwd: root, stdio: 'inherit' });
}

console.log('=== 编译 ===');
run('npm run build -w iwiki-web');
run('npm run build -w iwiki-api');

console.log('=== 后端包 ===');
if (existsSync(apiOut)) rmSync(apiOut, { recursive: true, force: true });
mkdirSync(join(apiOut, 'data'), { recursive: true });

cpSync(join(root, 'apps', 'iwiki-api', 'dist'), join(apiOut, 'dist'), { recursive: true });
cpSync(join(root, 'apps', 'iwiki-api', 'scripts', 'meeting-photo-worker'), join(apiOut, 'meeting-photo-worker'), {
  recursive: true,
  filter: source => !/(?:^|[\\/])(?:__pycache__|test_[^\\/]+\.py|start\.ps1)$/.test(source),
});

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
  UNISSO_CLIENT_ID / UNISSO_CLIENT_SECRET  UniSSO 应用管理里注册应用后填写（密钥只放服务端）
  UNISSO_REDIRECT_URI  路径模式: https://ssemarket.cn/iwiki/oauth/callback
  UNISSO_REDIRECT_URIS  追加子域: https://iwiki.ssemarket.cn/oauth/callback（UniSSO 应用须登记）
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
     必须整目录替换并清掉上一次的旧文件，例如：
       rsync -a --delete html/ /usr/share/nginx/html/
     或先 rm -rf /usr/share/nginx/html/* 再拷贝。
     原因：assets/ 带一年 immutable 缓存，保留旧 hash 的 JS 会让部署前就打开的
     标签页继续跑旧界面（用户会先看到旧页面再跳回新版）；清掉旧文件后，旧会话一旦
     请求失效 chunk 就会触发前端自动重载，直接进入新版本。
  2. 修改 nginx.conf 里 server_name、proxy_pass
  3. sudo cp nginx.conf /etc/nginx/conf.d/iwiki.conf
  4. sudo nginx -t && sudo systemctl reload nginx

UniSSO:
  UNISSO_REDIRECT_URI 填 https://你的前端域名/oauth/callback（须与应用登记值完全一致）

注意: 前端请求走同域 /api，由 Nginx 转发到后端，无需改前端代码。
`,
  'utf8'
);

console.log('\n完成:');
console.log(`  后端 → ${apiOut}`);
console.log(`  前端 → ${webOut}`);
if (!withData) console.log('  提示: 需要 data 时直接 npm run pack:split（默认会带上 data/）');
