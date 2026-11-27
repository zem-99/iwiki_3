import express from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type Database from "better-sqlite3";
import { CompetitionApplications } from "../services/competition/applications.js";
import { CompetitionError, fail } from "../services/competition/contracts.js";
import { CompetitionMessages } from "../services/competition/messages.js";
import { CompetitionPosts } from "../services/competition/posts.js";
import { initCompetitionSchema } from "../services/competition/schema.js";

/**
 * 竞赛组队板块路由：组队帖（人人可发，管理员可管）+ 入队申请（问卷提交钩子落库）+ 板块内消息。
 * 返回 applications 供 index.ts 接到 forms 的 onSubmitted 钩子上。
 */
export function createCompetitionRouter(options: {
  db: Database.Database;
  authMiddleware: RequestHandler;
  isAdmin: (id: string) => boolean;
}) {
  initCompetitionSchema(options.db);
  const messages = new CompetitionMessages(options.db);
  const posts = new CompetitionPosts(options.db, messages, options.isAdmin);
  const applications = new CompetitionApplications(options.db, messages);

  const router = express.Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.use(options.authMiddleware);
  router.use(express.json({ limit: "256kb" }));

  const actor = (req: express.Request) => {
    if (!req.user?.id) fail(401, "请先登录");
    return req.user.id;
  };
  const run =
    (fn: (req: express.Request, res: express.Response) => unknown): RequestHandler =>
    (req, res, next) => {
      Promise.resolve()
        .then(() => fn(req, res))
        .catch(next);
    };
  const body = (req: express.Request) =>
    req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const query = (req: express.Request) => req.query as Record<string, string>;
  // DELETE 不带请求体：期望版本经查询串传入（查询串里永远是字符串，这里转回数字）。
  const expectedFromQuery = (req: express.Request) => {
    const raw = req.query.expectedVersion;
    if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) fail(400, "需要有效版本，请刷新后重试");
    return { expectedVersion: Number(raw) };
  };

  // ---- 组队帖 ----
  router.get("/posts", run((req, res) => res.json({ items: posts.list(actor(req), query(req)) })));
  router.get("/mine/posts", run((req, res) => res.json({ items: posts.mine(actor(req), query(req)) })));
  router.get("/posts/:id", run((req, res) => res.json(posts.get(req.params.id, actor(req)))));
  router.post("/posts", run((req, res) => res.status(201).json(posts.create(actor(req), body(req)))));
  router.patch("/posts/:id", run((req, res) => res.json(posts.update(actor(req), req.params.id, body(req)))));
  router.delete("/posts/:id", run((req, res) => {
    res.json(posts.remove(actor(req), req.params.id, expectedFromQuery(req)));
  }));
  router.post("/posts/:id/publish", run((req, res) => res.json(posts.publish(actor(req), req.params.id, body(req)))));
  router.post("/posts/:id/complete", run((req, res) => res.json(posts.transition(actor(req), req.params.id, "completed", body(req)))));
  router.post("/posts/:id/reopen", run((req, res) => res.json(posts.transition(actor(req), req.params.id, "open", body(req)))));
  router.get("/posts/:id/applications", run((req, res) => res.json({ items: applications.forPost(actor(req), req.params.id, (row, user) => row.userId === user || options.isAdmin(user)) })));

  // ---- 我的申请与消息 ----
  router.get("/mine/applications", run((req, res) => res.json({ items: applications.mine(actor(req)) })));
  router.get("/messages", run((req, res) => res.json(messages.list(actor(req), query(req)))));
  router.post("/messages/read-all", run((req, res) => res.json(messages.markAllRead(actor(req)))));
  router.post("/messages/:id/read", run((req, res) => res.json(messages.markRead(actor(req), req.params.id))));

  router.use((_req, res) => res.status(404).json({ error: "接口不存在" }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof CompetitionError) {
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
    console.error("[competition] unhandled error:", error);
    res.status(500).json({ error: "操作失败，请稍后重试" });
  };
  router.use(errors);
  return { router, applications, messages, posts };
}
