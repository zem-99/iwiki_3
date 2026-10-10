import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireProfessorManager } from '../../middleware/research-space.js';
import { isResearchAdmin } from '../../services/research-space/access.js';
import { hasResearchRole } from '../../services/research-space/projects-competitions-common.js';
import { createDirection, getDirection, listDirectionProfessors, listDirections, updateDirection } from '../../services/research-space/directions.js';
import { parsePagination } from '../../services/research-space/pagination.js';
import { booleanQuery, oneQuery, sendResearchError } from './http.js';

export const directionsRouter = Router();
directionsRouter.use(authMiddleware);

directionsRouter.get('/', (req, res) => {
  try {
    res.json(listDirections({
      ...parsePagination(req.query),
      q: oneQuery(req.query.q, 'q'),
      featured: booleanQuery(req.query.featured, 'featured'),
      enabled: booleanQuery(req.query.enabled, 'enabled'),
    }, isResearchAdmin(req.user!.id)||hasResearchRole(req.user!.id,'professor_manager'), undefined, req.user!.id));
  } catch (error) { sendResearchError(error, req, res); }
});

directionsRouter.get('/:directionId/professors', (req, res) => {
  try {
    res.json(listDirectionProfessors(req.params.directionId, parsePagination(req.query), req.user!.id, isResearchAdmin(req.user!.id)||hasResearchRole(req.user!.id,'professor_manager')));
  } catch (error) { sendResearchError(error, req, res); }
});

directionsRouter.get('/:directionId', (req, res) => {
  try { res.json(getDirection(req.params.directionId, isResearchAdmin(req.user!.id)||hasResearchRole(req.user!.id,'professor_manager'), undefined, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

directionsRouter.post('/', requireProfessorManager, (req, res) => {
  try { res.status(201).json(createDirection(req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

directionsRouter.patch('/:directionId', requireProfessorManager, (req, res) => {
  try { res.json(updateDirection(req.params.directionId, req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
