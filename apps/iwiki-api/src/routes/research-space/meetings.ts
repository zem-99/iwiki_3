import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { requireResearchAdmin } from '../../middleware/research-space.js';
import { createMeetingSchedule, createResearchGroup, deactivateMeetingSchedule, deactivateResearchGroup, getMeetingSchedule, getResearchGroup, listMeetingSchedules, listResearchGroups, updateMeetingSchedule, updateResearchGroup } from '../../services/research-space/meetings.js';
import { parsePagination } from '../../services/research-space/pagination.js';
import { oneQuery, sendResearchError } from './http.js';

export const meetingsRouter=Router();
meetingsRouter.use(authMiddleware);
meetingsRouter.get('/groups',(req,res)=>{try{res.json(listResearchGroups({pagination:parsePagination(req.query),kind:oneQuery(req.query.kind,'kind'),status:oneQuery(req.query.status,'status'),q:oneQuery(req.query.q,'q')},req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.get('/groups/:groupId',(req,res)=>{try{res.json(getResearchGroup(req.params.groupId,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.post('/groups',requireResearchAdmin,(req,res)=>{try{res.status(201).json(createResearchGroup(req.body,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.patch('/groups/:groupId',requireResearchAdmin,(req,res)=>{try{res.json(updateResearchGroup(req.params.groupId,req.body,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.post('/groups/:groupId/disable',requireResearchAdmin,(req,res)=>{try{res.json(deactivateResearchGroup(req.params.groupId,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.get('/',(req,res)=>{try{res.json(listMeetingSchedules({pagination:parsePagination(req.query),professorId:oneQuery(req.query.professorId,'professorId'),groupId:oneQuery(req.query.groupId,'groupId'),status:oneQuery(req.query.status,'status')},req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.get('/:meetingId',(req,res)=>{try{res.json(getMeetingSchedule(req.params.meetingId,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.post('/',requireResearchAdmin,(req,res)=>{try{res.status(201).json(createMeetingSchedule(req.body,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.patch('/:meetingId',requireResearchAdmin,(req,res)=>{try{res.json(updateMeetingSchedule(req.params.meetingId,req.body,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
meetingsRouter.post('/:meetingId/disable',requireResearchAdmin,(req,res)=>{try{res.json(deactivateMeetingSchedule(req.params.meetingId,req.user!.id))}catch(e){sendResearchError(e,req,res)}});
