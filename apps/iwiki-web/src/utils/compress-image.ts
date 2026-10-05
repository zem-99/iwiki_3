/** 上传前压缩：限制边长与体积，优先 WebP，失败回退 JPEG。GIF/SVG 不压缩。 */

const DEFAULT_MAX_EDGE = 1920;
const DEFAULT_MAX_BYTES = 1.5 * 1024 * 1024;
const TARGET_UPLOAD_BYTES = 4.5 * 1024 * 1024;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法读取'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function replaceExt(name: string, ext: string): string {
  const base = name.replace(/\.[^.]+$/, '') || 'image';
  return `${base}${ext}`;
}

/**
 * 将过大图片压缩到可上传体积；已足够小则原样返回。
 */
export async function compressImageForUpload(
  file: File,
  opts?: { maxEdge?: number; maxBytes?: number }
): Promise<File> {
  const type = (file.type || '').toLowerCase();
  if (type === 'image/gif' || type === 'image/svg+xml') return file;
  if (!type.startsWith('image/') && !/\.(png|jpe?g|webp|bmp)$/i.test(file.name)) {
    return file;
  }

  const maxEdge = opts?.maxEdge ?? DEFAULT_MAX_EDGE;
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;

  // 已经很小：无需处理
  if (file.size <= maxBytes) return file;

  let img: HTMLImageElement;
  try {
    img = await loadImage(file);
  } catch {
    return file;
  }

  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(img, 0, 0, w, h);

  const preferWebp = typeof canvas.toDataURL === 'function';
  const candidates: { mime: string; ext: string }[] = preferWebp
    ? [
        { mime: 'image/webp', ext: '.webp' },
        { mime: 'image/jpeg', ext: '.jpg' },
      ]
    : [{ mime: 'image/jpeg', ext: '.jpg' }];

  let best: { blob: Blob; mime: string; ext: string } | null = null;

  for (const c of candidates) {
    let quality = 0.82;
    for (let i = 0; i < 8; i++) {
      const blob = await canvasToBlob(canvas, c.mime, quality);
      if (!blob || blob.size === 0) break;
      if (!best || blob.size < best.blob.size) {
        best = { blob, mime: c.mime, ext: c.ext };
      }
      if (blob.size <= maxBytes) {
        best = { blob, mime: c.mime, ext: c.ext };
        break;
      }
      quality -= 0.1;
      if (quality < 0.35) break;
    }
    if (best && best.blob.size <= maxBytes) break;
  }

  // 仍偏大：再缩小边长重试一轮
  if (best && best.blob.size > maxBytes) {
    const shrink = Math.sqrt(maxBytes / best.blob.size) * 0.92;
    const w2 = Math.max(1, Math.round(w * shrink));
    const h2 = Math.max(1, Math.round(h * shrink));
    canvas.width = w2;
    canvas.height = h2;
    ctx.drawImage(img, 0, 0, w2, h2);
    for (const c of candidates) {
      const blob = await canvasToBlob(canvas, c.mime, 0.72);
      if (blob && (!best || blob.size < best.blob.size)) {
        best = { blob, mime: c.mime, ext: c.ext };
      }
      if (best && best.blob.size <= maxBytes) break;
    }
  }

  if (!best) return file;
  // 压缩后反而更大则保留原图（常见于小 PNG）
  if (best.blob.size >= file.size) return file;

  return new File([best.blob], replaceExt(file.name || 'image', best.ext), {
    type: best.mime,
    lastModified: Date.now(),
  });
}

/** 确保最终不超过服务端上限；失败则抛错 */
export async function prepareImageUpload(
  file: File,
  opts?: { maxEdge?: number; maxBytes?: number }
): Promise<File> {
  const compressed = await compressImageForUpload(file, opts);
  const hardLimit = opts?.maxBytes ? Math.max(TARGET_UPLOAD_BYTES, opts.maxBytes * 3) : TARGET_UPLOAD_BYTES;
  if (compressed.size > hardLimit) {
    const mb = (compressed.size / 1024 / 1024).toFixed(1);
    throw new Error(`图片压缩后仍过大（${mb}MB），请换一张更小的图`);
  }
  return compressed;
}

/**
 * AI 面板专用：模型侧对图片体积很敏感（实测超过约 150KB 的上游会按字节计 token 顶爆上下文），
 * 因此上传前压得更狠：最大边 1024、目标 120KB。
 */
export const AI_IMAGE_UPLOAD_OPTS = { maxEdge: 1024, maxBytes: 120 * 1024 } as const;
