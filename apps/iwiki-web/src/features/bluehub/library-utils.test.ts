import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesDocument, uploadError, isPanGesture } from './library-utils';
const doc = { title: '新成员的第一场沙龙', tags: ['主持', '活动复盘'], categoryId: 'salon', projectId: 'bridge' };
test('library search combines category and project with title or tag text', () => {
  assert.equal(matchesDocument(doc, ' 活动复盘 ', 'salon', 'bridge'), true);
  assert.equal(matchesDocument(doc, '沙龙', 'membership', ''), false);
  assert.equal(matchesDocument(doc, '', '', 'other'), false);
  assert.equal(matchesDocument(doc, '没有的内容', '', ''), false);
});
test('uploads reject empty, over 20 MB, and executable web attachments', () => {
  assert.equal(uploadError({ size: 0, name: 'empty.pdf', type: 'application/pdf' }), '请选择有内容的文件。');
  assert.match(uploadError({ size: 20 * 1024 * 1024 + 1, name: 'large.pdf', type: 'application/pdf' }), /20 MB/);
  assert.match(uploadError({ size: 10, name: 'page.html', type: 'text/html' }), /不支持/);
  assert.equal(uploadError({ size: 20 * 1024 * 1024, name: 'handbook.pdf', type: 'application/pdf' }), '');
});
test('clicks do not pan and real pointer movement does', () => {
  assert.equal(isPanGesture(3, 3), false);
  assert.equal(isPanGesture(9, 0), true);
  assert.equal(isPanGesture(0, -9), true);
});
test('PDF preview requires its actual file signature and executable image types stay unrendered', async () => {
  const { attachmentPreviewKind } = await import('./library-utils');
  assert.equal(attachmentPreviewKind('application/pdf', '%PDF-'), 'pdf');
  assert.equal(attachmentPreviewKind('application/pdf', '<html'), 'none');
  assert.equal(attachmentPreviewKind('image/svg+xml', '<svg>'), 'none');
  assert.equal(attachmentPreviewKind('image/png', ''), 'image');
});
test('document sections preserve full body text under seeded and Markdown headings', async () => {
  const { documentSection } = await import('./library-utils');
  assert.deepEqual(documentSection('缘起与目标\n完整的经验记录。\n保留第二段。'), { heading: '缘起与目标', body: '完整的经验记录。\n保留第二段。' });
  assert.deepEqual(documentSection('## 下一步\n继续实践。'), { heading: '下一步', body: '继续实践。' });
  assert.deepEqual(documentSection('没有标题的正文。'), { body: '没有标题的正文。' });
});
