import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import type { PartyAccess } from "./access.js";
import { fail } from "./contracts.js";
import type { PartyFiles } from "./files.js";

const FONT = "宋体";

/** 极简 PNG/JPEG 尺寸探测，用于按比例缩放嵌入图片；解析失败退回 4:3 默认。 */
function imageDimensions(bytes: Buffer, ext: string): { width: number; height: number } {
  const fallback = { width: 400, height: 300 };
  try {
    if (ext === "png" && bytes.length > 24 && bytes[0] === 0x89 && bytes.toString("ascii", 1, 4) === "PNG")
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    if (ext === "jpg" || ext === "jpeg") {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) break;
        const marker = bytes[offset + 1];
        const length = bytes.readUInt16BE(offset + 2);
        if (marker >= 0xc0 && marker <= 0xc3 && marker !== 0xc1 && length >= 7)
          return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
        offset += 2 + length;
      }
    }
  } catch {
    /* 尺寸探测失败按默认比例嵌入 */
  }
  return fallback;
}

/** 版面宽度上限（A4 可用宽约 585px@96dpi），按比例缩放，避免超版心。 */
function fitImage(dim: { width: number; height: number }) {
  const maxW = 440;
  const maxH = 520;
  const scale = Math.min(maxW / (dim.width || maxW), maxH / (dim.height || maxH), 1);
  return {
    width: Math.max(1, Math.round(dim.width * scale)),
    height: Math.max(1, Math.round(dim.height * scale)),
  };
}

const run = (text: string, opts: { bold?: boolean; size?: number } = {}) =>
  new TextRun({ text, font: FONT, size: opts.size ?? 21, bold: opts.bold ?? false });

const para = (children: TextRun[], opts: { spacing?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}) =>
  new Paragraph({
    children,
    spacing: { after: opts.spacing ?? 120 },
    alignment: opts.align,
  });

const cell = (text: string, opts: { bold?: boolean; width?: number; center?: boolean } = {}) =>
  new TableCell({
    verticalAlign: VerticalAlign.CENTER,
    width: opts.width ? { size: opts.width, type: WidthType.DXA } : undefined,
    children: [para([run(text, { bold: opts.bold })], { align: opts.center ? AlignmentType.CENTER : undefined, spacing: 40 })],
  });

function table(rows: TableRow[]) {
  return new Table({
    rows,
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "000000" },
    },
  });
}

/** 附件字节（导出场景：权限已在上层校验，直接读盘）。 */
interface ExportFile {
  name: string;
  mime: string;
  bytes: Buffer;
}

export class PartyExport {
  constructor(
    private access: PartyAccess,
    private files: PartyFiles,
  ) {}
  get db() {
    return this.access.db;
  }

  private loadMember(viewer: string, targetUserId: string) {
    this.access.requireViewTimeline(viewer, targetUserId);
    const person = this.access.targetUser(targetUserId);
    const membership = this.access.membership(targetUserId);
    if (!membership) fail(404, "该用户尚未加入行政班");
    const klass = this.access.class(membership.classId);
    const approved = this.db
      .prepare(
        "SELECT * FROM party_records WHERE userId=? AND status='approved' ORDER BY occurredAt,createdAt",
      )
      .all(targetUserId) as any[];
    const milestones: Record<string, string> = {};
    for (const row of this.db
      .prepare(
        `SELECT milestoneType,min(occurredAt) AS date FROM party_records
         WHERE userId=? AND recordType='milestone' AND status='approved' AND milestoneType IS NOT NULL
         GROUP BY milestoneType`,
      )
      .all(targetUserId) as any[])
      milestones[row.milestoneType] = row.date;
    const totals = this.db
      .prepare(
        `SELECT
          COALESCE(sum(CASE WHEN recordType='study' AND status='approved' THEN hours END),0) AS studyHours,
          COALESCE(sum(CASE WHEN recordType='volunteer' AND status='approved' THEN hours END),0) AS volunteerHours
         FROM party_records WHERE userId=?`,
      )
      .get(targetUserId) as any;
    return {
      name: person.name,
      classLabel: `${klass.grade}${klass.name}`,
      membership,
      approved,
      milestones,
      studyHours: totals.studyHours,
      volunteerHours: totals.volunteerHours,
      stageConfig: this.db
        .prepare("SELECT * FROM party_stage_config WHERE stage=?")
        .get(membership.politicalStatus) as any,
    };
  }

  private filesFor(records: any[]): Map<string, ExportFile[]> {
    const map = new Map<string, ExportFile[]>();
    for (const record of records) {
      const rows = this.db
        .prepare("SELECT * FROM party_record_files WHERE recordId=? ORDER BY createdAt,id")
        .all(record.id) as any[];
      if (!rows.length) continue;
      map.set(
        record.id,
        rows.map((row) => ({ name: row.name, mime: row.mime, bytes: this.files.readRawBytes(row.id) })),
      );
    }
    return map;
  }

  private infoRow(label: string, value: string) {
    return new TableRow({
      children: [
        cell(label, { bold: true, width: 2600, center: true }),
        cell(value || "", { width: 6940 }),
      ],
    });
  }

  /** 表1：学时登记表。头部档案信息 + 理论实践明细 + 阶段要求说明。 */
  async registerTable(viewer: string, targetUserId: string) {
    const m = this.loadMember(viewer, targetUserId);
    const studies = m.approved.filter((r: any) => r.recordType === "study");
    const config = m.stageConfig;
    const noteText = config
      ? `注：${m.membership.politicalStatus}阶段须完成不少于 ${config.studyHours} 学时的理论/实践学时与不少于 ${config.volunteerHours} 的志愿时长，且培养考察时间不少于 ${config.cultureMonths} 个月。`
      : "注：学时与志愿时长要求以学院最新培养方案为准（当前阶段暂未配置量化要求）。";
    const children: (Paragraph | Table)[] = [
      para([run("学时登记表", { bold: true, size: 32 })], { align: AlignmentType.CENTER, spacing: 240 }),
      table([
        this.infoRow("姓名", m.name),
        this.infoRow("年级班级", m.classLabel),
        this.infoRow("学号", m.membership.studentNo),
        this.infoRow("出生年月", m.membership.birthDate),
        this.infoRow("申请入党时间", m.milestones["提交申请书"] ?? ""),
        this.infoRow("首次组织谈话时间", m.milestones["入党谈话"] ?? ""),
        this.infoRow("确定为入党积极分子时间", m.milestones["确定为入党积极分子"] ?? ""),
      ]),
      para([run("")], { spacing: 60 }),
      table([
        new TableRow({
          children: [
            new TableCell({
              columnSpan: 5,
              verticalAlign: VerticalAlign.CENTER,
              children: [para([run("理论实践", { bold: true })], { align: AlignmentType.CENTER, spacing: 40 })],
            }),
          ],
        }),
        new TableRow({
          children: [
            cell("时间", { bold: true, center: true, width: 1800 }),
            cell("地点", { bold: true, center: true, width: 1500 }),
            cell("内容", { bold: true, center: true, width: 3740 }),
            cell("学时", { bold: true, center: true, width: 1000 }),
            cell("证明人", { bold: true, center: true, width: 1500 }),
          ],
        }),
        ...studies.map(
          (r: any) =>
            new TableRow({
              children: [
                cell(r.occurredAt, { center: true }),
                cell(r.location),
                cell(r.content ? `${r.title}　${r.content}` : r.title),
                cell(String(r.hours ?? "")),
                cell(r.witness),
              ],
            }),
        ),
      ]),
      para([run("")], { spacing: 60 }),
      para([run(`志愿服务总时长：${m.volunteerHours}`)]),
      para([run(noteText)]),
    ];
    const doc = new Document({
      styles: { default: { document: { run: { font: FONT, size: 21 } } } },
      sections: [{ children }],
    });
    return {
      filename: `学时登记表-${m.name}.docx`,
      bytes: await Packer.toBuffer(doc),
    };
  }

  /** 表2：学时、志愿时证明材料汇编。封面 + 每条已通过记录的材料按序嵌入。 */
  async proofMaterials(viewer: string, targetUserId: string) {
    const m = this.loadMember(viewer, targetUserId);
    const records = m.approved.filter((r: any) => r.recordType !== "milestone");
    const fileMap = this.filesFor(records);
    const children: (Paragraph | Table)[] = [
      para([run("学时、志愿时证明材料", { bold: true, size: 32 })], { align: AlignmentType.CENTER, spacing: 240 }),
      para([run(`姓名：${m.name}`)], { align: AlignmentType.CENTER }),
      para([run(`年级班级：${m.classLabel}`)], { align: AlignmentType.CENTER, spacing: 300 }),
    ];
    if (!records.length) {
      children.push(para([run("暂无已通过审核的学时/志愿活动记录。")]));
    }
    records.forEach((record: any, index: number) => {
      const kind = record.recordType === "study" ? "学时活动" : "志愿活动";
      children.push(
        para([run(`${index + 1}. ${kind}：${record.title}（${record.occurredAt}）`, { bold: true })], { spacing: 80 }),
      );
      const metaParts =
        record.recordType === "study"
          ? [`时间：${record.occurredAt}`, `地点：${record.location || "—"}`, `学时：${record.hours ?? "—"}`, `证明人：${record.witness || "—"}`]
          : [`时间：${record.occurredAt}`, `志愿组织：${record.orgName || "—"}`, `服务时长：${record.hours ?? "—"}`, `证明人：${record.witness || "—"}`];
      children.push(para([run(metaParts.join("　"))]));
      if (record.content) children.push(para([run(`内容：${record.content}`)]));
      const files = fileMap.get(record.id) ?? [];
      if (!files.length) {
        children.push(para([run("证明材料：无")], { spacing: 200 }));
        return;
      }
      for (const file of files) {
        const ext = (/\.([A-Za-z0-9]+)$/.exec(file.name)?.[1] ?? "").toLowerCase();
        if (ext === "png" || ext === "jpg" || ext === "jpeg") {
          const dim = imageDimensions(file.bytes, ext === "jpeg" ? "jpg" : ext);
          children.push(
            new Paragraph({
              children: [
                new ImageRun({
                  data: file.bytes,
                  type: ext === "png" ? "png" : "jpg",
                  transformation: fitImage(dim),
                }),
              ],
              spacing: { after: 120 },
            }),
          );
          children.push(para([run(`（材料：${file.name}）`)], { spacing: 120 }));
        } else {
          children.push(para([run(`附件：${file.name}（原件存于平台，可登录下载）`)], { spacing: 120 }));
        }
      }
    });
    const doc = new Document({
      styles: { default: { document: { run: { font: FONT, size: 21 } } } },
      sections: [{ children }],
    });
    return {
      filename: `学时、志愿时证明材料-${m.name}.docx`,
      bytes: await Packer.toBuffer(doc),
    };
  }
}
