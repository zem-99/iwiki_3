import { randomBytes } from 'crypto';

const TTL_MS = 5 * 60 * 1000;

type CallbackSession = {
  accessToken: string;
  expiresAt: number;
};

const sessions = new Map<string, CallbackSession>();

export function createCallbackSession(accessToken: string) {
  const sessionId = randomBytes(16).toString('hex');
  sessions.set(sessionId, { accessToken, expiresAt: Date.now() + TTL_MS });
  return sessionId;
}

export function consumeCallbackSession(sessionId: string) {
  const session = sessions.get(sessionId);
  sessions.delete(sessionId);
  if (!session || Date.now() > session.expiresAt) return null;
  return session.accessToken;
}
