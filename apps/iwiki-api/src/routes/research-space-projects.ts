import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { ResearchSpaceError, toResearchApiError } from '../services/research-space/errors.js';
import { parsePagination } from '../services/research-space/pagination.js';
import {
  createActivity, createCompetition, deleteCompetition, getActivity, getCompetition, listActivities, listCompetitions,
  restoreActivity, updateActivity, updateCompetition, withdrawActivity,
} from '../services/research-space/competitions-activities.js';
import {
  createProject, createPublishedProjectRecruitment, createRecruitment, createTeamPost, endRecruitment, getProject, getRecruitment,
  getTeamPost, listProjects, listRecruitments, listTeamPosts, publishRecruitment, updateProject,
  updatePublishedProjectRecruitment, updateRecruitment, updateTeamPost, withdrawRecruitment,
} from '../services/research-space/projects-recruitments-team-posts.js';
import { notifyResearchDocumentSyncWorker } from '../services/research-space/managed-section-sync.js';
import { hasResearchRole, isMeetingPublisher, isResearchAdministrator, isResearchPublisher, requireResearchAdministrator, researchDb, nowIso, type ResearchRole } from '../services/research-space/projects-competitions-common.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { listCompetitionCatalog } from '../services/research-space/catalog.js';
import { listCompetitionTimeline } from '../services/research-space/competition-timeline.js';
import { addResearchSpaceAdmin, bootstrapResearchSpaceAdmin, removeResearchSpaceAdmin } from '../services/research-space/universal-document-adapter.js';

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

router.get('/competition-catalog', (_req, res) => run(res, () => listCompetitionCatalog()));
router.get('/competition-timeline', (_req, res) => run(res, () => listCompetitionTimeline()));
router.get('/capabilities', (req, res) => {
  const id=userId(req), admin=isResearchAdministrator(id);
  res.json({ isResearchAdmin:admin, canManageProfessors:admin||hasResearchRole(id,'professor_manager'), canPublishMeeting:isMeetingPublisher(id), canPublishActivity:isResearchPublisher(id), canPublishMentorProject:isResearchPublisher(id), canPublishTeamPost:true });
});
router.get('/publisher-capability', (req, res) => res.json({ canPublish: isResearchPublisher(userId(req)) }));
const permissionRoles: ResearchRole[]=['research_admin','content_publisher','meeting_publisher','professor_manager'];
router.post('/permissions/bootstrap', (req,res)=>run(res,()=>{
  const actor=userId(req);
  const assigned=(researchDb.prepare("SELECT 1 FROM research_space_role_memberships WHERE role='research_admin' UNION SELECT 1 FROM research_space_admins LIMIT 1").get());
  if(assigned) throw new ResearchSpaceError('VALIDATION_ERROR','科研管理员已初始化');
  const bootstrapOAuthId=process.env.RESEARCH_BOOTSTRAP_OAUTH_ID?.trim();
  const authorizedBootstrap=isPlatformAdmin(actor)||(Boolean(bootstrapOAuthId)&&req.user?.oauthId===bootstrapOAuthId);
  if(!authorizedBootstrap) throw new ResearchSpaceError('FORBIDDEN','首次科研管理员必须由平台管理员或服务端配置的本地首启账号初始化');
  // Adapter performs the one-time role assignment and bound-page ACL reconciliation together.
  bootstrapResearchSpaceAdmin(actor);
  return {userId:actor,role:'research_admin'};
},201));
router.get('/permissions/users',(req,res)=>run(res,()=>{
  requireResearchAdministrator(userId(req));
  const q=typeof req.query.q==='string'?req.query.q.trim():'';
  const rows=researchDb.prepare(`SELECT u.id,u.name,u.email FROM users u WHERE (?='' OR u.name LIKE ? OR u.email LIKE ? OR u.id LIKE ?) ORDER BY u.name,u.id LIMIT 50`).all(q,`%${q}%`,`%${q}%`,`%${q}%`) as Array<{id:string;name:string;email:string|null}>;
  const rolesFor=researchDb.prepare('SELECT role FROM research_space_role_memberships WHERE user_id=? ORDER BY role');
  const legacyAdmin=researchDb.prepare('SELECT 1 FROM research_space_admins WHERE user_id=?');
  return rows.map(u=>{const roles=(rolesFor.all(u.id) as Array<{role:ResearchRole}>).map(r=>r.role);if(legacyAdmin.get(u.id)&&!roles.includes('research_admin'))roles.push('research_admin');return {id:u.id,name:u.name,email:u.email,roles};});
}));
router.put('/permissions/:userId/:role',(req,res)=>run(res,()=>{
  requireResearchAdministrator(userId(req)); const target=req.params.userId,role=req.params.role as ResearchRole;
  if(!permissionRoles.includes(role)) throw new ResearchSpaceError('VALIDATION_ERROR','Unsupported research role');
  if(!researchDb.prepare('SELECT 1 FROM users WHERE id=?').get(target)) throw new ResearchSpaceError('NOT_FOUND','User not found');
  if(role==='research_admin') addResearchSpaceAdmin(target,userId(req));
  else researchDb.prepare('INSERT INTO research_space_role_memberships(user_id,role,added_by,created_at) VALUES(?,?,?,?) ON CONFLICT(user_id,role) DO NOTHING').run(target,role,userId(req),nowIso());
  return {userId:target,role,granted:true};
}));
router.delete('/permissions/:userId/:role',(req,res)=>run(res,()=>{
  requireResearchAdministrator(userId(req)); const target=req.params.userId,role=req.params.role as ResearchRole;
  if(!permissionRoles.includes(role)) throw new ResearchSpaceError('VALIDATION_ERROR','Unsupported research role');
  if(role==='research_admin') { if(target===userId(req)) throw new ResearchSpaceError('VALIDATION_ERROR','Another research admin must revoke your access'); removeResearchSpaceAdmin(target,userId(req)); }
  else researchDb.prepare('DELETE FROM research_space_role_memberships WHERE user_id=? AND role=?').run(target,role);
  if(role==='content_publisher') researchDb.prepare('DELETE FROM research_space_publishers WHERE user_id=?').run(target);
  return {userId:target,role,granted:false};
}));
router.put('/publishers/:userId', (req, res) => run(res, () => {
  requireResearchAdministrator(userId(req));
  if (!researchDb.prepare('SELECT 1 FROM users WHERE id=?').get(req.params.userId)) throw new ResearchSpaceError('NOT_FOUND', '用户不存在');
  researchDb.prepare("INSERT INTO research_space_role_memberships(user_id,role,added_by,created_at) VALUES(?,'content_publisher',?,?) ON CONFLICT(user_id,role) DO NOTHING").run(req.params.userId,userId(req),nowIso());
  return { userId: req.params.userId, canPublish: true };
}));
router.delete('/publishers/:userId', (req, res) => run(res, () => {
  requireResearchAdministrator(userId(req));
  researchDb.prepare("DELETE FROM research_space_role_memberships WHERE user_id=? AND role='content_publisher'").run(req.params.userId);
  researchDb.prepare('DELETE FROM research_space_publishers WHERE user_id=?').run(req.params.userId);
  return { userId: req.params.userId, canPublish: false };
}));

router.get('/competitions', (req, res) => run(res, () => listCompetitions({ q: req.query.q, status: req.query.status, featured: req.query.featured, pagination: pagination(req) }, userId(req))));
router.get('/competitions/:id', (req, res) => run(res, () => getCompetition(req.params.id, userId(req))));
router.post('/competitions', (req, res) => run(res, () => createCompetition(body(req), userId(req)), 201));
router.patch('/competitions/:id', (req, res) => run(res, () => updateCompetition(req.params.id, body(req), userId(req))));
router.delete('/competitions/:id', (req, res) => run(res, () => deleteCompetition(req.params.id, userId(req))));

router.get('/activities', (req, res) => run(res, () => listActivities({ q: req.query.q, source: req.query.source, type: req.query.type, status: req.query.status, upcoming: req.query.upcoming, pagination: pagination(req) }, userId(req))));
router.get('/activities/:id', (req, res) => run(res, () => getActivity(req.params.id, userId(req))));
router.post('/activities', (req, res) => run(res, () => createActivity(body(req), userId(req)), 201));
router.patch('/activities/:id', (req, res) => run(res, () => updateActivity(req.params.id, body(req), userId(req))));
router.post('/activities/:id/withdraw', (req, res) => run(res, () => withdrawActivity(req.params.id, body(req).expectedVersion, userId(req))));
router.post('/activities/:id/restore', (req, res) => run(res, () => restoreActivity(req.params.id, body(req).expectedVersion, userId(req))));

router.get('/projects', (req, res) => run(res, () => listProjects({ professorId: req.query.professorId, status: req.query.status, q: req.query.q, pagination: pagination(req) }, userId(req))));
router.get('/projects/:id', (req, res) => run(res, () => getProject(req.params.id, userId(req))));
router.post('/projects', (req, res) => run(res, () => createProject(body(req), userId(req)), 201, true));
router.patch('/projects/:id', (req, res) => run(res, () => updateProject(req.params.id, body(req), userId(req)), 200, true));

router.get('/recruitments', (req, res) => run(res, () => listRecruitments({ professorId: req.query.professorId, projectId: req.query.projectId, competitionId: req.query.competitionId, status: req.query.status, q: req.query.q, deadlineFrom: req.query.deadlineFrom, deadlineTo: req.query.deadlineTo, sort: req.query.sort, pagination: pagination(req) }, userId(req))));
router.get('/recruitments/:id', (req, res) => run(res, () => getRecruitment(req.params.id, userId(req))));
router.post('/recruitments', (req, res) => run(res, () => createRecruitment(body(req), userId(req)), 201));
router.post('/project-recruitments', (req, res) => run(res, () => createPublishedProjectRecruitment(body(req), userId(req)), 201, true));
router.patch('/project-recruitments/:id', (req, res) => run(res, () => updatePublishedProjectRecruitment(req.params.id, body(req), userId(req)), 200, true));
router.patch('/recruitments/:id', (req, res) => run(res, () => updateRecruitment(req.params.id, body(req), userId(req)), 200, true));
router.post('/recruitments/:id/publish', (req, res) => run(res, () => publishRecruitment(req.params.id, userId(req)), 200, true));
router.post('/recruitments/:id/end', (req, res) => run(res, () => endRecruitment(req.params.id, userId(req)), 200, true));
router.post('/recruitments/:id/withdraw', (req, res) => run(res, () => withdrawRecruitment(req.params.id, userId(req)), 200, true));

router.get('/team-posts', (req, res) => run(res, () => listTeamPosts({ target: req.query.target, status: req.query.status, q: req.query.q, pagination: pagination(req) }, userId(req))));
router.get('/team-posts/:id', (req, res) => run(res, () => getTeamPost(req.params.id, userId(req))));
router.post('/team-posts', (req, res) => run(res, () => createTeamPost(body(req), userId(req)), 201));
router.patch('/team-posts/:id', (req, res) => run(res, () => updateTeamPost(req.params.id, body(req), userId(req))));

export default router;
