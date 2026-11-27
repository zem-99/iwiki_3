import express from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type Database from "better-sqlite3";
import { join } from "node:path";
import { PartyAccess } from "../services/party/access.js";
import { PartyActivities } from "../services/party/activities.js";
import { PartyError, fail, object, page, text } from "../services/party/contracts.js";
import { PartyExport } from "../services/party/export.js";
import { MAX_UPLOAD, PartyFiles } from "../services/party/files.js";
import { PartyMembers } from "../services/party/members.js";
import { PartyMessages } from "../services/party/messages.js";
import { PartyRecords } from "../services/party/records.js";
import { PartyReport, UnavailableEngine } from "../services/party/report.js";
import { MAX_REPORT_FILE_BYTES, PartyReportFiles } from "../services/party/report-files.js";
import { initPartySchema } from "../services/party/schema.js";
import { MAX_SIGNATURE_BYTES, PartySignatures } from "../services/party/signature.js";
import { PartyStats } from "../services/party/stats.js";
import { PartyTestRoles } from "../services/party/test-roles.js";

export function createPartyRouter(options: {
  db: Database.Database;
  privateRoot: string;
  authMiddleware: RequestHandler;
  isAdmin: (id: string) => boolean;
  forbiddenRoots?: string[];
}) {
  initPartySchema(options.db);
  const access = new PartyAccess(options.db, options.isAdmin);
  const messages = new PartyMessages(access);
  const members = new PartyMembers(access, messages);
  const files = new PartyFiles(access, messages, options.privateRoot, options.forbiddenRoots);
  const records = new PartyRecords(access, messages, (fileId) => files.unlinkForRecord(fileId));
  const activities = new PartyActivities(access, options.db);
  const stats = new PartyStats(access);
  const partyExport = new PartyExport(access, files);
  const testRoles = new PartyTestRoles(access);
  // 推优材料报送（B 线）：签名留底 + 报送批次；文档引擎接入前一律「敬请期待」
  const signatures = new PartySignatures(access, options.privateRoot);
  const reportEngine = new UnavailableEngine();
  const reportFiles = new PartyReportFiles(access, options.privateRoot);
  reportFiles.setEngineReady(reportEngine.ready);
  const report = new PartyReport(access, messages, signatures, reportFiles, records, reportEngine);

  const router = express.Router();
  const actor = (req: express.Request) => {
    if (!req.user?.id) fail(401, "请先登录");
    access.user(req.user.id);
    return req.user.id;
  };
  const run =
    (fn: (req: express.Request, res: express.Response) => unknown): RequestHandler =>
    (req, res, next) => {
      Promise.resolve()
        .then(() => {
          const user = actor(req);
          if (req.path !== "/session" && req.path !== "/identity") access.requireRealName(user);
          return fn(req, res);
        })
        .catch(next);
    };
  const expected = (query: unknown) => {
    const q = object(query, ["expectedVersion"]);
    if (typeof q.expectedVersion !== "string" || !/^[1-9]\d*$/.test(q.expectedVersion))
      fail(400, "需要有效版本，请刷新后重试");
    return Number(q.expectedVersion);
  };
  const sendDocx = (res: express.Response, filename: string, bytes: Buffer | Uint8Array) => {
    const encoded = encodeURIComponent(filename).replace(
      /[!'()*]/g,
      (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase(),
    );
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Content-Disposition": `attachment; filename="download"; filename*=UTF-8''${encoded}`,
    });
    res.send(Buffer.from(bytes));
  };

  // 认证之前就带上 no-store：401/403 响应同样不允许被共享缓存存储。
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.use(options.authMiddleware);

  // 附件上传（raw 管道，须在 express.json 之前注册）。
  router.post(
    "/records/:id/files",
    express.raw({ type: () => true, limit: MAX_UPLOAD }),
    run((req, res) => {
      let name: string;
      try {
        name = decodeURIComponent(req.header("X-Filename") ?? "");
      } catch {
        fail(400, "文件名编码无效");
      }
      res.status(201).json(files.upload(actor(req), req.params.id, name, req.body));
    }),
  );
  router.get(
    "/files/:id",
    run((req, res) => {
      const result = files.read(actor(req), req.params.id);
      const encoded = encodeURIComponent(result.name).replace(
        /[!'()*]/g,
        (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase(),
      );
      res.set({
        "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Content-Disposition": `attachment; filename="download"; filename*=UTF-8''${encoded}`,
      });
      res.send(result.bytes);
    }),
  );

  // 电子签名留底（PRD 2.1 ps1）：上传走 raw 管道；读取只返回本人那一份。
  router.post(
    "/signature/me/image",
    express.raw({ type: () => true, limit: MAX_SIGNATURE_BYTES }),
    run((req, res) => res.json(signatures.save(actor(req), req.body))),
  );
  router.get("/signature/me", run((req, res) => res.json(signatures.state(actor(req)))));
  router.get(
    "/signature/me/image",
    run((req, res) => {
      const image = signatures.readOwn(actor(req));
      res.set({
        "Content-Type": image.mime,
        "X-Content-Type-Options": "nosniff",
        // 签名图不允许被任何中间层缓存或嵌入他人页面
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
      });
      res.send(image.bytes);
    }),
  );
  router.delete("/signature/me", run((req, res) => res.json(signatures.remove(actor(req)))));

  // 报送附件（出席团员签字照 / 会议照片）：原图直传，白底化与排版待 C 线引擎
  router.post(
    "/report/submissions/:id/files",
    express.raw({ type: () => true, limit: MAX_REPORT_FILE_BYTES }),
    run((req, res) => {
      let name: string;
      try {
        name = decodeURIComponent(req.header("X-Filename") ?? "");
      } catch {
        fail(400, "文件名编码无效");
      }
      const kind = String(req.header("X-Kind") ?? "");
      res
        .status(201)
        .json(reportFiles.upload(actor(req), req.params.id, kind, name, req.body));
    }),
  );

  router.use(express.json({ limit: "256kb" }));

  // ---------------- 推优材料报送（B 线，PRD 第二章） ----------------
  router.get("/report/context", run((req, res) => res.json(report.context(actor(req), req.query))));
  router.put("/report/draft", run((req, res) => res.json(report.saveDraft(actor(req), req.body))));
  router.post(
    "/report/submissions/:id/submit",
    run((req, res) => res.json(report.submit(actor(req), req.params.id, req.body))),
  );
  router.get(
    "/report/submissions",
    run((req, res) => res.json(report.listForTeacher(actor(req), req.query))),
  );
  router.get(
    "/report/history",
    run((req, res) => res.json(report.history(actor(req), req.query))),
  );
  router.get(
    "/report/files/:fileId",
    run((req, res) => {
      const file = reportFiles.read(actor(req), req.params.fileId);
      res.set({
        "Content-Type": file.mime,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
      });
      res.send(file.bytes);
    }),
  );
  router.delete(
    "/report/files/:fileId",
    run((req, res) => res.json(reportFiles.remove(actor(req), req.params.fileId))),
  );
  router.get(
    "/report/submissions/:id",
    run((req, res) => res.json(report.detail(actor(req), req.params.id))),
  );
  router.post(
    "/report/submissions/:id/remind",
    run((req, res) => res.json(report.remind(actor(req), req.params.id))),
  );
  /** 按班级催办：学期初班级可能还没有草稿（没有 submissionId），老师必须能直接提醒。 */
  router.post(
    "/report/classes/:classId/remind",
    run((req, res) => res.json(report.remindClass(actor(req), req.params.classId))),
  );
  router.post(
    "/report/submissions/:id/archive",
    run((req, res) => res.json(report.archive(actor(req), req.params.id))),
  );
  router.post(
    "/report/submissions/:id/return",
    run((req, res) => res.json(report.returnForFix(actor(req), req.params.id, req.body))),
  );
  /** 文档引擎（C 线）接入状态与能力位：未接入时前端把生成/预览/下载显示为「敬请期待」。 */
  router.get(
    "/report/engine",
    run((_req, res) => res.json({ ready: report.engineReady, capabilities: report.engineCapabilities })),
  );

  router.get(
    "/session",
    run((req, res) => {
      const user = actor(req);
      const role = access.role(user);
      res.json({
        user: { id: user, name: access.realName(user) },
        requiresRealName: !access.realName(user),
        role,
        isTeacher: access.teacher(user),
        isPlatformAdmin: access.isAdmin(user),
        testAccount: !!access.db
          .prepare("SELECT 1 FROM party_test_accounts WHERE userId=?")
          .get(user),
        membership: access.membership(user),
        pendingApplication:
          (
            access.db
              .prepare(
                "SELECT * FROM party_applications WHERE userId=? AND status='pending' ORDER BY createdAt DESC LIMIT 1",
              )
              .get(user) as any
          ) ?? null,
        unreadMessages: messages.unreadCount(user),
      });
    }),
  );

  router.put("/identity", run((req, res) => res.json(access.saveRealName(actor(req), req.body))));

  // 测试账号身份切换（仅 party_test_accounts 名单内的账号可用；名单随 heritage_test_accounts 启动同步）。
  router.get(
    "/test/roles",
    run((req, res) => res.json(testRoles.state(actor(req)))),
  );
  router.post(
    "/test/roles",
    run((req, res) => res.json(testRoles.switch(actor(req), req.body))),
  );

  router.get("/classes", run((req, res) => res.json(members.classes(actor(req)))));
  router.post(
    "/classes",
    run((req, res) => res.status(201).json(members.createClass(actor(req), req.body))),
  );
  router.put(
    "/classes/:id",
    run((req, res) => res.json(members.updateClass(actor(req), req.params.id, req.body))),
  );
  router.get("/organization", run((req, res) => res.json(members.organization(actor(req)))));
  router.get(
    "/members/:userId",
    run((req, res) => res.json(members.profile(actor(req), req.params.userId))),
  );
  router.put(
    "/members/:userId",
    run((req, res) => res.json(members.updateMember(actor(req), req.params.userId, req.body))),
  );

  router.post(
    "/applications",
    run((req, res) => res.status(201).json(members.apply(actor(req), req.body))),
  );
  router.get(
    "/applications/mine",
    run((req, res) => res.json(members.myApplications(actor(req)))),
  );
  router.get(
    "/applications",
    run((req, res) => res.json(members.applications(actor(req)))),
  );
  router.post(
    "/applications/:id/decision",
    run((req, res) => res.json(members.decideApplication(actor(req), req.params.id, req.body))),
  );

  router.get(
    "/records",
    run((req, res) => {
      const q = object(req.query, ["userId", "limit", "offset"]);
      const userId = text(q.userId as string, 100);
      res.json(records.timeline(actor(req), userId));
    }),
  );
  router.get("/records/pending", run((req, res) => res.json(records.pendingQueue(actor(req)))));
  router.post(
    "/records",
    run((req, res) => res.status(201).json(records.create(actor(req), req.body))),
  );
  router.put(
    "/records/:id",
    run((req, res) => res.json(records.update(actor(req), req.params.id, req.body))),
  );
  router.post(
    "/records/:id/decision",
    run((req, res) => res.json(records.decide(actor(req), req.params.id, req.body))),
  );
  router.delete(
    "/records/:id",
    run((req, res) => res.json(records.remove(actor(req), req.params.id, expected(req.query)))),
  );
  router.get(
    "/records/:id/files",
    run((req, res) => res.json(files.listByRecord(actor(req), req.params.id))),
  );

  router.get("/activities", run((req, res) => res.json(activities.list(actor(req), req.query))));
  router.post(
    "/activities",
    run((req, res) => res.status(201).json(activities.create(actor(req), req.body))),
  );
  router.put(
    "/activities/:id",
    run((req, res) => res.json(activities.update(actor(req), req.params.id, req.body))),
  );

  router.delete("/activities/:id", run((req, res) => res.json(activities.remove(actor(req), req.params.id, expected(req.query)))));

  router.get("/messages", run((req, res) => res.json(messages.list(actor(req), req.query))));
  router.post(
    "/messages/:id/read",
    run((req, res) => res.json(messages.markRead(actor(req), req.params.id))),
  );
  router.post(
    "/messages/read-all",
    run((req, res) => res.json(messages.markAllRead(actor(req)))),
  );
  router.get("/audit", run((req, res) => res.json(messages.auditLog(actor(req), req.query))));

  router.get(
    "/cultivation-summary",
    run((req, res) => res.json(stats.cultivationSummary(actor(req)))),
  );
  router.get(
    "/stats/:userId",
    run((req, res) => res.json(stats.memberStats(actor(req), req.params.userId))),
  );

  router.get("/stage-config", run((req, res) => res.json(stats.stageConfigs(actor(req)))));
  router.put(
    "/admin/stage-config",
    run((req, res) => res.json(stats.updateStageConfig(actor(req), req.body))),
  );

  // 平台管理员：授予/撤销党务指导老师、搜索用户、配置活动文档空间。
  router.get(
    "/admin/users",
    run((req, res) => {
      access.requireAdmin(actor(req));
      const q = page(req.query, ["q"]);
      const keyword = typeof req.query.q === "string" ? text(req.query.q, 100) : "";
      res.json(
        access.db
          .prepare(
            "SELECT u.id,COALESCE(NULLIF(p.realName,''),'未填写实名') AS name FROM users u LEFT JOIN party_profiles p ON p.userId=u.id WHERE instr(COALESCE(p.realName,''),?)>0 OR instr(u.id,?)>0 ORDER BY p.realName,u.id LIMIT ? OFFSET ?",
          )
          .all(keyword, keyword, q.limit, q.offset),
      );
    }),
  );
  router.post(
    "/admin/teachers",
    run((req, res) => {
      access.requireAdmin(actor(req));
      const b = object(req.body, ["userId", "enabled"]);
      const userId = text(b.userId);
      access.targetUser(userId);
      const enabled = b.enabled !== false;
      if (enabled)
        access.db
          .prepare("INSERT OR IGNORE INTO party_teachers(userId,grantedBy,createdAt) VALUES (?,?,datetime('now'))")
          .run(userId, actor(req));
      else access.db.prepare("DELETE FROM party_teachers WHERE userId=?").run(userId);
      res.json({ userId, enabled });
    }),
  );
  router.get(
    "/admin/activity-space",
    run((req, res) => {
      access.requireTeacher(actor(req));
      const spaceId =
        (
          access.db
            .prepare("SELECT value FROM party_meta WHERE key='activity_space_id'")
            .get() as any
        )?.value ?? null;
      // 附带空间名：管理界面展示“当前空间”用名称，而不是让管理员认 ID。
      const spaceName = spaceId
        ? ((access.db.prepare("SELECT name FROM spaces WHERE id=?").get(spaceId) as any)
            ?.name ?? null)
        : null;
      res.json({ spaceId, spaceName });
    }),
  );
  // 活动文档空间候选列表（组织共享空间）：前端下拉直接选名称，免去粘贴空间 ID。
  router.get(
    "/admin/activity-space-options",
    run((req, res) => {
      access.requireAdmin(actor(req));
      const spaces = access.db
        .prepare(
          "SELECT id,name FROM spaces WHERE is_personal=0 ORDER BY name,id LIMIT 200",
        )
        .all();
      res.json({ spaces });
    }),
  );
  router.post(
    "/admin/activity-space",
    run((req, res) => {
      const b = object(req.body, ["spaceId"]);
      res.json(
        activities.setActivitySpace(
          actor(req),
          b.spaceId === null ? null : text(b.spaceId, 100),
        ),
      );
    }),
  );

  router.get(
    "/export/:userId/register-table.docx",
    run(async (req, res) => {
      const result = await partyExport.registerTable(actor(req), req.params.userId);
      sendDocx(res, result.filename, result.bytes);
    }),
  );
  router.get(
    "/export/:userId/proof-materials.docx",
    run(async (req, res) => {
      const result = await partyExport.proofMaterials(actor(req), req.params.userId);
      sendDocx(res, result.filename, result.bytes);
    }),
  );

  router.use((_req, res) => res.status(404).json({ error: "接口不存在" }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof PartyError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error?.type === "entity.too.large") {
      res.status(413).json({ error: "内容过大，请缩小后重试" });
      return;
    }
    if (error instanceof SyntaxError || error instanceof URIError) {
      res.status(400).json({ error: "请求格式无效，请检查后重试" });
      return;
    }
    console.error("[party] unhandled error:", error);
    res.status(500).json({ error: "操作失败，请稍后重试" });
  };
  router.use(errors);
  return router;
}
