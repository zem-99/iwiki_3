import AdmZip from 'adm-zip';
import { fail } from './contracts.js';

function escapeXml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);
}

function decodeXml(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity, code: string) => {
    const map: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (map[code.toLowerCase()]) return map[code.toLowerCase()]!;
    const n = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : entity;
  });
}

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export function createXlsx(sheetName: string, rows: unknown[][]): Buffer {
  const safeRows = rows.slice(0, 100001).map((row) => row.slice(0, 200));
  const sheetRows = safeRows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => `<c r="${columnName(columnIndex)}${rowIndex + 1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`).join('')}</row>`).join('');
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'));
  zip.addFile('_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'));
  zip.addFile('xl/workbook.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'));
  zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`));
  return zip.toBuffer();
}

export function readTable(bytes: Buffer, filename: string): string[][] {
  if (/\.xlsx$/i.test(filename)) return readXlsx(bytes);
  if (/\.csv$/i.test(filename)) return readCsv(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  fail(400, '请上传 .xlsx 或 .csv 文件');
}

function readXlsx(bytes: Buffer): string[][] {
  try {
    const zip = new AdmZip(bytes);
    const sheetEntry = zip.getEntry('xl/worksheets/sheet1.xml');
    const workbookEntry = zip.getEntry('xl/workbook.xml');
    if (!sheetEntry || !workbookEntry) fail(400, 'Excel 文件缺少工作表');
    if (zip.getEntries().reduce((sum, entry) => sum + entry.header.size, 0) > 20 * 1024 * 1024) fail(400, 'Excel 内容过大');
    const sharedEntry = zip.getEntry('xl/sharedStrings.xml');
    const shared = sharedEntry ? [...sharedEntry.getData().toString('utf8').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => decodeXml([...match[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1]!).join(''))) : [];
    const sheet = sheetEntry.getData().toString('utf8');
    const rows: string[][] = [];
    for (const rowMatch of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const cellMatch of rowMatch[1]!.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cellMatch[1]!;
        const body = cellMatch[2]!;
        const reference = /\br="([A-Z]+)\d+"/i.exec(attrs)?.[1]?.toUpperCase();
        let index = row.length;
        if (reference) index = [...reference].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1;
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const rawValue = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1]!).join('');
        const value = decodeXml(rawValue ?? '');
        row[index] = type === 's' ? shared[Number(value)] ?? '' : value;
      }
      rows.push(row.map((value) => String(value ?? '').trim()));
    }
    return rows;
  } catch (error) {
    if (error instanceof Error && error.name === 'FormError') throw error;
    fail(400, 'Excel 文件损坏或格式不受支持');
  }
}

function readCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell.trim()); cell = ''; }
    else if (char === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (char !== '\r') cell += char;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((values) => values.some(Boolean));
}
