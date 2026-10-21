import AdmZip from "adm-zip";
import type { SavedEvaluationReport } from "./evaluation-reports.js";

const xml = (value: unknown) => String(value ?? "")
  .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mainNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const column = (index: number): string => index < 26 ? String.fromCharCode(65 + index) : column(Math.floor(index / 26) - 1) + String.fromCharCode(65 + index % 26);
// Match the archiveLabel presentation rule; saved source labels stay intact.
const archiveLabel = (value: string) => (value || "")
  .replace(/[（(][^（）()\n]*(?:推定|推断|待确认|未确认)[^（）()\n]*[）)]/g, "")
  .replace(/（\s*）|\(\s*\)/g, "")
  .trim();

function sheet(report: SavedEvaluationReport, title: string, headers: string[], widths: number[], data: unknown[][]) {
  const rows: unknown[][] = [
    [title],
    ["考核期间", `${report.periodStart} 至 ${report.periodEnd}`],
    ["组织", report.organizationName, "部门", report.departmentName],
    ["本期任职数", report.total, "已评价", report.evaluated, "未评价", report.missing],
    ["生成教师", report.teacherName, "生成时间", report.createdAt],
    headers,
    ...data,
  ];
  const last = column(headers.length - 1);
  return declaration + `<worksheet xmlns="${mainNs}"><dimension ref="A1:${last}${rows.length}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="32"/><cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.map((row, i) => `<row r="${i + 1}"${i === 0 ? ' ht="28" customHeight="1"' : ""}>${row.map((value, j) => `<c r="${column(j)}${i + 1}" s="${i === 0 || i === 5 ? 1 : 0}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`).join("")}</row>`).join("")}</sheetData><autoFilter ref="A6:${last}${rows.length}"/><mergeCells count="1"><mergeCell ref="A1:${last}1"/></mergeCells></worksheet>`;
}

/** All values use explicit inline strings: untrusted names/comments never become formulas. */
export function evaluationWorkbook(report: SavedEvaluationReport): Buffer {
  const role: Record<string, string> = { member: "成员", department_leader: "部门负责人", organization_leader: "组织负责人" };
  const names = ["本期任职评价", "历史档案评级（不计本期考核）"];
  const sheets = [
    sheet(report, names[0], ["任职编号", "人物引用", "姓名", "组织", "部门", "职务", "任职开始", "任职结束", "评价期间开始", "评价期间结束", "评级", "评语", "评价教师", "评价更新时间"], [38, 32, 24, 24, 24, 18, 24, 24, 18, 18, 14, 60, 22, 26], report.rows.map(r => [r.membershipId, r.userId, r.name, r.organizationName, r.departmentName, role[r.role] ?? r.role, r.startedAt, r.endedAt, r.evaluation?.periodStart, r.evaluation?.periodEnd, r.evaluation?.rating ?? "未评价", r.evaluation?.comment, r.evaluation?.teacherName, r.evaluation?.updatedAt])),
    sheet(report, names[1], ["档案编号", "姓名", "组织", "部门", "职务", "届别", "历史评级", "评价教师", "评价更新时间"], [38, 24, 24, 24, 24, 20, 18, 22, 26], report.archives.flatMap(a => a.ratings.length ? a.ratings.map(r => [a.personId, a.name, a.organizationName, a.departmentName, archiveLabel(a.roleTitle), archiveLabel(a.termLabel), r.rating, r.teacherName, r.updatedAt]) : [[a.personId, a.name, a.organizationName, a.departmentName, archiveLabel(a.roleTitle), archiveLabel(a.termLabel), "未评级", "", ""]])),
  ];
  const zip = new AdmZip();
  const add = (path: string, value: string) => zip.addFile(path, Buffer.from(value, "utf8"));
  add("[Content_Types].xml", declaration + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  add("_rels/.rels", declaration + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  add("xl/workbook.xml", declaration + `<workbook xmlns="${mainNs}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  add("xl/_rels/workbook.xml.rels", declaration + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  add("xl/styles.xml", declaration + `<styleSheet xmlns="${mainNs}"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/><color rgb="FFFFFFFF"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF244C66"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((value, i) => add(`xl/worksheets/sheet${i + 1}.xml`, value));
  return zip.toBuffer();
}
