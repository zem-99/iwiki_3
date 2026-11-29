import AdmZip from 'adm-zip';
import { verifiedFileMime } from '../private-file-validation.js';
import { fail } from './contracts.js';

const MAX_FILES = 60;
export const CLASS_MATERIALS_MAX_BYTES = 20 * 1024 * 1024;

type Scope = { classId: string; batchId: string };

export type ClassMaterial = Scope & { id: string; bytes: Buffer };
export type ClassMaterialsManifest = Scope & {
  fileName: string;
  entries: Array<{ id: string; name: string; label: string }>;
};

export function packClassMaterialsZip(manifest: ClassMaterialsManifest, materials: readonly ClassMaterial[]) {
  if (!manifest.entries.length || manifest.entries.length > MAX_FILES || materials.length > MAX_FILES) {
    fail(413, '材料数量超出打包范围。');
  }
  const expected = new Map(manifest.entries.map(entry => [entry.id, entry]));
  if (expected.size !== manifest.entries.length) fail(409, '材料清单包含重复文件。');
  const accepted = new Map<string, ClassMaterial>();
  let total = 0;
  for (const material of materials) {
    if (material.classId !== manifest.classId || material.batchId !== manifest.batchId) {
      fail(409, '材料所属班级或会议批次不一致，请重新生成。');
    }
    if (!expected.has(material.id) || accepted.has(material.id)) {
      fail(409, '存在清单外或重复的材料，请重新生成。');
    }
    const { bytes } = material;
    total += bytes.length;
    if (total > CLASS_MATERIALS_MAX_BYTES) fail(413, '材料总大小超过本地试用上限（20 MB）。');
    verifiedFileMime('material.docx', bytes, () =>
      fail(409, expected.get(material.id)!.label + '格式无效，请重新生成。'));
    accepted.set(material.id, material);
  }

  const missing = manifest.entries.filter(entry => !accepted.has(entry.id));
  if (missing.length) fail(409, '缺少材料：' + missing.map(entry => entry.label).join('、') + '。');

  const archive = new AdmZip();
  const fileNames = new Set<string>();
  for (const { id, name } of manifest.entries) {
    const key = name.normalize('NFC').toLowerCase();
    if (!name.endsWith('.docx') || /^[ .]|[ .]\.docx$/u.test(name) ||
        /[\\/:*?"<>|\u0000-\u001f\u007f]/u.test(name) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(name) ||
        Buffer.byteLength(name) > 180 || fileNames.has(key)) {
      fail(409, '材料文件名无效或重复，请核对材料清单。');
    }
    fileNames.add(key);
    archive.addFile(name, accepted.get(id)!.bytes);
  }
  return archive.toBufferPromise().then(bytes => {
    if (bytes.length > CLASS_MATERIALS_MAX_BYTES) fail(413, '压缩包超过本地试用上限（20 MB）。');
    return bytes;
  });
}
