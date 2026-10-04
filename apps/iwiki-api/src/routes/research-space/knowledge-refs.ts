import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireResearchAdmin } from '../../middleware/research-space.js';
import {
  createKnowledgeRef, disableKnowledgeRef, getKnowledgeRefAdmin, listKnowledgeRefs, resolveKnowledgeRefBatch,
  resolveKnowledgeRefTarget, updateKnowledgeRef,
} from '../../services/research-space/knowledge-refs.js';
import { parsePagination } from '../../services/research-space/pagination.js';
import { booleanQuery, oneQuery, sendResearchError } from './http.js';

export const knowledgeRefsRouter = Router();
knowledgeRefsRouter.use(authMiddleware);

knowledgeRefsRouter.get('/resolve', (req, res) => {
  try {
    res.json(resolveKnowledgeRefTarget(oneQuery(req.query.type, 'type'), oneQuery(req.query.key, 'key'), req.user!.id, undefined, oneQuery(req.query.label, 'label')));
  } catch (error) { sendResearchError(error, req, res); }
});

knowledgeRefsRouter.post('/resolve-batch', (req, res) => {
  try {
    const refs = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as { refs?: unknown }).refs : undefined;
    res.json({ items: resolveKnowledgeRefBatch(refs, req.user!.id) });
  } catch (error) { sendResearchError(error, req, res); }
});

knowledgeRefsRouter.get('/', requireResearchAdmin, (req, res) => {
  try {
    res.json(listKnowledgeRefs({ ...parsePagination(req.query), type: oneQuery(req.query.type, 'type'), q: oneQuery(req.query.q, 'q'), enabled: booleanQuery(req.query.enabled, 'enabled') }, req.user!.id));
  } catch (error) { sendResearchError(error, req, res); }
});

knowledgeRefsRouter.get('/:id', requireResearchAdmin, (req, res) => {
  try { res.json(getKnowledgeRefAdmin(req.params.id, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

knowledgeRefsRouter.post('/', requireResearchAdmin, (req, res) => {
  try { res.status(201).json(createKnowledgeRef(req.body && typeof req.body === 'object' ? req.body : {}, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

knowledgeRefsRouter.patch('/:id', requireResearchAdmin, (req, res) => {
  try { res.json(updateKnowledgeRef(req.params.id, req.body && typeof req.body === 'object' ? req.body : {}, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

/** Deletion is a reversible disable, preserving source/import identity. */
knowledgeRefsRouter.delete('/:id', requireResearchAdmin, (req, res) => {
  try { res.json(disableKnowledgeRef(req.params.id, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
