import {
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { HeritageAccess } from "./access.js";
import { fail, id, now, text } from "./contracts.js";
export const MAX_UPLOAD = 20 * 1024 * 1024;
export class HeritageFiles {
  private root: string;
  constructor(
    private access: HeritageAccess,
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
        throw new Error("传承附件目录不能包含符号链接");
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  private checkRoot() {
    this.checkAncestors();
    if (realpathSync(this.root) !== this.root)
      throw new Error("传承附件目录路径变化");
    for (const forbidden of this.forbiddenRoots) {
      const base = existsSync(forbidden)
        ? realpathSync(forbidden)
        : resolve(forbidden);
      const rel = relative(base, this.root);
      if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)))
        throw new Error("传承附件不能放入公开目录");
    }
  }
  upload(user: string, recordId: string, filename: unknown, bytes: unknown) {
    this.access.owner(user, recordId);
    const name = text(filename, 200);
    if (/[\\/\x00-\x1f\x7f]/.test(name) || name === "." || name === "..")
      fail(400, "文件名无效");
    if (!Buffer.isBuffer(bytes) || bytes.length === 0)
      fail(400, "请选择非空文件");
    if (bytes.length > MAX_UPLOAD) fail(413, "单个附件不能超过 20 MB");
    this.checkRoot();
    const fileId = id(),
      path = join(this.root, fileId);
    // 配额检查与登记写入同一事务：并发上传不能再轻微突破 50 个/200MB。
    this.access.db.transaction(() => {
      const quota = this.access.db
        .prepare(
          "SELECT count(*) AS count,COALESCE(sum(sizeBytes),0) AS bytes FROM heritage_files WHERE recordId=?",
        )
        .get(recordId) as any;
      if (quota.count >= 50 || quota.bytes + bytes.length > 200 * 1024 * 1024)
        fail(413, "每份文档最多 50 个附件、总计 200 MB");
      const fd = openSync(
        path,
        constants.O_CREAT |
          constants.O_EXCL |
          constants.O_WRONLY |
          constants.O_NOFOLLOW,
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
        this.access.db
          .prepare("INSERT INTO heritage_files VALUES (?,?,?,?,?)")
          .run(fileId, recordId, name, bytes.length, now());
      } catch (e) {
        unlinkSync(path);
        throw e;
      }
    })();
    return this.access.db
      .prepare("SELECT * FROM heritage_files WHERE id=?")
      .get(fileId);
  }
  read(user: string, fileId: string) {
    const file = this.access.db
      .prepare("SELECT * FROM heritage_files WHERE id=?")
      .get(fileId) as any;
    if (!file) fail(404, "附件不存在");
    this.access.record(user, file.recordId);
    this.checkRoot();
    let fd: number;
    try {
      fd = openSync(
        join(this.root, file.id),
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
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
}
