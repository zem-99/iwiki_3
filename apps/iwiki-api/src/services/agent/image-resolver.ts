import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { getUploadDir, uploadFilePath } from '../upload-store.js';
import { FetchUrlError, fetchPublicBinary } from '../safe-fetch.js';

/**
 * 图片 → 多模态 data URL。
 *
 * 两条来源：
 * 1. 平台本地上传（`/api/uploads/files/<随机名>`，含生产 `/iwiki-api/...` 前缀）：
 *    直接从 upload 目录读盘（免网络、免鉴权，与静态服务同一安全模型），
 *    文件名白名单 + 扩展名白名单 + 目录断言 + magic bytes 嗅探；
 * 2. 公网外链（图床等）：safe-fetch 的 SSRF 防护抓取，仅 image/*、拒绝 svg。
 *
 * data URL 只允许存在于「即将发给模型的消息」与 run 内缓存中——
 * 绝不进 SSE 事件 / journal / 日志 / 数据库（一条 8MB 图能顶掉整个 run 的 8MB 预算）。
 */

export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
/**
 * 交给模型看的图片体积上限。
 * 实测（Qwen-3.8 网关）：超过约 190KB 的图片，上游不再按视觉 token 计数，
 * 而是退化成按原始字节计数（222KB → 11.8 万 tokens），直接顶爆上下文并报 400。
 * 因此超过这个体积的图不发给模型，而是返回可操作的提示（换小图 / 压缩后重传）。
 */
export const IMAGE_MODEL_MAX_BYTES = 150 * 1024;
/** 单条用户消息最多附图 */
export const MAX_USER_IMAGES = 4;
/** read_image 单次 run 最多读几张 */
export const MAX_IMAGES_PER_RUN = 3;
const IMAGE_FETCH_TIMEOUT_MS = 15_000;

export type ResolvedImage = {
  /** 原始地址（事件/卡片展示只允许用这个，绝不能是 dataUrl） */
  url: string;
  dataUrl: string;
  mimeType: string;
  bytes: number;
  source: 'upload' | 'remote';
};

export class ImageResolveError extends Error {
  readonly reason:
    | 'invalid_url'
    | 'unsupported_type'
    | 'too_large'
    | 'private_address'
    | 'not_found'
    | 'remote_disabled'
    | 'http_error'
    | 'timeout'
    | 'fetch_failed';
  constructor(reason: ImageResolveError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

/** 本平台上传件的路径形态（忽略 host，覆盖 /api/... 与生产 /iwiki-api/api/... 两种 URL） */
const UPLOAD_PATH_RE = /(?:^|\/)uploads\/files\/([A-Za-z0-9._-]{1,128})$/;
const ALLOWED_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);

/** 从 URL 里提取本平台 upload 文件名；不是本平台文件返回 null */
export function uploadFileNameFromUrl(rawUrl: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(rawUrl, 'http://local.invalid').pathname;
  } catch {
    return null;
  }
  const match = pathname.match(UPLOAD_PATH_RE);
  return match ? match[1]! : null;
}

/** 是否是平台自己的图片地址（协议层校验用：这类地址不需要外网可达） */
export function isPlatformUploadUrl(rawUrl: string): boolean {
  return uploadFileNameFromUrl(rawUrl) !== null;
}

/** 魔术字节嗅探真实图片类型（不信任扩展名与上游 Content-Type） */
export function sniffImageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.length >= 2 && buf.subarray(0, 2).toString('latin1') === 'BM') return 'image/bmp';
  return null;
}

function toDataUrl(mime: string, bytes: Buffer): string {
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

/** 读平台本地上传的图片 */
async function loadLocalUpload(name: string): Promise<ResolvedImage> {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_EXT.has(ext)) {
    throw new ImageResolveError('unsupported_type', '仅支持 png / jpg / gif / webp / bmp 图片');
  }
  const dir = resolve(getUploadDir());
  const filePath = resolve(uploadFilePath(name));
  // 防目录穿越：解析后必须仍在 upload 目录内（文件名白名单之外的第二道闸）
  if (filePath !== dir && !filePath.startsWith(dir + sep)) {
    throw new ImageResolveError('invalid_url', '图片地址非法');
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    throw new ImageResolveError('not_found', '图片不存在或已被删除');
  }
  if (bytes.length > IMAGE_MAX_BYTES) {
    throw new ImageResolveError('too_large', `图片超过 ${IMAGE_MAX_BYTES / 1024 / 1024}MB`);
  }
  if (bytes.length > IMAGE_MODEL_MAX_BYTES) {
    throw new ImageResolveError(
      'too_large',
      `图片约 ${Math.round(bytes.length / 1024)}KB，超过模型可处理的上限（${Math.round(IMAGE_MODEL_MAX_BYTES / 1024)}KB）；请在文档中改用更小的图片，或压缩后重新上传`
    );
  }
  const mimeType = sniffImageMime(bytes);
  if (!mimeType) throw new ImageResolveError('unsupported_type', '文件内容不是有效图片');
  return { url: name, dataUrl: toDataUrl(mimeType, bytes), mimeType, bytes: bytes.length, source: 'upload' };
}

/** 抓公网图片（SSRF 防护见 safe-fetch） */
async function loadRemote(url: string, signal?: AbortSignal): Promise<ResolvedImage> {
  try {
    const res = await fetchPublicBinary(url, {
      signal,
      maxBytes: IMAGE_MAX_BYTES,
      timeoutMs: IMAGE_FETCH_TIMEOUT_MS,
      mimePrefix: 'image/',
    });
    if (res.bytes.length > IMAGE_MODEL_MAX_BYTES) {
      throw new ImageResolveError(
        'too_large',
        `图片约 ${Math.round(res.bytes.length / 1024)}KB，超过模型可处理的上限（${Math.round(IMAGE_MODEL_MAX_BYTES / 1024)}KB）；请换一张更小的图，或压缩后重新上传`
      );
    }
    const mimeType = sniffImageMime(res.bytes);
    if (!mimeType) throw new ImageResolveError('unsupported_type', '远端内容不是有效图片');
    return { url, dataUrl: toDataUrl(mimeType, res.bytes), mimeType, bytes: res.bytes.length, source: 'remote' };
  } catch (error) {
    if (error instanceof ImageResolveError) throw error;
    if (error instanceof FetchUrlError) {
      // reason 集合基本同名，直接透传语义
      throw new ImageResolveError(error.reason, error.message);
    }
    throw new ImageResolveError('fetch_failed', error instanceof Error ? error.message : '图片抓取失败');
  }
}

/** run 级图片缓存：同一张图多轮引用只取一次（Promise 去重 + LRU 上限） */
export type ImageCache = {
  getOrLoad(url: string, loader: () => Promise<ResolvedImage>): Promise<ResolvedImage>;
};

export function createImageCache(maxEntries = 8): ImageCache {
  const map = new Map<string, Promise<ResolvedImage>>();
  return {
    getOrLoad(url, loader) {
      const hit = map.get(url);
      if (hit) {
        map.delete(url);
        map.set(url, hit); // LRU touch
        return hit;
      }
      const pending = loader().catch((error) => {
        map.delete(url); // 失败不缓存，下一轮可以重试
        throw error;
      });
      map.set(url, pending);
      if (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      return pending;
    },
  };
}

/**
 * 图片地址 → data URL。
 *
 * 平台 upload 形态的地址先按「本地文件」直读（免网络，站点不需要公网可达）；
 * 本地没有这个文件时（例如地址来自另一套部署：测试站 / 生产互访）回落到远程抓取。
 *
 * @param opts.allowRemote false（用户关闭「含全网」）时只允许本平台本地上传的图片
 */
export async function resolveImageToDataUrl(
  rawUrl: string,
  opts: { signal?: AbortSignal; cache?: ImageCache; allowRemote?: boolean } = {}
): Promise<ResolvedImage> {
  const url = String(rawUrl ?? '').trim();
  if (!url || url.length > 2048) throw new ImageResolveError('invalid_url', '图片地址无效');
  const remoteAllowed = opts.allowRemote !== false;
  const load = async (): Promise<ResolvedImage> => {
    const name = uploadFileNameFromUrl(url);
    if (name) {
      try {
        return await loadLocalUpload(name);
      } catch (error) {
        /*
         * 本地没有这份文件：只有「绝对 http(s) 地址」才可能是别的部署的地址，
         * 值得回落远程抓取；相对路径（文档里的 /api/uploads/files/x）本地没有就是没有。
         */
        const canFallback =
          error instanceof ImageResolveError &&
          error.reason === 'not_found' &&
          remoteAllowed &&
          /^https?:\/\//i.test(url);
        if (!canFallback) throw error;
      }
    }
    if (!remoteAllowed) {
      throw new ImageResolveError('remote_disabled', '本次会话未开启「含全网」，只能读取本平台上传的图片');
    }
    return loadRemote(url, opts.signal);
  };
  return opts.cache ? opts.cache.getOrLoad(url, load) : load();
}
