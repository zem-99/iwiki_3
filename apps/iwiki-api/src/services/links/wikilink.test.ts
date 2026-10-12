/**
 * wikilink 语法与解析单测（FM 规范 v1 §3 / §10 走查表）。
 * `npx tsx --test src/services/links/wikilink.test.ts`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWikilinks, resolveWikilinkTarget, type LinkCandidate } from './wikilink.js';

const LINKS = (md: string) => parseWikilinks(md).map((l) => [l.raw, l.heading, l.display]);

test('基本形式：[[标题]] / 别名 / 锚点', () => {
  assert.deepEqual(LINKS('见 [[背包问题]]、[[背包问题|背包九讲]] 与 [[背包问题#复杂度]]'), [
    ['背包问题', null, null],
    ['背包问题', null, '背包九讲'],
    ['背包问题', '复杂度', null],
  ]);
});

test('跨空间形式：[[空间/标题]]', () => {
  assert.deepEqual(LINKS('参考 [[算法竞赛/贪心]] 与 [[算法竞赛/贪心#引言|贪心入门]]'), [
    ['算法竞赛/贪心', null, null],
    ['算法竞赛/贪心', '引言', '贪心入门'],
  ]);
});

test('空目标 / 空别名 / 多管道（规范 §10-9）', () => {
  assert.deepEqual(LINKS('[[]] [[ ]] [[|alias]]'), []);
  // [[a|b|c]]：display 不允许 |，整体匹配失败 → 普通文本
  assert.deepEqual(LINKS('[[a|b|c]]'), []);
});

test('代码围栏与行内代码不解析（规范 §10-3）', () => {
  const md = [
    '正常 [[是真链接]]',
    '',
    '```python',
    '# [[代码里的链接]]',
    'x = "[[字符串里的也是]]"',
    '```',
    '',
    '行内 `[[inline]]` 不解析，但 [[围栏外]] 解析',
    '',
    '~~~',
    '~~ [[波浪围栏]] 也不解析',
    '~~~',
  ].join('\n');
  assert.deepEqual(LINKS(md), [
    ['是真链接', null, null],
    ['围栏外', null, null],
  ]);
});

test('嵌入语法 ![[…]] 不属于 wikilink', () => {
  assert.deepEqual(LINKS('图片 ![[截图.png]] 与 [[真链接]]'), [['真链接', null, null]]);
});

test('回归：嵌套反引号（`` `…` ``）不泄漏成链接（走查夹具抓到的解析错误）', () => {
  const line = '行内代码 `` `[[inline-not-a-link]]` `` 不解析；嵌入语法 `![[截图.png]]` 也不属于 wikilink。';
  assert.deepEqual(LINKS(line), []);
});

test('标题与别名允许空格与 CJK（规范 §10-2）', () => {
  assert.deepEqual(LINKS('[[数据 结构]] [[保研 经验帖|保研]]'), [
    ['数据 结构', null, null],
    ['保研 经验帖', null, '保研'],
  ]);
});

test('换行内的 [[ 不构成链接', () => {
  assert.deepEqual(LINKS('[[跨\n行]]'), []);
});

/* ---------------------------- 解析算法（§3.3） ---------------------------- */

const CANDIDATES: LinkCandidate[] = [
  { id: 'p-dp', spaceId: 'sp-ds', parentId: null, title: '动态规划', updatedAt: '2026-10-01' },
  { id: 'p-knapsack', spaceId: 'sp-ds', parentId: null, title: '背包问题', updatedAt: '2026-10-02' },
  { id: 'p-knapsack-old', spaceId: 'sp-archive', parentId: null, title: '背包问题', updatedAt: '2026-09-01' },
  { id: 'p-greedy', spaceId: 'sp-contest', parentId: null, title: '贪心', updatedAt: '2026-10-03' },
  // 同名歧义对：靠父链区分
  { id: 'p-adv-parent', spaceId: 'sp-ds', parentId: null, title: '进阶篇', updatedAt: '2026-10-04' },
  { id: 'p-dup-adv', spaceId: 'sp-ds', parentId: 'p-adv-parent', title: '例题', updatedAt: '2026-10-05' },
  { id: 'p-basic-parent', spaceId: 'sp-ds', parentId: null, title: '基础篇', updatedAt: '2026-10-04' },
  { id: 'p-dup-basic', spaceId: 'sp-ds', parentId: 'p-basic-parent', title: '例题', updatedAt: '2026-10-06' },
];

const SPACES = new Map<string, string>([
  ['sp-ds', '数据结构'],
  ['sp-archive', '归档'],
  ['sp-contest', '算法竞赛'],
]);

const resolve = (raw: string, sourceSpaceId: string | null = 'sp-ds') =>
  resolveWikilinkTarget({ raw, sourceSpaceId, candidates: CANDIDATES, spaceNames: SPACES });

test('空间内标题精确匹配', () => {
  assert.equal(resolve('背包问题')?.pageId, 'p-knapsack');
});

test('跨空间前缀限定候选集', () => {
  assert.equal(resolve('归档/背包问题')?.pageId, 'p-knapsack-old');
  assert.equal(resolve('算法竞赛/贪心')?.pageId, 'p-greedy');
});

test('跨空间同名：前缀决定归属', () => {
  // 同名文档在两个空间，无前缀时只搜源空间
  assert.equal(resolve('背包问题', 'sp-ds')?.pageId, 'p-knapsack');
  assert.equal(resolve('背包问题', 'sp-archive')?.pageId, 'p-knapsack-old');
});

test('歧义时父标题链收窄', () => {
  assert.equal(resolve('进阶篇/例题')?.pageId, 'p-dup-adv');
  assert.equal(resolve('基础篇/例题')?.pageId, 'p-dup-basic');
});

test('歧义未收窄：updatedAt 降序确定性择一（规范 §3.3-3）', () => {
  assert.equal(resolve('例题')?.pageId, 'p-dup-basic'); // 10-06 > 10-05
});

test('未命中返回 null；别名回退命中', () => {
  assert.equal(resolve('旧背包问题'), null);
  const aliases = new Map([['p-knapsack', ['旧背包问题']]]);
  assert.deepEqual(
    resolveWikilinkTarget({
      raw: '旧背包问题',
      sourceSpaceId: 'sp-ds',
      candidates: CANDIDATES,
      spaceNames: SPACES,
      aliasesByPage: aliases,
    }),
    { pageId: 'p-knapsack' }
  );
});

test('前缀不是空间名：末段作标题，中间段作父链（收窄失败保持命中集，规范 §3.3）', () => {
  // 「动态规划」不是空间名 → 末段「背包问题」作标题命中；父链「动态规划」
  // 对不上（背包问题在空间根）→ 收窄失败保持命中集，确定性择一仍解析成功。
  // 与旧 resolveDocPath 行为一致（lenient-but-deterministic）。
  assert.equal(resolve('动态规划/背包问题')?.pageId, 'p-knapsack');
  assert.equal(resolve('动态规划')?.pageId, 'p-dp');
});
