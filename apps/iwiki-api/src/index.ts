import { CourseAccess } from './services/course-resources/access.js';
import { CourseMembership } from './services/course-resources/membership.js';
import { CourseActivity } from './services/course-resources/activity.js';
import express from 'express';
import cors from 'cors';
import { existsSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { loadEnvFile } from './config/load-env.js';
import { db, initSchema } from './db/init.js';
import { ensureNotificationsTable } from './db/notifications-init.js';
import { seedDatabase } from './db/seed.js';
import { ensureBootstrapAdmins, isPlatformAdmin } from './services/platform-admin.js';
import { ensureDefaultTeam } from './services/default-team.js';
import authRoutes from './routes/auth.js';
import counselorGuideRoutes from './routes/counselor-guide.js';
import spacesRoutes from './routes/spaces.js';
import teamsRoutes from './routes/teams.js';
import pagesRoutes from './routes/pages.js';
import researchSpaceRoutes from './routes/research-space.js';
import { startResearchDocumentSyncWorker } from './services/research-space/managed-section-sync.js';
import draftsRoutes from './routes/drafts.js';
import permissionsRoutes from './routes/permissions.js';
import assignmentsRoutes from './routes/assignments.js';
import postsRoutes from './routes/posts.js';
import aiRoutes from './routes/ai.js';
import { mcpHttpRouter } from './mcp/http.js';
import bootstrapRoutes from './routes/bootstrap.js';
import adminRoutes from './routes/admin.js';
import wikiCollabRoutes from './routes/wiki-collab.js';
import tokensRoutes from './routes/tokens.js';
import codeWikiRoutes from './routes/code-wiki.js';
import uploadsRoutes from './routes/uploads.js';
import { authMiddleware, optionalAuth } from './middleware/auth.js';
import { createFormsRouter } from './routes/forms.js';
import { createCompetitionRouter } from './routes/competition.js';
import { createCourseResourcesRouter } from './routes/course-resources.js';
import { createHeritageRouter } from './routes/heritage.js';
import { createPartyRouter } from './routes/party.js';
import { meetingPhotosLocalEnabled } from './routes/meeting-photos.js';
import { startMaterialWorker } from './services/party/material-worker.js';
import { createOrganizationWorkRouter } from './routes/organization-work.js';
import { createMilitaryResourcesRouter } from './routes/military-resources.js';
import { CourseHostAdapter } from './services/course-resources/host-adapter.js';
import { renderCourseIndex } from './services/course-resources/projection.js';
import { createCourseSyncService } from './services/course-resources/sync.js';
import { createCourseRegistrationService } from './services/course-resources/registration.js';
import { createCourseQueryService } from './services/course-resources/query.js';
import { createCourseMaintenanceService } from './services/course-resources/maintenance.js';
import { createCourseDownloadService } from './services/course-resources/download.js';
import type { AttachmentPlatform } from './services/course-resources/contracts.js';
import { createCourseAttachmentPlatform } from './services/course-resources/attachment-platform.js';
import { createMineruOcrProvider } from './services/course-resources/ocr-provider.js';
import { createCourseOcrService } from './services/course-resources/ocr-tasks.js';
import notificationsRoutes from './routes/notifications.js';
import { createFeedbackRouter } from './routes/feedback.js';
import commentsRoutes from './routes/comments.js';
import glossaryRoutes from './routes/glossary.js';
import { isSsoConfigured, ssoConfig } from './config/sso.js';
import organizationsRoutes from './routes/organizations.js';
import { createHackathonRouter } from './routes/hackathon.js';
import { runCollabMaintenance } from './services/collab/maintenance.js';
import { countStaleChunks, pruneOrphanRagVectors, syncPageIndexes, syncFileIndexes } from './services/rag-index.js';
import { startRagOutbox } from './services/rag-outbox.js';
import { startLinkIndex } from './services/links/link-index.js';
import { startTreeProjector } from './services/projection/tree-projector.js';
import { isRagVectorConfigured } from './services/rag-settings.js';
import { migrateLegacySecrets } from './services/secret-migration.js';
import { purgeExpiredSessions } from './services/session.js';
import { ensureCodeWikiSpace } from './services/code-wiki-space.js';
import { backfillCodeWikiSubSpaces } from './services/code-wiki.js';
import { backfillCollectionSpaces } from './services/collection-space.js';
import { startCodeWikiWorker } from './services/code-wiki-queue.js';
import { getUploadDir } from './services/upload-store.js';
import { apiConcurrencyMiddleware, getApiConcurrencyStatus } from './services/api-concurrency.js';
import { getMailQueueStatus } from './services/mailer.js';
import { getMentionMailQueueStatus } from './services/comment-mentions.js';
import { getRagIndexQueueStatus } from './services/rag-index.js';
import { auditMiddleware } from './middleware/audit.js';
import { WebSocketServerManager } from './websocket-server-new.js';
import { setupCollabServer } from './collab/yjs-server.js';
import { runDueAssignmentReminders } from './services/assignment-reminder.js';
import { startDingTalkRobot } from './services/dingtalk/robot.js';
import { createActivityProcessor } from './services/activities/processor.js';
import { runDueActivityReminders } from './services/activities/service.js';
import { createActivitiesRouter } from './routes/activities.js';
import { createAnnouncementsRouter } from './routes/announcements.js';

// 确保 .env 已加载（oauth 也会加载；此处再调一次保证 PORT 等生效）
loadEnvFile();
const stopMaterialWorker = meetingPhotosLocalEnabled() ? startMaterialWorker() : undefined;

const PORT = Number(process.env.PORT) || 3001;
const __dirname = dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === 'production';
const staticDir = process.env.STATIC_DIR
  ? resolve(process.env.STATIC_DIR)
  : isProduction
    ? resolve(__dirname, '../public')
    : null;

// 初始化数据库
initSchema();
ensureNotificationsTable();
seedDatabase({
  force: process.env.FORCE_RESEED === '1',
});
ensureBootstrapAdmins();
ensureDefaultTeam();
ensureCodeWikiSpace();
backfillCodeWikiSubSpaces();
// 历史收集补建收集空间（幂等：只处理没有收集空间的收集）
backfillCollectionSpaces();
// 把 .env / 明文密钥一次性迁移为数据库 SM4 密文（幂等）
migrateLegacySecrets();
// 清理过期 / 已吊销的登录会话（登录凭证见 services/session.ts）
purgeExpiredSessions();
const activityProcessor = createActivityProcessor({ db });
const dingTalkRobot = startDingTalkRobot({ db, onMessage: activityProcessor.enqueue });
activityProcessor.processPending();
setInterval(() => {
  try { runDueActivityReminders(db); } catch (error) {
    console.warn('[activities] 开始提醒发送失败:', error instanceof Error ? error.message : error);
  }
}, 60 * 1000).unref();
startCodeWikiWorker();
startResearchDocumentSyncWorker();
// RAG 事件引擎：崩溃恢复（running 悬置文件回 pending）+ 20s 巡检兜底（设计 D5）
startRagOutbox();
// 链接索引（FM 规范 §6）：空库首建后台重建 + 60s 断链巡检（总体计划 M1）
startLinkIndex();
// 文件树投影（FM 规范 §8）：空库首建后台投影 + 120s 对账（总体计划 M3）
startTreeProjector();
/*
 * 后台清理历史遗留的孤儿向量（删页面时漏清的 RAG 行）。
 * 延迟到服务起来之后再跑，别拖慢启动；失败也只是少清点垃圾，不影响功能。
 */
setTimeout(() => {
  const pruned = pruneOrphanRagVectors();
  if (pruned > 0) console.log(`[rag] 已清理孤儿向量 ${pruned} 行`);
}, 8000).unref();

// One recovery instance and a private, course-scoped attachment adapter. Shared uploads stay unchanged.
const courseHost = new CourseHostAdapter(renderCourseIndex);
const courseSync = createCourseSyncService({ db, host: courseHost });
const unavailableAttachment = async (): Promise<never> => {
  throw Object.assign(new Error('附件权限平台尚未验证'), { code: 'PLATFORM_DEPENDENCY' });
};
let courseAttachments: Awaited<ReturnType<typeof createCourseAttachmentPlatform>> | undefined;
// OCR 推理由独立 Python 服务承载，本 API 只提交任务并读取规范化文字；未配置即整体停用。
const ocrProvider = process.env.IWIKI_OCR_SERVICE_URL?.trim() ? createMineruOcrProvider({
  baseUrl: process.env.IWIKI_OCR_SERVICE_URL.trim(),
  apiKey: process.env.IWIKI_OCR_SERVICE_KEY?.trim() || undefined,
  allowedOrigins: process.env.IWIKI_OCR_ALLOWED_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean),
  ocrMode: (process.env.IWIKI_OCR_MODE?.trim() || 'ocr') as 'auto' | 'ocr' | 'txt',
  tier: process.env.IWIKI_OCR_TIER?.trim() || undefined,
  modelVersion: process.env.IWIKI_OCR_MODEL_VERSION?.trim() || undefined,
}) : null;
const courseOcr = createCourseOcrService({ db, provider: ocrProvider, privateRoot: resolve(process.env.IWIKI_COURSE_UPLOAD_DIR?.trim() || join(dirname(db.name), 'course-uploads')) });
try {
  courseAttachments = await createCourseAttachmentPlatform({ db, host: courseHost, publicUploadRoot: getUploadDir(), publicStaticRoot: staticDir ?? undefined, ocr: courseOcr });
} catch {
  // A storage misconfiguration disables only this module's file operations.
  console.warn('[course-resources] 私有附件目录不可用；课程附件保持停用，共享上传不受影响');
}
const coursePlatform: AttachmentPlatform = courseAttachments?.platform ?? {
  resolveAuthorized: unavailableAttachment,
  validateContribution: unavailableAttachment,
};
const courseRegistration = createCourseRegistrationService({ db, host: courseHost, platform: coursePlatform, sync: courseSync });
const courseQuery = createCourseQueryService({ db, host: courseHost });
const courseMaintenance = createCourseMaintenanceService({ db, host: courseHost, platform: coursePlatform, sync: courseSync, platformReady: Boolean(courseAttachments) });
const courseAccess=new CourseAccess(db,isPlatformAdmin);
const courseMembership=new CourseMembership(courseAccess,courseHost);
const courseActivity=new CourseActivity(courseAccess,courseMembership,courseQuery,courseHost);
const courseDownload = createCourseDownloadService({ query: courseQuery, platform: coursePlatform, uploadRoot: courseAttachments?.privateRoot ?? getUploadDir() });
await courseDownload.cleanupStaleArtifacts();
void courseSync.start().catch(() => console.warn('[course-resources] 索引恢复启动失败'));
courseOcr.resume();

// 创建Express应用
const app = express();

// 设置CORS
const corsOrigins = process.env.CORS_ORIGIN?.split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (corsOrigins?.length) {
  app.use(cors({ origin: corsOrigins }));
} else if (!isProduction) {
  app.use(cors({ origin: ['http://localhost:5173', 'http://127.0.0.1:5173'] }));
}

// 设置中间件
const hostJsonParser = express.json({ limit: '2mb' });
app.use((req, res, next) => {
  // Private module requests keep concurrency/audit protection below, then use their
  // authenticated parser/error boundaries. Ordinary routes retain the host parser.
  if (/^\/api\/(?:course-resources|organization-work|military-resources|heritage|hackathon|party|competition)(?:\/|$)/i.test(req.path)) next();
  else hostJsonParser(req, res, next);
});

// 健康检查
app.get('/api/health', (_req, res) => {
  // 顺带暴露各队列水位：健康检查豁免并发闸门，是压力期间唯一能观测到真实排队的地方
  res.json({
    ok: true,
    service: 'iwiki-api',
    queues: {
      api: getApiConcurrencyStatus(),
      mail: getMailQueueStatus(),
      mentionMail: getMentionMailQueueStatus(),
      ragIndex: getRagIndexQueueStatus(),
    },
  });
});

// 应用API并发控制中间件
app.use('/api', apiConcurrencyMiddleware);
// 操作审计：记录所有写操作（响应结束时落库，拿到用户与状态码）
app.use('/api', auditMiddleware);

// 设置路由
app.use('/api/auth', authRoutes);
// 组织（租户）管理：创建组织、成员、首页/根页面配置
app.use('/api/orgs', organizationsRoutes);
app.use('/api/hackathon', createHackathonRouter({ db }));
app.use('/api/counselor-guide', counselorGuideRoutes);
app.use('/api/spaces', spacesRoutes);
app.use('/api/teams', teamsRoutes);
app.use('/api/pages', pagesRoutes);
app.use('/api/pages', draftsRoutes);
app.use('/api/research-space', researchSpaceRoutes);
app.use('/api/permissions', permissionsRoutes);
app.use('/api/assignments', assignmentsRoutes);
app.use('/api/posts', postsRoutes);
app.use('/api/ai', aiRoutes);
// MCP Server（Streamable HTTP）：自带 Bearer 鉴权（会话 token / iwk_ API Token），不依赖全局 authMiddleware
app.use('/api/mcp', mcpHttpRouter());
app.use('/api/admin', adminRoutes);
app.use('/api/wiki/page', wikiCollabRoutes);
app.use('/api/tokens', tokensRoutes);


app.use('/api/code-wiki', codeWikiRoutes);
// 竞赛组队板块：组队帖 / 入队申请 / 板块内消息。applications 暴露给 forms 提交钩子，
// 组队帖绑定的报名问卷每收到一份答卷，就自动登记申请并提醒发起者。
const competition = createCompetitionRouter({ db, authMiddleware, isAdmin: isPlatformAdmin });
app.use('/api/competition', competition.router);
app.use('/api/forms', createFormsRouter({ db, privateRoot: resolve(process.env.IWIKI_DATA_DIR ?? join(__dirname, '../data'), 'form-uploads'), authMiddleware, optionalAuth, onSubmitted: (event) => competition.applications.recordFromForm(event) }));
app.use('/api/activities', createActivitiesRouter({ db, authMiddleware, isAdmin: isPlatformAdmin, processor: activityProcessor }));
app.use('/api/announcements', createAnnouncementsRouter({ db, authMiddleware, isAdmin: isPlatformAdmin }));
app.use('/api/uploads', uploadsRoutes);
app.use('/api/course-resources', createCourseResourcesRouter({ membership:courseMembership,activity:courseActivity,query: courseQuery, maintenance: courseMaintenance, registration: courseRegistration, sync: courseSync, host: courseHost, authMiddleware, uploadHandler: courseAttachments?.uploadHandler ?? ((_req, _res, next) => { void unavailableAttachment().catch(next); }), fileHandler: courseDownload.fileHandler, zipHandler: courseDownload.zipHandler, ocrStatus: courseAttachments?.platform.ocrStatus?.bind(courseAttachments.platform), ocrAdmin: { backfillStart: () => courseOcr.backfill.start(), backfillPause: () => courseOcr.backfill.pause(), backfillStatus: () => courseOcr.backfill.status() } }));
app.use('/api/heritage', createHeritageRouter({ db, privateRoot: resolve(process.env.IWIKI_DATA_DIR ?? join(__dirname, '../data'), 'heritage-uploads'), authMiddleware, isAdmin: isPlatformAdmin, forbiddenRoots: [getUploadDir(), ...(staticDir ? [staticDir] : [])] }));
// 党务板块：独立模块路由（班级/成员/审批流/活动图谱/证明材料导出），私有附件目录与公开上传隔离
app.use('/api/party', createPartyRouter({ db, privateRoot: resolve(process.env.IWIKI_DATA_DIR ?? join(__dirname, '../data'), 'party-uploads'), authMiddleware, isAdmin: isPlatformAdmin, forbiddenRoots: [getUploadDir(), ...(staticDir ? [staticDir] : [])] }));
app.use('/api/organization-work', createOrganizationWorkRouter({ db, privateRoot: resolve(process.env.IWIKI_DATA_DIR ?? join(__dirname, '../data'), 'organization-uploads'), authMiddleware, isAdmin: isPlatformAdmin, forbiddenRoots: [getUploadDir(), ...(staticDir ? [staticDir] : [])] }));
app.use('/api/military-resources', createMilitaryResourcesRouter({ db, privateRoot: resolve(process.env.IWIKI_DATA_DIR ?? join(__dirname, '../data'), 'military-uploads'), authMiddleware, isAdmin: isPlatformAdmin, forbiddenRoots: [getUploadDir(), ...(staticDir ? [staticDir] : [])] }));
app.use('/api/notifications', notificationsRoutes);
app.use('/api/feedback', createFeedbackRouter({ db, authMiddleware }));
app.use('/api/glossary', glossaryRoutes);
app.use('/api', commentsRoutes);
app.use('/api/uploads/files', express.static(getUploadDir(), { fallthrough: false, maxAge: '7d' }));
app.use('/api', bootstrapRoutes);

// 静态文件服务
if (staticDir && existsSync(staticDir)) {
  app.use(express.static(staticDir, { index: false }));
  app.get(/^(?!\/api\/).*/, (_req, res, next) => {
    const indexHtml = join(staticDir, 'index.html');
    if (!existsSync(indexHtml)) {
      next();
      return;
    }
    res.sendFile(indexHtml);
  });
}

// 404处理
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// 创建HTTP服务器
const server = app.listen(PORT, () => {
  console.log(`iWiki running at http://localhost:${PORT}`);
  console.log(`Uploads: ${getUploadDir()}`);
  if (staticDir && existsSync(staticDir)) {
    console.log(`Static web: ${staticDir}`);
  }
  console.log(
    `UniSSO: ${isSsoConfigured() ? ssoConfig.issuer : '(未配置，请设置 UNISSO_CLIENT_ID / UNISSO_CLIENT_SECRET)'}`
  );

  // 启动维护任务
  runCollabMaintenance();
  setInterval(runCollabMaintenance, 60 * 60 * 1000);
  // 登录会话表每天清一次过期 / 已吊销行（启动时已清过一轮）
  setInterval(() => {
    try {
      purgeExpiredSessions();
    } catch (e) {
      console.warn('[session] 清理过期会话失败:', e instanceof Error ? e.message : e);
    }
  }, 24 * 60 * 60 * 1000);

  /*
   * 文档收集的定时催交：老师设了提醒时间后，到点自动给「还没交的人」发提醒。
   * 每分钟扫一次（提醒时间为分钟级精度）；启动 15 秒后先扫一次，补偿停机期间错过的。
   * 任务用条件 UPDATE 领取（pending → sent），重复/并发扫描不会重复发。
   * 注意：必须放在「启动维护任务」这一层——放进 RAG 条件块里会在未配置向量库时静默不启动。
   */
  const runAssignmentReminders = async () => {
    try {
      const result = await runDueAssignmentReminders();
      if (result.sent > 0) console.log(`[assignment] 已发送 ${result.sent} 条收集提醒`);
    } catch (e) {
      console.warn('[assignment] 收集提醒扫描失败：', e instanceof Error ? e.message : e);
    }
  };
  setTimeout(() => { void runAssignmentReminders(); }, 15 * 1000);
  setInterval(() => { void runAssignmentReminders(); }, 60 * 1000).unref?.();
  if (isRagVectorConfigured()) {
    const stale = countStaleChunks();
    if (stale > 0) {
      console.warn(
        `[rag] 检测到 ${stale} 个旧版本索引块（分块策略已升级），启动后的每日同步会自动全量重建`
      );
    }

    /*
     * RAG 索引每日校准：写路径的异步索引是尽力而为（队列打满、进程重启、
     * 上游限流都可能漏掉某篇文档且无痕迹），无论文档是人工写的、Agent 写的
     * 还是导入的，每天都会在这里增量补齐漏网之鱼。
     * 启动 10 分钟后先跑一次（兜底上次停机前漏掉的），之后每 24 小时一次。
     */
    const runRagSync = async () => {
      const started = Date.now();
      try {
        const result = await syncPageIndexes();
        if (result.pages > 0 || result.fullRebuild) {
          console.log(
            `[rag] 索引同步完成：重建 ${result.pages} 篇 / ${result.chunks} 块${result.fullRebuild ? '（全量，分块策略升级）' : ''}，耗时 ${((Date.now() - started) / 1000).toFixed(0)}s`
          );
        }
      } catch (e) {
        console.warn('[rag] 索引同步失败：', e instanceof Error ? e.message : e);
      }
      // 文件维度校准（设计 D5-L3）：课程文件发现 + done 无 chunk 补索引 + 失败文件重试
      try {
        const fr = await syncFileIndexes();
        if (fr.discovered || fr.reindexed || fr.requeued) {
          console.log(
            `[rag] 文件索引校准：新发现 ${fr.discovered} / 补索引 ${fr.reindexed} 块 / 重排队 ${fr.requeued} 个失败文件`
          );
        }
      } catch (e) {
        console.warn('[rag] 文件索引校准失败：', e instanceof Error ? e.message : e);
      }
    };
    setTimeout(() => { void runRagSync(); }, 10 * 60 * 1000);
    setInterval(() => { void runRagSync(); }, 24 * 60 * 60 * 1000);
  }
});

server.once('close', () => {
  courseSync.stop();
  dingTalkRobot?.stop();
  activityProcessor.stop();
});

// 初始化WebSocket服务器
const wsServer = new WebSocketServerManager(server);
// 实时协同编辑通道（Yjs）：/ws/collab/:pageId
const collabWsServer = setupCollabServer(server);
let shuttingDown = false;
function shutdownCourseResources(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  stopMaterialWorker?.();
  courseSync.stop();
  courseOcr.stop();
  // Stop HTTP acceptance; accepted requests may finish. Interrupted projections remain durable.
  const deadline = setTimeout(() => process.exit(0), 5000);
  deadline.unref();
  wsServer.close();
  for (const client of collabWsServer.clients) client.close(1001, 'Server shutdown');
  collabWsServer.close();
  server.close(() => { clearTimeout(deadline); process.exit(0); });
  server.closeIdleConnections();
}
process.once('SIGINT', shutdownCourseResources);
process.once('SIGTERM', shutdownCourseResources);
