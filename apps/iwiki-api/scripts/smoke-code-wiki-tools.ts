/**
 * Smoke: code-wiki agent tools (list_dir / grep / read_file)
 * Run: npx tsx scripts/smoke-code-wiki-tools.ts
 */
import { executeToolCallsForTest } from '../src/services/code-wiki-agent-runtime.js';
import type { RepoFile } from '../src/services/code-wiki-filter.js';

const files: RepoFile[] = [
  {
    path: 'route/routes.go',
    language: 'go',
    content: `package route

func CollectRoute() {
	noauth.POST("/api/auth/login", controller.Login)
	auth.POST("/api/auth/browse", controller.Browse)
}
`,
  },
  {
    path: 'controller/userController.go',
    language: 'go',
    content: `${'x'.repeat(100)}\n`.repeat(50) +
      `type loginuser struct {
	Email    string \`json:"email"\`
	Password string \`json:"password"\`
}

func Login(c *gin.Context) {
	var requestUser = loginuser{}
	c.Bind(&requestUser)
}
`,
  },
];

const results = executeToolCallsForTest(
  [
    {
      id: '1',
      type: 'function',
      function: { name: 'grep', arguments: JSON.stringify({ pattern: 'auth/login', glob: 'route' }) },
    },
    {
      id: '2',
      type: 'function',
      function: {
        name: 'read_file',
        arguments: JSON.stringify({ path: 'controller/userController.go', start: 48, end: 60 }),
      },
    },
    {
      id: '3',
      type: 'function',
      function: { name: 'list_dir', arguments: JSON.stringify({ path: 'controller' }) },
    },
  ],
  { files }
);

let ok = true;
for (const r of results) {
  const parsed = JSON.parse(r.result);
  if (r.name === 'grep') {
    const hit = Array.isArray(parsed.hits) && parsed.hits.some((h: { text: string }) => /login/.test(h.text));
    console.log(hit ? 'OK' : 'FAIL', 'grep login', r.result.slice(0, 200));
    ok &&= hit;
  }
  if (r.name === 'read_file') {
    const hasLogin = String(parsed.content || '').includes('func Login');
    console.log(hasLogin ? 'OK' : 'FAIL', 'read_file mid-file Login', `start=${parsed.start} end=${parsed.end}`);
    ok &&= hasLogin;
  }
  if (r.name === 'list_dir') {
    const has = Array.isArray(parsed.files) && parsed.files.includes('userController.go');
    console.log(has ? 'OK' : 'FAIL', 'list_dir controller', parsed.files);
    ok &&= has;
  }
}

if (!ok) process.exit(1);
console.log('Smoke tools OK');
