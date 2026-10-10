import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireProfessorManager } from '../../middleware/research-space.js';
import {
  createProfessor,
  getProfessor,
  getProfessorDocumentTarget,
  listProfessors,
  replaceProfessorDirections,
  searchProfessorBindingUsers,
  setProfessorUserBinding,
  updateProfessor,
} from '../../services/research-space/professors.js';
import { parsePagination } from '../../services/research-space/pagination.js';
import { ResearchSpaceError } from '../../services/research-space/errors.js';
import { booleanQuery, oneQuery, sendResearchError } from './http.js';

export const professorsRouter = Router();
professorsRouter.use(authMiddleware);

professorsRouter.get('/users', requireProfessorManager, (req, res) => {
  try { res.json(searchProfessorBindingUsers(oneQuery(req.query.q, 'q') ?? '')); }
  catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.get('/', (req, res) => {
  try {
    const pagination = parsePagination(req.query);
    const sort = oneQuery(req.query.sort, 'sort');
    if (sort !== undefined && !['default', 'name', 'recentOpportunity'].includes(sort)) {
      throw new ResearchSpaceError('VALIDATION_ERROR', 'sort 不是有效排序方式', { details: { field: 'sort' } });
    }
    res.json(listProfessors({
      ...pagination,
      q: oneQuery(req.query.q, 'q'),
      directionId: oneQuery(req.query.directionId, 'directionId'),
      hasActiveOpportunity: booleanQuery(req.query.hasActiveOpportunity, 'hasActiveOpportunity'),
      includeInactive: booleanQuery(req.query.includeInactive, 'includeInactive'),
      sort: sort as 'default' | 'name' | 'recentOpportunity' | undefined,
    }, req.user!.id));
  } catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.get('/:professorId/document', (req, res) => {
  try { res.json(getProfessorDocumentTarget(req.params.professorId, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.get('/:professorId', (req, res) => {
  try { res.json(getProfessor(req.params.professorId, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.post('/', requireProfessorManager, (req, res) => {
  try { res.status(201).json(createProfessor(req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.patch('/:professorId', requireProfessorManager, (req, res) => {
  try { res.json(updateProfessor(req.params.professorId, req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.put('/:professorId/directions', requireProfessorManager, (req, res) => {
  try { res.json(replaceProfessorDirections(req.params.professorId, req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

professorsRouter.put('/:professorId/user-binding', requireProfessorManager, (req, res) => {
  try { res.json(setProfessorUserBinding(req.params.professorId, req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
