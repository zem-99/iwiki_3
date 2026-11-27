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
import { fail, id, now } from "./contracts.js";

/**
 * 报送附件：出席团员签字照、会议现场照片。
 *
 * 与签名留底不同，这些是**班级材料**，团支书与党务老师都可查看（老师要预览/归档）。
 * 原图先落地，白底化与等比例排版由 C 线引擎处理后再回填（当前引擎未接入，
 * 列表里给前端一个 processing 标记，不假装已处理）。
 */
export const MAX_REPORT_FILE_BYTES = 20 * 1024 * 1024;
/** 一次报送最多 60 个附件（签字长图可能拆多张，会议照片一般 3 张） */
const MAX_FILES_PER_SUBMISSION = 60;

const ALLOWED: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
};

function sniff(bytes: Buffer): string | null {
  if (bytes.length < 8) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

export class PartyReportFiles {
  private root: string;
  get db() {
    return this.access.db;
  }
  constructor(
    private access: PartyAccess,
    privateRoot: string,
  ) {
    this.root = resolve(privateRoot, "party-report");
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    let current = this.root;
    while (true) {
      if (existsSync(current) && lstatSync(current).isSymbolicLink())
        throw new Error("报送附件目录不能包含符号链接");
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    if (realpathSync(this.root) !== this.root) throw new Error("报送附件目录路径变化");
  }

  private dir(submissionId: string) {
    const dir = join(this.root, submissionId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  /** 团支书上传（仅本班、仅草稿/退回态）；文件名只留展示用，磁盘上用随机 id。 */
  upload(user: string, submissionId: string, kind: string, filename: unknown, bytes: unknown) {
    const row = this.db
      .prepare("SELECT * FROM party_submissions WHERE id=?")
      .get(submissionId) as any;
    if (!row) fail(404, "报送批次不存在");
    if (!this.access.secretaryClassIds(user).includes(row.classId))
      fail(403, "只能上传本班材料");
    if (row.status === "submitted" || row.status === "archived")
      fail(409, "材料已提交，不能再增删附件");
    if (kind !== "signature-sheet" && kind !== "meeting-photo") fail(400, "附件类型无效");
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.alloc(0);
    if (!buffer.length) fail(400, "请选择图片");
    if (buffer.length > MAX_REPORT_FILE_BYTES) fail(413, "单张图片不能超过 20MB");
    const mime = sniff(buffer);
    if (!mime) fail(415, "只支持 PNG / JPG 图片");
    const count = (
      this.db
        .prepare("SELECT count(*) AS n FROM party_submission_files WHERE submissionId=?")
        .get(submissionId) as { n: number }
    ).n;
    if (count >= MAX_FILES_PER_SUBMISSION) fail(409, "附件数量已达上限（60 个）");
    const fileId = id();
    const name = String(filename ?? "").slice(0, 120) || `附件.${ALLOWED[mime]}`;
    writeFileSync(join(this.dir(submissionId), fileId), buffer, { mode: 0o600 });
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO party_submission_files(id,submissionId,kind,ownerUserId,name,mime,sizeBytes,createdAt)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(fileId, submissionId, kind, user, name, mime, buffer.length, ts);
    this.access.audit(user, "report.file.upload", "party_submission", submissionId, {
      fileId,
      kind,
      sizeBytes: buffer.length,
    });
    return this.dto(fileId);
  }

  private dto(fileId: string) {
    const row = this.db
      .prepare(
        "SELECT id,kind,ownerUserId,name,mime,sizeBytes,createdAt FROM party_submission_files WHERE id=?",
      )
      .get(fileId) as any;
    if (!row) fail(404, "附件不存在");
    return {
      id: row.id,
      kind: row.kind,
      ownerUserId: row.ownerUserId,
      name: row.name,
      mime: row.mime,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt,
      /** C 线引擎未接入：原图已存，白底化/排版尚未执行 */
      processing: !this.engineReady,
    };
  }

  private engineReady = false;

  list(submissionId: string) {
    return (
      this.db
        .prepare(
          "SELECT id FROM party_submission_files WHERE submissionId=? ORDER BY createdAt,id",
        )
        .all(submissionId) as { id: string }[]
    ).map((row) => this.dto(row.id));
  }

  /** 团支书（本班）与党务老师可读；其他人一律 403。 */
  read(user: string, fileId: string) {
    const row = this.db
      .prepare(
        `SELECT f.*,s.classId FROM party_submission_files f
         JOIN party_submissions s ON s.id=f.submissionId WHERE f.id=?`,
      )
      .get(fileId) as any;
    if (!row) fail(404, "附件不存在");
    if (!this.access.teacher(user) && !this.access.secretaryClassIds(user).includes(row.classId))
      fail(403, "无权查看该附件");
    const path = join(this.root, row.submissionId, row.id);
    if (!existsSync(path)) fail(404, "附件文件已丢失，请重新上传");
    return { name: row.name as string, mime: row.mime as string, bytes: readFileSync(path) };
  }

  remove(user: string, fileId: string) {
    const row = this.db
      .prepare(
        `SELECT f.submissionId,f.kind,s.classId,s.status FROM party_submission_files f
         JOIN party_submissions s ON s.id=f.submissionId WHERE f.id=?`,
      )
      .get(fileId) as any;
    if (!row) fail(404, "附件不存在");
    if (!this.access.secretaryClassIds(user).includes(row.classId))
      fail(403, "只能删除本班材料");
    if (row.status === "submitted" || row.status === "archived")
      fail(409, "材料已提交，不能删除附件");
    const path = join(this.root, row.submissionId, fileId);
    if (existsSync(path)) unlinkSync(path);
    this.db.prepare("DELETE FROM party_submission_files WHERE id=?").run(fileId);
    this.access.audit(user, "report.file.remove", "party_submission", row.submissionId, { fileId });
    return { ok: true };
  }

  /** 由路由在构造时告知文档引擎是否已接入，用于列表里的 processing 标记。 */
  setEngineReady(ready: boolean) {
    this.engineReady = ready;
  }
}
