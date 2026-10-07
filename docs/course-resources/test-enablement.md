# 测试站课程资料库启用记录

## 入口与范围

- 测试站： https://test.iwiki.ssemarket.cn/
- 资料库首页： https://test.iwiki.ssemarket.cn/space/space-6_0Yrwai
- 资料库标识：`course-library-test`
- 根空间：`课程资料库`，`space-6_0Yrwai`，公开共享根空间，所有登录用户可访问。
- 大一：`space-9P9Ef_bP`；大二：`space-SSUkmeo6`；大三：`space-Y1pspkx5`。
- 根和年级空间使用普通的公开空间创建 API，`memberAccess=editor`，支持用户贡献资料。
- 保留原有私人验收库及其权限，不将私人资料迁移或公开。

## 配置方法

课程资料的配置属于环境数据库，不随代码部署自动启用。完成代码部署后，使用管理员会话或 API Token 调用 `PUT /api/course-resources/libraries/course-library-test`：

```json
{
  "expectedVersion": 0,
  "rootSpaceId": "space-6_0Yrwai",
  "gradeSpaceIds": {
    "大一": "space-9P9Ef_bP",
    "大二": "space-SSUkmeo6",
    "大三": "space-Y1pspkx5"
  },
  "enabled": true,
  "attachmentMode": "verified",
  "maintainerIds": ["管理员的用户ID"]
}
```

`expectedVersion=0` 仅用于首次创建；后续先读取配置，再提交实际返回的版本号。`maintainerIds` 填当前环境已经存在的真实管理员账号，不新增管理员身份。后端必须成功初始化课程私有附件平台，才允许 `attachmentMode=verified`；目录不可用时应修复存储挂载，不能绕过校验。会话、Token、数据库和上传文件不提交到仓库。

从空环境复现时，先通过 `POST /api/spaces` 创建一个公开根空间和大一/大二/大三子空间，再使用返回的真实空间 ID 替换上面映射。配置 API 会检查公开子树、重复映射、附件平台和管理员身份。已有课程时不允许更换映射。

配置保存在测试站持久化 SQLite 中，测试站发布流水线保留 `.env`、`data` 和 `upload`。正式站不自动启用，也不修改正式站数据。

## 与当前测试版本的整合

课程模块基于 `feature/course-resources-v1` 的 `a5630a1`。测试站后来切换到协同覆盖修复及文档收集催交版本 `55e7295`，本分支合入该版本以保留已有功能。

冲突处理保留课程索引及标题保护、事务内权限变化的索引失效处理，同时保留协同房间版本链对账、普通文档只读在线状态和外部正文写入同步。保存、冲突处理和阅读页 PUT 的房间正文同步在外层事务成功提交后执行，仍在同一写队列内；配额失败不得推送未提交正文。

## 验证与恢复

- 整合后的 364 项自动化检查全部通过；前后端编译及无数据部署包构建通过。
- 真实配额失败回归：发布、冲突处理和 PUT 回滚时不向房间发送正文；成功发布在 `db.inTransaction=false` 后同步。
- Yjs 检查分别覆盖普通文档只读在线状态和共享文档正文持久化。
- 独立只读复核指出的事务提交前同步问题已修复并复核通过。
- 启用前以 SQLite backup API 保存一致的测试站数据库快照，并记录此前 release；快照保存在服务器 `iWiki/backups/*-course-test-preenable/`。

停用时通过相同配置 API 提交当前版本、保留空间映射和维护者、设置 `enabled=false`，不会删除课程登记或附件。代码回滚使用启用前记录的 release；恢复数据库前必须另行备份期间新增的测试数据并停止写入，避免丢失后续操作。

## 共享测试站实际验收结果

配置已通过管理员配置 API 创建，版本为 1，`enabled=true`、`attachmentMode=verified`；普通登录账号读取资料库上下文成功。

- 当前部署 release：`20261005-221708-05c1391`。
- 课程总览示例：https://test.iwiki.ssemarket.cn/space/space-9P9Ef_bP/page/page-Hgbxyntn
- 资料原生预览示例：https://test.iwiki.ssemarket.cn/space/space-9P9Ef_bP/page/page-qqU4h5A8
- 示例课程名称为“功能验收示例（非真实课程）”，文件和正文均明确标记为功能验收示例，不作为真实课程资料。
- 在共享测试 API 实际完成课程创建、私有 TXT 上传、资料登记、普通登录账号原件下载与 ZIP 下载；两种下载均与上传字节一致。
- 上传文件 SHA-256：`c8dd604c588a5e72631f360e74d3dbcbba3b39c782b283762b7d4a2ed7f32a2c`。
- 未登录原件下载返回 HTTP 401。
- 浏览器访问首页正常进入测试站 OAuth 登录；当前自动化浏览器未登录，因此不将 API 验收或自动化检查表述为完整 GUI 验收。

新增示例资料的原件仍在课程专用私有存储中，不具有公共静态链接。当前测试库只有明确标注的验收示例；真实课程及资料可从“贡献资料”录入，未导入旧库或私人资料。
