import { createRouter, createWebHistory } from 'vue-router';
import { getAppBasePath } from '@/config/app-base';
import { getToken } from '@/services/api';
import {
  isOAuthPending,
  isPublicPath,
  markOAuthPending,
  hasOAuthCallbackParams,
} from '@/composables/auth/oauth-guard';

const router = createRouter({
  history: createWebHistory(getAppBasePath()),
  routes: [
    {
      path: '/ai',
      name: 'ai-chat',
      component: () => import('@/views/AiChatView.vue'),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { public: true },
    },
    {
      path: '/oauth/callback',
      name: 'oauth-callback',
      component: () => import('@/views/OAuthCallbackView.vue'),
      meta: { public: true },
    },
    {
      path: '/',
      redirect: (to) => {
        if (hasOAuthCallbackParams(to.fullPath.split('?')[1] ?? '')) {
          return {
            path: '/oauth/callback',
            query: { code: to.query.code, state: to.query.state },
          };
        }
        return '/spaces';
      },
    },
    {
      path: '/',
      component: () => import('@/layouts/WikiLayout.vue'),
      children: [
        {
          path: 'research',
          name: 'research-space',
          component: () => import('@/layouts/ResearchSpaceLayout.vue'),
          redirect: '/research/professors',
          children: [
            {
              path: 'professors',
              name: 'research-professors',
              component: () => import('@/views/research-space/ProfessorsView.vue'),
            },
            {
              path: 'directions',
              name: 'research-directions',
              component: () => import('@/views/research-space/DirectionsView.vue'),
            },
            {
              path: 'meetings',
              name: 'research-meetings',
              component: () => import('@/views/research-space/MeetingsView.vue'),
            },
            {
              path: 'projects',
              name: 'research-projects',
              component: () => import('@/views/research-space/ProjectsView.vue'),
            },
            {
              path: 'admin/permissions',
              name: 'research-admin-permissions',
              component: () => import('@/views/research-space/AdminPermissionsView.vue'),
            },
            { path: 'projects/catalog', name: 'research-competition-catalog', component: () => import('@/views/research-space/ProjectsView.vue'), props: { section: 'catalog' } },
            { path: 'projects/activities', name: 'research-activity-posts', component: () => import('@/views/research-space/ProjectsView.vue'), props: { section: 'activities' } },
            { path: 'projects/teams', name: 'research-team-plaza', component: () => import('@/views/research-space/ProjectsView.vue'), props: { section: 'teams' } },
            { path: 'projects/professor-projects', name: 'research-professor-projects', component: () => import('@/views/research-space/ProjectsView.vue'), props: { section: 'professor-projects' } },
            { path: 'recruitments/:id', name: 'research-recruitment-detail', component: () => import('@/views/research-space/ProjectsView.vue'), props: { resource: 'recruitment' } },
            { path: 'projects/:id', name: 'research-project-detail', component: () => import('@/views/research-space/ProjectsView.vue'), props: { resource: 'project' } },
            { path: 'competitions/:id', name: 'research-competition-detail', component: () => import('@/views/research-space/ProjectsView.vue'), props: { resource: 'competition' } },
            { path: 'activities/:id', name: 'research-activity-detail', component: () => import('@/views/research-space/ProjectsView.vue'), props: { resource: 'activity' } },
          ],
        },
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

router.beforeEach((to) => {
  if (to.path !== '/oauth/callback' && to.query.code && to.query.state) {
    markOAuthPending();
    return {
      path: '/oauth/callback',
      query: { code: to.query.code as string, state: to.query.state as string },
      replace: true,
    };
  }

  if (to.path === '/oauth/callback') {
    markOAuthPending();
  }

  if (isPublicPath(to.path) || to.meta.public) return true;
  if (to.name === 'not-found') return true;
  if (isOAuthPending()) return true;
  if (!getToken()) {
    return {
      name: 'login',
      query: { redirect: to.fullPath },
    };
  }
  return true;
});

export default router;
