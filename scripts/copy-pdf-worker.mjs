/**
 * 把 pdfjs 的 worker 复制到前端 public/，随构建一起发布。
 *
 * 背景：pdfjs 需要单独的 worker 文件。之前用 `?url` 让 Vite 输出到 assets/，
 * 一旦部署时漏掉该文件（或前端部署在子路径下路径算错），worker 就 404，
 * PDF 直接报 "Setting up fake worker failed" 整块打不开。
 * 放到 public/ 根目录后：文件一定随 dist 一起同步，引用用 document.baseURI 解析，
 * 子路径部署也正确。
 */
import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
// Match the app legacy build so workers also support browsers without Iterator.
const src = resolve(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');
const destDir = resolve(root, 'apps/iwiki-web/public');
const dest = resolve(destDir, 'pdf.worker.min.mjs');

if (!existsSync(src)) {
  console.error('[pdf-worker] 未找到必需的 pdfjs worker，不能生成完整预览包：', src);
  process.exit(1);
}
mkdirSync(destDir, { recursive: true });
copyFileSync(src, dest);
// Standard .js MIME works with older static hosts; module-worker content is identical.
copyFileSync(src, resolve(destDir, 'pdf.worker.min.js'));
console.log('[pdf-worker] 已复制到 public/pdf.worker.min.mjs');

// Scanned PDFs need image decoders; CJK and standard fonts are separate PDF.js assets.
// Copy the installed version together with its worker, including decoder fallback code/licenses.
for (const name of ['wasm', 'cmaps', 'standard_fonts']) {
  const source = resolve(root, 'node_modules/pdfjs-dist', name);
  if (!existsSync(source)) throw new Error(`PDF 预览资源缺失：${name}`);
  cpSync(source, resolve(destDir, 'pdfjs', name), { recursive: true });
}
