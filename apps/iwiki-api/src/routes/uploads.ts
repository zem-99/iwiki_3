import { Router, raw, text } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { authMiddleware } from '../middleware/auth.js';
import { db } from '../db/init.js';
import { handleFileUpload, handleImageUpload } from '../services/upload-handler.js';
import { convertOfficeToPdf, isPptConvertAvailable } from '../services/ppt-convert.js';
import { OCRABLE_MIME, createAssetPage, upsertRagFile } from '../services/rag-file-store.js';
import { emitRagEvent } from '../services/rag-outbox.js';

const MAX_BYTES = 50 * 1024 * 1024; // 50MB
const MAX_HTML_BYTES = 5 * 1024 * 1024; // 单页 HTML 片段上限 5MB

const router = Router();

/** 确保目录存在（路由加载时） */
const { getUploadDir } = await import('../services/upload-store.js');
getUploadDir();

/**
 * POST /api/uploads/file
 * Body: 任意文件二进制（Content-Type: application/octet-stream 或其他）
 * Header: X-Filename（原始文件名，可选）
 */
router.post(
  '/file',
  authMiddleware,
  (req, res, next) => {
    raw({
      // 任意文件类型：不按 Content-Type 过滤
      type: () => true,
      limit: MAX_BYTES,
    })(req, res, (err) => {
      if (err && (err as { type?: string; status?: number }).type === 'entity.too.large') {
        res.status(413).json({ error: '文件过大（上限 50MB，请先压缩或换更小的文件）' });
        return;
      }
      next(err);
    });
  },
  async (req, res) => {
    const buf = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: '请上传文件二进制内容' });
      return;
    }

    const rawName = String(req.headers['x-filename'] || 'file.bin');
    const mimeType = req.headers['content-type'] as string;

    const result = await handleFileUpload(buf, rawName, mimeType);

    if (!result.success) {
      res.status(400).json({ error: result.error });
      return;
    }

    // 文档类附件 → 文件实体 + asset 文件页 + OCR 入队（R3，设计 D2）。
    // 带 X-Space-Id 才建文件页（上传方知道挂哪个空间）；不带则仅登记实体，
    // 由后续课程登记/手动绑定认领同 sha 文件。
    let assetPageId: string | undefined;
    try {
      const mime = (mimeType || '').split(';')[0]!.trim();
      if (OCRABLE_MIME.has(mime) && result.data?.filename) {
        const fileSha = createHash('sha256').update(buf).digest('hex');
        const spaceId = String(req.headers['x-space-id'] || '').trim() || null;
        const store = upsertRagFile({
          fileSha,
          mime,
          ext: (result.data.filename.split('.').pop() || '').toLowerCase(),
          origin: 'upload',
          storeKey: result.data.filename,
          sourcePage: null,
          displayName: rawName,
          sizeBytes: buf.length,
        });
        if (spaceId && req.user) {
          const page = createAssetPage({
            userId: req.user.id,
            spaceId,
            fileSha,
            fileName: rawName,
            mime,
            sizeBytes: buf.length,
          });
          assetPageId = page.pageId;
          db.prepare('UPDATE rag_files SET source_page = ? WHERE file_sha = ?').run(page.pageId, fileSha);
          emitRagEvent('page', page.pageId); // 文件页登记信息本体入索引
        }
        if (store.ocr_state === 'pending') emitRagEvent('file', fileSha);
      }
    } catch (e) {
      // 登记失败不影响上传主流程；每日校准的文件发现兜底
      console.warn('[uploads] 附件 RAG 登记失败:', e instanceof Error ? e.message : e);
    }

    res.status(201).json({ ...result.data, assetPageId });
  }
);

/**
 * POST /api/uploads/image
 * Body: 原始图片二进制（Content-Type: image/* 或 application/octet-stream）
 * Header: X-Filename（原始文件名，可选）
 */
router.post(
  '/image',
  authMiddleware,
  (req, res, next) => {
    raw({
      type: (r) => {
        const ct = (r.headers['content-type'] || '').toLowerCase();
        return ct.startsWith('image/') || ct === 'application/octet-stream';
      },
      limit: MAX_BYTES,
    })(req, res, (err) => {
      if (err && (err as { type?: string; status?: number }).type === 'entity.too.large') {
        res.status(413).json({ error: '图片过大（上限 50MB，请先压缩或换更小的图）' });
        return;
      }
      next(err);
    });
  },
  async (req, res) => {
    const buf = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: '请上传图片二进制内容' });
      return;
    }

    const rawName = String(req.headers['x-filename'] || 'image.png');
    const mimeType = req.headers['content-type'] as string;

    const result = await handleImageUpload(buf, rawName, mimeType);
    
    if (!result.success) {
      const status = result.error?.startsWith('图床未配置') ? 503 : 400;
      res.status(status).json({ error: result.error });
      return;
    }

    res.status(201).json(result.data);
  }
);

/**
 * POST /api/uploads/convert-office
 * Body: Office 文件二进制（pptx/ppt/doc/docx），Header: X-Filename
 * 用服务器上的 LibreOffice 转成 PDF 并入库，返回 PDF 的 URL —— 万能文档的 PPT 预览走这里。
 * 未安装 LibreOffice 时返回 503，前端降级为附件卡片模式。
 */
router.post(
  '/convert-office',
  authMiddleware,
  (req, res, next) => {
    raw({
      type: () => true,
      limit: MAX_BYTES,
    })(req, res, (err) => {
      if (err && (err as { type?: string; status?: number }).type === 'entity.too.large') {
        res.status(413).json({ error: '文件过大（上限 50MB，请先压缩或换更小的文件）' });
        return;
      }
      next(err);
    });
  },
  async (req, res) => {
    const buf = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: '请上传文件二进制内容' });
      return;
    }
    const rawName = String(req.headers['x-filename'] || 'source.pptx');
    if (!isPptConvertAvailable()) {
      res.status(503).json({
        error: '服务器未安装 LibreOffice，暂时无法在线预览 PPT，请改用附件卡片模式',
      });
      return;
    }
    const converted = await convertOfficeToPdf(buf, rawName);
    if (!converted.ok || !converted.pdf) {
      res.status(422).json({ error: converted.error ?? '转换失败' });
      return;
    }
    const pdfName = rawName.replace(/\.[^.]+$/, '') + '.pdf';
    const stored = await handleFileUpload(converted.pdf, pdfName, 'application/pdf');
    if (!stored.success) {
      res.status(400).json({ error: stored.error });
      return;
    }
    res.status(201).json(stored.data);
  }
);

/**
 * 万能文档的 HTML 内嵌通道。
 *
 * .html 直传被 BLOCKED_EXT 拦着（合理的安全默认），所以单开一条受控通道：
 * 只接收文本、存成 .html.txt，读取时强制 `Content-Security-Policy: sandbox allow-scripts`，
 * 浏览器会把它放进唯一源（unique origin）执行 —— 脚本拿不到同源数据，可用且安全。
 */
router.post(
  '/html',
  authMiddleware,
  text({ type: () => true, limit: MAX_HTML_BYTES }),
  async (req, res) => {
    const content = typeof req.body === 'string' ? req.body : '';
    if (!content.trim()) {
      res.status(400).json({ error: 'HTML 内容为空' });
      return;
    }
    const rawName = String(req.headers['x-filename'] || 'page.html');
    let decodedName = rawName;
    try {
      decodedName = decodeURIComponent(rawName);
    } catch {
      /* 保持原样 */
    }
    const stored = await handleFileUpload(Buffer.from(content, 'utf8'), `${decodedName}.txt`, 'text/plain');
    if (!stored.success) {
      res.status(400).json({ error: stored.error });
      return;
    }
    res.status(201).json({ ...stored.data, name: decodedName, html: true });
  }
);

/**
 * 读取内嵌 HTML。
 * 不走 authMiddleware：iframe 以 src 直接加载、带不了 Authorization 头，
 * 安全性由「不可枚举的随机文件名 + 强制 CSP sandbox（unique origin）」保证 ——
 * 与既有静态文件服务 /api/uploads/files/* 同一模型。
 */
router.get('/html/:filename', (req, res) => {
  const name = String(req.params.filename || '');
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: '文件名非法' });
    return;
  }
  const filePath = join(getUploadDir(), name);
  if (!existsSync(filePath)) {
    res.status(404).json({ error: '文件不存在' });
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-popups allow-forms allow-modals');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(readFileSync(filePath));
});

export default router;
