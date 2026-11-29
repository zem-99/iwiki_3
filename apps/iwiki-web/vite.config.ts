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

/** Same build is served at the subdomain root and below /iwiki. */
function dynamicBasePlugin(subdomainHosts: string[], pathMount: string): Plugin {
  const snippet = `<script>(function(){var h=location.hostname.toLowerCase(),subs=${JSON.stringify(
    subdomainHosts
  )},mount=${JSON.stringify(pathMount)},base="/",onSubdomain=subs.some(function(s){return h===s||h.endsWith("."+s)});if(!onSubdomain&&(location.pathname===mount||location.pathname.indexOf(mount+"/")===0)){base=mount+"/"}var el=document.createElement("base");el.href=base;document.head.insertBefore(el,document.head.firstChild)})();</script>`;

  return {
    name: 'iwiki-dynamic-base',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        const assets: Array<[string, Array<[string, string]>]> = [];
        const rewritten = context.bundle ? html.replace(
          /<script\b[^>]*\bsrc="\.\/assets\/[^"]+"[^>]*><\/script>|<link\b[^>]*\bhref="\.\/(?:assets\/[^"]+|iwiki-logo\.png|manifest\.webmanifest)"[^>]*>/g,
          tag => {
            const name = tag.startsWith('<script') ? 'script' : 'link';
            const openTag = tag.slice(name.length + 1, tag.indexOf('>'));
            const attributes = Array.from(openTag.matchAll(/([^\s=/]+)(?:="([^"]*)")?/g), match =>
              [match[1], match[2] ?? ''] as [string, string]);
            assets.push([name, attributes]);
            return '';
          },
        ) : html;
        // The speculative scanner can otherwise start relative assets before <base> is inserted.
        assets.sort(([left], [right]) => (left === 'script' ? 1 : 0) - (right === 'script' ? 1 : 0));
        const loader = assets.length ? `<script>
          for (const [tag, attributes] of ${JSON.stringify(assets).replace(/</g, '\\u003c')}) {
            const element = document.createElement(tag);
            for (const [key, value] of attributes) element.setAttribute(key, value);
            document.head.appendChild(element);
          }
        </script>` : '';
        return rewritten.replace('<head>', `<head>\n    ${snippet}`).replace('</body>', `${loader}\n</body>`);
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
        '@sse/ui': resolve(__dirname, '../../packages/sse-ui/src'),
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
