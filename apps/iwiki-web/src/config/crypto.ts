/**
 * 密钥传输加密（SM2）——公钥硬编码。
 *
 * 管理后台保存 API Key 时，先用这里的公钥加密，再发给后端；
 * 后端用 IWIKI_SECRET_SM2_PRIVATE_KEY 私钥解密，再以 SM4 密文入库。
 * 公钥与私钥必须成对：更换私钥后须同步替换此处的公钥。
 */

/** 与后端 CIPHER_MODE 保持一致：C1C3C2 */
const CIPHER_MODE = 1;

export const SM2_PUBLIC_KEY =
  '0482afd0b2510b98ec6c8899020a8b3d7dd83d8994ffb73dfe851b65cda93b5e250486267995d8e7d5bbe563bb562aacd2d91111d8f4e1defb3b980b5e43f29821';

type Sm2Like = {
  doEncrypt: (data: string, publicKey: string, cipherMode?: number) => string;
};

let sm2Module: Sm2Like | null = null;

async function loadSm2(): Promise<Sm2Like> {
  if (sm2Module) return sm2Module;
  const mod = (await import('sm-crypto')) as unknown as { default?: { sm2: Sm2Like }; sm2?: Sm2Like };
  const sm2 = mod.sm2 ?? mod.default?.sm2;
  if (!sm2) throw new Error('SM2 加密库加载失败');
  sm2Module = sm2;
  return sm2;
}

/** 加密敏感串（如 API Key）；空串原样返回 */
export async function encryptSecret(plain: string): Promise<string> {
  const text = plain.trim();
  if (!text) return '';
  const sm2 = await loadSm2();
  return sm2.doEncrypt(text, SM2_PUBLIC_KEY, CIPHER_MODE);
}

/** 判断是否已是密文（避免重复加密） */
export function isCipherText(value: string): boolean {
  return /^[0-9a-fA-F]{80,}$/.test(value.trim());
}

/** 幂等加密：已是密文则直接返回 */
export async function encryptSecretIfNeeded(plain: string): Promise<string> {
  const text = plain.trim();
  if (!text || isCipherText(text)) return text;
  return encryptSecret(text);
}
