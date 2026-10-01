import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { oauthConfig } from '../config/oauth.js';

/** 纯 hex、无特殊字符，兼容 SSE Market 授权页对 state 的传递 */
const NONCE_LEN = 48;
const SIG_LEN = 16;

function sign(nonce: string) {
  const secret = oauthConfig.appSecret || 'iwiki-oauth-state';
  return createHmac('sha256', secret).update(nonce).digest('hex').slice(0, SIG_LEN);
}

export function createOAuthState() {
  const nonce = randomBytes(24).toString('hex');
  return nonce + sign(nonce);
}

export function consumeOAuthState(state: string) {
  if (!/^[a-f0-9]+$/.test(state) || state.length !== NONCE_LEN + SIG_LEN) {
    return false;
  }
  const nonce = state.slice(0, NONCE_LEN);
  const sig = state.slice(NONCE_LEN);
  const expected = sign(nonce);
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  } catch {
    return false;
  }
  return true;
}
