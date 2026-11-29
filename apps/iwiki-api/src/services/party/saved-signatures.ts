import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PartyAccess } from './access.js';
import { fail, now } from './contracts.js';

export type MaterialActor = {
  userId: string;
  organizationId: string;
  role: 'teacher' | 'secretary';
};
export type SavedSignature = {
  kind: 'png';
  data: Buffer;
  width: number;
  height: number;
};

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function seal(key: Buffer, context: Buffer, data: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(context);
  const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
}

function unseal(key: Buffer, context: Buffer, data: Buffer) {
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(context);
  decipher.setAuthTag(data.subarray(12, 28));
  const plain = decipher.update(data.subarray(28));
  try {
    decipher.final();
    return plain;
  } catch (error) {
    plain.fill(0);
    throw error;
  }
}

function dimensions(bytes: Buffer) {
  if (bytes.length < 33 || bytes.length > 640 * 1024 || !bytes.subarray(0, 8).equals(png) ||
      bytes.toString('ascii', 12, 16) !== 'IHDR') fail(422, '签名图片格式无效。');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > 820 || height > 300) fail(422, '签名图片尺寸无效。');
  return { width, height };
}

type SignatureRow = { id: string; createdAt: string; wrapped: Buffer; ciphertext: Buffer };

export class SavedPartySignatures {
  constructor(private readonly access: PartyAccess, private readonly localRoot: string) {
    access.db.exec(`
      CREATE TABLE IF NOT EXISTS party_saved_signatures (
        id TEXT PRIMARY KEY, organizationId TEXT NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL, wrapped BLOB NOT NULL, ciphertext BLOB NOT NULL,
        createdAt TEXT NOT NULL, revokedAt TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS party_signature_active
      ON party_saved_signatures(organizationId, userId, role) WHERE revokedAt IS NULL;
    `);
  }

  private key() {
    const configured = process.env.IWIKI_PARTY_SIGNATURE_KEY;
    if (configured !== undefined && /^[0-9a-f]{64}$/i.test(configured)) return Buffer.from(configured, 'hex');
    if (configured !== undefined || process.env.IWIKI_MEETING_PHOTOS_LOCAL !== '1') {
      fail(503, '签名加密密钥未配置。');
    }
    const path = join(this.localRoot, '.signature-key');
    try {
      try {
        writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const key = readFileSync(path);
      if (key.length === 32) return key;
    } catch { /* The key remains unavailable until deployment is fixed. */ }
    fail(503, '本机签名加密密钥不可用。');
  }

  private context(actor: MaterialActor, id: string, purpose: string) {
    return Buffer.from(JSON.stringify([actor.organizationId, actor.userId, actor.role, id, purpose]));
  }

  protectEditor(actor: MaterialActor, classId: string, input: string) {
    const key = this.key();
    const plain = Buffer.from(input);
    try {
      return seal(key, this.context(actor, classId, 'meeting-editor'), plain);
    } finally {
      plain.fill(0);
      key.fill(0);
    }
  }

  readEditor(actor: MaterialActor, classId: string, ciphertext: Buffer) {
    const key = this.key();
    let plain: Buffer | undefined;
    try {
      plain = unseal(key, this.context(actor, classId, 'meeting-editor'), ciphertext);
      return JSON.parse(plain.toString('utf8')) as unknown;
    } catch {
      return fail(409, '草稿完整性校验失败，请联系管理员。');
    } finally {
      plain?.fill(0);
      key.fill(0);
    }
  }

  current(actor: MaterialActor) {
    return this.access.db.prepare(`
      SELECT id,createdAt FROM party_saved_signatures
      WHERE organizationId=? AND userId=? AND role=? AND revokedAt IS NULL
    `).get(actor.organizationId, actor.userId, actor.role) as Pick<SignatureRow, 'id' | 'createdAt'> | undefined;
  }

  save(actor: MaterialActor, image: Buffer) {
    dimensions(image);
    const id = randomUUID();
    const createdAt = now();
    const master = this.key();
    const dataKey = randomBytes(32);
    try {
      const wrapped = seal(master, this.context(actor, id, 'key'), dataKey);
      const ciphertext = seal(dataKey, this.context(actor, id, 'signature'), image);
      this.access.db.transaction(() => {
        this.access.db.prepare(`
          UPDATE party_saved_signatures SET revokedAt=? WHERE organizationId=? AND userId=? AND role=? AND revokedAt IS NULL
        `).run(createdAt, actor.organizationId, actor.userId, actor.role);
        this.access.db.prepare(`
          INSERT INTO party_saved_signatures(id,organizationId,userId,role,wrapped,ciphertext,createdAt)
          VALUES (?,?,?,?,?,?,?)
        `).run(id, actor.organizationId, actor.userId, actor.role, wrapped, ciphertext, createdAt);
        this.access.audit(actor.userId, 'signature.save', 'signature', id, { organizationId: actor.organizationId, role: actor.role });
      })();
      return { id, createdAt };
    } finally {
      master.fill(0);
      dataKey.fill(0);
    }
  }

  revoke(actor: MaterialActor, id: string) {
    return this.access.db.transaction(() => {
      const revoked = this.access.db.prepare(`
        UPDATE party_saved_signatures SET revokedAt=?
        WHERE id=? AND organizationId=? AND userId=? AND role=? AND revokedAt IS NULL
      `).run(now(), id, actor.organizationId, actor.userId, actor.role);
      if (!revoked.changes) fail(409, '签名版本已更换或撤销，请刷新。');
      this.access.audit(actor.userId, 'signature.revoke', 'signature', id, { organizationId: actor.organizationId });
    })();
  }

  // Only the approved rendering flow calls this method, with a server-derived signer.
  readForRender(actor: MaterialActor, id: string): SavedSignature {
    const row = this.access.db.prepare(`
      SELECT wrapped,ciphertext FROM party_saved_signatures
      WHERE id=? AND organizationId=? AND userId=? AND role=? AND revokedAt IS NULL
    `).get(id, actor.organizationId, actor.userId, actor.role) as SignatureRow | undefined;
    if (!row) fail(409, '签名版本已更换或撤销，请重新确认材料。');
    const master = this.key();
    let dataKey: Buffer | undefined;
    let data: Buffer | undefined;
    try {
      dataKey = unseal(master, this.context(actor, id, 'key'), row.wrapped);
      data = unseal(dataKey, this.context(actor, id, 'signature'), row.ciphertext);
      return { kind: 'png', data, ...dimensions(data) };
    } catch {
      data?.fill(0);
      return fail(409, '签名完整性校验失败，请由本人重新上传签名。');
    } finally {
      master.fill(0);
      dataKey?.fill(0);
    }
  }
}
