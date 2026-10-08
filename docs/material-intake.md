# 课程与校园问答资料接入

2026-10-08 收录用户提供的大一到大三课程资料与公开问答导出。原文件只读；文件内容和导出数据留在部署服务器的私有暂存目录，不提交 Git。

## 本批次

- 20 门课程、384 份资料（约 1.15 GiB），183 条公开问答及原回答。
- JSON/CSV 问答按原记录 ID 去重；任何导出标记隐藏的记录均排除。本批次排除 17 条隐藏问答。只保留问题、回答、分类、日期和导入所需 ID，不复制学号和昵称，展示署名为 Ch1pmunk。
- 课程材料按目录确定年级和学期，课件、真题与其他资料进入原生课程资料库；实验源码打包下载。安装程序和缓存排除，源码不执行。
- 内容相同的文件在同一课程内去重，内容不同的同名文件保留。超过 50 MiB 的两本 PDF 按页切分，页数完整，原文件不改动。
- “医用物理学”目录中的实际课件标题是大学物理，归入大学物理。教师和年份仅在课件或文件中能确认时填写；其余教师标为“教师未标注”，年份字段使用收录年份并在来源说明中明确。
- 所有公开问答可在 QA 广场分页、搜索、查看原回答。学业发展问答整理为学生成长经验库的学习经验文档，其他类别整理为校园成长文档，保留原分类和子分类。

## 准备与导入

准备程序需要 Python 3、bsdtar（RAR）、pypdf（大 PDF 切分）；仅读取源目录，输出独立暂存目录。

```sh
python3 scripts/prepare-materials.py /path/to/source /path/to/staging
python3 -m unittest discover -s scripts -p 'test_prepare_materials.py'
node_modules/.bin/tsx apps/iwiki-api/scripts/import-materials.ts --staging /path/to/staging
```

最后一条默认只显示数量，不写数据库。正式应用前使用 SQLite backup API 备份指定环境数据库，并在副本试导入；不要在运行中的数据库文件上直接执行文件复制备份。

```sh
IWIKI_DATA_DIR=/path/to/environment/api/data \
IWIKI_UPLOAD_DIR=/path/to/environment/api/upload \
node_modules/.bin/tsx apps/iwiki-api/scripts/import-materials.ts \
  --staging /path/to/staging --library <library-id> --actor <user-id> \
  --dataset materials-20261008 --apply
```

离线工具要求显式数据库目录和真实操作账号，沿用课程登记权限、附件平台校验、历史、文档投影和幂等键。普通 HTTP 上传仍限制每分钟 5 次；离线入口没有 HTTP 路由。先校验整批源文件大小和 SHA-256，再登记。重复运行相同清单不会增加资料或问答，也不会覆盖已人工编辑的成长文档。修改同一幂等键的元数据会报冲突，不能靠更换 dataset 参数无意重复导入。

导入文件存放在环境 data/course-uploads，使用受权限校验的下载接口，不暴露在静态上传目录。部署代码与导入数据是两个独立步骤；正式站须单独选择数据库、备份并执行导入。

## 课程清单

| 课程 | 资料数 |
| --- | ---: |
| C语言程序设计 | 29 |
| Java程序设计 | 31 |
| 中国近现代史纲要 | 6 |
| 习近平新时代中国特色社会主义思想概论 | 12 |
| 人工智能 | 31 |
| 人工智能（三） | 2 |
| 大学物理 | 2 |
| 思想道德与法治 | 46 |
| 数字图像处理 | 4 |
| 数据库系统原理 | 6 |
| 数据结构与算法 | 26 |
| 概率论与数理统计 | 38 |
| 离散数学 | 16 |
| 科技论文阅读与写作 | 16 |
| 算法分析 | 2 |
| 编译原理 | 3 |
| 计算机图形学 | 5 |
| 计算机组成原理 | 50 |
| 软件工程初级实训 | 56 |
| 软件测试 | 3 |

## 目录更新的增量接入（2026-10-08）

新增 260 份资料，已有 383 份文件内容保持一致而跳过；原始目录中一份旧版真题已变化，网站保留其旧版原件。此次覆盖大学物理 28、思想道德与法治 3、概率论与数理统计 42、程序设计II（C++）137、高等数学（下）27、数据库系统原理 1、算法分析 2、软件工程导论 20。新增 3 门课程，应用后共 23 门课程、644 份资料。183 条问答均未变化，不重复导入。

网课逐段字幕与片段文稿按章节或课程打包，合并后的完整文稿保留独立阅读入口；零散学习源码按模块打包，安装包、编译产物、整理脚本和旧处理备份不进入网站。学习包保留相对路径，不执行任何提供的源码。

```sh
python3 scripts/prepare-materials.py /path/to/source /path/to/new-staging \
  --previous /path/to/published-manifest.json \
  --incremental-manifest /path/to/delta/manifest.json
```

将增量清单引用的 files/ 原件复制到 delta/files/ 后，使用相同资料库、账号和 dataset 参数试导入与应用。保留旧清单与增量清单，下一次比较使用两者合并的已发布清单；不能拿上次增量本身作为全部历史。若已导入的问答原文或回答变化，准备程序报错并要求审核，避免覆盖读者后续讨论。

## 转义规则与链接修复（2026-10-08）

导入的问答正文要按 Markdown 转义，但**链接必须原样保留**。早期实现（`material-intake.ts` 的 `markdown()`）对整个字符串统一转义，把 URL 里的 `.` 写成 `\.`、`_` 写成 `\_`；阅读端 markdown-it 的 linkify 遇到反斜杠后 host 校验截断，只把 `https://www` 认成完整地址：

```html
<!-- 早期数据渲染结果：整条链接只有一小截可点，且指向错误地址 -->
<p>【线性代数】… <a href="https://www">https://www</a>.bilibili.com/video/BV1aW411Q7x1?share_source=copy_web&…</p>
```

现在 `escapeIntakeMarkdown()` 按 URL 区段切分，只转义链接之外的文本，链接区段逐字节保留（结尾标点不计入链接本体）；修复后同一条记录渲染为完整可点的 `<a href="https://www.bilibili.com/video/BV…?share_source=copy_web&vd_source=…">`。非链接文本的转义行为不变，防止 Markdown 语法注入。

已导入的页面不会自动变化，需要在服务器上跑一次存量修复（默认 dry-run，`--apply` 才写入，走应用自身的 `appendRevision`，会留下一个正常修订）：

```sh
IWIKI_DATA_DIR=/root/SSE_Market/iWiki/data node --import tsx apps/iwiki-api/scripts/repair-intake-links.ts
IWIKI_DATA_DIR=/root/SSE_Market/iWiki/data node --import tsx apps/iwiki-api/scripts/repair-intake-links.ts --apply
```

默认扫描 `page-intake-%` 且 `editor_mode='markdown'` 的页面，可用 `--page <id>` 只修指定页、`--actor <uid>` 指定修订署名。`unescapeIntakeMarkdown()` 只还原 URL 区段内的转义，正文其余部分不动。
