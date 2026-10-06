/**
 * 初始化“学生成长经验库”的四篇固定专题指南。
 *
 * 默认仅预览，不写数据库：
 *   npx tsx scripts/seed-growth-experience.ts --space space-xxx
 *
 * 明确指定本地/测试数据目录后执行：
 *   IWIKI_DATA_DIR=./data npx tsx scripts/seed-growth-experience.ts --space space-xxx --apply
 *
 * 已存在相同 experienceGuideKey 的页面时不会创建重复页面，也不会覆盖正文。
 * 如需用模板重置正文，必须额外传入 --replace-content。
 */
import { nanoid } from 'nanoid';
import { db, initSchema } from '../src/db/init.js';

type GuideKey = 'study' | 'postgraduate' | 'career' | 'campus';

interface GuideSeed {
  key: GuideKey;
  title: string;
  content: string;
}

const guides: readonly GuideSeed[] = [
  {
    key: 'study',
    title: '学习经验：从课程学习到项目实践',
    content: `> 本专题持续整理课程学习、复习安排、项目协作与能力提升经验。

## 从哪里开始读

| 你现在的情况 | 建议先读 |
| --- | --- |
| 正在适应大学学习 | 第一节：学习方法与节奏 |
| 临近期中或期末 | 第二节：课程复习与考试 |
| 正在参与课程项目 | 第三节：项目协作与复盘 |

## 一、学习方法与节奏

### 整理说明

本节将收录能够长期执行的学习方法，并标明适用课程和使用条件。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。

## 二、课程复习与考试

### 整理说明

按照课程类型整理复习顺序、资料使用方式和考试注意事项。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。

## 三、项目协作与复盘

### 整理说明

关注分工、版本管理、汇报表达以及项目结束后的复盘。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。
`,
  },
  {
    key: 'postgraduate',
    title: '保研分享：从前期准备到确认去向',
    content: `把分散在集市里的经验，按准备保研时真正要处理的事情整理在一起。你可以先看每节的整理说明，再读同学们的经验摘录；想了解完整背景时，点击原帖继续阅读。

| 项目 | 说明 |
| --- | --- |
| 面向读者 | 软件工程学院本科生，尤其是刚开始了解推免、准备材料或参加考核的同学 |
| 整理日期 | 2026 年 10 月 3 日 |
| 经验范围 | 2024—2026 年发布的集市经验帖及评论补充 |
| 文档状态 | 专题指南示例，供团队体验和继续完善 |
| 阅读原则 | 经验反映作者当年的背景与申请项目；具体资格、材料和考核要求应查当年官方通知 |

## 从哪里开始读

| 你现在的情况 | 建议先读 |
| --- | --- |
| 大一、大二，想知道现在能做什么 | 第二节：前期准备 |
| 大三，准备启动申请 | 第三至第五节：材料、联系导师、投递管理 |
| 已收到考核通知 | 第六节：面试与机试 |
| 正在多个去向之间选择 | 第七节：确认与去向选择 |

## 一、先分清：推荐资格、院校项目与最终去向

### 整理说明

“获得本校推荐资格”“通过目标院校考核”和“最终确认录取”不是同一件事。开始准备前，应分别确认学校与学院的资格规则、目标院校项目安排和最终确认流程。

### 相关经验

> 如果已经确定想通过保研方式继续深造，作者建议从大一开始维护绩点，同时保留课程项目、科研和竞赛的简短记录。

适用场景：2026 年及之后的申请准备；具体排名口径以学院当年通知为准。

## 二、前期准备：学业基础、项目与方向探索

### 整理说明

前期准备不等于盲目堆经历。学业基础决定可选择范围，项目和科研用于验证兴趣、积累可说明的成果，并帮助你逐渐确定方向。

### 相关经验

> 大一大二不要把保研当作唯一奋斗目标。先把课程学扎实，再通过论文、项目以及和师兄师姐交流，了解一两个真正感兴趣的方向。

适用背景：刚开始了解保研、尚未确定研究方向的同学。

## 三、申请材料：先做基础版本，再按通知调整

### 整理说明

下面是一份提前归集材料的清单，它不是任何院校的统一报名要求。最终提交项目、格式、签章和文件命名，应逐项对照目标院校当年的通知。

| 材料 | 整理时重点检查什么 |
| --- | --- |
| 成绩单 | 是否完整，是否满足对签章和出具单位的要求 |
| 排名证明 | 排名口径、统计范围和出具时间是否符合通知 |
| 个人简历 | 基本信息清楚，重点经历突出，个人贡献真实可核对 |
| 英语证明 | 提前保存电子版，确认目标项目接受什么证明 |
| 获奖与项目材料 | 按重要程度归档，准备能够说明本人贡献的证据 |
| 个人陈述 | 根据项目特点调整，不使用一份材料机械投递所有项目 |

### 相关经验

> 先建立一份完整的基础材料包，再为每个项目复制一份并逐项核对，可以明显减少临近截止日期时的混乱。

## 四、联系导师：先确认方向，再组织表达

### 整理说明

联系导师前先阅读课题组主页、近期论文和招生说明。邮件应简洁说明个人背景、感兴趣的方向以及希望进一步沟通的问题，不宜群发完全相同的内容。

### 相关经验

> 联系到导师并不等于获得录取；没有及时回复也不等于被拒绝。应同时关注项目正式报名和考核流程。

## 五、申请与日程：用一张表管理投递

### 整理说明

建议记录项目名称、报名入口、截止时间、材料状态、考核时间、结果与待办事项。时间冲突时，以本人目标、项目确定性和机会成本综合判断。

### 相关经验

> 每次提交后保存报名表、材料版本与页面截图，避免后续无法确认自己提交了哪一版。

## 六、面试与机试：能解释自己的经历

### 整理说明

准备重点通常包括基础知识、项目经历、研究兴趣和英文表达。项目写进简历前，要能够解释目标、个人工作、技术选择、结果以及不足。

### 相关经验

> 与其背诵大量标准答案，不如先把简历上的每一行经历讲清楚，并针对常见追问做几轮模拟。

## 七、确认与去向选择：把意向与承诺分开

### 整理说明

不同项目对意向确认、系统操作和截止时间的要求不同。做决定前应核对官方规则，并及时、诚实地与相关老师沟通。

### 相关经验

> 比较去向时可以同时记录方向匹配、导师沟通、培养环境、地域和个人长期计划，不只比较学校名称。

## 八、常见问题

### 1. 排名暂时不理想，还有必要准备吗？

先确认学院历年的资格规则和本人的变化空间，同时准备升学、就业等其他可行路径，避免把全部计划建立在单一结果上。

### 2. 联系到导师是否等于获得录取？

不等于。导师沟通、院系考核和正式录取是不同环节，应以项目正式通知和系统结果为准。

### 3. 只准备科研项目是否足够？

是否有利取决于项目质量、个人贡献以及能否清楚说明。学业基础、专业能力与目标项目要求同样重要。

### 4. 普通推免、直博和工程项目如何选择？

先了解培养方式、年限、研究与实践侧重，再结合本人目标判断，不应只看名称。

## 本页参考的完整经验帖

- [保研经验示例：查看完整上下文](https://ssemarket.cn/iwiki/space/space-Qz256afn/page/page-_qO6f05e)
- 其他精华帖子将在完成授权与收录后补充；指南不会替代原帖。

## 官方信息入口

- 中山大学及软件工程学院当年发布的推免通知
- 各目标院校、院系和项目的官方网站
- 教育部推免服务系统及当年正式说明
`,
  },
  {
    key: 'career',
    title: '就业启示：从实习准备到职业选择',
    content: `> 本专题持续整理实习、简历、面试、项目表达和职业选择经验。

## 从哪里开始读

| 你现在的情况 | 建议先读 |
| --- | --- |
| 缺少可写进简历的经历 | 第一节：项目与能力准备 |
| 正在投递实习或校招 | 第二节：简历与投递 |
| 已进入面试流程 | 第三节：面试与复盘 |

## 一、项目与能力准备

### 整理说明

优先形成能够解释目标、个人贡献与结果的真实项目经历。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。

## 二、简历与投递

### 整理说明

根据岗位要求调整材料，并保留投递版本和进度记录。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。

## 三、面试与职业选择

### 整理说明

结合岗位内容、成长空间和个人规划判断，不只比较短期结果。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。
`,
  },
  {
    key: 'campus',
    title: '校园成长：生活、办事与大学规划',
    content: `> 本专题持续整理交通、校区生活、校内办事、社团工作与个人成长经验。

## 从哪里开始读

| 你现在的情况 | 建议先读 |
| --- | --- |
| 刚入学或刚到新校区 | 第一节：校园生活 |
| 需要办理校内事务 | 第二节：办事经验 |
| 想安排大学阶段规划 | 第三节：成长与选择 |

## 一、校园生活

### 整理说明

整理交通、住宿、饮食以及跨校区活动等具有长期参考价值的信息。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。

## 二、办事经验

### 整理说明

办事流程可能随时间变化，经验摘录必须同时标注时间并链接官方入口。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。

## 三、成长与选择

### 整理说明

收录时间管理、社团工作、人际协作和大学规划等可复用经验。

### 相关经验

相关帖子收录后将在这里补充摘要和原帖链接。
`,
  },
] as const;

function readArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
}

const spaceId = readArg('--space');
const requestedEditorId = readArg('--editor');
const apply = process.argv.includes('--apply');
const replaceContent = process.argv.includes('--replace-content');

if (!spaceId) {
  console.error('缺少 --space <空间ID>。脚本默认不会猜测目标空间。');
  process.exit(1);
}

initSchema();

const space = db.prepare('SELECT id, name FROM spaces WHERE id = ?').get(spaceId) as
  | { id: string; name: string }
  | undefined;
if (!space) {
  console.error(`未找到空间：${spaceId}`);
  process.exit(1);
}

const editor = requestedEditorId
  ? (db.prepare('SELECT id, name FROM users WHERE id = ?').get(requestedEditorId) as
      | { id: string; name: string }
      | undefined)
  : (db.prepare('SELECT id, name FROM users ORDER BY id LIMIT 1').get() as
      | { id: string; name: string }
      | undefined);
if (!editor) {
  console.error(requestedEditorId ? `未找到编辑者：${requestedEditorId}` : '数据库中没有可用编辑者');
  process.exit(1);
}

const findGuide = db.prepare(
  `SELECT id, title, page_config
     FROM pages
    WHERE space_id = ?
      AND deleted_at IS NULL
      AND json_extract(page_config, '$.experienceGuideKey') = ?
    LIMIT 1`
);
const findGuideByTitle = db.prepare(
  `SELECT id, title, page_config
     FROM pages
    WHERE space_id = ?
      AND deleted_at IS NULL
      AND title = ?
    LIMIT 1`
);
const insertGuide = db.prepare(
  `INSERT INTO pages
    (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at,
     editor_mode, published, collab_mode, page_type, page_config, allow_all_edit)
   VALUES (?, ?, NULL, ?, ?, 'public', ?, 0, ?, 'markdown', 1, 'normal', 'md', ?, 0)`
);
const replaceGuide = db.prepare(
  `UPDATE pages
      SET title = ?, content = ?, editor_id = ?, updated_at = ?, editor_mode = 'markdown',
          published = 1, page_type = 'md', page_config = ?
    WHERE id = ?`
);
const bindGuide = db.prepare('UPDATE pages SET page_config = ?, updated_at = ? WHERE id = ?');

const now = new Date().toISOString();
const plan = guides.map((guide) => {
  const tagged = findGuide.get(space.id, guide.key) as
    | { id: string; title: string; page_config: string }
    | undefined;
  const existing = tagged ?? (findGuideByTitle.get(space.id, guide.title) as
    | { id: string; title: string; page_config: string }
    | undefined);
  const action = !existing ? 'create' : replaceContent ? 'replace' : tagged ? 'keep' : 'bind';
  return { guide, existing, action };
});

console.log(`目标空间：${space.name} (${space.id})`);
console.log(`编辑者：${editor.name} (${editor.id})`);
for (const item of plan) {
  console.log(`${item.action.padEnd(7)} ${item.guide.key.padEnd(12)} ${item.existing?.title ?? item.guide.title}`);
}

if (!apply) {
  console.log('\n当前是预览模式；确认目标数据目录与空间无误后，增加 --apply 执行。');
  process.exit(0);
}

const transaction = db.transaction(() => {
  for (const item of plan) {
    let previousConfig: Record<string, unknown> = {};
    try {
      previousConfig = item.existing?.page_config ? JSON.parse(item.existing.page_config) : {};
    } catch {
      previousConfig = {};
    }
    const config = JSON.stringify({
      ...previousConfig,
      experienceGuideKey: item.guide.key,
      experienceManaged: true,
      experienceVersion: 1,
    });
    if (!item.existing) {
      insertGuide.run(
        `page-experience-${item.guide.key}-${nanoid(8)}`,
        space.id,
        item.guide.title,
        item.guide.content,
        editor.id,
        now,
        config
      );
    } else if (replaceContent) {
      replaceGuide.run(item.guide.title, item.guide.content, editor.id, now, config, item.existing.id);
    } else if (item.action === 'bind') {
      bindGuide.run(config, now, item.existing.id);
    }
  }
});

transaction();

const rows = db
  .prepare(
    `SELECT id, title, json_extract(page_config, '$.experienceGuideKey') AS guide_key
       FROM pages
      WHERE space_id = ?
        AND deleted_at IS NULL
        AND json_extract(page_config, '$.experienceGuideKey') IS NOT NULL
      ORDER BY guide_key`
  )
  .all(space.id) as { id: string; title: string; guide_key: string }[];

console.log(`\n完成：当前空间共有 ${rows.length} 篇已绑定专题指南。`);
for (const row of rows) console.log(`${row.guide_key.padEnd(12)} ${row.id}  ${row.title}`);

if (rows.length !== guides.length) {
  console.warn(`警告：预期 ${guides.length} 篇，请检查是否存在未知 guide key。`);
}
