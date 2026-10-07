# 私有课程附件：接入与本地验收

## 接入现有 iWiki

本次是同一仓库、同一 Express/SQLite 服务内的扩展。前后端必须部署同一份包含私有附件实现的版本；只更新前端地址不能替代后端更新。原 `/api/uploads/file`、共享上传限制和普通编辑器行为不变。

1. 按仓库 `.nvmrc` 使用 Node 18.20.2，安装锁文件依赖
2. 构建 API 与 Web，发布到团队批准的隔离测试环境。默认私有目录为 SQLite 同级 `course-uploads`，由现有 data 持久卷保存
3. 管理员通过已有 `PUT /api/course-resources/libraries/:libraryId` 配置已经批准的根空间、年级空间、维护者、`enabled=true`、`attachmentMode=verified`。首次 `expectedVersion=0`；之后用当前版本，不直接改数据库绕过检查
4. 以真实登录流程验证课程贡献、替换、原文件、ZIP、撤权及旧模块。记录 commit/release，测试通过后再由维护者合并和发布

原生 API 前缀是 `/api`；现有同域 Nginx 对外通常是 `/iwiki-api`。保持既有反代、Authorization 转发、OAuth 回调和数据卷配置。无需新增密钥。

可选 `IWIKI_COURSE_UPLOAD_DIR` 必须是非公开的持久目录，不能落在共享 upload 或 web-static 根目录内。默认路径已随 `./data:/app/data` 持久化，不必新增挂载。备份必须包含数据库和私有原件。不要把测试账户或测试数据库带入正式环境。

## 可运行的真实附件演示

这份演示没有伪造附件适配器：它启动生产 `index.ts`，使用原生鉴权、真实 SQLite 和私有文件系统，通过 HTTP 上传并登记PDF、PNG、TXT三种格式共六份文件到同一课程（2026秋课件2份、2025秋课件1份、2024秋课件1份，另有真题/其他各1份）。账号和资料全部是明确标注的隔离验收数据；不读取真实 `.env`、OAuth 凭据或数据库。

在最终合并后的仓库根目录：

```sh
# 仅自动验收，成功后退出并清除本次临时目录
node --import tsx scripts/course-resources-demo.mjs --check

# 保留服务和浏览器预览；默认 Web 端口 5179，API 自动分配空闲端口
node --import tsx scripts/course-resources-demo.mjs --web

# 如需指定端口，必须空闲；脚本不会复用或覆盖已运行的服务
node --import tsx scripts/course-resources-demo.mjs --web --web-port=0
```

输出 `COURSE_DEMO_FIXTURE=<临时目录>/fixture.json` 和机器可读验收结果。fixture 包括首页、长简介课程、短简介课程、六份资源及类型聚焦courseworkPath、测试账号、用于前端贡献的源文件和替换文件的本机路径。两个既有隔离账号各真实上传3份，不绕过5次/分钟限制。Ctrl+C 只停止本次启动的子进程；交互演示目录保留，便于复核。旧实例如已有用户测试数据，应保留旧服务，只开新端口/新临时fixture，不能重seed覆盖。

浏览器打开输出的 `webBase`。此隔离演示没有配置外部 OAuth：只在这个本地预览站点设置 `localStorage.setItem('iwiki-token', 'course-demo-author')`，再打开 `webBase + coursePath`。自动化浏览器可把同一语句作为这个本地 origin 的初始化操作。这个固定 ID 只对应临时测试库，不是新的正式登录方式。

## 给验收人员的检查顺序

1. 首页：只见大一、大二、大三入口；课程卡片仅显示课程名称
2. 数据结构课程：长简介可展开/收起；数据库系统课程使用短简介，核对不存在多余展开操作
3. 数据结构只有一个受管理索引文档；已经通过真实 HTTP 登记六份资料，索引正文含六条原生文档链接及对应原文件链接
4. 勾选六份资料，点击批量下载；生成 ZIP，六个条目内容分别与 fixture `resources[].sourcePath` 一致。自动脚本已逐条比较 SHA-256
5. “贡献资料”使用 fixture 提供的小文件，填不同标题/顺序号后提交。浏览器网络请求应是 `/api/course-resources/courses/:courseId/uploads`，随后是 `/resources`，不得退回 `/api/uploads/file`
6. “维护资料信息”选择 `replacementPath`；同样走课程私有上传，再 PATCH 资源。重试保存不重复上传
7. 用 `course-demo-reader` 检查允许阅读的原件/ZIP。用无 token、错误用户或服务端撤权场景检查拒绝；不要把本地演示身份用于任何正式站点

脚本生成的未登记完整文件仍在私有目录内，不会生成公开 URL。课程上传限频为每用户每分钟五次，重复操作时出现 429 是预期行为；稍后重试，不要切换到共享上传绕过。

## 五张参考视图的真实点击入口

详见 [五视图点击路径](./view-paths.md)。课程总览与类型学期列表是同一受管理文档的两种查询视图，不额外登记课程页或文件夹；URL `courseType` 仅接受课件/真题/其他。浏览器返回/刷新保留类型上下文，切类型或筛选清理原选择，避免下载隐藏资料。

## 预览兼容范围

点击 PDF、PNG/JPEG/GIF/WebP/BMP、TXT/MD 资料会在原生资料页加载经过认证的 Blob。PDF 复用 SlPdfViewer 并使用同源 worker；文本仅按转义纯文本显示，超过1MiB明确提示只展示前段。Office、HTML、SVG和其他格式明确提示下载原件，不上传到外部预览服务。切页、替换、取消和卸载会取消请求并释放 Blob URL/worker。

Web workspace 的 `predev` / `prebuild` 均运行既有 PDF worker 复制脚本，所以 `pack:split` 的直接 workspace build 也包含 `html/pdf.worker.min.mjs` 及同字节 `.js` 别名。课程使用 `.js` 避免老静态服务的 mjs MIME 差异。缺源文件时构建失败，不能默默发出不完整预览包。发布前检查该资产的 HTTP 状态与 JavaScript MIME；真实浏览器预览仍须验收。

## 可重复的定向测试

```sh
sandbox=$(mktemp -d)
: > "$sandbox/empty.env"
export IWIKI_DATA_DIR="$sandbox/data"
export IWIKI_UPLOAD_DIR="$sandbox/public-uploads"
export IWIKI_ENV_FILE="$sandbox/empty.env"
export TSX_TSCONFIG_PATH="$PWD/apps/iwiki-web/tsconfig.json"
node --import tsx --test apps/iwiki-api/src/services/course-resources/*.test.ts \
  apps/iwiki-web/src/services/api.course-resources.test.ts \
  apps/iwiki-web/src/composables/course-resources/useCourseContribution.test.ts \
  apps/iwiki-web/src/components/course-resources/CoursePrivateUpload.test.ts
npm run build:api
npm run build:web
```

最终交付树还须运行仓库完整测试和当前界面回归。这里的通过不代表共享测试站/正式站已经部署，也不证明跨副本并发协调或部署内存容量。边界详见 [平台依赖](./platform-dependencies.md)。
