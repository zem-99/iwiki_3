import { defineConfig, loadEnv, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import { execSync } from 'node:child_process';

/** 构建版本标识：烙进产物，任何环境打开 console/查 window.__IWK_BUILD__ 即知版本 */
function buildStamp(): { commit: string; time: string } {
  let commit = 'unknown';
  try {
    commit = execSync('git rev-parse --short HEAD', { cwd: resolve(__dirname, '../..') }).toString().trim();
  } catch {
    /* 非 git 环境构建（如产物机拷贝）保留 unknown，但正常发版必经 git */
  }
  return { commit, time: new Date().toISOString() };
}

/** 双入口（/iwiki 与子域）下 index.html 须动态 <base>，否则深链 ./assets 会 404/回退 HTML */
function dynamicBasePlugin(subdomainHosts: string[], pathMount: string): Plugin {
  const snippet = `<script>(function(){var h=location.hostname.toLowerCase(),subs=${JSON.stringify(
    subdomainHosts
  )},mount=${JSON.stringify(pathMount)},base="/";for(var i=0;i<subs.length;i++){var s=subs[i];if(h===s||h.endsWith("."+s)){base="/";break}}if(base==="/"&&(location.pathname===mount||location.pathname.indexOf(mount+"/")===0)){base=mount+"/"}var el=document.createElement("base");el.href=base;document.head.insertBefore(el,document.head.firstChild)})();</script>`;

  return {
    name: 'iwiki-dynamic-base',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace('<head>', `<head>\n    ${snippet}`);
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, '');
  const subdomainHosts = (env.VITE_SUBDOMAIN_HOSTS || 'iwiki.ssemarket.cn')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    base: env.VITE_BASE_PATH || '/',
    define: {
      // 版本标识烙进产物：window.__IWK_BUILD__ / 控制台，杜绝「线上跑的是哪版」靠猜
      __IWK_BUILD__: JSON.stringify(buildStamp()),
    },
    plugins: [vue(), dynamicBasePlugin(subdomainHosts, '/iwiki')],
    resolve: {
      alias: {
        // PDF.js modern builds require Iterator at module evaluation (Safari 18.3 lacks it).
        // Use the maintained legacy build with its bundled browser polyfills.
        "pdfjs-dist": resolve(__dirname, "../../node_modules/pdfjs-dist/legacy/build/pdf.mjs"),
        '@': resolve(__dirname, 'src'),
        '@sse/ui': resolve(__dirname, '../../packages/sse-ui/src/index.ts'),
      },
    },
    server: {
      // PORT 环境变量优先（预览工具/容器编排通过它指派端口），VITE_DEV_PORT 兜底
      port: Number(process.env.PORT || env.VITE_DEV_PORT || 5173),
      strictPort: true,
      open: true,
      fs: {
        allow: [resolve(__dirname, '../..')],
      },
      proxy: {
        '/api': {
          target: env.VITE_DEV_API_PROXY || 'http://127.0.0.1:3001',
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on('proxyRes', (proxyRes) => {
              if (proxyRes.headers['content-type']?.includes('text/event-stream')) {
                proxyRes.headers['cache-control'] = 'no-cache, no-transform';
                proxyRes.headers['x-accel-buffering'] = 'no';
              }
            });
          },
        },
        // WebSocket（通知实时推送）由 API 进程同端口提供，路径 /ws
        '/ws': {
          target: env.VITE_DEV_API_PROXY || 'http://127.0.0.1:3001',
          ws: true,
          changeOrigin: true,
        },
      },
    },
  };
});
