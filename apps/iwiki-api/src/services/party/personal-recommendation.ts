import {
  AlignmentType, Document, HeightRule, ImageRun, Packer, Paragraph,
  Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign,
  VerticalMergeType, WidthType,
} from 'docx';

const TITLE = '软件工程学院团组织入党积极分子推优登记表';
// Change this when the personal form wording, fields or layout changes.
export const PERSONAL_FORM_VERSION = 'party-personal-v1';
const FONT = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: '宋体' };
const WIDTHS = [880, 430, 1310, 100, 1210, 1310, 1310, 1310, 1310, 1310];
const TABLE_WIDTH = WIDTHS.reduce((sum, width) => sum + width, 0);
const fieldLimits = {
  name: ['姓名', 12],
  sex: ['性别', 4],
  ethnicity: ['民族', 8],
  major: ['专业', 18],
  birthMonth: ['出生年月', 7],
  education: ['文化程度', 12],
  nativePlace: ['籍贯', 18],
  leaguePosition: ['团内职务', 14],
} as const;

type Field = keyof typeof fieldLimits;
type Profile = Record<Field, string>;
type Signature = { date: string } & (
  { kind: 'sample' } |
  { kind: 'png'; data: Uint8Array; width: number; height: number }
);
export type PersonalFormInput = {
  profile: Partial<Profile>;
  recommendedOn: string;
  signatures?: { secretary?: Signature; organizer?: Signature };
};

export class PersonalFormInputError extends Error {}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function profileOf(input: PersonalFormInput): Profile {
  const profile = {} as Profile;
  for (const key of Object.keys(fieldLimits) as Field[]) {
    const [label, max] = fieldLimits[key];
    const value = input.profile[key];
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) throw new PersonalFormInputError(label + '未填写。');
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(text)) {
      throw new PersonalFormInputError(label + '必须是单行文字。');
    }
    if (Array.from(text).length > max) {
      throw new PersonalFormInputError(label + '超过本地模板上限（' + max + ' 字符）。');
    }
    profile[key] = text;
  }
  if (!validDate(profile.birthMonth + '-01')) throw new PersonalFormInputError('出生年月无效。');
  if (!validDate(input.recommendedOn)) throw new PersonalFormInputError('推优日期无效。');
  return profile;
}

function run(text: string, size = 21, bold = false) {
  return new TextRun({ text, size, sizeComplexScript: size, bold, font: FONT });
}

function paragraph(
  content: string | Array<TextRun | ImageRun>,
  options: { center?: boolean; after?: number; before?: number; size?: number; bold?: boolean } = {},
) {
  return new Paragraph({
    children: typeof content === 'string' ? [run(content, options.size, options.bold)] : content,
    alignment: options.center ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { before: options.before ?? 0, after: options.after ?? 0, line: 310 },
  });
}

function cell(
  start: number, end: number, children: Paragraph[],
  options: { middle?: boolean; merge?: (typeof VerticalMergeType)[keyof typeof VerticalMergeType] } = {},
) {
  return new TableCell({
    children,
    columnSpan: end - start,
    width: { size: WIDTHS.slice(start, end).reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
    verticalAlign: options.middle ? VerticalAlign.CENTER : VerticalAlign.TOP,
    verticalMerge: options.merge,
    margins: { left: 100, right: 100, top: 125, bottom: 95 },
  });
}

function row(height: number, children: TableCell[]) {
  return new TableRow({ children, cantSplit: true, height: { value: height, rule: HeightRule.ATLEAST } });
}

function attributes(profile: Profile, fields: readonly Field[]) {
  const stops = [0, 2, 3, 5, 6, 7, 8, 9, 10];
  return row(790, fields.flatMap((key, index) => {
    const column = index * 2;
    return [
      cell(stops[column], stops[column + 1], [paragraph(fieldLimits[key][0], { center: true, size: 20 })], { middle: true }),
      cell(stops[column + 1], stops[column + 2], [paragraph(profile[key], { center: true, size: 20 })], { middle: true }),
    ];
  }));
}

function dateText(value: string) {
  if (!validDate(value)) throw new PersonalFormInputError('签名日期无效。');
  const [year, month, day] = value.split('-');
  return year + ' 年 ' + Number(month) + ' 月 ' + Number(day) + ' 日';
}

function signatureLine(label: string, signature?: Signature) {
  const children: Array<TextRun | ImageRun> = [run(label + '：')];
  if (signature?.kind === 'sample') children.push(run('〔模拟签名〕', 20));
  if (signature?.kind === 'png') {
    const { data, width, height } = signature;
    if (!data.length || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new PersonalFormInputError('签名图片尺寸无效。');
    }
    const scale = Math.min(115 / width, 28 / height);
    children.push(new ImageRun({ type: 'png', data, transformation: {
      width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)),
    } }));
  }
  return paragraph(children);
}

export async function renderPersonalDocx(input: PersonalFormInput): Promise<Buffer> {
  const profile = profileOf(input);
  const { name } = profile;
  const secretary = input.signatures?.secretary;
  const organizer = input.signatures?.organizer;
  const method = Array.from('推荐方式（三选一）')
    .map(character => paragraph(character, { center: true, size: 20, bold: true }));
  const doc = new Document({
    title: TITLE,
    styles: { default: { document: { run: { font: FONT, size: 21, language: { eastAsia: 'zh-CN' } } } } },
    sections: [{
      properties: { page: {
        size: { width: 11906, height: 16838 },
        margin: { top: 810, bottom: 700, left: 713, right: 713 },
      } },
      children: [
        paragraph(TITLE, { center: true, size: 32, bold: true, after: 440 }),
        new Table({
          width: { size: TABLE_WIDTH, type: WidthType.DXA },
          columnWidths: WIDTHS,
          layout: TableLayoutType.FIXED,
          rows: [
            attributes(profile, ['name', 'sex', 'ethnicity', 'major']),
            attributes(profile, ['birthMonth', 'education', 'nativePlace', 'leaguePosition']),
            row(3100, [
              cell(0, 1, method, { middle: true, merge: VerticalMergeType.RESTART }),
              cell(1, 4, [paragraph('党员推荐')]),
              cell(4, 10, [
                paragraph('推荐人意见：'),
                paragraph('推荐人签字：　　　　　　　　　日期：　　　 年　 月　 日', { before: 2140 }),
              ]),
            ]),
            row(4300, [
              cell(0, 1, [paragraph('')], { merge: VerticalMergeType.CONTINUE }),
              cell(1, 4, [paragraph('群团组织推优')]),
              cell(4, 10, [
                paragraph('团支部意见：'),
                paragraph('经团支部团员大会讨论与投票，认为' + name + '同学符合推优基本条件和要求，同意推荐其成为入党积极分子。', { after: 190 }),
                signatureLine('团支部书记签字', secretary),
                paragraph('日期：' + dateText(secretary?.date ?? input.recommendedOn)),
                paragraph('群团组织意见：', { before: 430 }),
                paragraph('经审核团支部推优情况，同意推荐' + name + '同学为入党积极分子。', { after: 190 }),
                signatureLine('群团组织负责人签字', organizer),
                paragraph('日期：' + (organizer ? dateText(organizer.date) : '　　　 年　 月　 日')),
              ]),
            ]),
            row(1450, [
              cell(0, 1, [paragraph('')], { merge: VerticalMergeType.CONTINUE }),
              cell(1, 4, [paragraph('其他方式')]),
              cell(4, 10, [paragraph('日期：　　　 年　 月　 日', { before: 410 })]),
            ]),
            row(760, [
              cell(0, 1, [paragraph('备注', { center: true })], { middle: true }),
              cell(1, 10, [paragraph('')]),
            ]),
          ],
        }),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}

function personalFormName(classLabel: string, name: string, duplicateKey = '') {
  const person = name + (duplicateKey ? '（' + duplicateKey + '）' : '');
  return [classLabel, person, TITLE].join('-').replace(/[\\/:*?"<>|]/g, '＿');
}

export function personalFormNames(classLabel: string, candidates: Array<{ id: string; name: string }>) {
  const key = (name: string) => name.normalize('NFC').toLowerCase();
  const counts = new Map<string, number>();
  const names = candidates.map(candidate => ({
    ...candidate, base: personalFormName(classLabel, candidate.name.trim()),
  }));
  for (const candidate of names) {
    const base = key(candidate.base);
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const reserved = new Set(counts.keys());
  return new Map(names.map(candidate => {
    if (counts.get(key(candidate.base)) === 1) return [candidate.id, candidate.base];
    const name = candidate.name.trim();
    let fileName = personalFormName(classLabel, name, candidate.id);
    let suffix = 1;
    while (reserved.has(key(fileName))) {
      fileName = personalFormName(classLabel, name, candidate.id + '-' + suffix++);
    }
    reserved.add(key(fileName));
    return [candidate.id, fileName];
  }));
}
