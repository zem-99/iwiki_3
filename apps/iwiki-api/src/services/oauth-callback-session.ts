import { randomBytes } from 'crypto';
import type { SsoIdentity } from './sso-client.js';

const TTL_MS = 5 * 60 * 1000;

type CallbackSession = {
  identity: SsoIdentity;
  tokenMeta: { tokenType: string; expiresIn?: number; scope?: string };
  expiresAt: number;
};

const sessions = new Map<string, CallbackSession>();

/** token 交换与用户落库之间的短桥：只存身份 claims，不保存 UniSSO access token */
export function createCallbackSession(
  identity: SsoIdentity,
  tokenMeta: CallbackSession['tokenMeta'] = { tokenType: 'Bearer' }
) {
  const sessionId = randomBytes(16).toString('hex');
  sessions.set(sessionId, { identity, tokenMeta, expiresAt: Date.now() + TTL_MS });
  return sessionId;
}

export function consumeCallbackSession(sessionId: string): CallbackSession | null {
  const session = sessions.get(sessionId);
  sessions.delete(sessionId);
  if (!session || Date.now() > session.expiresAt) return null;
  return session;
}