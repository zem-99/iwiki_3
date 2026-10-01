import { existsSync, mkdirSync } from 'fs';
import { dirname, extname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { randomBytes } from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));

// 支持任意文件类型
const BLOCKED_EXT = new Set([
  '.exe', '.bat', '.cmd', '.scr', '.pif', '.com', '.jar', '.msi', '.dll', '.sys',
  '.sh', '.php', '.asp', '.jsp', '.js', '.html', '.htm', '.css', '.sql'
]);

export function getUploadDir(): string {
  const dir = process.env.IWIKI_UPLOAD_DIR
    ? resolve(process.env.IWIKI_UPLOAD_DIR)
    : resolve(__dirname, '../../upload');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function normalizeFileExt(filename: string, mime?: string): string | null {
  const raw = extname(filename || '').toLowerCase();
  
  // 检查是否为禁止的文件扩展名
  if (BLOCKED_EXT.has(raw)) {
    return null;
  }
  
  // 如果没有扩展名，尝试从 mime 类型推断
  if (!raw && mime) {
    const mimeToExt: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/svg+xml': '.svg',
      'text/plain': '.txt',
      'application/pdf': '.pdf',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
      'application/vnd.ms-excel': '.xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
      'application/vnd.ms-powerpoint': '.ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
      'application/zip': '.zip',
      'application/x-rar-compressed': '.rar',
      'application/x-tar': '.tar',
      'application/gzip': '.gz',
      'video/mp4': '.mp4',
      'video/mpeg': '.mpeg',
      'video/quicktime': '.mov',
      'audio/mpeg': '.mp3',
      'audio/wav': '.wav',
      'audio/ogg': '.ogg',
      'audio/flac': '.flac'
    };
    
    const inferredExt = mimeToExt[mime.toLowerCase()];
    if (inferredExt && !BLOCKED_EXT.has(inferredExt)) {
      return inferredExt;
    }
  }
  
  // 允许所有其他扩展名
  return raw || '.bin';
}

export function makeUploadFilename(ext: string): string {
  const stamp = Date.now().toString(36);
  const rand = randomBytes(6).toString('hex');
  return `${stamp}-${rand}${ext}`;
}

export function uploadFilePath(filename: string): string {
  return join(getUploadDir(), filename);
}

// 导出常量供其他模块使用
export { BLOCKED_EXT };