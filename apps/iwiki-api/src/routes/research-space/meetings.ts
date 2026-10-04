import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireResearchAdmin } from '../../middleware/research-space.js';
import {
  createMeetingSchedule,
  createResearchGroup,
  deactivateMeetingSchedule,
  deactivateResearchGroup,
  getMeetingSchedule,
  getResearchGroup,
  listMeetingSchedules,
  listResearchGroups,
  updateMeetingSchedule,
  updateResearchGroup,
} from '../../services/research-space/meetings.js';
import { parsePagination } from '../../services/research-space/pagination.js';
import { oneQuery, sendResearchError } from './http.js';

/** Mount at /api/research-space/groups to expose the frozen /groups paths. */
export const groupsRouter = Router();
groupsRouter.use(authMiddleware);
groupsRouter.get('/', (req, res) => {
  try {
    res.json(listResearchGroups({
      pagination: parsePagination(req.query),
      kind: oneQuery(req.query.kind, 'kind'),
      status: oneQuery(req.query.status, 'status'),
      q: oneQuery(req.query.q, 'q'),
    }, req.user!.id));
  } catch (error) { sendResearchError(error, req, res); }
});
groupsRouter.get('/:groupId', (req, res) => {
  try { res.json(getResearchGroup(req.params.groupId, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
groupsRouter.post('/', requireResearchAdmin, (req, res) => {
  try { res.status(201).json(createResearchGroup(req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
groupsRouter.patch('/:groupId', requireResearchAdmin, (req, res) => {
  try { res.json(updateResearchGroup(req.params.groupId, req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
groupsRouter.post('/:groupId/disable', requireResearchAdmin, (req, res) => {
  try { res.json(deactivateResearchGroup(req.params.groupId, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

/** Mount at /api/research-space/meetings. This route always uses public visibility rules. */
export const meetingsRouter = Router();
meetingsRouter.use(authMiddleware);
meetingsRouter.get('/', (req, res) => {
  try {
    res.json(listMeetingSchedules({
      pagination: parsePagination(req.query),
      professorId: oneQuery(req.query.professorId, 'professorId'),
      groupId: oneQuery(req.query.groupId, 'groupId'),
      weekday: oneQuery(req.query.weekday, 'weekday'),
      status: oneQuery(req.query.status, 'status'),
    }, req.user!.id));
  } catch (error) { sendResearchError(error, req, res); }
});
meetingsRouter.get('/:meetingId', (req, res) => {
  try { res.json(getMeetingSchedule(req.params.meetingId, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
meetingsRouter.post('/', requireResearchAdmin, (req, res) => {
  try { res.status(201).json(createMeetingSchedule(req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
meetingsRouter.patch('/:meetingId', requireResearchAdmin, (req, res) => {
  try { res.json(updateMeetingSchedule(req.params.meetingId, req.body, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});
meetingsRouter.post('/:meetingId/disable', requireResearchAdmin, (req, res) => {
  try { res.json(deactivateMeetingSchedule(req.params.meetingId, req.user!.id)); }
  catch (error) { sendResearchError(error, req, res); }
});

/** Mount at /api/research-space/admin/meetings for full administrator inspection. */
export const adminMeetingsRouter = Router();
adminMeetingsRouter.use(authMiddleware, requireResearchAdmin);
adminMeetingsRouter.get('/', (req, res) => {
  try {
    res.json(listMeetingSchedules({
      pagination: parsePagination(req.query),
      professorId: oneQuery(req.query.professorId, 'professorId'),
      groupId: oneQuery(req.query.groupId, 'groupId'),
      weekday: oneQuery(req.query.weekday, 'weekday'),
      status: oneQuery(req.query.status, 'status'),
    }, req.user!.id, undefined, 'admin'));
  } catch (error) { sendResearchError(error, req, res); }
});
