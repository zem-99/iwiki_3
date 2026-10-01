/**
 * Smoke: renderFeaturesMarkdown / renderApiMarkdown / groupApiEndpoints
 * Run: npx tsx scripts/smoke-code-wiki-render.ts
 */
import {
  renderApiMarkdown,
  renderFeaturesMarkdown,
  groupApiEndpoints,
  type ApiEndpointDoc,
  type FeatureExploration,
  type ProjectProfile,
  type ApiExploration,
} from '../src/services/code-wiki-explore.js';

const profile: ProjectProfile = {
  projectType: 'Go/Gin REST API + Vue3 SPA',
  category: 'fullstack',
  hasHttpApi: true,
  stack: ['Go', 'Gin', 'Vue3'],
  summary: '学院半匿名论坛平台。',
};

const features: FeatureExploration = {
  complete: true,
  notes: '批次备注过长应被压缩；第二句也应该变成条目。',
  features: [
    {
      name: '用户登录',
      description: '邮箱密码登录，返回 JWT。',
      howItWorks: 'controller.Login → UserService.Login',
      evidencePaths: ['controller/userController.go'],
    },
    {
      name: '帖子列表',
      description: '分区浏览与搜索。',
      howItWorks: 'POST /api/auth/browse',
      evidencePaths: ['controller/postController.go', 'src/api/browse/getPost.ts'],
    },
  ],
};

const endpoints: ApiEndpointDoc[] = [
  {
    method: 'POST',
    path: '/api/auth/login',
    summary: '用户登录',
    auth: 'none',
    request: {
      body: '{"email":"string","password":"string"}',
    },
    response: {
      success: '{"code":200,"data":{"token":"...","refresh_token":"..."},"msg":"登录成功"}',
      errors: '422 用户不存在；400 密码错误',
    },
    evidencePath: 'controller/userController.go:175',
  },
  {
    method: 'GET',
    path: '/health',
    summary: '存活探针',
    auth: 'none',
    request: {},
    response: { success: '{"status":"ok"}' },
    evidencePath: 'controller/health.go',
  },
  {
    method: 'POST',
    path: '/api/auth/browse',
    summary: '帖子列表',
    auth: 'JWT',
    request: { body: '源码未体现' },
    response: { success: '源码未体现' },
    evidencePath: 'service/interfaces.go',
  },
];

const api: ApiExploration = {
  complete: true,
  skipped: false,
  basePath: '/api',
  endpoints,
  notes: 'tool-agent 路由发现；识别 3 个接口',
};

const featMd = renderFeaturesMarkdown(features, profile);
const apiMd = renderApiMarkdown(api, profile);
const groups = groupApiEndpoints(endpoints);

const checks: { name: string; ok: boolean; detail?: string }[] = [];

function assert(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, detail });
}

assert('features has H1', /^# 项目功能/m.test(featMd));
assert('features has 产品定位', featMd.includes('## 产品定位'));
assert('features has 功能目录', featMd.includes('## 功能目录'));
assert('features has section', featMd.includes('## 1. 用户登录'));
assert('features has 能力说明', featMd.includes('### 能力说明'));
assert('features has 如何实现', featMd.includes('### 如何实现'));
assert('features has 证据', featMd.includes('### 证据'));
assert('api has H1', /^# API 文档/m.test(apiMd));
assert('api has 总览', apiMd.includes('## 总览'));
assert('api has 目录', apiMd.includes('### 目录'));
assert('api groups health', groups.some((g) => g.group === '健康检查'));
assert('api groups auth', groups.some((g) => g.group === '用户认证'));
assert('api groups posts', groups.some((g) => g.group === '帖子'));
assert('api endpoint heading', apiMd.includes('### POST /api/auth/login'));
assert('api json fence', apiMd.includes('```json'));
assert('api section 用户认证', apiMd.includes('## 用户认证'));

const failed = checks.filter((c) => !c.ok);
for (const c of checks) {
  console.log(`${c.ok ? 'OK' : 'FAIL'}  ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
}
if (failed.length) {
  console.error('\nSmoke FAILED:', failed.map((f) => f.name).join(', '));
  console.log('\n--- features preview ---\n', featMd.slice(0, 600));
  console.log('\n--- api preview ---\n', apiMd.slice(0, 800));
  process.exit(1);
}
console.log('\nSmoke OK — features', featMd.length, 'chars; api', apiMd.length, 'chars; groups', groups.map((g) => g.group).join(', '));
