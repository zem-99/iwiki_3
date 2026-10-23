import express from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type Database from "better-sqlite3";
import { join } from "node:path";
import { HeritageAccess } from "../services/heritage/access.js";
import {
  HeritageArchive,
  MAX_ARCHIVE_ORIGINAL,
} from "../services/heritage/archive.js";
import {
  HeritageError,
  fail,
  object,
  version,
} from "../services/heritage/contracts.js";
import { HeritageDocuments } from "../services/heritage/documents.js";
import { HeritageEvaluations } from "../services/heritage/evaluations.js";
import { HeritageEvaluationReports } from "../services/heritage/evaluation-reports.js";
import { evaluationWorkbook } from "../services/heritage/evaluation-workbook.js";
import { HeritageFiles, MAX_UPLOAD } from "../services/heritage/files.js";
import { HeritageMembership } from "../services/heritage/membership.js";
import { initHeritageSchema } from "../services/heritage/schema.js";
import { HeritageStructure } from "../services/heritage/structure.js";
import { HeritageTestRoles } from "../services/heritage/test-roles.js";
export function createHeritageRouter(options: {
  db: Database.Database;
  privateRoot: string;
  authMiddleware: RequestHandler;
  isAdmin: (id: string) => boolean;
  forbiddenRoots?: string[];
}) {
  initHeritageSchema(options.db);
  const access = new HeritageAccess(options.db, options.isAdmin);
  const membership = new HeritageMembership(access);
  const archive = new HeritageArchive(
    access,
    join(options.privateRoot, "archive-documents"),
  );
  const structure = new HeritageStructure(access);
  const testRoles = new HeritageTestRoles(access);
  const documents = new HeritageDocuments(access);
  const evaluations = new HeritageEvaluations(access);
  const evaluationReports = new HeritageEvaluationReports(access);
  const files = new HeritageFiles(
    access,
    options.privateRoot,
    options.forbiddenRoots,
  );
  const router = express.Router();
  const actor = (req: express.Request) => {
    if (!req.user?.id) fail(401, "请先登录");
    access.user(req.user.id);
    return req.user.id;
  };
  const run =
    (
      fn: (req: express.Request, res: express.Response) => unknown,
    ): RequestHandler =>
    (req, res, next) => {
      Promise.resolve()
        .then(() => {
          actor(req);
          return fn(req, res);
        })
        .catch(next);
    };
  const expected = (query: unknown) => {
    const q = object(query, ["expectedVersion"]);
    if (
      typeof q.expectedVersion !== "string" ||
      !/^[1-9]\d*$/.test(q.expectedVersion)
    )
      fail(400, "需要有效版本，请刷新后重试");
    return version(Number(q.expectedVersion));
  };
  // 认证中间件之前就带上 no-store：401/403 响应同样不允许被共享缓存存储。
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.use(options.authMiddleware);
  router.use((req,res,next)=>{
    const original=res.json.bind(res);
    res.json=((value:unknown)=>original(access.present(req.user?.id ?? '',value))) as typeof res.json;
    next();
  });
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
      res
        .status(201)
        .json(files.upload(actor(req), req.params.id, name, req.body));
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
  // 策划案原件上传：与附件同款 raw 管道，需在 express.json 之前注册。
  router.post(
    "/admin/archive-documents/:id/original",
    express.raw({ type: () => true, limit: MAX_ARCHIVE_ORIGINAL }),
    run((req, res) =>
      res
        .status(201)
        .json(archive.saveDocumentOriginal(actor(req), req.params.id, req.body)),
    ),
  );
  router.use(express.json({ limit: "256kb" }));
  router.get('/archives', run((req,res) => {
    const q=object(req.query,['organizationId','academicYear','scope']);
    if(typeof q.organizationId!=='string') fail(400,'需要组织范围');
    res.json(archive.list(actor(req),q.organizationId,{...(q.academicYear===undefined?{}:{academicYear:q.academicYear}),...(q.scope===undefined?{}:{scope:q.scope})}));
  }));
  // 策划案文稿：静态段路由必须先于 /archives/:id 注册，避免被参数路由吞掉。
  router.get('/archives/documents', run((req,res) => {
    const q=object(req.query,['organizationId']);
    if(typeof q.organizationId!=='string') fail(400,'需要组织范围');
    res.json(archive.documentsList(actor(req),q.organizationId));
  }));
  router.put('/archive-documents/:id/time',run((req,res)=>res.json(archive.correctDocumentTime(actor(req),req.params.id,req.body))));
  router.get('/archives/documents/:id',run((req,res) => res.json(archive.documentDetail(actor(req),req.params.id))));
  router.get('/archives/documents/:id/original',run((req,res) => {
    const result = archive.readDocumentOriginal(actor(req),req.params.id);
    const encoded = encodeURIComponent(result.fileName).replace(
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
  }));
  router.post('/admin/archive-documents',run((req,res) => res.status(201).json(archive.importDocuments(actor(req),req.body))));
  // 历史档案人物评级：3 段路径与 /archives/:id 不冲突，紧随文档路由便于阅读。
  // /archives/ratings 是静态段，必须先于 /archives/:id 注册，避免被参数路由吞掉。
  router.get('/archives/ratings',run((req,res) => {
    const q=object(req.query,['organizationId']);
    if(typeof q.organizationId!=='string') fail(400,'需要组织范围');
    res.json(archive.ratingSummaries(actor(req),q.organizationId));
  }));
  router.get('/archives/:id/evaluation',run((req,res) => res.json(archive.evaluationState(actor(req),req.params.id))));
  router.post('/archives/:id/evaluation',run((req,res) => res.json(archive.ratePerson(actor(req),req.params.id,req.body))));
  router.post('/archives',run((req,res)=>res.status(201).json(archive.savePerson(actor(req),req.body))));
  router.put('/archives/:id',run((req,res)=>res.json(archive.savePerson(actor(req),req.body,req.params.id))));
  router.get('/archives/:id',run((req,res) => res.json(archive.detail(actor(req),req.params.id))));
  router.get('/archives/:id/accounts',run((req,res) => res.json(archive.bindingCandidates(actor(req),req.params.id,req.query))));
  router.post('/archives/:id/binding',run((req,res) => res.json(archive.bind(actor(req),req.params.id,req.body))));
  router.get('/profile',run((req,res)=>res.json(membership.profile(actor(req)))));
  router.put('/profile',run((req,res)=>res.json(membership.updateProfile(actor(req),req.body))));
  router.post('/memberships/:id/leave',run((req,res)=>res.status(201).json(membership.leave(actor(req),req.params.id,req.body))));
  router.put('/organizations/:orgId/members/:id/appointment',run((req,res)=>res.json(structure.updateAppointment(actor(req),req.params.orgId,req.params.id,req.body))));
  router.get('/organizations/:orgId/members/:id/revocation',run((req,res)=>res.json(structure.revocationPreview(actor(req),req.params.orgId,req.params.id,req.query))));
  router.post('/organizations/:orgId/members/:id/revocation',run((req,res)=>res.json(structure.revokePerson(actor(req),req.params.orgId,req.params.id,req.body))));
  router.delete('/organizations/:orgId/members/:id',run((req,res)=>{
    version(req.body?.expectedVersion);
    res.json(structure.removeMember(actor(req),req.params.orgId,req.params.id,req.body));
  }));
  router.get('/records/:id/history',run((req,res)=>res.json(documents.history(actor(req),req.params.id))));
  router.get(
    "/bootstrap",
    run((req, res) => res.json(membership.bootstrap(actor(req)))),
  );
  router.get(
    "/organizations/:id",
    run((req, res) =>
      res.json(membership.organization(actor(req), req.params.id,req.query)),
    ),
  );
  router.put(
    "/organizations/:id",
    run((req, res) =>
      res.json(
        structure.updateOrganization(actor(req), req.params.id, req.body),
      ),
    ),
  );
  router.post(
    "/departments",
    run((req, res) =>
      res.status(201).json(structure.save(actor(req), req.body)),
    ),
  );
  router.put(
    "/organizations/:orgId/members/:id/department",
    run((req, res) => res.json(structure.moveMember(actor(req), req.params.orgId, req.params.id, req.body))),
  );
  router.put(
    "/departments/:id",
    run((req, res) =>
      res.json(structure.save(actor(req), req.body, req.params.id)),
    ),
  );
  router.delete(
    "/departments/:id",
    run((req, res) =>
      res.json(
        structure.remove(actor(req), req.params.id, expected({expectedVersion:object(req.query,["expectedVersion","academicYear"]).expectedVersion}), req.query.academicYear),
      ),
    ),
  );
  router.get(
    "/admin/users",
    run((req, res) => res.json(membership.users(actor(req), req.query))),
  );
  router.post(
    "/admin/grants",
    run((req, res) => res.json(membership.grant(actor(req), req.body))),
  );
  // 测试账号身份切换（仅 heritage_test_accounts 名单内的账号可用）。
  router.get(
    "/test/roles",
    run((req, res) => res.json(testRoles.state(actor(req)))),
  );
  router.post(
    "/test/roles",
    run((req, res) => res.json(testRoles.switch(actor(req), req.body))),
  );
  router.get("/applications/pending-count",run((req,res)=>res.json(membership.pendingApprovalCount(actor(req)))));
  router.get(
    "/applications",
    run((req, res) => res.json(membership.applications(actor(req), req.query))),
  );
  router.post(
    "/applications",
    run((req, res) =>
      res.status(201).json(membership.apply(actor(req), req.body)),
    ),
  );
  router.post(
    "/applications/:id/decision",
    run((req, res) =>
      res.json(membership.decide(actor(req), req.params.id, req.body)),
    ),
  );
  router.get("/activity-overview",run((req,res)=>res.json(documents.activityOverview(actor(req),req.query))));
  router.get(
    "/activities",
    run((req, res) => res.json(documents.activities(actor(req), req.query))),
  );
  router.post(
    "/activities",
    run((req, res) =>
      res.status(201).json(documents.saveActivity(actor(req), req.body)),
    ),
  );
  router.get(
    "/activities/:id",
    run((req, res) => res.json(documents.activity(actor(req), req.params.id))),
  );
  router.put(
    "/activities/:id",
    run((req, res) =>
      res.json(documents.saveActivity(actor(req), req.body, req.params.id)),
    ),
  );
  router.get(
    "/records",
    run((req, res) => res.json(documents.list(actor(req), req.query))),
  );
  router.get(
    "/library",
    run((req, res) => res.json(documents.list(actor(req), req.query, true))),
  );
  router.get('/library/archives',run((req,res) => res.json(archive.libraryDocuments(actor(req),req.query))));
  router.get(
    "/reflections",
    run((req, res) =>
      res.json(documents.list(actor(req), req.query, true, true)),
    ),
  );
  router.post(
    "/records",
    run((req, res) =>
      res.status(201).json(documents.save(actor(req), req.body)),
    ),
  );
  router.get(
    "/records/:id",
    run((req, res) => res.json(documents.detail(actor(req), req.params.id))),
  );
  router.put(
    "/records/:id",
    run((req, res) =>
      res.json(documents.save(actor(req), req.body, req.params.id)),
    ),
  );
  router.delete(
    "/records/:id",
    run((req, res) =>
      res.json(
        documents.remove(actor(req), req.params.id, expected(req.query)),
      ),
    ),
  );
  router.get(
    "/members/:id/timeline",
    run((req, res) =>
      res.json(documents.timeline(actor(req), req.params.id, req.query)),
    ),
  );
  router.get(
    "/evaluations",
    run((req, res) => res.json(evaluations.list(actor(req), req.query))),
  );
  router.post(
    "/evaluations",
    run((req, res) => res.json(evaluations.save(actor(req), req.body))),
  );
  router.get("/evaluation-reports/preview", run((req, res) => res.json(evaluationReports.preview(actor(req), req.query))));
  router.post("/evaluation-reports", run((req, res) => res.status(201).json(evaluationReports.create(actor(req), req.body))));
  router.get("/evaluation-reports", run((req, res) => res.json(evaluationReports.list(actor(req), req.query))));
  router.get("/evaluation-reports/:id", run((req, res) => res.json(evaluationReports.detail(actor(req), req.params.id))));
  router.get("/evaluation-reports/:id/workbook", run((req, res) => {
    const report = evaluationReports.detail(actor(req), req.params.id);
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="evaluation-report-${report.periodStart}-${report.periodEnd}.xlsx"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    });
    res.send(evaluationWorkbook(report));
  }));
  router.get("/evaluation-memberships/:id", run((req, res) => res.json(evaluationReports.membership(actor(req), req.params.id))));
  router.use((_req, res) => res.status(404).json({ error: "接口不存在" }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof HeritageError) {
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
    res.status(500).json({ error: "操作失败，请稍后重试" });
  };
  router.use(errors);
  return router;
}
