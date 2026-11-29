import { createRouter, createWebHistory } from 'vue-router';
import { getAppBasePath } from '@/config/app-base';
import { getToken } from '@/services/auth-token';
import { HOME_PATH } from '@/constants/home-sections';
import { redirectLegacyGrowth } from '@/utils/growth-home';
import { registerCourseDocumentViewLoader } from '@/utils/document-prefetch';
import { isPublicPath } from '@/composables/auth/oauth-guard';
import { useAuthStore } from '@/stores/auth';

/**
 * 把「课程文档页」这一懒加载分块的入口交给预热工具（见 utils/document-prefetch.ts）。
 * 只有路由层知道 PageView 的位置，因此由这里注册；组件层悬停课程卡时直接调用
 * `warmCourseDocumentView()`，不必自己 import 任何视图。
 */
registerCourseDocumentViewLoader(() => import('@/views/PageView.vue'));

const router = createRouter({
  history: createWebHistory(getAppBasePath()),
  routes: [
    {
      // 学生组织传承库：五个平级组织（图灵科竞协会/院学生会/院体育队/行政班/Blue Hub），
      // 全部走真实 iWiki 登录（不再 meta.public），权限由后端 /api/heritage 判定。
      path: '/bluehub',
      component: () => import('@/features/bluehub/BlueHubLayout.vue'),
      children: [
        // 落地路由：BlueHubLayout 在 bootstrap 完成后按角色 replace 到 landingPath()。
        { path: '', name: 'bluehub-home', component: () => import('@/features/bluehub/BlueHubLanding.vue') },
        { path: 'organizations', name: 'bluehub-organizations', component: () => import('@/features/bluehub/BlueHubOrganizations.vue') },
        { path: 'atlas/:orgId?', name: 'bluehub-atlas', component: () => import('@/features/bluehub/BlueHubAtlas.vue') },
        { path: 'library', name: 'bluehub-library', component: () => import('@/features/bluehub/BlueHubLibrary.vue') },
        { path: 'library/:recordId', name: 'bluehub-document', component: () => import('@/features/bluehub/BlueHubDocument.vue') },
        { path: 'activities/:activityId', name: 'bluehub-activity', component: () => import('@/features/bluehub/BlueHubActivity.vue') },
        { path: 'people/:userId', name: 'bluehub-person', component: () => import('@/features/bluehub/BlueHubPerson.vue') },
        { path: 'archives/:personId/activities/:entryId', name: 'bluehub-archive-activity', component: () => import('@/features/bluehub/BlueHubArchiveActivity.vue') },
        { path: 'archives/:personId', name: 'bluehub-archive-person', component: () => import('@/features/bluehub/BlueHubArchivePerson.vue') },
        { path: 'archives/documents/:docId', name: 'bluehub-archive-doc', component: () => import('@/features/bluehub/BlueHubArchiveDoc.vue') },
        { path: 'join', name: 'bluehub-join', component: () => import('@/features/bluehub/BlueHubJoin.vue') },
        { path: 'profile', name: 'bluehub-profile', component: () => import('@/features/bluehub/BlueHubProfile.vue') },
        { path: 'evaluations/reports', name: 'bluehub-evaluation-reports', component: () => import('@/features/bluehub/BlueHubEvaluationReport.vue') },
        { path: 'evaluations/reports/:reportId', name: 'bluehub-evaluation-report', component: () => import('@/features/bluehub/BlueHubEvaluationReport.vue') },
        { path: 'evaluations', name: 'bluehub-evaluations', component: () => import('@/features/bluehub/BlueHubEvaluations.vue') },
        { path: 'admin/roles', name: 'bluehub-admin-roles', component: () => import('@/features/bluehub/BlueHubAdminRoles.vue') },
        { path: ':pathMatch(.*)*', redirect: { name: 'bluehub-home' } },
      ],
    },
    {
      // 党务板块：党团组织/成员足迹/审批中心（权限由后端 /api/party 判定）。
      path: '/party',
      component: () => import('@/features/party/PartyLayout.vue'),
      children: [
        { path: '', name: 'party-home', component: () => import('@/features/party/PartyLanding.vue') },
        { path: 'organization', name: 'party-organization', component: () => import('@/features/party/PartyOrganization.vue') },
        { path: 'members/:userId', name: 'party-member', component: () => import('@/features/party/PartyMemberDetail.vue') },
        { path: 'meeting-photos', name: 'party-meeting-photos', component: () => import('@/features/party/PartyMeetingPhotos.vue') },
        { path: 'signature-photos', name: 'party-signature-photos', component: () => import('@/features/party/PartySignaturePhotos.vue') },
        { path: 'personal-recommendations', name: 'party-personal-recommendations', component: () => import('@/features/party/PartyPersonalRecommendations.vue') },
        { path: 'review', name: 'party-review', component: () => import('@/features/party/PartyReview.vue') },
        { path: 'summary', name: 'party-summary', component: () => import('@/features/party/PartySummary.vue') },
        { path: 'messages', name: 'party-messages', component: () => import('@/features/party/PartyMessages.vue') },
        { path: 'apply', name: 'party-apply', component: () => import('@/features/party/PartyApply.vue') },
        { path: ':pathMatch(.*)*', redirect: { name: 'party-home' } },
      ],
    },
    {
      // 竞赛与组队板块（PRD 20261103）：竞赛活动 / 组队广场 / 我的。
      // 组队数据走 /api/competition，竞赛与活动复用科研空间既有端点。
      path: '/competition',
      component: () => import('@/features/competition/CompetitionLayout.vue'),
      children: [
        { path: '', redirect: { name: 'competition-games' } },
        { path: 'games', name: 'competition-games', component: () => import('@/features/competition/CompetitionGames.vue') },
        { path: 'square', name: 'competition-square', component: () => import('@/features/competition/CompetitionSquare.vue') },
        { path: 'me', name: 'competition-me', component: () => import('@/features/competition/CompetitionMy.vue') },
        { path: 'post/:id', name: 'competition-post', component: () => import('@/features/competition/CompetitionPostDetail.vue') },
        { path: 'signups/:postId', name: 'competition-signups', component: () => import('@/features/competition/CompetitionSignups.vue') },
        { path: ':pathMatch(.*)*', redirect: { name: 'competition-square' } },
      ],
    },
    {
      path: '/ai',
      name: 'ai-chat',
      component: () => import('@/views/AiChatView.vue'),
    },
    {
      path: '/forms/fill/:token',
      name: 'form-fill',
      component: () => import('@/views/forms/FormFillView.vue'),
      meta: { public: true },
    },
    {
      path: '/forms/receipt/:responseId',
      name: 'form-receipt',
      component: () => import('@/views/forms/FormReceiptView.vue'),
      meta: { public: true },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { public: true },
    },
    {
      // 多组织用户登录后先选组织，选择完成才签发会话
      path: '/select-org',
      name: 'select-org',
      component: () => import('@/views/SelectOrgView.vue'),
      meta: { public: true },
    },
    {
      // 新用户没有组织：搜索组织、提交加入申请、等待管理员审批
      path: '/join-org',
      name: 'join-org',
      component: () => import('@/views/JoinOrganizationView.vue'),
      meta: { public: true },
    },
    {
      path: '/',
      redirect: () => HOME_PATH,
    },
    {
      path: '/academy',
      redirect: () => ({ path: HOME_PATH }),
    },
    {
      path: '/',
      component: () => import('@/layouts/WikiLayout.vue'),
      children: [
        { path: 'forms', name: 'forms', component: () => import('@/views/forms/FormsView.vue') },
        { path: 'forms/approvals', name: 'form-approvals', component: () => import('@/views/forms/FormApprovalsView.vue') },
        { path: 'forms/applications', name: 'form-applications', component: () => import('@/views/forms/FormApplicationsView.vue') },
        { path: 'forms/:id/edit', name: 'form-edit', component: () => import('@/views/forms/FormEditView.vue') },
        { path: 'forms/:id/data', name: 'form-data', component: () => import('@/views/forms/FormDataView.vue') },
        { path: 'qa', name: 'qa', component: () => import('@/views/QaView.vue') },
        { path: 'home', name: 'home', component: () => import('@/views/HomeView.vue') },
        { path: 'hackathon', name: 'hackathon', component: () => import('@/features/hackathon/HackathonGalleryView.vue') },
        { path: 'hackathon/manage', name: 'hackathon-manage', component: () => import('@/features/hackathon/HackathonManageView.vue') },
        { path: 'hackathon/:slug', name: 'hackathon-project', component: () => import('@/features/hackathon/HackathonProjectView.vue') },
        { path: 'counselor/:topic?', name: 'counselor', component: () => import('@/views/CounselorGuideView.vue') },
        { path: 'military', name: 'military', component: () => import('@/views/MilitaryView.vue') },
        { path: 'research', name: 'research', component: () => import('@/views/KnowledgeTopicView.vue'), props: { topic: 'research' } },
        { path: 'research/recruitments/:id', redirect: to => ({ path: '/research', hash: `#/projects?recruitment=${encodeURIComponent(String(to.params.id))}` }) },
        { path: 'research/projects/:id', redirect: to => ({ path: '/research', hash: `#/projects?project=${encodeURIComponent(String(to.params.id))}` }) },
        { path: 'student-affairs', name: 'student-affairs', component: () => import('@/views/StudentAffairsView.vue') },
        { path: 'student-work', name: 'student-work', redirect: { name: 'student-affairs' } },
        { path: 'growth', name: 'growth', component: () => import('@/views/GrowthView.vue') },
        { path: 'flows', name: 'flows', redirect: '/flows/activities' },
        { path: 'flows/activities/:id', name: 'flow-activity', component: () => import('@/views/flows/FlowDetailView.vue') },
        { path: 'flows/series/:id', name: 'flow-series', component: () => import('@/views/flows/FlowDetailView.vue') },
        { path: 'flows/:section(fixed|activities|history|favorites)', name: 'flow-section', component: () => import('@/views/flows/FlowsView.vue') },
        { path: 'growth/postgraduate', name: 'postgraduate', component: () => import('@/views/KnowledgeTopicView.vue'), props: { topic: 'postgraduate' } },
        { path: 'growth/career', name: 'career', component: () => import('@/views/KnowledgeTopicView.vue'), props: { topic: 'career' } },
        { path: 'spaces', name: 'spaces', component: () => import('@/views/SpacesView.vue') },
        { path: 'my-docs', name: 'my-documents', component: () => import('@/views/MyDocumentsView.vue') },
        { path: 'search', name: 'search', component: () => import('@/views/SearchView.vue') },
        {
          path: 'team/:teamId/templates',
          name: 'team-templates',
          component: () => import('@/views/TeamTemplatesView.vue'),
        },
        { path: 'teams', name: 'teams', component: () => import('@/views/TeamsView.vue') },
        {
          path: 'join/:code',
          name: 'team-join',
          component: () => import('@/views/TeamJoinView.vue'),
        },
        { path: 'me', name: 'profile', component: () => import('@/views/ProfileView.vue') },
        {
          // 组织管理员（owner/admin）与平台管理员配置本组织的首页/根页面/成员
          path: 'org/:orgId/settings',
          name: 'org-settings',
          component: () => import('@/views/OrganizationSettingsView.vue'),
        },
        {
          path: 'notifications',
          name: 'notifications',
          component: () => import('@/views/NotificationsView.vue'),
        },
        {
          path: 'admin',
          name: 'admin',
          component: () => import('@/views/AdminSettingsView.vue'),
        },
        {
          path: 'admin/glossary',
          name: 'admin-glossary',
          component: () => import('@/views/AdminGlossaryView.vue'),
        },
        {
          path: 'code-wiki/:id',
          name: 'code-wiki-progress',
          component: () => import('@/views/CodeWikiProgressView.vue'),
        },
        {
          path: 'space/:spaceId',
          name: 'space',
          component: () => import('@/views/SpaceView.vue'),
        },
        {
          path: 'space/:spaceId/experience',
          name: 'growth-experience',
          redirect: to => redirectLegacyGrowth(to)!,
        },
        {
          path: 'space/:spaceId/assignments',
          name: 'space-assignments',
          component: () => import('@/views/AssignmentsView.vue'),
        },
        {
          path: 'assignments',
          name: 'my-assignments',
          component: () => import('@/views/MyAssignmentsView.vue'),
        },
        {
          path: 'space/:spaceId/catalog',
          name: 'space-catalog',
          component: () => import('@/views/SpaceCatalogView.vue'),
        },
        {
          path: 'space/:spaceId/page/:pageId',
          name: 'page',
          component: () => import('@/views/PageView.vue'),
        },
        {
          path: 'space/:spaceId/page/:pageId/edit',
          name: 'page-edit',
          // 普通（normal）文档的独立编辑页：发布/暂存、手动保存
          component: () => import('@/views/PageEditView.vue'),
        },
        {
          path: 'space/:spaceId/page/:pageId/conflict',
          name: 'page-conflict',
          component: () => import('@/views/PageConflictView.vue'),
        },
        {
          path: ':pathMatch(.*)*',
          name: 'not-found',
          component: () => import('@/views/NotFoundView.vue'),
          meta: { public: true },
        },
      ],
    },
  ],
});

router.beforeEach(async (to) => {
  const growthRedirect = redirectLegacyGrowth(to);
  if (growthRedirect) return growthRedirect;

  if (isPublicPath(to.path) || to.meta.public) return true;
  if (to.name === 'not-found') return true;
  if (!getToken()) {
    // 首次进站（无本地会话）先完成静默 SSO 再决定路由：父域 Cookie 有效
    // 直接放行进站，不再先把用户摔到登录页等晚到跳转（时序竞态修复）。
    // probe 每次页面加载只跑一次（store 内有闩锁）；组织中间态与
    // useAppBootstrap 的处理保持一致。
    const outcome = await useAuthStore().probeSharedSso();
    if (outcome.status === 'ok') {
      if (outcome.login.requiresOrgSelection) return { name: 'select-org' };
      if (outcome.login.requiresOrganizationJoin) return { name: 'join-org' };
      return true;
    }
    return {
      name: 'login',
      query: { redirect: to.fullPath },
    };
  }
  return true;
});

export default router;
