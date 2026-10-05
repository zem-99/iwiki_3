import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { ResearchSpaceError, toResearchApiError } from '../services/research-space/errors.js';
import { parsePagination } from '../services/research-space/pagination.js';
import {
  createActivity, createCompetition, getActivity, getCompetition, listActivities, listCompetitions,
  updateActivity, updateCompetition,
} from '../services/research-space/competitions-activities.js';
import {
  createProject, createRecruitment, createTeamPost, endRecruitment, getProject, getRecruitment,
  getTeamPost, listProjects, listRecruitments, listTeamPosts, publishRecruitment, updateProject,
  updateRecruitment, updateTeamPost, withdrawRecruitment,
} from '../services/research-space/projects-recruitments-team-posts.js';
import { notifyResearchDocumentSyncWorker } from '../services/research-space/managed-section-sync.js';

const router = Router();
router.use(authMiddleware);

function run(res: Response, action: () => unknown, status = 200, mayEmitSyncEvent = false): void {
  try {
    const result = action();
    res.status(status).json(result);
    if (mayEmitSyncEvent) notifyResearchDocumentSyncWorker();
  }
  catch (error) {
    if (error instanceof ResearchSpaceError) { res.status(error.status).json(toResearchApiError(error)); return; }
    res.status(500).json({ error: '科研空间请求失败', code: 'INTERNAL_ERROR' });
  }
}
const userId = (req: Request) => req.user!.id;
const pagination = (req: Request) => parsePagination({ page: req.query.page as string | string[] | undefined, pageSize: req.query.pageSize as string | string[] | undefined });
const body = (req: Request) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>;

router.get('/competitions', (req, res) => run(res, () => listCompetitions({ q: req.query.q, status: req.query.status, featured: req.query.featured, pagination: pagination(req) }, userId(req))));
router.get('/competitions/:id', (req, res) => run(res, () => getCompetition(req.params.id, userId(req))));
router.post('/competitions', (req, res) => run(res, () => createCompetition(body(req), userId(req)), 201));
router.patch('/competitions/:id', (req, res) => run(res, () => updateCompetition(req.params.id, body(req), userId(req))));

router.get('/activities', (req, res) => run(res, () => listActivities({ q: req.query.q, source: req.query.source, type: req.query.type, status: req.query.status, upcoming: req.query.upcoming, pagination: pagination(req) }, userId(req))));
router.get('/activities/:id', (req, res) => run(res, () => getActivity(req.params.id, userId(req))));
router.post('/activities', (req, res) => run(res, () => createActivity(body(req), userId(req)), 201));
router.patch('/activities/:id', (req, res) => run(res, () => updateActivity(req.params.id, body(req), userId(req))));

router.get('/projects', (req, res) => run(res, () => listProjects({ professorId: req.query.professorId, status: req.query.status, q: req.query.q, pagination: pagination(req) }, userId(req))));
router.get('/projects/:id', (req, res) => run(res, () => getProject(req.params.id, userId(req))));
router.post('/projects', (req, res) => run(res, () => createProject(body(req), userId(req)), 201, true));
router.patch('/projects/:id', (req, res) => run(res, () => updateProject(req.params.id, body(req), userId(req)), 200, true));

router.get('/recruitments', (req, res) => run(res, () => listRecruitments({ professorId: req.query.professorId, projectId: req.query.projectId, competitionId: req.query.competitionId, status: req.query.status, q: req.query.q, deadlineFrom: req.query.deadlineFrom, deadlineTo: req.query.deadlineTo, sort: req.query.sort, pagination: pagination(req) }, userId(req))));
router.get('/recruitments/:id', (req, res) => run(res, () => getRecruitment(req.params.id, userId(req))));
router.post('/recruitments', (req, res) => run(res, () => createRecruitment(body(req), userId(req)), 201));
router.patch('/recruitments/:id', (req, res) => run(res, () => updateRecruitment(req.params.id, body(req), userId(req)), 200, true));
router.post('/recruitments/:id/publish', (req, res) => run(res, () => publishRecruitment(req.params.id, userId(req)), 200, true));
router.post('/recruitments/:id/end', (req, res) => run(res, () => endRecruitment(req.params.id, userId(req)), 200, true));
router.post('/recruitments/:id/withdraw', (req, res) => run(res, () => withdrawRecruitment(req.params.id, userId(req)), 200, true));

router.get('/team-posts', (req, res) => run(res, () => listTeamPosts({ target: req.query.target, status: req.query.status, q: req.query.q, pagination: pagination(req) }, userId(req))));
router.get('/team-posts/:id', (req, res) => run(res, () => getTeamPost(req.params.id, userId(req))));
router.post('/team-posts', (req, res) => run(res, () => createTeamPost(body(req), userId(req)), 201));
router.patch('/team-posts/:id', (req, res) => run(res, () => updateTeamPost(req.params.id, body(req), userId(req))));

export default router;
