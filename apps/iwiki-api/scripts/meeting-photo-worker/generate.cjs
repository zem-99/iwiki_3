const fs = require("node:fs");
const path = require("node:path");
const {
  AlignmentType, BorderStyle, Document, HeightRule, ImageRun, LineRuleType, Packer, Paragraph,
  Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType,
} = require("docx");

const out = process.argv[2];
const inputs = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const assets = path.resolve(path.dirname(process.argv[3]), inputs.assets);
const title = "软件工程学院团支部推优入党会议登记表";
const font = { ascii: "SimSun", hAnsi: "SimSun", eastAsia: "SimSun", cs: "SimSun" };
const columns = [1970, 1930, 2090, 1970, 2146];
const cellPaddingY = 35;
const fullWidth = columns.reduce((sum, width) => sum + width, 0);
const borders = Object.fromEntries(
  ["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"]
    .map(side => [side, { style: BorderStyle.SINGLE, size: 6, color: "222222" }]),
);
function text(value, options = {}) {
  return new Paragraph({
    alignment: options.left ? AlignmentType.LEFT : AlignmentType.CENTER,
    spacing: { before: options.before ?? 0, after: options.after ?? 0, line: options.line ?? 250, lineRule: LineRuleType.EXACT },
    children: [new TextRun({ text: value, bold: options.bold, size: options.size ?? 21, font })],
  });
}

function cell(children, span = 1, options = {}) {
  return new TableCell({
    columnSpan: span,
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: cellPaddingY, bottom: cellPaddingY, left: 85, right: 85 },
    children: typeof children === "string" ? [text(children, options)] : children,
  });
}

function rowWithHeight(height, rule, children) {
  return new TableRow({ height: { value: height, rule }, cantSplit: true, children });
}

function row(height, ...children) {
  return rowWithHeight(height, HeightRule.EXACT, children);
}

function textRow(height, ...children) {
  // Preserve the template spacing for ordinary text while letting wrapped content expand.
  return rowWithHeight(height - cellPaddingY, HeightRule.ATLEAST, children);
}

function table(rows) {
  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: fullWidth, type: WidthType.DXA },
    columnWidths: columns,
    borders,
    rows,
  });
}

function picture(ref, boxWidth, boxHeight) {
  const ratio = Math.min(boxWidth / ref.width, boxHeight / ref.height);
  return new ImageRun({
    type: "png",
    data: fs.readFileSync(path.join(assets, `${ref.name}.png`)),
    transformation: { width: Math.round(ref.width * ratio), height: Math.round(ref.height * ratio) },
    altText: { name: ref.name, title: ref.name, description: ref.description ?? "会议登记表用图" },
  });
}

function pictureLine(refs, width, height) {
  const children = [];
  for (const ref of refs) {
    if (children.length) children.push(new TextRun({ text: "　", font, size: 20 }));
    children.push(picture(ref, width, height));
  }
  return new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 25, after: 20 }, children });
}

function build(data, activeFont = font) {
  const confirmed = data.confirmedSignatures;
  const firstSignatureRow = confirmed?.firstRow ?? 900;
  const secondSignatureRow = confirmed?.secondRow ?? 4030;
  const detailsRow = data.frozen ? textRow : row;
  const secretary = confirmed?.secretary ?? data.secretary;
  const page1Signatures = !confirmed ? [pictureLine([data.firstPage], 620, 44)] :
    confirmed.pages[0] ? [pictureLine([confirmed.pages[0]], 620, Math.floor(firstSignatureRow / 15) - 15)] :
    [text("出席签字见第 2 页")];
  const rows1 = [
    detailsRow(630, cell("团支部名称"), cell(data.branch, 4)),
    detailsRow(610, cell("推优时间"), cell(data.meetingTime), cell("推优地点"), cell(data.location, 2)),
    row(610, cell("团员总数"), cell(String(data.totalMembers)), cell("出席团员大会人数"), cell(String(data.attendance), 2)),
    row(490, cell("参加推优团员情况", 5, { bold: true, size: 25 })),
    row(695, ...["姓名", "学号", "申请入党日期", "同意推优入党票数", "是否同意确定为入党积极分子"].map(value => cell(value, 1, { bold: true }))),
  ];
  for (let index = 0; index < data.listRows; index += 1) {
    const m = data.members[index];
    const values = m ? [m.name, m.id, m.date, m.votes, m.result] : ["", "", "", "", ""];
    rows1.push(textRow(570, ...values.map(value => cell(value))));
  }
  rows1.push(row(455, cell("出席团员签字", 5, { bold: true, size: 25 })));
  rows1.push(row(firstSignatureRow, cell(page1Signatures, 5)));
  rows1.push(row(700, cell("团支部书记签字确认信息无误", 4), cell([pictureLine([secretary], 101, 34)])));
  let signatures;
  if (confirmed) {
    signatures = confirmed.pages[1]
      ? [pictureLine([confirmed.pages[1]], 620, Math.floor(secondSignatureRow / 15) - 15)]
      : [text("出席签字见第 1 页")];
  } else if (data.horizontalLayout === "stack") {
    signatures = data.page2.map(image => pictureLine([image], 620, 117));
  } else if (data.horizontalLayout === "whole") {
    signatures = [pictureLine(data.page2, 620, 250)];
  } else {
    signatures = [pictureLine(data.page2, Math.floor(580 / data.page2.length), 250)];
  }
  const groupedPhotos = [pictureLine([data.photoCanvas], 620, 184)];
  const rows2 = [
    row(485, cell("出席团员签字", 5, { bold: true, size: 25 })),
    row(secondSignatureRow, cell(signatures, 5)),
    row(1000, cell("团支部书记签字确认信息无误", 4), cell([pictureLine([secretary], 101, 38)])),
    row(480, cell("会议新闻稿", 5, { bold: true, size: 25 })),
    textRow(4020, cell([
      text("会议情况描述", { left: true, bold: true, after: 70 }),
      ...data.news.split("\n").map(part => text(part, { left: true, line: 310 })),
    ], 5)),
    row(3290, cell([
      text(`会议照片（${data.photos.length} 张）`, { left: true, bold: true }),
      ...groupedPhotos,
    ], 5)),
  ];
  const doc = new Document({
    title,
    creator: "iWiki C 线排版验证",
    styles: { default: { document: { run: { font: activeFont, size: 21 } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 },
        margin: { top: 900, bottom: 900, left: 900, right: 900 } } },
      children: [
        text(title, { bold: true, size: 35, line: 480, after: 150 }),
        table(rows1),
        new Paragraph({ pageBreakBefore: true, spacing: { before: 0, after: 0, line: 35 } }),
        table(rows2),
      ],
    }],
  });
  return doc;
}

const { cases, secretary } = inputs;
const branch = "软件工程学院24级1班团支部（验证样本）";

function makeNews(attendance, candidates, totals) {
  return [
    `二〇二六年十一月二十五日下午，软件工程学院二四级一班团支部在软件学院楼三〇二会议室召开推优大会。会议应到团员${totals}人，实到${attendance}人，出席人数超过团员总数的三分之二。`,
    `主持人介绍会议流程，${candidates}名参加推优的团员依次汇报个人情况。团员完成讨论及投票，监票与计票人员核对结果，团支部将各人同意票数和结论逐项填入会议登记表。`,
    "工作人员按签到顺序整理两页签名，核对姓名、学号、签到材料及现场照片，并逐项复核是否遗漏。会议记录结束。",
  ].join("\n");
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const results = [];
  for (const item of cases) {
    const { attendance, candidateCount } = item;
    const totals = attendance === 38 ? 42 : 64;
    const members = item.members ?? Array.from({ length: candidateCount }, (_, i) => ({
      name: `样本同学${String(i + 1).padStart(2, "0")}`,
      id: String(i + 1).padStart(9, "0"),
      date: "2026年9月15日",
      votes: String(attendance - i),
      result: "同意",
    }));
    const data = { ...item, totalMembers: item.totalMembers ?? totals, branch: item.branch ?? branch, members, secretary,
      meetingTime: item.meetingTime ?? "2026-11-25 14:00", location: item.location ?? "软件学院楼302会议室",
      news: item.news ?? makeNews(attendance, members.length, totals), listRows: Math.max(item.listRows, members.length) };
    if (!data.confirmedSignatures) {
      const markedIds = [data.firstPage, ...item.page2].flatMap(image => image.grids.flatMap(
        grid => Array.from({ length: grid.count }, (_, i) => grid.start + i)
      ));
      if (markedIds.length !== attendance || markedIds.some((id, i) => id !== i + 1)) {
        throw new Error(`Nonsequential or duplicate signatures: ${item.id}`);
      }
    }
    fs.writeFileSync(path.join(out, `${item.id}.docx`), await Packer.toBuffer(build(data)));
    results.push(data);
    console.log(`${item.id}: ${candidateCount} candidates, ${attendance} signatures, ${data.listRows} list rows`);
  }
  fs.writeFileSync(path.join(out, "cases.json"), JSON.stringify(results, null, 2), "utf8");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
