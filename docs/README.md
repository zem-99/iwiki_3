# sse-iwiki 文档中心

> **产品名称**：sse-iwiki  
> **仓库**：https://gitee.com/xindonhub/iwiki  
> **文档版本**：v3.5（2026-09-10 · 团队自助加入与成员写权限）

sse-iwiki 是 SSE Market 软工学院研发基建中的**团队知识库**，提供多知识库空间、Markdown 文档、权限管理、AI 检索问答、**CodeWiki** 与**保存时三路合并**的多人协作能力。

---

## 文档地图

| 文档 | 读者 | 说明 |
|------|------|------|
| [平台介绍](./平台介绍.md) | 全员 | 产品定位、功能清单、架构 |
| [部署指南](./部署指南.md) | 开发 / 运维 | **编译、打包、上传、Nginx、Docker** |
| [更新公告 2026-07-25](./更新公告-2026-07-25.md) | 全员 | 编辑器 + CodeWiki 拉取/探索上线说明 |
| [多人协作设计](./多人协作设计.md) | 架构 / 开发 | 三路合并协同 **设计规格** |
| [多人协作实现说明](./多人协作实现说明.md) | 开发 / 运维 | 三路合并协同 **实现细节** |
| [CodeWiki 原理与实现](./CodeWiki原理与实现.md) | 开发 / 架构 | Git→探索式 Agent→Wiki 流水线与进度 |
| [CodeWiki 深化与 Reviewer 方案](./CodeWiki深化与Reviewer方案.md) | 开发 / 架构 | 深化探索与评审机制 |
| [CodeWiki · API 文档模版](./templates/CodeWiki-API文档模版.md) | 开发 / Agent | 核心页「API 文档」输出结构（对齐 `sse/api.md`） |
| [CodeWiki · 项目功能模版](./templates/CodeWiki-项目功能模版.md) | 开发 / Agent | 核心页「项目功能」分块结构 |
| [API 参考](./API参考.md) | 开发 | REST / SSE 接口 |
| [前端架构](./前端架构.md) | 前端开发 | 分层、Store、编辑与冲突页 |
| [RAG 方案](./rag方案.md) | 开发 / 运维 | AI 知识库检索 |
| [Wiki Agent 工作总结与待办](./Wiki-Agent工作总结与待办.md) | 开发 / 测试 / 运维 | 已交付能力、续传边界、验收证据与未完成项（截至 770bff2） |
| [运维笔记](./notes/README.md) | 开发 / 运维 | 逐次故障与决策记录 |
| OAuth 认证指南 | 开发 | **研发部统一** SSE Market OAuth 接入（内部文档 `docs/OAuth认证指南.md`，不在本仓库） |
| [AI 编码使用规范](./AI编码使用规范.md) | 开发 | **全团队** AI 辅助编程约定 |
| [开发/运维备忘](./notes/README.md) | 开发 / 运维 | 按日短注（删除空间幽灵文档、OAuth 端口、上传 volume 等） |

> 发布流水线（`iwiki.py`）见仓库根 [README](../README.md#部署发布流水线)。

---

## 快速链接

| 环境 | 地址 |
|------|------|
| 生产前端 | https://iwiki.ssemarket.cn/ （兼容 https://ssemarket.cn/iwiki/ ） |
| 生产 API | https://iwiki.ssemarket.cn/iwiki-api |
| 测试前端 | https://test.iwiki.ssemarket.cn/ |
| 测试 API | https://test.iwiki.ssemarket.cn/iwiki-api |
| 健康检查 | `GET /api/health` |

---

## 本地开发

```powershell
npm install
npm run dev:api   # :3001
npm run dev:web   # :5173
```

---

## 修订记录

| 版本 | 日期 | 说明 |
|------|------|------|
| v3.5 | 2026-09-10 | 团队自助加入（加入模式 / 邀请链接 / 申请审批）；入组通知接线；成员写权限按空间可配（`spaces.member_access`）；用户组页重构 |
| v3.4 | 2026-09-10 | 多知识库空间（多根）架构；飞书式界面工业化改造；草稿两态；字体偏好；密钥改由管理后台配置（SM2 传输 / SM4 落库）；移除 MiMo |
| v3.3 | 2026-07-25 | CodeWiki 探索补强 |
| v3.2 | 2026-07-25 | 更新公告；编辑器 / CodeWiki 拉取文档同步 |
| v3.1 | 2026-07-23 | 新增 CodeWiki 原理与实现说明 |
| v3.0 | 2026-07-06 | sse-iwiki；三路合并协同；实现说明 + 部署指南 |
| v2.0 | 2026-07-05 | 协同编辑文档（旧行级 ops 方案，已废弃） |
| v1.0 | 2026-07-04 | 初版 MVP 文档 |
