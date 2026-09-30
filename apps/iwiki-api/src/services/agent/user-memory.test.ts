/**
 * 用户独有记忆存储的集成测试（真实 sqlite，`npx tsx --test src/services/agent/user-memory.test.ts`）。
 *
 * 覆盖：写入 / 去重更新 / 关键词检索 / 用户隔离 / 类型规范化 / 总量淘汰。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-mem-test-'));

const { initSchema } = await import('../../db/init.js');
initSchema();

const { db } = await import('../../db/init.js');
const { rememberUserMemory, recallUserMemories, countUserMemories, normalizeKind } = await import('./user-memory.js');

const U1 = 'mem_user_1';
const U2 = 'mem_user_2';
// 记忆表外键引用 users，先 seed 两个用户
const insUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
insUser.run(U1, '记忆测试用户一', '编辑者');
insUser.run(U2, '记忆测试用户二', '编辑者');

test('记忆：写入后按用户检索命中', () => {
  rememberUserMemory(U1, '用户希望回复先给结论再展开', 'preference');
  const rows = recallUserMemories(U1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.content, '用户希望回复先给结论再展开');
  assert.equal(rows[0]!.kind, 'preference');
});

test('记忆：同一内容重复写入视为更新（不重复存储）', () => {
  const first = rememberUserMemory(U1, '用户称呼「老王」', 'fact');
  assert.equal(first.action, 'created');
  const again = rememberUserMemory(U1, '用户称呼「老王」', 'fact');
  assert.equal(again.action, 'updated');
  assert.equal(again.total, first.total);
  assert.equal(recallUserMemories(U1, '老王').length, 1);
});

test('记忆：关键词模糊检索命中内容', () => {
  rememberUserMemory(U1, '用户负责软工学院基建团队的 iWiki 项目', 'fact');
  const rows = recallUserMemories(U1, 'iWiki');
  assert.ok(rows.some((r) => r.content.includes('iWiki')));
  assert.ok(!rows.some((r) => r.content === '不存在的记忆内容'));
});

test('记忆：用户间严格隔离（U2 看不到 U1 的记忆）', () => {
  assert.equal(recallUserMemories(U2).length, 0);
  rememberUserMemory(U2, '用户B偏好英文回复', 'preference');
  assert.equal(recallUserMemories(U2).length, 1);
  assert.ok(!recallUserMemories(U1, '英文回复').length);
});

test('记忆：未知 kind 规范化为 preference', () => {
  assert.equal(normalizeKind('bogus'), 'preference');
  rememberUserMemory(U1, '用户习惯在文档里加目录', 'habit');
  assert.equal(recallUserMemories(U1, '目录')[0]!.kind, 'habit');
});

test('记忆：总量淘汰（超过上限时最旧的被挤出）', () => {
  // 直接用小库验证淘汰逻辑：塞 205 条，最早写入的 5 条应被淘汰
  for (let i = 0; i < 205; i += 1) {
    rememberUserMemory(U2, `测试记忆条目编号 ${i}：占位内容`, 'fact');
  }
  assert.ok(countUserMemories(U2) <= 200);
  // 最旧的（编号 0-4）已被淘汰
  assert.ok(!recallUserMemories(U2, '编号 1：').length);
  // 最新的仍在
  assert.ok(recallUserMemories(U2, '编号 204').length);
});

test('记忆：多余空白被裁剪、超长内容被截断', () => {
  rememberUserMemory(U1, `  ${'长'.repeat(600)}  `);
  const rows = recallUserMemories(U1, '长长长');
  assert.ok(rows.length);
  assert.ok(rows[0]!.content.length <= 500);
});

test('记忆：clean 内容带尾部空白不产生重复记录', () => {
  const a = rememberUserMemory(U1, '用户喜欢表格化输出', 'preference');
  const b = rememberUserMemory(U1, '用户喜欢表格化输出  ', 'preference');
  assert.equal(a.action, 'created');
  assert.equal(b.action, 'updated');
  assert.equal(recallUserMemories(U1, '表格化').length, 1);
});
