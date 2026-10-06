#!/usr/bin/env node
/**
 * iWiki 架构图渲染器
 *   mermaid 源码(src/*.mmd) --Chromium+mermaid11--> out/*.svg + out/*.png
 *
 * 用法：
 *   node docs/architecture/render.mjs            # 渲染 src/ 下全部 .mmd
 *   node docs/architecture/render.mjs 01-overview  # 只渲染名字含该关键字的
 *   node docs/architecture/render.mjs --scale 2    # PNG 倍率（默认 2）
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const { chromium } = require_('/root/SSE_Market/iWiki/browser-e2e/node_modules/playwright-core');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(HERE, 'src');
const OUT_DIR = path.join(HERE, 'out');
const REPO_ROOT = path.resolve(HERE, '../..');
const MERMAID_DIR = path.join(REPO_ROOT, 'node_modules/mermaid');
const CJK_FONT = '/root/SSE_Market/iWiki/web/fonts/resume-cjk.ttf';

const args = process.argv.slice(2);
const scaleArg = args.indexOf('--scale');
const SCALE = scaleArg >= 0 ? Number(args.splice(scaleArg, 1)[1]) : 3;
const CHECK = args.includes('--check');
const filter = args.find((a) => !a.startsWith('--'));

const MIME = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.ttf': 'font/ttf',
  '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.png': 'image/png',
};

const HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<style>
  @font-face { font-family: 'iwiki-cjk'; src: url('/fonts/cjk.ttf'); }
  html,body{margin:0;padding:0;background:#ffffff;}
  #stage{display:inline-block;padding:24px 34px 28px;background:#ffffff;}
  #caption{padding:0 2px 14px;border-bottom:1.5px solid #e3e8ef;margin-bottom:30px;box-sizing:border-box;}
  #cap-row{display:flex;align-items:baseline;gap:14px;}
  #cap-desc{margin-top:9px;font-size:15px;color:#6b7280;line-height:1.55;}
  #cap-title{font-size:26px;font-weight:700;color:#111827;letter-spacing:.2px;}
  #cap-kind{font-size:14px;color:#1c7ed6;background:#e7f5ff;border:1px solid #a9d3f5;
            border-radius:999px;padding:3px 13px;white-space:nowrap;}
  #diagram{display:inline-block;}
  #diagram svg{display:block;}
</style></head>
<body><div id="stage"><div id="caption"><div id="cap-row"><span id="cap-title"></span><span id="cap-kind"></span></div><div id="cap-desc"></div></div><div id="diagram"></div></div>
<script src="/vendor/mermaid.min.js"></script>
<script>
window.mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'loose',
  theme: 'base',
  fontFamily: "'iwiki-cjk','Noto Sans Mono','DejaVu Sans',sans-serif",
  fontSize: 18,
  flowchart: { useMaxWidth: false, htmlLabels: true, curve: 'linear', nodeSpacing: 58, rankSpacing: 92, padding: 10 },
  sequence: { useMaxWidth: false, actorMargin: 55, boxMargin: 12, noteMargin: 10, messageMargin: 42, mirrorActors: false, width: 200 },
  class: { useMaxWidth: false },
  state: { useMaxWidth: false },
  gantt: { useMaxWidth: false },
});
window.mermaidReady = true;
/** 把外部生成的 SVG（graphviz 等）按原始尺寸贴进舞台后截图 */
window.renderSvgString = (rawSvg) => {
  const stage = document.getElementById('diagram');
  // 去掉 XML 声明 / DOCTYPE，否则 innerHTML 解析不出 <svg>
  const svg = rawSvg.replace(/<\\?xml[^>]*\\?>/g, '').replace(/<!DOCTYPE[^>]*>/g, '').trim();
  stage.innerHTML = svg;
  const svgEl = stage.querySelector('svg');
  if (svgEl) {
    svgEl.removeAttribute('style');
    const vb = svgEl.getAttribute('viewBox');
    const wAttr = Number(svgEl.getAttribute('width'));
    const hAttr = Number(svgEl.getAttribute('height'));
    let w = wAttr, h = hAttr;
    if (!w || !h) { const [, , vw, vh] = (vb || '0 0 0 0').split(/\\s+/).map(Number); w = vw; h = vh; }
    svgEl.setAttribute('width', Math.ceil(w));
    svgEl.setAttribute('height', Math.ceil(h));
  }
  window.fitCaption();
  return { w: stage.scrollWidth, h: stage.scrollHeight };
};
window.setCaption = (title, kind, desc) => {
  document.getElementById('cap-title').textContent = title || '';
  const k = document.getElementById('cap-kind');
  k.textContent = kind || ''; k.style.display = kind ? '' : 'none';
  const d = document.getElementById('cap-desc');
  d.textContent = desc || ''; d.style.display = desc ? '' : 'none';
};
window.findOverlaps = () => {
  const root = document.getElementById('diagram');
  const els = [...root.querySelectorAll('svg text, svg foreignObject *')].filter((e) => {
    if (e.tagName === 'text' || e.tagName === 'tspan') return e.textContent.trim().length > 1;
    return [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
  });
  const rects = els.map((e) => ({ r: e.getBoundingClientRect(), t: e.textContent.trim().slice(0, 26) }))
                   .filter((o) => o.r.width > 0 && o.r.height > 2);
  const bad = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].r, b = rects[j].r;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 3 && oy > 3) {
        const area = ox * oy, m = Math.min(a.width * a.height, b.width * b.height);
        if (area > 0.3 * m) bad.push([rects[i].t, rects[j].t, Math.round(ox) + 'x' + Math.round(oy)]);
      }
    }
  }
  return bad.slice(0, 5);
};
window.fitCaption = () => {
  const st = document.getElementById('diagram');
  const cap = document.getElementById('caption');
  const w = Math.max(st.scrollWidth, st.querySelector('svg')?.getBoundingClientRect().width || 0);
  cap.style.width = Math.ceil(w) + 'px';
};
window.renderDiagram = async (code, id) => {
  const stage = document.getElementById('diagram');
  stage.innerHTML = '';
  const { svg } = await window.mermaid.render(id, code);
  stage.innerHTML = svg;
  const svgEl = stage.querySelector('svg');
  if (svgEl) {
    svgEl.removeAttribute('style');
    const vb = svgEl.getAttribute('viewBox');
    if (vb) {
      const [, , w, h] = vb.split(/\\s+/).map(Number);
      svgEl.setAttribute('width', Math.ceil(w));
      svgEl.setAttribute('height', Math.ceil(h));
    }
  }
  window.fitCaption();
  return { w: stage.scrollWidth, h: stage.scrollHeight };
};
</script></body></html>`;

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent(req.url.split('?')[0]);
      let file = null;
      if (url === '/render.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(HTML);
      }
      if (url === '/fonts/cjk.ttf') file = CJK_FONT;
      else if (url.startsWith('/vendor/')) file = path.join(MERMAID_DIR, 'dist', url.slice('/vendor/'.length));
      if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); return res.end('not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const server = await serve();
const port = server.address().port;
const browser = await chromium.launch({
  executablePath: '/root/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
});
const context = await browser.newContext({ viewport: { width: 2200, height: 1600 }, deviceScaleFactor: SCALE });
const page = await context.newPage();
page.on('pageerror', (e) => console.error('[page]', e.message));
await page.goto(`http://127.0.0.1:${port}/render.html`, { waitUntil: 'networkidle' });
await page.waitForFunction('window.mermaidReady !== undefined', { timeout: 30000 });

fs.mkdirSync(OUT_DIR, { recursive: true });
const captions = JSON.parse(fs.readFileSync(path.join(HERE, 'captions.json'), 'utf8'));
const files = fs.readdirSync(SRC_DIR).filter((f) => /\.(mmd|dot)$/.test(f))
  .filter((f) => !filter || f.includes(filter)).sort();

let ok = 0, fail = 0;
for (const file of files) {
  const name = file.replace(/\.(mmd|dot)$/, '');
  const code = fs.readFileSync(path.join(SRC_DIR, file), 'utf8');
  try {
    const isDot = file.endsWith('.dot');
    const payload = isDot ? execFileSync('dot', ['-Tsvg'], { input: code, maxBuffer: 64 * 1024 * 1024 }).toString() : code;
    const cap = captions[name] || [];
    await page.evaluate((c) => window.setCaption(c[0], c[1], c[2]), cap);
    const size = await page.evaluate(async ({ payload, id, isDot: d }) => {
      const out = d ? window.renderSvgString(payload) : await window.renderDiagram(payload, id);
      const st = document.getElementById('diagram');
      const el = st.querySelector('svg');
      return { ...out, hasSvg: !!el, attrs: el ? { w: el.getAttribute('width'), h: el.getAttribute('height'), vb: el.getAttribute('viewBox'), rect: Math.round(el.getBoundingClientRect().width) } : null, head: st.innerHTML.slice(0, 60) };
    }, { payload, id: `d-${name}`, isDot });
    const el = await page.$('#stage');
    await el.screenshot({ path: path.join(OUT_DIR, `${name}.png`) });
    const svg = await page.evaluate(() => document.getElementById('diagram').innerHTML);
    fs.writeFileSync(path.join(OUT_DIR, `${name}.svg`), svg);
    let note = '';
    if (CHECK) {
      const bad = await page.evaluate(() => window.findOverlaps());
      if (bad.length) note = '  ⚠ 压字: ' + bad.map((b) => `"${b[0]}"×"${b[1]}"`).join(' | ');
      else note = '  ✓ 无压字';
    }
    console.log(`OK   ${name}.png  ${size.w}x${size.h} svg=${size.hasSvg}${note}`);
    ok++;
  } catch (e) {
    console.error(`FAIL ${name}: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`);
    fail++;
  }
}

await browser.close();
server.close();
console.log(`\n渲染完成：${ok} 成功 / ${fail} 失败 → ${OUT_DIR}`);
