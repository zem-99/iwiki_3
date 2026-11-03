import type Database from 'better-sqlite3';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { nanoid } from 'nanoid';
import { fail, text } from './contracts.js';
import { hashFormToken, type FormService } from './service.js';
import { verifiedFileMime } from '../private-file-validation.js';

export class FormFiles {
  constructor(private readonly db: Database.Database, private readonly service: FormService, private readonly root: string) {
    mkdirSync(root, { recursive: true });
  }

  upload(token: string, questionId: string, filename: string, bytes: Buffer, responseId?: string, receiptToken?: string) {
    const { form, question } = this.service.uploadMeta(token, questionId, responseId, receiptToken);
    const name = text(filename, '文件名', 255).replace(/[\\/\u0000-\u001f\u007f]/g, '_');
    const ext = extname(name).toLowerCase().slice(1);
    if (!question.allowedExtensions?.includes(ext)) fail(400, `仅支持 ${question.allowedExtensions?.join(' / ')} 格式`);
    if (!Buffer.isBuffer(bytes) || !bytes.length) fail(400, '文件内容为空');
    if (bytes.length > (question.maxSizeMb ?? 10) * 1024 * 1024) fail(400, `单个文件不能超过 ${question.maxSizeMb ?? 10}MB`);
    const mime = verifiedFileMime(name, bytes, fail);
    const id = nanoid(14);
    const storedName = `${nanoid(24)}.${ext}`;
    const uploadToken = nanoid(32);
    this.db.prepare(`INSERT INTO form_attachments(id,form_id,response_id,question_id,original_name,stored_name,mime_type,size,upload_token_hash,created_at)
      VALUES(?,?,NULL,?,?,?,?,?,?,?)`).run(id, form.id, question.id, name, storedName, mime, bytes.length, hashFormToken(uploadToken), new Date().toISOString());
    try {
      const path = this.path(storedName);
      requireWrite(path, bytes);
    } catch (error) {
      this.db.prepare('DELETE FROM form_attachments WHERE id=?').run(id);
      throw error;
    }
    return { id, uploadToken, name, type: mime, size: bytes.length };
  }

  private path(storedName: string): string {
    if (!/^[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(storedName)) fail(400, '附件路径无效');
    const path = resolve(this.root, storedName);
    if (!path.startsWith(resolve(this.root) + sep)) fail(400, '附件路径无效');
    return path;
  }

  managerFile(actorId: string, attachmentId: string) {
    return this.file(this.service.canDownloadAttachment(actorId, attachmentId));
  }

  receiptFile(responseId: string, attachmentId: string, token: string) {
    return this.file(this.service.receiptAttachment(responseId, attachmentId, token));
  }

  private file(row: Record<string, any>) {
    return { bytes: readFileSync(this.path(row.stored_name)), name: row.original_name as string, type: row.mime_type as string };
  }
}

import { writeFileSync } from 'node:fs';
function requireWrite(path: string, bytes: Buffer): void { writeFileSync(path, bytes, { flag: 'wx' }); }
