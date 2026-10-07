import AdmZip from 'adm-zip';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryDataRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../docs/research-space/data');
const researchDataRoot = process.env.RESEARCH_DATA_DIR?.trim() || repositoryDataRoot;
const workbookPath = resolve(researchDataRoot, '学生竞赛列表_2025_补充上一届举办时间.xlsx');

function decodeXml(value: string) {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function texts(xml: string) {
  return [...xml.matchAll(/<(?:[\w.-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g)].map((match) => decodeXml(match[1]));
}

function columnIndex(reference: string) {
  const letters = reference.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? '';
  return [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function parseSheet(xml: string, shared: string[]) {
  return [...xml.matchAll(/<(?:[\w.-]+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?row>/g)].map((row) => {
    const cells: string[] = [];
    for (const match of row[1].matchAll(/<(?:[\w.-]+:)?c\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?c>/g)) {
      const reference = match[1].match(/\br="([A-Z]+\d+)"/)?.[1];
      if (!reference) continue;
      const column = columnIndex(reference);
      const kind = match[1].match(/\bt="([^"]+)"/)?.[1];
      const inline = match[2].match(/<(?:[\w.-]+:)?is>([\s\S]*?)<\/(?:[\w.-]+:)?is>/)?.[1];
      const value = match[2].match(/<(?:[\w.-]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?v>/)?.[1] ?? '';
      cells[column] = kind === 's' ? (shared[Number(value)] ?? '') : inline ? texts(inline).join('') : decodeXml(value);
    }
    return cells;
  });
}

export function readCompetitionTimelineWorkbook() {
  const zip = new AdmZip(readFileSync(workbookPath));
  const sharedXml = zip.readAsText('xl/sharedStrings.xml');
  const shared = [...sharedXml.matchAll(/<(?:[\w.-]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?si>/g)].map((match) => texts(match[1]).join(''));
  const workbook = zip.readAsText('xl/workbook.xml');
  const relations = zip.readAsText('xl/_rels/workbook.xml.rels');
  const relationId = [...workbook.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*)\/?\s*>/g)]
    .map((match) => ({ attributes: match[1], name: decodeXml(match[1].match(/\bname="([^"]+)"/)?.[1] ?? '') }))
    .find((sheet) => sheet.name === '时间来源')?.attributes.match(/r:id="([^"]+)"/)?.[1];
  const target = relationId && [...relations.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)]
    .find((match) => match[1].match(/\bId="([^"]+)"/)?.[1] === relationId)?.[1].match(/\bTarget="([^"]+)"/)?.[1];
  if (!target) throw new Error('时间来源工作表不存在');
  const sheetPath = `xl/${target.replace(/^\//, '').replace(/^xl\//, '')}`;
  const rows = parseSheet(zip.readAsText(sheetPath), shared);
  const header = rows[0] ?? [];
  const column = (name: string) => header.findIndex((value) => value.trim() === name);
  return rows.slice(1).filter((row) => row.some((cell) => cell?.trim())).map((row) => ({
    category: row[column('类别')]?.trim() ?? '',
    competitionName: row[column('竞赛名称')]?.trim() ?? '',
    previousEventDate: (row[column('上一届举办时间')]?.trim() ?? '').includes('用户指定留空') ? '' : row[column('上一届举办时间')]?.trim() ?? '',
    source: row[column('来源/依据')]?.trim() ?? '',
    note: row[column('说明')]?.trim() ?? '',
  })).filter((row) => row.category && row.competitionName);
}
