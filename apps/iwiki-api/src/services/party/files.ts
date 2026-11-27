import {
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { PartyAccess } from "./access.js";
import { fail, id, now, text } from "./contracts.js";
import type { PartyMessages } from "./messages.js";

export const MAX_UPLOAD = 20 * 1024 * 1024;
/** PRD：证明材料支持 PDF/Word/JPG/PNG 多文件。 */
const ALLOWED_EXTENSIONS: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
export const MAX_FILES_PER_RECORD = 20;
export const MAX_TOTAL_PER_RECORD = 100 * 1024 * 1024;

/** 证明材料附件：复用 heritage files 的私有目录 + 配额同事务模式。 */
export class PartyFiles {
  private root: string;
  get db() {
    return this.access.db;
  }
  constructor(
    private access: PartyAccess,
    private messages: PartyMessages,
    root: string,
    private forbiddenRoots: string[] = [],
  ) {
    this.root = resolve(root);
    this.checkAncestors();
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    this.checkRoot();
  }
  private checkAncestors() {
    let current = this.root;
    while (true) {
      if (existsSync(current) && lstatSync(current).isSymbolicLink())
        throw new Error("党务附件目录不能包含符号链接");
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  private checkRoot() {
    this.checkAncestors();
    if (realpathSync(this.root) !== this.root)
      throw new Error("党务附件目录路径变化");
    for (const forbidden of this.forbiddenRoots) {
      const base = existsSync(forbidden) ? realpathSync(forbidden) : resolve(forbidden);
      const rel = relative(base, this.root);
      if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)))
        throw new Error("党务附件不能放入公开目录");
    }
  }
  private diskPath(fileId: string) {
    return join(this.root, fileId);
  }

  upload(user: string, recordId: string, filename: unknown, bytes: unknown) {
    const record = this.access.record(recordId);
    const isOwner = record.userId === user;
    if (isOwner) {
      if (record.status !== "pending")
        fail(409, "已审核的记录不能补充材料，请编辑记录重新提交审核后再上传");
    } else {
      this.access.requireManageRecord(user, record);
    }
    const name = text(filename, 200);
    if (/[\\/\x00-\x1f\x7f]/.test(name) || name === "." || name === "..")
      fail(400, "文件名无效");
    const ext = (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? "").toLowerCase();
    const mime = ALLOWED_EXTENSIONS[ext];
    if (!mime) fail(400, "证明材料仅支持 PDF、Word、JPG、PNG 文件");
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) fail(400, "请选择非空文件");
    if (bytes.length > MAX_UPLOAD) fail(413, "单个附件不能超过 20 MB");
    this.checkRoot();
    const fileId = id();
    const path = this.diskPath(fileId);
    // 配额检查与登记写入同一事务：并发上传不能突破单记录限额。
    this.access.db.transaction(() => {
      const quota = this.db
        .prepare(
          "SELECT count(*) AS count,COALESCE(sum(sizeBytes),0) AS bytes FROM party_record_files WHERE recordId=?",
        )
        .get(recordId) as any;
      if (quota.count >= MAX_FILES_PER_RECORD || quota.bytes + bytes.length > MAX_TOTAL_PER_RECORD)
        fail(413, "每条记录最多 20 个附件、总计 100 MB");
      const fd = openSync(
        path,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        writeFileSync(fd, bytes);
      } catch (e) {
        unlinkSync(path);
        throw e;
      } finally {
        closeSync(fd);
      }
      try {
        this.db
          .prepare(
            "INSERT INTO party_record_files(id,recordId,name,mime,sizeBytes,createdAt) VALUES (?,?,?,?,?,?)",
          )
          .run(fileId, recordId, name, mime, bytes.length, now());
      } catch (e) {
        unlinkSync(path);
        throw e;
      }
    })();
    if (!isOwner) {
      this.access.audit(user, "record.file.add", "record", recordId, { name });
      this.messages.send(
        record.userId,
        "record.edited",
        "你的记录被补充了证明材料",
        `材料：${name}`,
        { type: "record", id: recordId },
      );
    }
    return this.db.prepare("SELECT * FROM party_record_files WHERE id=?").get(fileId);
  }

  listByRecord(user: string, recordId: string) {
    const record = this.access.record(recordId);
    this.access.requireViewRecordFiles(user, record);
    return this.db
      .prepare("SELECT * FROM party_record_files WHERE recordId=? ORDER BY createdAt,id")
      .all(recordId);
  }

  read(user: string, fileId: string) {
    const file = this.db
      .prepare("SELECT * FROM party_record_files WHERE id=?")
      .get(fileId) as any;
    if (!file) fail(404, "附件不存在");
    const record = this.access.record(file.recordId);
    // 查看跟随时间线可见范围（本人/老师/团支书）；上传与删除仍限管理范围。
    this.access.requireViewTimeline(user, record.userId);
    this.checkRoot();
    let fd: number;
    try {
      fd = openSync(this.diskPath(file.id), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch {
      fail(404, "附件暂时不可用，请稍后重试");
    }
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== file.sizeBytes)
        fail(404, "附件暂时不可用");
      return { ...file, bytes: readFileSync(fd) };
    } finally {
      closeSync(fd);
    }
  }

  remove(user: string, fileId: string) {
    const file = this.db
      .prepare("SELECT * FROM party_record_files WHERE id=?")
      .get(fileId) as any;
    if (!file) fail(404, "附件不存在");
    const record = this.access.record(file.recordId);
    const isOwner = record.userId === user;
    if (isOwner) {
      if (record.status !== "pending")
        fail(409, "已审核的记录不能改动材料，请编辑记录重新提交审核");
    } else {
      this.access.requireManageRecord(user, record);
    }
    this.checkRoot();
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM party_record_files WHERE id=?").run(fileId);
    })();
    try {
      unlinkSync(this.diskPath(fileId));
    } catch {
      /* 磁盘清理失败不阻塞登记删除 */
    }
    if (!isOwner) {
      this.access.audit(user, "record.file.remove", "record", record.id, { name: file.name });
      this.messages.send(
        record.userId,
        "record.edited",
        "你的记录的一个证明材料被移除",
        `材料：${file.name}`,
        { type: "record", id: record.id },
      );
    }
    return { ok: true };
  }

  /** 记录删除时的磁盘清理回调（DB 行由 records.remove 在事务内删）。 */
  unlinkForRecord(fileId: string) {
    unlinkSync(this.diskPath(fileId));
  }

  /** 导出场景的内部读取：权限由导出服务（时间线可见性）统一校验。 */
  readRawBytes(fileId: string): Buffer {
    const file = this.db
      .prepare("SELECT * FROM party_record_files WHERE id=?")
      .get(fileId) as any;
    if (!file) fail(404, "附件不存在");
    this.checkRoot();
    let fd: number;
    try {
      fd = openSync(this.diskPath(file.id), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch {
      fail(404, "附件暂时不可用，请稍后重试");
    }
    try {
      return readFileSync(fd);
    } finally {
      closeSync(fd);
    }
  }
}
