import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { PartyAccess } from "./access.js";
import { fail, now } from "./contracts.js";

/**
 * 电子签名留底（PRD 2.1 ps1）。
 *
 * 安全边界（PRD 明确要求「权限仅限本人可看，不允许任何人包括开发后端查阅使用」）：
 * - 文件落在私有目录 `<privateRoot>/party-signatures/<userId>/`，权限 0700；
 * - **没有任何按 userId 取图的 HTTP 出口**：唯一的读取入口 `readOwn()` 只接受本人；
 * - 合成 Word 时由服务端在内存里读取（`openForEngine`），不经过任何列表/下载接口；
 * - 库里不存图片二进制，只存文件名与尺寸。
 */
export const MAX_SIGNATURE_BYTES = 4 * 1024 * 1024;

type SignatureKind = "png" | "jpeg";

/** 按 magic bytes 判型，不信任扩展名与 Content-Type。 */
function sniff(bytes: Buffer): SignatureKind | null {
  if (bytes.length < 8) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  return null;
}

export class PartySignatures {
  private root: string;
  get db() {
    return this.access.db;
  }
  constructor(
    private access: PartyAccess,
    privateRoot: string,
  ) {
    this.root = resolve(privateRoot, "party-signatures");
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    // 与附件目录同一套防护：不能是符号链接，避免私有图被链到公开目录
    let current = this.root;
    while (true) {
      if (existsSync(current) && lstatSync(current).isSymbolicLink())
        throw new Error("签名目录不能包含符号链接");
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    if (realpathSync(this.root) !== this.root) throw new Error("签名目录路径变化");
  }

  private dir(userId: string) {
    const dir = join(this.root, userId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  state(user: string) {
    const row = this.db
      .prepare("SELECT updatedAt,sizeBytes FROM party_signatures WHERE userId=?")
      .get(user) as { updatedAt: string; sizeBytes: number } | undefined;
    return { hasSignature: Boolean(row), updatedAt: row?.updatedAt ?? null, sizeBytes: row?.sizeBytes ?? 0 };
  }

  save(user: string, bytes: unknown) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.alloc(0);
    if (!buffer.length) fail(400, "请选择签名图片");
    if (buffer.length > MAX_SIGNATURE_BYTES) fail(413, "签名图片不能超过 4MB");
    const kind = sniff(buffer);
    if (!kind) fail(415, "签名仅支持 PNG / JPG 图片");
    const fileName = `signature.${kind === "png" ? "png" : "jpg"}`;
    const path = join(this.dir(user), fileName);
    writeFileSync(path, buffer, { mode: 0o600 });
    // 换格式时清掉旧文件，避免目录里残留两份
    for (const stale of ["signature.png", "signature.jpg"]) {
      if (stale !== fileName && existsSync(join(this.dir(user), stale))) unlinkSync(join(this.dir(user), stale));
    }
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO party_signatures(userId,fileName,mime,sizeBytes,updatedAt) VALUES (?,?,?,?,?)
         ON CONFLICT(userId) DO UPDATE SET fileName=excluded.fileName,mime=excluded.mime,sizeBytes=excluded.sizeBytes,updatedAt=excluded.updatedAt`,
      )
      .run(user, fileName, kind === "png" ? "image/png" : "image/jpeg", buffer.length, ts);
    this.access.audit(user, "signature.save", "party_signatures", user, { sizeBytes: buffer.length });
    return this.state(user);
  }

  /** 本人读自己的签名（仅用于设置页预览）。 */
  readOwn(user: string) {
    const row = this.db
      .prepare("SELECT fileName,mime FROM party_signatures WHERE userId=?")
      .get(user) as { fileName: string; mime: string } | undefined;
    if (!row) fail(404, "尚未上传签名");
    const path = join(this.root, user, row.fileName);
    if (!existsSync(path)) fail(404, "签名文件已丢失，请重新上传");
    return { mime: row.mime, bytes: readFileSync(path) };
  }

  remove(user: string) {
    const row = this.db
      .prepare("SELECT fileName FROM party_signatures WHERE userId=?")
      .get(user) as { fileName: string } | undefined;
    if (!row) return this.state(user);
    // 已被已提交/已归档批次引用的签名不能删：文档再次合成时就没有章了。
    // 换签名请直接重新上传（覆盖文件），不要删除。
    const inUse = this.inUseCount(user);
    if (inUse > 0)
      fail(409, `已有 ${inUse} 个已提交/已归档批次使用该签名，不能删除；如需更换请直接重新上传（会覆盖旧签名）`);
    const path = join(this.root, user, row.fileName);
    if (existsSync(path)) unlinkSync(path);
    this.db.prepare("DELETE FROM party_signatures WHERE userId=?").run(user);
    this.access.audit(user, "signature.remove", "party_signatures", user, {});
    return this.state(user);
  }

  /** 引用该签名的批次：团支书看自己提交过的批次、老师看自己归档过的批次（都是已定稿、可能再次合成文档的）。 */
  private inUseCount(user: string) {
    const row = this.db
      .prepare(
        `SELECT count(*) AS n FROM party_submissions
         WHERE status IN ('submitted','archived') AND (submittedBy=? OR archivedBy=?)`,
      )
      .get(user, user) as { n: number };
    return row.n;
  }

  /**
   * 供文档合成引擎在服务端内存中读取（C 线接入点）。
   * 刻意不暴露 HTTP 出口：调用方只能是后端合成流程，且不得把字节回传给任何请求方。
   */
  openForEngine(userId: string): Buffer | null {
    const row = this.db
      .prepare("SELECT fileName FROM party_signatures WHERE userId=?")
      .get(userId) as { fileName: string } | undefined;
    if (!row) return null;
    const path = join(this.root, userId, row.fileName);
    return existsSync(path) ? readFileSync(path) : null;
  }
}
