import { db } from '../../db/init.js';
import { decryptSecret, encryptSecret, isEncryptedValue } from '../secret-crypto.js';

const CLIENT_ID_KEY = 'dingtalk_client_id';
const CLIENT_SECRET_KEY = 'dingtalk_client_secret';

function stored(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key=?').get(key) as { value: string } | undefined;
  return row?.value.trim() || null;
}

function save(key: string, value: string, updatedBy: string | null): void {
  db.prepare(`INSERT INTO platform_settings(key,value,updated_at,updated_by) VALUES(?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
    .run(key, encryptSecret(value), new Date().toISOString(), updatedBy);
}

export function getDingTalkCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = decryptSecret(stored(CLIENT_ID_KEY))?.trim() ?? '';
  const clientSecret = decryptSecret(stored(CLIENT_SECRET_KEY))?.trim() ?? '';
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function getDingTalkSettingsForAdmin() {
  const clientId = decryptSecret(stored(CLIENT_ID_KEY)) ?? '';
  const secret = stored(CLIENT_SECRET_KEY);
  return {
    configured: Boolean(getDingTalkCredentials()),
    clientId,
    secretConfigured: Boolean(decryptSecret(secret)),
    encrypted: Boolean(secret && isEncryptedValue(secret)),
    restartRequired: true,
  };
}

export function setDingTalkCredentials(clientId: string, clientSecret: string | undefined, updatedBy: string | null) {
  const id = clientId.trim();
  if (!id) throw new Error('Client ID 不能为空');
  const existing = getDingTalkCredentials();
  const secret = clientSecret?.trim() || existing?.clientSecret || '';
  if (!secret) throw new Error('首次配置必须填写 Client Secret');
  db.transaction(() => {
    save(CLIENT_ID_KEY, id, updatedBy);
    save(CLIENT_SECRET_KEY, secret, updatedBy);
  })();
  return getDingTalkSettingsForAdmin();
}

export function clearDingTalkCredentials() {
  db.prepare('DELETE FROM platform_settings WHERE key IN (?,?)').run(CLIENT_ID_KEY, CLIENT_SECRET_KEY);
  return getDingTalkSettingsForAdmin();
}
