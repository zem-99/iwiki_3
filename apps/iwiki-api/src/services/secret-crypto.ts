/**
 * 敏感配置的对称加密（SM4-CBC）。
 *
 * 设计要点：
 *  - 数据库只存密文，明文只在进程内存里短暂出现；
 *  - 主密钥来自环境变量 IWIKI_SECRET_SM4_KEY（32 字节 hex 或 16/24/32 字符原文），
 *    未配置时回退到本地 data/secret.key（自动生成、权限 600），保证单机部署开箱可用；
 *  - 密文格式：`sm4:` + base64(iv(16) + cipher)，便于与历史明文区分。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

const PREFIX = 'sm4:';
const ALGO = 'sm4-cbc';

function dataDir(): string {
  return process.env.IWIKI_DATA_DIR ?? join(process.cwd(), 'data');
}

function resolveMasterKey(): Buffer {
  const raw = process.env.IWIKI_SECRET_SM4_KEY?.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{32}$/.test(raw)) return Buffer.from(raw, 'hex');
    // 非 hex 时取 SM3 摘要派生 32 字节，避免用户手填长度不合规导致启动失败
    return createHash('sm3').update(raw, 'utf8').digest();
  }
  // 回退：本地密钥文件（首次启动自动生成）
  const keyFile = join(dataDir(), 'secret.key');
  try {
    if (existsSync(keyFile)) {
      const hex = readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-fA-F]{32}$/.test(hex)) return Buffer.from(hex, 'hex');
    }
    mkdirSync(dirname(keyFile), { recursive: true });
    const generated = randomBytes(16).toString('hex');
    writeFileSync(keyFile, `${generated}\n`, { mode: 0o600 });
    try {
      chmodSync(keyFile, 0o600);
    } catch {
      /* 忽略：部分文件系统不支持 */
    }
    console.warn(
      '[crypto] 未配置 IWIKI_SECRET_SM4_KEY，已生成本地密钥文件 data/secret.key；' +
        '迁移到其他服务器时请一并复制，否则已存密钥无法解密。'
    );
    return Buffer.from(generated, 'hex');
  } catch (e) {
    throw new Error(
      `无法初始化 SM4 主密钥：${e instanceof Error ? e.message : String(e)}。请配置环境变量 IWIKI_SECRET_SM4_KEY`
    );
  }
}

let cachedKey: Buffer | null = null;

function masterKey(): Buffer {
  if (!cachedKey) cachedKey = resolveMasterKey();
  return cachedKey;
}

export function isEncryptedValue(value: string): boolean {
  return value.startsWith(PREFIX);
}

/** 加密为可入库字符串；空串原样返回（表示未配置） */
export function encryptSecret(plain: string): string {
  const text = plain.trim();
  if (!text) return '';
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGO, masterKey(), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${PREFIX}${Buffer.concat([iv, body]).toString('base64')}`;
}

/** 解密入库字符串；历史明文（无前缀）原样返回，便于平滑迁移 */
export function decryptSecret(stored: string | null | undefined): string | null {
  const value = stored?.trim();
  if (!value) return null;
  if (!isEncryptedValue(value)) return value;
  try {
    const buf = Buffer.from(value.slice(PREFIX.length), 'base64');
    const iv = buf.subarray(0, 16);
    const body = buf.subarray(16);
    const decipher = createDecipheriv(ALGO, masterKey(), iv);
    const plain = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    return plain || null;
  } catch {
    // 主密钥变更/数据损坏时不要把密文当明文用
    return null;
  }
}

/** 是否是密文（用于管理端状态展示） */
export function isStoredEncrypted(stored: string | null | undefined): boolean {
  return Boolean(stored && isEncryptedValue(stored.trim()));
}
