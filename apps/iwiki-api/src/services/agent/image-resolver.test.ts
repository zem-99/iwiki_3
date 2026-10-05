/**
 * 图片解析（`npx tsx --test src/services/agent/image-resolver.test.ts`）。
 *
 * 覆盖：本平台 upload 地址识别与直读、文件名/扩展名白名单、目录穿越、magic bytes 嗅探、
 * 超限与不存在、外链在未开启联网/内网地址时的拒绝、run 级缓存去重。
 * 不跑真实网络：远端用例只走到 SSRF 校验那一步。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const uploadDir = mkdtempSync(join(tmpdir(), 'iwiki-img-test-'));
process.env.IWIKI_UPLOAD_DIR = uploadDir;

const {
  uploadFileNameFromUrl,
  isPlatformUploadUrl,
  sniffImageMime,
  resolveImageToDataUrl,
  createImageCache,
  ImageResolveError,
  IMAGE_MAX_BYTES,
} = await import('./image-resolver.js');

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 7),
]);
writeFileSync(join(uploadDir, 'pic-abc123.png'), PNG_BYTES);
writeFileSync(join(uploadDir, 'vector.svg.txt'), Buffer.from('<svg/>'));
writeFileSync(join(uploadDir, 'fake.png'), Buffer.from('not an image at all'));
writeFileSync(join(uploadDir, 'huge.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(IMAGE_MAX_BYTES)]));

async function expectReason(promise: Promise<unknown>, reason: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ImageResolveError, `expected ImageResolveError, got ${String(error)}`);
    assert.equal(error.reason, reason);
    return true;
  });
}

/* ---------------- 地址识别 ---------------- */

test('uploadFileNameFromUrl：识别本平台两种 URL 形态，拒绝其它地址与穿越名', () => {
  assert.equal(uploadFileNameFromUrl('/api/uploads/files/pic-abc123.png'), 'pic-abc123.png');
  assert.equal(
    uploadFileNameFromUrl('https://iwiki.ssemarket.cn/iwiki-api/api/uploads/files/pic-abc123.png'),
    'pic-abc123.png'
  );
  assert.equal(uploadFileNameFromUrl('https://image.ssemarket.cn/2026/pic.png'), null);
  assert.equal(uploadFileNameFromUrl('/api/uploads/files/..%2F..%2Fetc%2Fpasswd'), null);
  assert.equal(uploadFileNameFromUrl('/api/uploads/files/a b.png'), null);
  // 查询串（CDN 缓存参数等）不影响识别：只看 pathname
  assert.equal(uploadFileNameFromUrl('/api/uploads/files/pic.png?x=1'), 'pic.png');
  assert.equal(isPlatformUploadUrl('/uploads/files/pic-abc123.png'), true);
});

test('sniffImageMime：按魔术字节识别，文本/未知返回 null', () => {
  assert.equal(sniffImageMime(PNG_BYTES), 'image/png');
  assert.equal(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), 'image/jpeg');
  assert.equal(sniffImageMime(Buffer.from('GIF89a....', 'latin1')), 'image/gif');
  assert.equal(
    sniffImageMime(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])),
    'image/webp'
  );
  assert.equal(sniffImageMime(Buffer.from('BM....', 'latin1')), 'image/bmp');
  assert.equal(sniffImageMime(Buffer.from('hello world')), null);
});

/* ---------------- 本地直读 ---------------- */

test('本地图片：读盘并转 data URL', async () => {
  const image = await resolveImageToDataUrl('/api/uploads/files/pic-abc123.png');
  assert.equal(image.source, 'upload');
  assert.equal(image.mimeType, 'image/png');
  assert.equal(image.url, 'pic-abc123.png');
  assert.ok(image.dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(image.dataUrl.includes(PNG_BYTES.subarray(8).toString('base64').slice(0, 16)));
});

test('本地图片：扩展名白名单拒绝 svg；内容与扩展名不符拒绝；不存在拒绝；超限拒绝', async () => {
  await expectReason(resolveImageToDataUrl('/api/uploads/files/vector.svg'), 'unsupported_type');
  await expectReason(resolveImageToDataUrl('/api/uploads/files/fake.png'), 'unsupported_type');
  await expectReason(resolveImageToDataUrl('/api/uploads/files/nope.png'), 'not_found');
  await expectReason(resolveImageToDataUrl('/api/uploads/files/huge.png'), 'too_large');
});

test('超过模型上限（150KB）的图不发给模型，提示可操作', async () => {
  writeFileSync(
    join(uploadDir, 'medium.png'),
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200 * 1024)])
  );
  await assert.rejects(resolveImageToDataUrl('/api/uploads/files/medium.png'), (error: unknown) => {
    assert.ok(error instanceof ImageResolveError);
    assert.equal(error.reason, 'too_large');
    assert.match(error.message, /KB/);
    return true;
  });
});

test('本地图片：带协议与生产前缀的完整 URL 也能直读（不需要公网可达）', async () => {
  const image = await resolveImageToDataUrl(
    'https://iwiki.ssemarket.cn/iwiki-api/api/uploads/files/pic-abc123.png'
  );
  assert.equal(image.source, 'upload');
});

/* ---------------- 外链 ---------------- */

test('外链：未开启联网时拒绝；内网地址一律拒绝（SSRF）', async () => {
  await expectReason(
    resolveImageToDataUrl('https://image.ssemarket.cn/a.png', { allowRemote: false }),
    'remote_disabled'
  );
  await expectReason(resolveImageToDataUrl('http://127.0.0.1:8080/a.png'), 'private_address');
  await expectReason(resolveImageToDataUrl('http://10.0.0.8/a.png'), 'private_address');
  await expectReason(resolveImageToDataUrl('http://169.254.1.1/a.png'), 'private_address');
});

test('地址非法：空 / 超长 / data URL', async () => {
  await expectReason(resolveImageToDataUrl(''), 'invalid_url');
  await expectReason(resolveImageToDataUrl(`https://x.cn/${'a'.repeat(2100)}.png`), 'invalid_url');
  // data URL 不是 http(s)，也不是平台路径 → 会被当作外链地址，但 URL 解析失败
  await expectReason(resolveImageToDataUrl('data:image/png;base64,AAAA'), 'invalid_url');
});

/* ---------------- 缓存 ---------------- */

test('run 级缓存：同地址只加载一次，失败不缓存', async () => {
  const cache = createImageCache(4);
  let loads = 0;
  const load = () =>
    cache.getOrLoad('/api/uploads/files/pic-abc123.png', async () => {
      loads += 1;
      return resolveImageToDataUrl('/api/uploads/files/pic-abc123.png');
    });
  const [a, b] = await Promise.all([load(), load()]);
  assert.equal(loads, 1);
  assert.equal(a.dataUrl, b.dataUrl);

  let failures = 0;
  const failing = () =>
    cache.getOrLoad('/api/uploads/files/nope.png', async () => {
      failures += 1;
      return resolveImageToDataUrl('/api/uploads/files/nope.png');
    });
  await expectReason(failing(), 'not_found');
  await expectReason(failing(), 'not_found');
  assert.equal(failures, 2, '失败结果不应进缓存');
});
