/**
 * 管理端密钥传输加密（SM2）。
 *
 * 链路：前端用硬编码公钥加密 API Key → 后端用私钥解密 → SM4 加密后入库。
 * 私钥只存在于服务端环境变量 IWIKI_SECRET_SM2_PRIVATE_KEY（hex，64 位），
 * 绝不返回给前端；公钥通过 /api/admin/crypto/public-key 下发（前端也硬编码一份）。
 */
import { createHash } from 'crypto';
import smCrypto from 'sm-crypto';

const { sm2 } = smCrypto;

/** 与前端保持一致的加密模式：C1C3C2 */
const CIPHER_MODE = 1;

let cachedPrivateKey: string | null = null;
let cachedPublicKey: string | null = null;

function envPrivateKey(): string | null {
  const raw = process.env.IWIKI_SECRET_SM2_PRIVATE_KEY?.trim();
  if (!raw) return null;
  const hex = raw.toLowerCase().replace(/^0x/, '');
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

/** 从 SM4 主密钥派生一对确定性的 SM2 密钥，保证单机部署开箱可用 */
function derivedPrivateKey(): string {
  const seed = process.env.IWIKI_SECRET_SM4_KEY?.trim() || 'iwiki-sm2-fallback-seed';
  return createHash('sm3').update(`iwiki-sm2|${seed}`, 'utf8').digest('hex');
}

function privateKey(): string {
  if (!cachedPrivateKey) {
    cachedPrivateKey = envPrivateKey() ?? derivedPrivateKey();
    if (!envPrivateKey()) {
      console.warn(
        '[crypto] 未配置 IWIKI_SECRET_SM2_PRIVATE_KEY，已从 SM4 主密钥派生 SM2 私钥；' +
          '如需与前端硬编码公钥配对，请显式配置环境变量。'
      );
    }
  }
  return cachedPrivateKey;
}

export function getSm2PublicKey(): string {
  if (!cachedPublicKey) cachedPublicKey = sm2.getPublicKeyFromPrivateKey(privateKey());
  return cachedPublicKey;
}

export function isSm2KeyConfigured(): boolean {
  return Boolean(envPrivateKey());
}

/**
 * 解密前端提交的密钥。
 * 兼容历史明文（未加密）请求：若不像 SM2 密文则原样返回。
 */
export function decryptFromClient(payload: string): string {
  const value = payload.trim();
  if (!value) return '';
  // SM2 密文（C1C3C2）= 130(C1) + 64(C3) + 2*明文长度，均为 hex 且长度必为偶数；
  // 这里用较严格的下限判定，避免把纯 hex 的历史明文误当密文
  const looksEncrypted = /^[0-9a-fA-F]+$/.test(value) && value.length >= 200 && value.length % 2 === 0;
  if (!looksEncrypted) return value;
  try {
    const plain = sm2.doDecrypt(value, privateKey(), CIPHER_MODE);
    if (!plain) throw new Error('解密结果为空');
    return plain;
  } catch (e) {
    throw new Error(
      `密钥解密失败（请刷新页面后重试；若刚更换过 IWIKI_SECRET_SM2_PRIVATE_KEY，需同步更新前端公钥）：${
        e instanceof Error ? e.message : String(e)
      }`
    );
  }
}
