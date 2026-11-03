import { Router } from 'express';
import { nanoid } from 'nanoid';
import { db, ensureAgentNotesPrivate } from '../db/init.js';
import { runHostSpaceAccessMutation, invalidateAffectedCourseIndexes } from '../services/course-resources/managed-page-policy.js';
import { importOcrBatchResults } from '../services/rag-file-store.js';
import { emitRagEvent, getRagOutboxStatus } from '../services/rag-outbox.js';
import { resetAllPagePermissions } from '../services/permission-reset.js';
import { planAgentWritesRollback, rollbackAgentWrites } from '../services/projection/agent-rollback.js';
import { authMiddleware } from '../middleware/auth.js';
import { requirePlatformAdmin } from '../middleware/platform-admin.js';
import type { BuiltinAiProviderId } from '../services/ai-models.js';
import {
  createCustomEndpoint,
  deleteCustomEndpoint,
  updateCustomEndpoint,
  type AiCustomEndpointInput,
} from '../services/ai-custom-endpoints.js';
import {
  addPlatformAdmin,
  listPlatformAdmins,
  removePlatformAdmin,
} from '../services/platform-admin.js';
import {
  clearProviderApiKey,
  getAiSettingsForAdmin,
  setAgentAdminSettings,
  setAgentContextWindows,
  setProviderApiKey,
  setUserModelEnabled,
  setModelDefault,
  setModelsDisabled,
} from '../services/platform-settings.js';
import { decryptFromClient, getSm2PublicKey, isSm2KeyConfigured } from '../services/client-crypto.js';
import { clearDingTalkCredentials, getDingTalkSettingsForAdmin, setDingTalkCredentials } from '../services/dingtalk/settings.js';
import {
  getApiConcurrencyStatus,
  setApiMaxConcurrent,
} from '../services/api-concurrency.js';
import {
  getActiveRagReindexJob,
  getRagReindexJob,
  ragReindexProgressPayload,
  startRagReindexJob,
} from '../services/rag-reindex-job.js';
import {
  clearSiliconFlowApiKey,
  getRagSettingsForAdmin,
  setRagModels,
  setSiliconFlowApiKey,
} from '../services/rag-settings.js';
import {
  clearUserCodeWikiQuota,
  getCodeWikiSettingsForAdmin,
  setCodeWikiDefaultQuota,
  setUserCodeWikiQuota,
} from '../services/code-wiki-settings.js';
import {
  clearGiteeGitCredential,
  setGiteeGitCredential,
} from '../services/code-wiki-git-credentials.js';
import { getDefaultTeamId } from '../services/default-team.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { getOrganization } from '../services/organization.js';
import { deletePageById, getPageAdminInfo } from '../services/page-admin.js';
import { listAuditActions, listAuditLogs, listAuditUsers } from '../services/audit-log.js';
import {
  canViewPage,
  getGrantedPageIds,
  getSpaceRow,
  mapSpace,
  setAllowedUsers,
  withCreatorAllowed,
} from '../services/permission.js';
import type { Visibility } from '../types.js';

const router = Router();

router.use(authMiddleware, requirePlatformAdmin);

/** 密钥传输加密公钥（SM2，C1C3C2）：前端也硬编码一份，此接口用于自检/兜底 */
router.get('/crypto/public-key', (_req, res) => {
  res.json({ algorithm: 'sm2', cipherMode: 1, publicKey: getSm2PublicKey(), configured: isSm2KeyConfigured() });
});

function parseProvider(value: unknown): BuiltinAiProviderId | null {
  if (value === 'deepseek') return value;
  return null;
}

/**
 * 操作审计日志：谁、何时、对什么做了什么、结果如何。
 * 支持按用户 / 动作 / 关键词 / 时间范围筛选与分页，仅平台管理员可见（router.use 已鉴权）。
 */
router.get('/audit-logs', (req, res) => {
  const asText = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const asNumber = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const result = listAuditLogs({
    userId: asText(req.query.userId),
    action: asText(req.query.action),
    q: asText(req.query.q),
    from: asText(req.query.from),
    to: asText(req.query.to),
    page: asNumber(req.query.page),
    pageSize: asNumber(req.query.pageSize),
  });

  res.json({
    ...result,
    // 供前端渲染筛选项：出现过的动作与操作人
    actions: listAuditActions(),
    users: listAuditUsers(),
  });
});

router.get('/admins', (_req, res) => {
  res.json({ admins: listPlatformAdmins() });
});

router.post('/admins', (req, res) => {
  const { oauthId } = req.body as { oauthId?: string };
  if (!oauthId?.trim()) {
    res.status(400).json({ error: '缺少 oauthId' });
    return;
  }
  try {
    addPlatformAdmin(oauthId.trim(), req.user!.id);
    res.status(201).json({ admins: listPlatformAdmins() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '添加失败' });
  }
});

router.delete('/admins/:oauthId', (req, res) => {
  try {
    removePlatformAdmin(req.params.oauthId);
    res.json({ admins: listPlatformAdmins() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '删除失败' });
  }
});

router.get('/settings/ai', (_req, res) => {
  res.json(getAiSettingsForAdmin());
});

router.put('/settings/ai', (req, res) => {
  try {
    const body: unknown = req.body;
    const isObject = (value: unknown): value is Record<string, unknown> =>
      value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!isObject(body)) throw new Error('配置必须是对象');
    const { apiKey, provider: providerRaw, modelUserAccess, modelsDisabled, defaultModel, agent, contextWindows } = body;
    if (![apiKey, modelUserAccess, modelsDisabled, defaultModel, agent, contextWindows].some((v) => v !== undefined)) {
      throw new Error('缺少配置字段');
    }
    const provider = providerRaw === undefined ? 'deepseek' : parseProvider(providerRaw);
    if (!provider) throw new Error('未知的供应商');
    if (apiKey !== undefined && (typeof apiKey !== 'string' || !apiKey.trim())) {
      throw new Error('apiKey 必须是非空字符串');
    }
    if (defaultModel !== undefined && defaultModel !== null && typeof defaultModel !== 'string') {
      throw new Error('defaultModel 必须是模型 id 或 null');
    }
    const knownIds = new Set(getAiSettingsForAdmin().models.map((model) => model.id));
    const parseModelMap = (value: unknown, name: string): Record<string, boolean> | undefined => {
      if (value === undefined) return undefined;
      if (!isObject(value)) throw new Error(`${name} 必须是模型开关对象`);
      for (const [id, enabled] of Object.entries(value)) {
        if (!knownIds.has(id)) throw new Error(`未知的模型 id：${id}`);
        if (typeof enabled !== 'boolean') throw new Error(`${name} 开关必须是布尔值`);
      }
      return value as Record<string, boolean>;
    };
    const userAccess = parseModelMap(modelUserAccess, 'modelUserAccess');
    const disabled = parseModelMap(modelsDisabled, 'modelsDisabled');
    let agentInput: Parameters<typeof setAgentAdminSettings>[0] | undefined;
    if (agent !== undefined) {
      if (!isObject(agent)) throw new Error('agent 必须是对象');
      if (agent.agentEnabled !== undefined && typeof agent.agentEnabled !== 'boolean') {
        throw new Error('agentEnabled 必须是布尔值');
      }
      agentInput = { agentEnabled: agent.agentEnabled as boolean | undefined };
      if (agent.searchWeb !== undefined) {
        const search = agent.searchWeb;
        if (!isObject(search)) throw new Error('searchWeb 必须是对象');
        if (search.enabled !== undefined && typeof search.enabled !== 'boolean') {
          throw new Error('searchWeb.enabled 必须是布尔值');
        }
        for (const field of ['baseUrl', 'apiKey']) {
          if (search[field] !== undefined && typeof search[field] !== 'string') {
            throw new Error(`searchWeb.${field} 必须是字符串`);
          }
        }
        const key = search.apiKey as string | undefined;
        agentInput.searchWeb = {
          enabled: search.enabled as boolean | undefined,
          baseUrl: search.baseUrl as string | undefined,
          apiKey: key && key !== '__clear__' ? decryptFromClient(key) : key,
        };
      }
    }
    let contextWindowsInput: Parameters<typeof setAgentContextWindows>[0] | undefined;
    if (contextWindows !== undefined) {
      if (!isObject(contextWindows)) throw new Error('contextWindows 必须是对象');
      const parseTokens = (value: unknown, name: string): number => {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 1024) throw new Error(`${name} 必须是不小于 1024 的数字（tokens）`);
        return Math.floor(n);
      };
      const models: Record<string, number> = {};
      if (contextWindows.models !== undefined) {
        if (!isObject(contextWindows.models)) throw new Error('contextWindows.models 必须是模型 id → tokens 对象');
        for (const [id, tokens] of Object.entries(contextWindows.models)) {
          if (!knownIds.has(id)) throw new Error(`未知的模型 id：${id}`);
          models[id] = parseTokens(tokens, `contextWindows.models.${id}`);
        }
      }
      contextWindowsInput = { default: parseTokens(contextWindows.default ?? 32768, 'contextWindows.default'), models };
    }
    const plainKey = typeof apiKey === 'string' ? decryptFromClient(apiKey) : undefined;
    // 所有字段一起提交；默认模型按本次更新后的配置校验，失败则全部回滚。
    db.transaction(() => {
      if (plainKey !== undefined) setProviderApiKey(provider, plainKey, req.user!.id);
      if (userAccess) setUserModelEnabled(userAccess, req.user!.id);
      if (disabled) setModelsDisabled(disabled, req.user!.id);
      if (defaultModel !== undefined) setModelDefault(defaultModel, req.user!.id);
      if (agentInput) setAgentAdminSettings(agentInput, req.user!.id);
      if (contextWindowsInput) setAgentContextWindows(contextWindowsInput, req.user!.id);
    })();
    res.json(getAiSettingsForAdmin());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存失败' });
  }
});

router.delete('/settings/ai', (req, res) => {
  const provider = parseProvider(req.body?.provider ?? req.query.provider) ?? 'deepseek';
  try {
    clearProviderApiKey(provider);
    res.json(getAiSettingsForAdmin());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '清除失败' });
  }
});

/** 自定义 AI 端点：baseUrl + apiKey + model + format(openai|vllm) */
router.post('/settings/ai/custom-endpoints', (req, res) => {
  const body = req.body as AiCustomEndpointInput;
  try {
    const payload: AiCustomEndpointInput = {
      ...body,
      apiKey: body.apiKey?.trim() ? decryptFromClient(body.apiKey) : body.apiKey,
    };
    createCustomEndpoint(payload, req.user!.id);
    res.status(201).json(getAiSettingsForAdmin());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '添加失败' });
  }
});

router.put('/settings/ai/custom-endpoints/:id', (req, res) => {
  const body = req.body as AiCustomEndpointInput;
  try {
    const payload: AiCustomEndpointInput = {
      ...body,
      apiKey: body.apiKey?.trim() ? decryptFromClient(body.apiKey) : body.apiKey,
    };
    updateCustomEndpoint(req.params.id, payload, req.user!.id);
    res.json(getAiSettingsForAdmin());
  } catch (e) {
    const message = e instanceof Error ? e.message : '保存失败';
    res.status(message.includes('不存在') ? 404 : 400).json({ error: message });
  }
});

router.delete('/settings/ai/custom-endpoints/:id', (req, res) => {
  try {
    deleteCustomEndpoint(req.params.id, req.user!.id);
    res.json(getAiSettingsForAdmin());
  } catch (e) {
    const message = e instanceof Error ? e.message : '删除失败';
    res.status(message.includes('不存在') ? 404 : 400).json({ error: message });
  }
});

router.get('/settings/dingtalk', (_req, res) => {
  res.json(getDingTalkSettingsForAdmin());
});

router.put('/settings/dingtalk', (req, res) => {
  try {
    const { clientId, clientSecret } = req.body as { clientId?: string; clientSecret?: string };
    res.json(setDingTalkCredentials(String(clientId ?? ''), clientSecret?.trim() ? decryptFromClient(clientSecret) : undefined, req.user!.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '保存失败' });
  }
});

router.delete('/settings/dingtalk', (_req, res) => {
  res.json(clearDingTalkCredentials());
});

router.get('/settings/rag', (_req, res) => {
  res.json(getRagSettingsForAdmin());
});

router.put('/settings/rag', (req, res) => {
  const { apiKey, embeddingModel, rerankModel } = req.body as {
    apiKey?: string;
    embeddingModel?: string;
    rerankModel?: string;
  };
  try {
    if (apiKey?.trim()) {
      setSiliconFlowApiKey(decryptFromClient(apiKey), req.user!.id);
    }
    if (embeddingModel !== undefined || rerankModel !== undefined) {
      setRagModels({ embeddingModel, rerankModel }, req.user!.id);
    }
    res.json(getRagSettingsForAdmin());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存失败' });
  }
});

router.delete('/settings/rag', (_req, res) => {
  try {
    clearSiliconFlowApiKey();
    res.json(getRagSettingsForAdmin());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '清除失败' });
  }
});

router.post('/rag/reindex', (req, res) => {
  try {
    const job = startRagReindexJob(req.user!.id);
    res.status(202).json(ragReindexProgressPayload(job));
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '重建索引失败' });
  }
});

router.get('/rag/reindex/:jobId', (req, res) => {
  const job =
    req.params.jobId === 'active'
      ? getActiveRagReindexJob()
      : getRagReindexJob(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: '任务不存在' });
    return;
  }
  res.json(ragReindexProgressPayload(job));
});

/**
 * 一键回滚 agent/用户写操作（M5 治理四件套）：audit_logs 定位窗口内写过的页面，
 * 前滚回窗口前版本（历史完整）。dryRun=true 只出计划不动数据。
 */
router.post('/agent-rollback', (req, res) => {
  const { userId, hours = 24, dryRun = false } = req.body as { userId?: string; hours?: number; dryRun?: boolean };
  if (!userId?.trim()) {
    res.status(400).json({ error: '缺少 userId（回滚目标用户）' });
    return;
  }
  const h = Math.min(168, Math.max(1, Math.floor(hours)));
  try {
    if (dryRun) {
      res.json({ dryRun: true, hours: h, plan: planAgentWritesRollback(userId.trim(), h) });
      return;
    }
    const result = rollbackAgentWrites(userId.trim(), h, req.user!.id);
    res.json({ dryRun: false, hours: h, plan: result.plan, applied: result.applied });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : '回滚失败' });
  }
});

/** 【全站权限强制重置】按空间类型归位全部文档可见性，清空页面白名单/组授权（破坏性，需确认） */
router.post('/permissions/reset-all', (req, res) => {
  try {
    const stats = resetAllPagePermissions({userId:req.user!.id});
    res.json(stats);
  } catch (e) {
    res.status((e as {status?:number}).status??500).json({ error: e instanceof Error ? e.message : '重置失败' });
  }
});

/** 手动收敛存量 Agent 笔记为私有（管理员触发；识别署名头，幂等） */
router.post('/rag/fix-agent-notes', (req, res) => {
  try {
    const fixed = ensureAgentNotesPrivate(ids=>invalidateAffectedCourseIndexes(ids,{userId:req.user!.id}));
    res.json({ fixed });
  } catch (e) {
    res.status((e as {status?:number}).status??500).json({ error: e instanceof Error ? e.message : '收敛失败' });
  }
});

/**
 * R0 批量导入 OCR 跑批产物（服务器端目录，结构见 importOcrBatchResults）。
 * 管理员触发；幂等（已 done 的文件跳过）；chunk 生成后台进行。
 */
router.post('/rag/ocr-import', async (req, res) => {
  try {
    const dir = String(req.body?.dir || '').trim();
    if (!dir || !/^[\w./-]+$/.test(dir)) {
      res.status(400).json({ error: '请提供合法的产物目录路径（服务器端绝对路径）' });
      return;
    }
    const result = await importOcrBatchResults(dir);
    res.json(result);
  } catch (e) {
    res.status((e as {status?:number}).status??500).json({ error: e instanceof Error ? e.message : '导入失败' });
  }
});

/** 文件 OCR 状态总览 + 手动重试失败文件（每日校准之外的管理员入口） */
router.get('/rag/files', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT file_sha, display_name, mime, origin, ocr_state, ocr_error, attempts, page_count, updated_at
       FROM rag_files ORDER BY updated_at DESC LIMIT 200`
    )
    .all();
  const byState = db
    .prepare('SELECT ocr_state, COUNT(*) as c FROM rag_files GROUP BY ocr_state')
    .all();
  res.json({ files: rows, byState, outbox: getRagOutboxStatus() });
});

router.post('/rag/files/retry', (req, res) => {
  const sha = String(req.body?.fileSha || '').trim();
  const reset = db
    .prepare(`UPDATE rag_files SET ocr_state='pending', ocr_error=NULL, updated_at=? WHERE file_sha=? AND ocr_state IN ('failed','done')`)
    .run(new Date().toISOString(), sha);
  if (reset.changes) emitRagEvent('file', sha);
  res.json({ queued: Boolean(reset.changes) });
});

router.get('/rag/reindex-status', (_req, res) => {
  const job = getActiveRagReindexJob();
  if (!job) {
    res.json({ job: null });
    return;
  }
  res.json(ragReindexProgressPayload(job));
});

router.get('/settings/concurrency', (_req, res) => {
  res.json(getApiConcurrencyStatus());
});

router.put('/settings/concurrency', (req, res) => {
  const { maxConcurrent } = req.body as { maxConcurrent?: number };
  if (getApiConcurrencyStatus().envLocked) {
    res.status(400).json({ error: '已在 .env 中配置 API_MAX_CONCURRENT，无法从界面修改' });
    return;
  }
  try {
    setApiMaxConcurrent(Number(maxConcurrent), req.user!.id);
    res.json(getApiConcurrencyStatus());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存失败' });
  }
});

router.get('/users', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const limitRaw = Number(req.query.limit ?? 50);
  const offsetRaw = Number(req.query.offset ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.floor(limitRaw))) : 50;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;

  const rows = db
    .prepare(
      'SELECT id, name, email, role, avatar_url, oauth_id FROM users ORDER BY name COLLATE NOCASE ASC'
    )
    .all() as {
    id: string;
    name: string;
    email?: string;
    role: string;
    avatar_url?: string;
    oauth_id?: string;
  }[];

  const filtered = q
    ? rows.filter((row) => {
        const hay = `${row.name} ${row.email || ''} ${row.oauth_id || ''} ${row.id}`.toLowerCase();
        return hay.includes(q);
      })
    : rows;

  const total = filtered.length;
  const pageRows = filtered.slice(offset, offset + limit);

  res.json({
    total,
    limit,
    offset,
    users: pageRows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email?.trim() || undefined,
      role: row.role,
      avatarUrl: row.avatar_url?.trim() || undefined,
      oauthId: row.oauth_id ?? undefined,
    })),
  });
});

router.get('/settings/code-wiki', (_req, res) => {
  res.json(getCodeWikiSettingsForAdmin());
});

router.put('/settings/code-wiki', (req, res) => {
  const { defaultQuota } = req.body as { defaultQuota?: number };
  if (defaultQuota == null || !Number.isFinite(Number(defaultQuota))) {
    res.status(400).json({ error: '缺少 defaultQuota' });
    return;
  }
  try {
    const n = setCodeWikiDefaultQuota(Number(defaultQuota), req.user!.id);
    res.json({ defaultQuota: n, users: getCodeWikiSettingsForAdmin().users });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存失败' });
  }
});

/** CodeWiki：平台 Gitee 拉取账号（私人令牌或密码，供私有仓 / 鉴权克隆预留） */
router.put('/settings/code-wiki/git-credentials', (req, res) => {
  const { username, secret, password } = req.body as {
    username?: string;
    secret?: string;
    password?: string;
  };
  const secretValue = (secret ?? password)?.trim();
  if (!username?.trim() || !secretValue) {
    res.status(400).json({ error: '请填写 Gitee 用户名，以及密码或私人令牌' });
    return;
  }
  try {
    const gitee = setGiteeGitCredential(
      { username: username.trim(), secret: decryptFromClient(secretValue) },
      req.user!.id
    );
    res.json({ ...getCodeWikiSettingsForAdmin(), gitCredentials: { gitee } });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存失败' });
  }
});

router.delete('/settings/code-wiki/git-credentials', (_req, res) => {
  try {
    const gitee = clearGiteeGitCredential();
    res.json({ ...getCodeWikiSettingsForAdmin(), gitCredentials: { gitee } });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '清除失败' });
  }
});

/** 为指定用户设置/清除 CodeWiki 配额覆盖；quota 为 null 则恢复默认 */
router.put('/settings/code-wiki/users/:userId', (req, res) => {
  const userId = req.params.userId;
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId) as
    | { id: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: '用户不存在' });
    return;
  }
  const body = (req.body || {}) as { quota?: number | null };
  if (!('quota' in body)) {
    res.status(400).json({ error: '缺少 quota；传数字设置专属上限，传 null 清除覆盖' });
    return;
  }
  const { quota } = body;
  try {
    if (quota == null) {
      clearUserCodeWikiQuota(userId);
    } else if (!Number.isFinite(Number(quota))) {
      res.status(400).json({ error: 'quota 须为数字，或传 null 清除覆盖' });
      return;
    } else {
      setUserCodeWikiQuota(userId, Number(quota), req.user!.id);
    }
    res.json(getCodeWikiSettingsForAdmin());
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存失败' });
  }
});

router.get('/org', (_req, res) => {
  const spaceRows = db.prepare('SELECT * FROM spaces ORDER BY updated_at DESC').all() as Parameters<
    typeof mapSpace
  >[0][];
  const spaces = spaceRows.map(mapSpace);
  res.json({
    spaces,
    personalSpaces: spaces.filter((s) => s.isPersonal),
    sharedSpaces: spaces.filter((s) => !s.isPersonal),
  });
});

router.get('/pages/:pageId', (req, res) => {
  const info = getPageAdminInfo(req.params.pageId.trim());
  if (!info) {
    res.status(404).json({ error: '文档不存在' });
    return;
  }
  if (!canViewPage(info.page, info.space, req.user!.id, getGrantedPageIds(req.user!.id), req.user!.role)) {
    res.status(403).json({ error: '无权查看该文档' });
    return;
  }
  res.json(info);
});

router.delete('/pages/:pageId', (req, res) => {
  try {
    const result = deletePageById(req.params.pageId.trim(), req.user!.id);
    res.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : '删除失败';
    res.status(message === '文档不存在' ? 404 : 400).json({ error: message });
  }
});

router.post('/spaces', (req, res) => {
  const {
    name,
    description = '',
    visibility = 'public',
    allowedUserIds = [],
    parentId = null,
    orgId: requestedOrgId,
  } = req.body as {
    name?: string;
    description?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
    parentId?: string | null;
    orgId?: string | null;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: '缺少空间名称' });
    return;
  }
  let parent_id: string | null = parentId?.trim() || null;
  let effectiveVisibility = visibility;
  let effectiveAllowed = allowedUserIds;
  let targetOrgId = requestedOrgId?.trim() || req.organizationId || DEFAULT_ORG_ID;
  if (!getOrganization(targetOrgId)) {
    res.status(400).json({ error: '目标组织不存在' });
    return;
  }

  if (parent_id) {
    const parentRow = getSpaceRow(parent_id);
    if (!parentRow) {
      res.status(404).json({ error: '父空间不存在' });
      return;
    }
    // 子空间跟随父空间的组织
    targetOrgId = (parentRow as { org_id?: string | null }).org_id || targetOrgId;
    const parent = mapSpace(parentRow);
    if (parent.isPersonal) {
      res.status(400).json({ error: '不能在个人空间下创建子空间' });
      return;
    }
    effectiveVisibility = parent.visibility;
    effectiveAllowed =
      parent.visibility === 'public'
        ? allowedUserIds
        : withCreatorAllowed(req.user!.id, parent.allowedUserIds);
  }

  const teamId = getDefaultTeamId();
  const id = `space-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, parent_id, org_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    teamId,
    name.trim(),
    description.trim(),
    effectiveVisibility,
    now,
    parent_id,
    targetOrgId
  );
  const allowed =
    effectiveVisibility === 'public'
      ? effectiveAllowed
      : withCreatorAllowed(req.user!.id, effectiveAllowed);
  setAllowedUsers('space', id, allowed);
  const row = db.prepare('SELECT * FROM spaces WHERE id = ?').get(id);
  res.status(201).json({ space: mapSpace(row as Parameters<typeof mapSpace>[0]) });
});

router.put('/spaces/:spaceId', (req, res) => {
  const row = getSpaceRow(req.params.spaceId);
  if (!row) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const existing = mapSpace(row);
  if (existing.isPersonal) {
    res.status(400).json({ error: '个人空间不可编辑，请由所属用户自行管理' });
    return;
  }
  const { name, description, visibility, allowedUserIds } = req.body as {
    name?: string;
    description?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
  };
  try {runHostSpaceAccessMutation({userId:req.user!.id},req.params.spaceId,()=>{
  if (name?.trim()) {
    db.prepare('UPDATE spaces SET name = ? WHERE id = ?').run(name.trim(), req.params.spaceId);
  }
  if (description !== undefined) {
    db.prepare('UPDATE spaces SET description = ? WHERE id = ?').run(
      description.trim(),
      req.params.spaceId
    );
  }
  if (visibility) {
    db.prepare('UPDATE spaces SET visibility = ? WHERE id = ?').run(
      visibility,
      req.params.spaceId
    );
    const allowed =
      visibility === 'public'
        ? (allowedUserIds ?? [])
        : withCreatorAllowed(req.user!.id, allowedUserIds ?? []);
    setAllowedUsers('space', req.params.spaceId, allowed);
  } else if (allowedUserIds) {
    setAllowedUsers('space', req.params.spaceId, allowedUserIds);
  }
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString().slice(0, 10),
    req.params.spaceId
  );
  });} catch (error) {res.status((error as {status?:number}).status??500).json({error:(error as Error).message});return;}
  const updated = db.prepare('SELECT * FROM spaces WHERE id = ?').get(req.params.spaceId);
  res.json({ space: mapSpace(updated as Parameters<typeof mapSpace>[0]) });
});

router.delete('/spaces/:spaceId', (req, res) => {
  const row = getSpaceRow(req.params.spaceId);
  if (!row) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(row);
  if (space.isPersonal) {
    res.status(400).json({ error: '个人空间不可删除' });
    return;
  }
  const childCount = db
    .prepare('SELECT COUNT(*) as c FROM spaces WHERE parent_id = ?')
    .get(req.params.spaceId) as { c: number };
  if (childCount.c > 0) {
    res.status(400).json({ error: '请先删除该空间下的所有子空间' });
    return;
  }
  const pageCount = db
    .prepare('SELECT COUNT(*) as c FROM pages WHERE space_id = ?')
    .get(req.params.spaceId) as { c: number };
  if (pageCount.c > 0) {
    res.status(400).json({ error: '请先删除该空间下的所有文档' });
    return;
  }
  const result = db.prepare('DELETE FROM spaces WHERE id = ?').run(req.params.spaceId);
  if (result.changes === 0) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  res.json({ ok: true });
});

export default router;
