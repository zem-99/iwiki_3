# 课程资源 OCR 服务（MinerU 自部署）部署说明

Node API（iwiki-api）不承载模型推理：OCR 由**独立部署的 MinerU HTTP 服务**提供，
Node API 只负责判定哪些文件需要 OCR、提交任务、轮询状态、读取规范化文字并缓存。
接入逻辑与状态机见 `docs/course-resources/ocr-investigation-20261103.md`；
契约实现见 `apps/iwiki-api/src/services/course-resources/ocr-provider.ts`、`ocr-tasks.ts`。

## 一、环境变量（iwiki-api 侧）

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `IWIKI_OCR_SERVICE_URL` | 启用 OCR 时必填 | MinerU 服务地址，如 `http://127.0.0.1:8888`。留空 = OCR 功能整体未配置，扫描件/图片登记走“知情继续”路径（状态 `unavailable`），不阻断登记。 |
| `IWIKI_OCR_SERVICE_KEY` | 建议 | 调用 MinerU 服务的 Bearer 令牌。**只自动附加给 `IWIKI_OCR_SERVICE_URL` 同源地址**。额外允许来源不会自动收到此令牌；跨来源重定向也不转发原请求头。 |
| `IWIKI_OCR_ALLOWED_ORIGINS` | 建议 | 逗号分隔的额外允许来源。MinerU 返回的上传地址与结果地址必须是服务来源或列表内来源，否则该文件按失败处理（`允许的服务来源` 校验）。MinerU 常用独立端口/主机返回文件链接，部署后请把实际来源加入列表。 |
| `IWIKI_OCR_MODE` | 可选 | `ocr`（默认）/`auto`/`txt`，对应 MinerU 4.1 Tasks 的 `ocr_mode`。扫描件识别使用 `ocr`；`txt` 不做扫描文字识别，不适合本业务生产配置。非法值在启动时拒绝。 |
| `IWIKI_OCR_TIER` | 可选 | MinerU 档位（如 `flash` / `standard`），留空则由服务决定。按模型与机器实测选择，不能只凭健康检查推定可识别。 |
| `IWIKI_OCR_MODEL_VERSION` | **重要** | 人工固定的“引擎+模型版本”标识（如 `mineru-4.1-basic-2026-11-03`）。它是 OCR 缓存键的一部分；**每次升级引擎/模型必须同步更换此值**，否则旧缓存会被错误复用。留空时缓存键记为 `unversioned`，仅适用于从未升级的单机试验。 |

## 二、MinerU 服务启动（自部署）

2026-11-03 实地核查：项目另有 `https://ssemarket.cn:23025` 的 PaddleOCR Gateway（网关版本 `5.0.0-phase5`），测试/正式站知识检索配置 `rag_ocr_base_url` 已指向该服务。其协议为 `/api/v1/documents`、`/api/v1/tasks/:id` 和一次性取结果，与本模块 MinerU `/v1/tasks` 契约不同，**不能直接把它填入 `IWIKI_OCR_SERVICE_URL`**。现有网关的合成任务虽显示完成，结果取回先后等待 40 秒、120 秒均超时，不能视为链路可用；复用该服务前需完成协议适配与链路验收。现有配置和服务未被本轮修改。

以下按 [MinerU 官方快速使用文档](https://opendatalab.github.io/MinerU/usage/quick_usage/)
与 [4.1.0 包信息](https://pypi.org/project/mineru/4.1.0/) 核对，**本机未实际安装或启动模型**。
使用独立 Python 环境（>=3.11,<3.15），固定引擎、依赖与模型版本，记录部署机器和模型许可。
下列为参考命令；安装成功、模型校验和实际样本推理均需分别验证。

```bash
pip install "mineru==4.1.0"
mineru-kit models show
# 按官方模型配置准备权重后，校验文件完整性
mineru-kit models verify
mineru-kit api-server --host 127.0.0.1 --port 8888 --tier standard
```

- 资源：依赖、运行时与模型档位按服务器实测选择，当前未确认生产机器配置及推理耗时。
- 令牌：若 MinerU 服务自身支持鉴权，配置与 `IWIKI_OCR_SERVICE_KEY` 一致的令牌；
  服务必须只部署在内网，不得直接暴露公网。

## 三、健康检查与验收

1. 检查服务的 `/docs`、`/openapi.json` 与 `/v1/health`；带鉴权时使用已配置令牌。记录实际版本与模型就绪情况后启动 iwiki-api。HTTP 健康正常不代表模型推理验收通过。
2. 用合成样本走完整链路：上传一张含文字的 PNG → `POST /courses/:id/uploads` →
   `GET /api/course-resources/courses/:courseId/uploads/:filename/ocr` 应从 `pending` 变为 `ok`；
   重复上传同一文件应命中 `course_ocr_cache`（不再调用 MinerU）。
3. 停掉 MinerU 再上传扫描件：状态应为 `unavailable`/`failed`，登记被
   `OCR_REVIEW_REQUIRED`（HTTP 409）拦截，知情继续可用；不得出现伪“相似度低于 90%”。

## 四、任务与缓存运维

- 任务状态存于 `course_ocr_cache`（queued/processing/success/failed），
  缓存键 = (文件 sha256, 字节数, provider, `IWIKI_OCR_MODEL_VERSION`, 配置哈希)。
  可重试的失败最多尝试 3 次；非法响应、文本不足和任务超时进入明确失败态。终态失败不会因重新上传同一文件无限重试，须排查服务后由运维受控清理对应失败缓存；当前没有前端手动重试入口。
- 服务重启恢复当前版本/配置的未完成任务：已保存的远端任务先恢复轮询/上传，不重复创建；达到第三次但没有远端任务号的中断记录明确失败。超时会尝试取消远端任务，取消失败仍记录本地失败，运维需检查远端残留。
- 历史文件回填（管理员）：`POST /api/course-resources/ocr/backfill/start`、
  `POST /api/course-resources/ocr/backfill/pause`、`GET /api/course-resources/ocr/backfill`。
  回填按创建时间顺序、受后台并发=1 的自然限速控制，可随时暂停。暂停停止后续扫描，不撤销已入队任务；立即恢复也不会并行扫描同一批旧文件。测试账号模拟成员/助教时不能操作全库回填。
- 非 `ok` 状态一律不得伪装成相似度结论；前端会展示等待/失败文案并要求知情继续。

## 五、当前状态（诚实边界）

以上接口链路已由合成样本测试覆盖（`apps/iwiki-api/src/services/course-resources/ocr.test.ts`，
对 MinerU 契约使用本地 stub）。**模拟测试只证明接口逻辑，不证明识别质量**：
中文课件截图、旋转/模糊图片、公式密集真题、混合 PDF 等真实样本的识别率、
误报/漏报评估，必须在实际部署 MinerU 并获授权的真实课程样本上完成（见调研文档“下一步与验收”）。
