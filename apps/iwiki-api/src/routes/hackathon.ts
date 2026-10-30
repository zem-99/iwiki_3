import express, { Router, type ErrorRequestHandler } from "express";
import type Database from "better-sqlite3";
import {
  authMiddleware,
  requireActiveOrganization,
} from "../middleware/auth.js";
import { canManageOrganization } from "../services/organization.js";
import {
  createHackathonService,
  HackathonError,
} from "../services/hackathon.js";

export function createHackathonRouter({ db }: { db: Database.Database }) {
  const router = Router();
  const service = createHackathonService(db);
  router.use(authMiddleware, requireActiveOrganization);
  router.use(express.json({ limit: "256kb" }));
  router.get("/access", (req, res) => {
    res.json({
      canManage: canManageOrganization(req.user!.id, req.organizationId!),
    });
  });
  router.get("/projects", (req, res, next) => {
    try {
      const canManage = canManageOrganization(
        req.user!.id,
        req.organizationId!,
      );
      const manage = req.query.manage === "1";
      if (manage && !canManage) throw new HackathonError(403, "无权管理作品");
      res.json({
        projects: service.list(req.organizationId!, manage),
        canManage,
      });
    } catch (error) {
      next(error);
    }
  });
  router.get("/projects/:slug", (req, res, next) => {
    try {
      const project = service.get(req.organizationId!, req.params.slug);
      if (
        !project ||
        (project.status !== "published" &&
          !canManageOrganization(req.user!.id, req.organizationId!))
      )
        throw new HackathonError(404, "作品不存在");
      res.json(project);
    } catch (error) {
      next(error);
    }
  });
  router.post("/projects", (req, res, next) => {
    try {
      if (!canManageOrganization(req.user!.id, req.organizationId!))
        throw new HackathonError(403, "无权管理作品");
      res.status(201).json(service.create(req.organizationId!, req.body));
    } catch (error) {
      next(error);
    }
  });
  router.put("/projects/:slug", (req, res, next) => {
    try {
      if (!canManageOrganization(req.user!.id, req.organizationId!))
        throw new HackathonError(403, "无权管理作品");
      res.json(service.update(req.organizationId!, req.params.slug, req.body));
    } catch (error) {
      next(error);
    }
  });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof HackathonError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error?.type === "entity.too.large") {
      res.status(413).json({ error: "作品内容过大" });
      return;
    }
    if (error?.type === "entity.parse.failed") {
      res.status(400).json({ error: "请求格式无效" });
      return;
    }
    console.error("[hackathon] request failed");
    res.status(500).json({ error: "作品服务暂时不可用" });
  };
  router.use(errors);
  return router;
}
