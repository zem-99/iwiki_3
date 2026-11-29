import assert from 'node:assert/strict';
import test from 'node:test';
import AdmZip from 'adm-zip';
import { packClassMaterialsZip, CLASS_MATERIALS_MAX_BYTES, type ClassMaterial } from './class-materials.js';
import { personalFormNames } from './personal-recommendation.js';

const scope = { classId: 'class-1', batchId: 'meeting-current' };
const manifest = {
  ...scope,
  fileName: '软件学院推优材料.zip',
  entries: [
    { id: 'meeting', name: '会议登记表.docx', label: '会议登记表' },
    { id: 'student', name: '陆𠮷的个人推优表.docx', label: '陆𠮷的个人推优表' },
  ],
};
const word = new AdmZip();
word.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
word.addFile('word/document.xml', Buffer.from('<document/>'));
const bytes = word.toBuffer();
const meeting = { ...scope, id: 'meeting', bytes };
const student = { ...scope, id: 'student', bytes };

test('archives only the manifest documents with exact Unicode names and bytes', async () => {
  const archive = new AdmZip(await packClassMaterialsZip(manifest, [student, meeting]));
  assert.deepEqual(archive.getEntries().map(entry => entry.entryName).sort(),
    manifest.entries.map(entry => entry.name).sort());
  assert.deepEqual(archive.readFile(manifest.entries[1].name), bytes);
});

test('reports the specific missing material and rejects unexpected, duplicate and cross-scope files', () => {
  assert.throws(() => packClassMaterialsZip(manifest, [meeting]), /缺少材料：陆𠮷的个人推优表/);
  for (const [files, expected] of [
    [[meeting, { ...student, id: 'failed-vote' }], /清单外/],
    [[meeting, meeting, student], /重复/],
    [[meeting, { ...student, batchId: 'old-meeting' }], /班级或会议批次不一致/],
    [[meeting, { ...student, classId: 'class-2' }], /班级或会议批次不一致/],
    [[meeting, { ...student, bytes: Buffer.from('PK\u0003\u0004broken') }], /格式无效/],
    [[meeting, { ...student, bytes: Buffer.alloc(CLASS_MATERIALS_MAX_BYTES) }], /20 MB/],
  ] as Array<[ClassMaterial[], RegExp]>) {
    assert.throws(() => packClassMaterialsZip(manifest, files), expected);
  }
});

test('rejects unsafe file names and compares names across case and NFC normalization', () => {
  for (const name of ['../表.docx', '/表.docx', 'A\\表.docx', 'CON.docx', '表 .docx']) {
    const withName = { ...manifest, entries: [{ ...manifest.entries[0], name }, manifest.entries[1]] };
    assert.throws(() => packClassMaterialsZip(withName, [meeting, student]), /文件名无效/);
  }
  const collision = { ...manifest, entries: [
    { ...manifest.entries[0], name: 'É.docx' },
    { ...manifest.entries[1], name: 'e\u0301.docx' },
  ] };
  assert.throws(() => packClassMaterialsZip(collision, [meeting, student]), /文件名无效或重复/);
});

test('allocates distinct filenames for same names, Unicode variants and sanitized names', () => {
  const students = ['陆𠮷', '陆𠮷', 'É', 'e\u0301', '李/明', '李＿明', '陆𠮷（0）']
    .map((name, index) => ({ id: String(index), name }));
  const names = [...personalFormNames('2024级1班', students).values()];
  assert.equal(new Set(names.map(value => value.normalize('NFC').toLowerCase())).size, students.length);
  assert.ok(names.every(value => !value.includes('/')));
});
