import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileSignature as signature, verifiedFileMime } from '../private-file-validation.js';
import { convertOfficeToPdf } from '../ppt-convert.js';
import { fail } from './contracts.js';
import { OrganizationService } from './service.js';
export const MAX_UPLOAD = 50 * 1024 * 1024;
export type OfficeConverter = typeof convertOfficeToPdf;
export class OrganizationFiles {
    readonly root: string;
    private activeConversions = new Map<string, number>();
    constructor(private service: OrganizationService, root: string, forbiddenRoots: string[] = [], private convertOffice: OfficeConverter = convertOfficeToPdf) {
        if (!isAbsolute(root))
            throw new Error('Organization attachment root must be absolute');
        mkdirSync(root, { recursive: true, mode: 0o700 });
        if (lstatSync(root).isSymbolicLink())
            throw new Error('Organization attachment root cannot be a symlink');
        this.root = realpathSync(root);
        for (const forbidden of forbiddenRoots) {
            const path = existsSync(forbidden) ? realpathSync(forbidden) : resolve(forbidden);
            const rel = relative(path, this.root);
            if (!rel || (!rel.startsWith('..') && !isAbsolute(rel)))
                throw new Error('Organization attachment root must be private');
        }
    }
    async upload(actor: string, name: unknown, body: unknown) {
        this.service.requireAccess(actor);
        if (typeof name !== 'string' || !name || name.length > 250 || /[\\/\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..')
            fail(400, '文件名无效');
        if (!Buffer.isBuffer(body) || body.length === 0)
            fail(400, '文件不能为空');
        if (body.length > MAX_UPLOAD)
            fail(413, '文件超过 50 MiB');
        const type = verifiedFileMime(name, body, fail), sha256 = createHash('sha256').update(body).digest('hex');
        const since = new Date(Date.now() - 60000).toISOString();
        const count = this.service.db.prepare('SELECT COUNT(*) AS count FROM organization_files WHERE uploaded_by=? AND created_at>=?').get(actor, since) as { count: number };
        if (count.count >= 5)
            fail(429, '每分钟最多上传五个文件');
        const staging = join(this.root, `${sha256}.${randomUUID()}.upload-tmp`);
        const shared = join(this.root, sha256);
        const id = randomUUID();
        try {
            // Bulk bytes stay request-private until publication and registration hold
            // the same SQLite write lock. Another upload cannot register a source
            // that this upload is still allowed to remove after failure.
            await writeFile(staging, body, { flag: 'wx', mode: 0o600 });
            this.service.db.transaction(() => {
                this.service.requireAccess(actor);
                const latest = this.service.db.prepare('SELECT COUNT(*) AS count FROM organization_files WHERE uploaded_by=? AND created_at>=?').get(actor, since) as { count: number };
                if (latest.count >= 5)
                    fail(429, '每分钟最多上传五个文件');
                const registered = Boolean(this.service.db.prepare('SELECT 1 FROM organization_blobs WHERE sha256=?').get(sha256));
                let createdBlob = false;
                try {
                    try {
                        linkSync(staging, shared);
                        createdBlob = true;
                    }
                    catch (e) {
                        if ((e as NodeJS.ErrnoException).code !== 'EEXIST')
                            throw e;
                        this.originalSync({ sha256, size: body.length });
                    }
                    this.service.db.prepare('INSERT OR IGNORE INTO organization_blobs(sha256,size) VALUES (?,?)').run(sha256, body.length);
                    this.service.db.prepare('INSERT INTO organization_files(id,name,type,size,sha256,uploaded_by,created_at) VALUES (?,?,?,?,?,?,?)').run(id, name, type, body.length, sha256, actor, new Date().toISOString());
                }
                catch (e) {
                    // The immediate transaction and synchronous unlink keep the
                    // reference check atomic with other upload registrations.
                    // Preserve existing receipts, including a repaired source.
                    if (createdBlob && !registered && !this.service.db.prepare('SELECT 1 FROM organization_files WHERE sha256=? LIMIT 1').get(sha256)) {
                        try { unlinkSync(shared); } catch { /* Preserve the registration error. */ }
                    }
                    throw e;
                }
            }).immediate();
            return this.service.fileDto({ id, name, type, size: body.length, sha256 });
        }
        finally {
            await unlink(staging).catch(() => {});
        }
    }
    private originalSync(row: { sha256: string; size: number }): void {
        let file: number | undefined;
        try {
            file = openSync(join(this.root, row.sha256), constants.O_RDONLY | constants.O_NOFOLLOW);
            if (!fstatSync(file).isFile())
                fail(404, '文件不存在');
            const bytes = readFileSync(file);
            if (bytes.length !== row.size || createHash('sha256').update(bytes).digest('hex') !== row.sha256)
                fail(404, '文件校验失败');
        }
        catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ELOOP')
                fail(404, '文件不存在');
            throw e;
        }
        finally {
            if (file !== undefined)
                closeSync(file);
        }
    }
    private async secureRead(name: string) { if (!/^[a-f0-9]{64}(\.pdf-preview)?$/.test(name))
        fail(404, '文件不存在'); let file; try {
        file = await open(join(this.root, name), constants.O_RDONLY | constants.O_NOFOLLOW);
        const stat = await file.stat();
        if (!stat.isFile())
            fail(404, '文件不存在');
        return await file.readFile();
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ELOOP')
            fail(404, '文件不存在');
        throw e;
    }
    finally {
        await file?.close();
    } }
    async original(row: {
        sha256: string;
        size: number;
    }) { const bytes = await this.secureRead(row.sha256); if (bytes.length !== row.size || createHash('sha256').update(bytes).digest('hex') !== row.sha256)
        fail(404, '文件校验失败'); return bytes; }
    async response(actor: string, id: string, mode: 'original' | 'preview' | 'cover') {
        const row = this.service.authorizedFile(actor, id);
        const source = await this.original(row as {
            sha256: string;
            size: number;
        });
        let bytes: Buffer = source, type = row.type, name = row.name;
        if (mode !== 'original') {
            if (/\.(docx?|pptx?)$/i.test(row.name)) {
                const cache = row.sha256 + '.pdf-preview';
                let cached: Buffer | undefined;
                try {
                    cached = await this.secureRead(cache);
                }
                catch (e) {
                    if (!(e instanceof Error && 'status' in e && (e as {
                        status: number;
                    }).status === 404))
                        throw e;
                }
                if (cached && signature(cached, '%PDF-'))
                    bytes = cached;
                else {
                    const active = this.activeConversions.get(actor) ?? 0;
                    if (active >= 2)
                        fail(429, '预览转换繁忙，请稍后重试');
                    this.activeConversions.set(actor, active + 1);
                    let result;
                    try {
                        result = await this.convertOffice(source, row.name);
                    }
                    finally {
                        const current = this.activeConversions.get(actor) ?? 1;
                        if (current <= 1)
                            this.activeConversions.delete(actor);
                        else
                            this.activeConversions.set(actor, current - 1);
                    }
                    if (!result.ok || !result.pdf)
                        fail(422, '预览转换失败，请下载原始文件');
                    if (!signature(result.pdf, '%PDF-'))
                        fail(422, '预览转换结果无效，请下载原始文件');
                    bytes = result.pdf;
                    const temporary = `${row.sha256}.${randomUUID()}.pdf-tmp`;
                    try {
                        await writeFile(join(this.root, temporary), bytes, { mode: 0o600 });
                        await rename(join(this.root, temporary), join(this.root, cache));
                    }
                    catch (e) {
                        await unlink(join(this.root, temporary)).catch(() => {});
                        // 并发请求可能已先发布等价缓存；输掉 rename 竞争不应让可用的预览失败。
                        const cached = await this.secureRead(cache).catch(() => undefined);
                        if (!cached || !signature(cached, '%PDF-'))
                            throw e;
                        bytes = cached;
                    }
                }
                type = 'application/pdf';
                name = row.name.replace(/\.[^.]+$/, '.pdf');
            }
            else if (mode === 'cover' && type !== 'application/pdf' && !type.startsWith('image/'))
                fail(422, '此文件没有封面预览');
            else if (type === 'application/zip')
                fail(422, '压缩包请下载原始文件');
        }
        // Conversion/read may take time. A revoked member must not receive its result.
        this.service.authorizedFile(actor, id);
        return { bytes, type, name };
    }
}
