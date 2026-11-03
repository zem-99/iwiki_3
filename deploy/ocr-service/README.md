# 课程资源 OCR 服务（MinerU 自部署）部署说明

Node API（iwiki-api）不承载模型推理：OCR 由**独立部署的 MinerU HTTP 服务**提供，
Node API 只负责判定哪些文件需要 OCR、提交任务、轮询状态、读取规范化文字并缓存。
接入逻辑与状态机见 `docs/course-resources/ocr-investigation-20261103.md`；
契约实现见 `apps/iwiki-api/src/services/course-resources/ocr-provider.ts`、`ocr-tasks.ts`。

## 一、环境变量（iwiki-api 侧）

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `IWIKI_OCR_SERVICE_URL` | 启用 OCR 时必填 | MinerU 服务地址，如 `http://127.0.0.1:8888`。留空 = OCR 功能整体未配置，扫描件/图片登记走“知情继续”路径（状态 `unavailable`），不阻断登记。 |
| `IWIKI_OCR_SERVICE_KEY` | 建议 | 调用 MinerU 服务的 Bearer 令牌。**只会发往 `IWIKI_OCR_SERVICE_URL` 同源及允许来源列表内的地址**，不会随上传/结果链接发往任意返回地址。 |
| `IWIKI_OCR_ALLOWED_ORIGINS` | 建议 | 逗号分隔的额外允许来源。MinerU 返回的上传地址与结果地址必须是服务来源或列表内来源，否则该文件按失败处理（`允许的服务来源` 校验）。MinerU 常用独立端口/主机返回文件链接，部署后请把实际来源加入列表。 |
| `IWIKI_OCR_MODE` | 可选 | `auto`（默认）/`full`/`none`，对应 MinerU Tasks 的 `ocr_mode`。扫描件识别必须保证引擎侧显式启用 OCR；`none` 仅适合调试。 |
| `IWIKI_OCR_TIER` | 可选 | MinerU 档位（如 flash/basic），留空则不传 `tier`。轻量档先行，复杂公式/版面再按机器实测升级。 |
| `IWIKI_OCR_MODEL_VERSION` | **重要** | 人工固定的“引擎+模型版本”标识（如 `mineru-4.1-basic-2026-11-03`）。它是 OCR 缓存键的一部分；**每次升级引擎/模型必须同步更换此值**，否则旧缓存会被错误复用。留空时缓存键记为 `unversioned`，仅适用于从未升级的单机试验。 |

## 二、MinerU 服务启动（自部署）

要求（官方 4.x 文档）：独立 Python 环境，Python >=3.11,<3.15；先安装并**固定版本**
（`pip install "mineru[core]==<验证过的版本>"`），按官方 quick_start 预备模型权重，
再以 HTTP API 服务模式启动。文本层读取模式没有扫描件 OCR 回退，必须显式配置 OCR。

```bash
# 示例：独立环境中启动 MinerU HTTP 服务（端口与鉴权按官方文档与实际版本为准）
mineru-http-server --host 0.0.0.0 --port 8888   # 启动方式以所装版本文档为准
```

- 资源：CPU 档可运行基础 OCR；公式/表格/VLM 档位按机器实测选择，不默认假设需要 GPU。
- 令牌：若 MinerU 服务自身支持鉴权，配置与 `IWIKI_OCR_SERVICE_KEY` 一致的令牌；
  服务必须只部署在内网，不得直接暴露公网。

## 三、健康检查与验收

1. `curl -s $IWIKI_OCR_SERVICE_URL/health`（或该版本对应的健康端点）返回正常后，再启动 iwiki-api。
2. 用合成样本走完整链路：上传一张含文字的 PNG → `POST /courses/:id/uploads` →
   `GET /api/course-resources/courses/:courseId/uploads/:filename/ocr` 应从 `pending` 变为 `ok`；
   重复上传同一文件应命中 `course_ocr_cache`（不再调用 MinerU）。
3. 停掉 MinerU 再上传扫描件：状态应为 `unavailable`/`failed`，登记被
   `OCR_REVIEW_REQUIRED`（HTTP 409）拦截，知情继续可用；不得出现伪“相似度低于 90%”。

## 四、任务与缓存运维

- 任务状态存于 `course_ocr_cache`（queued/processing/success/failed），
  缓存键 = (文件 sha256, 字节数, provider, `IWIKI_OCR_MODEL_VERSION`, 配置哈希)。
  失败任务最多自动重试 3 次，之后等待重新上传触发或运维介入。
- 历史文件回填（管理员）：`POST /api/course-resources/ocr/backfill/start`、
  `POST /api/course-resources/ocr/backfill/pause`、`GET /api/course-resources/ocr/backfill`。
  回填按创建时间顺序、受后台并发=1 的自然限速控制，可随时暂停。
- 非 `ok` 状态一律不得伪装成相似度结论；前端会展示等待/失败文案并要求知情继续。

## 五、当前状态（诚实边界）

以上接口链路已由合成样本测试覆盖（`apps/iwiki-api/src/services/course-resources/ocr.test.ts`，
对 MinerU 契约使用本地 stub）。**模拟测试只证明接口逻辑，不证明识别质量**：
中文课件截图、旋转/模糊图片、公式密集真题、混合 PDF 等真实样本的识别率、
误报/漏报评估，必须在实际部署 MinerU 并获授权的真实课程样本上完成（见调研文档“下一步与验收”）。
