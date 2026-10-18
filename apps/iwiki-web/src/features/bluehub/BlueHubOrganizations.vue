<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { heritageApi } from './api';
import { useHeritageSession } from './store';
import type { Application } from './types';
import './library-shared.css';

const session = useHeritageSession();

interface OrgSummary {
  id: string;
  name: string;
  description: string;
  memberCount: number | null;
  departmentCount: number | null;
  pendingCount: number | null;
  error: string;
}
const summaries = ref<OrgSummary[]>([]);
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  loading.value = true;
  error.value = '';
  try {
    if (!session.state.loaded) await session.loadSession();
    // 教师总览：并行取回五个组织的结构与待审批数量；单个失败不阻塞其余。
    summaries.value = await Promise.all(session.state.organizations.map(async org => {
      const base: OrgSummary = { id: org.id, name: org.name, description: org.description, memberCount: null, departmentCount: null, pendingCount: null, error: '' };
      try {
        const detail = await heritageApi.getOrganization(org.id);
        base.memberCount = detail.rosterCount ?? detail.members.length;
        base.departmentCount = detail.departments.length;
      } catch (cause) {
        base.error = cause instanceof Error ? cause.message : '暂时无法载入该组织。';
      }
      try {
        const applications: Application[] = await heritageApi.listApplications(org.id);
        base.pendingCount = applications.length;
      } catch {
        base.pendingCount = null;
      }
      return base;
    }));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '组织总览载入失败，请稍后重试。';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="orgs-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">All Organizations</p>
        <h1 class="bh-heading">所有组织</h1>
        <p class="bh-lead">五个学生组织平级并列：图灵科竞协会、院学生会、院体育队、行政班与 Blue Hub。点击进入组织图谱查看架构与成员。</p>
      </div>
    </header>

    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入组织总览…</h2></div>
    <p v-else-if="error" class="bh-error" role="alert">{{ error }}</p>
    <div v-else class="orgs-grid">
      <article v-for="summary in summaries" :key="summary.id" class="orgs-card">
        <div class="orgs-head">
          <h2>{{ summary.name }}</h2>
          <span v-if="summary.pendingCount" class="orgs-badge">{{ summary.pendingCount }} 条待审批</span>
        </div>
        <p class="orgs-desc">{{ summary.description || '（暂无组织介绍）' }}</p>
        <dl class="orgs-stats">
          <div><dt>成员</dt><dd>{{ summary.memberCount ?? '—' }}</dd></div>
          <div><dt>部门</dt><dd>{{ summary.departmentCount ?? '—' }}</dd></div>
        </dl>
        <p v-if="summary.error" class="bh-error" role="alert">{{ summary.error }}</p>
        <div class="orgs-links">
          <RouterLink class="bh-button is-primary" :to="{ name: 'bluehub-atlas', params: { orgId: summary.id } }">组织图谱 →</RouterLink>
          <RouterLink class="bh-button" :to="{ name: 'bluehub-library', query: { org: summary.id } }">书房资料</RouterLink>
          <RouterLink class="bh-button" :to="{ name: 'bluehub-library', query: { org: summary.id, pool: 'reflection' } }">复盘成果</RouterLink>
        </div>
      </article>
    </div>
    <p class="orgs-note">教师可以查看全部组织；结构维护与审批仍以各组织负责人身份在图谱页完成。</p>
  </div>
</template>

<style scoped>
.orgs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px}
.orgs-card{display:flex;flex-direction:column;gap:14px;background:#fff;border:1px solid var(--bh-line);border-radius:14px;padding:24px}
.orgs-head{display:flex;align-items:start;justify-content:space-between;gap:12px}
.orgs-head h2{font-size:20px}
.orgs-badge{flex-shrink:0;background:#fff0ed;color:#9e3a30;border:1px solid #f1c8bd;border-radius:12px;padding:3px 10px;font-size:11px}
.orgs-desc{font-size:12px;color:var(--bh-muted);line-height:1.9;min-height:44px}
.orgs-stats{display:flex;gap:26px;margin:0;padding:12px 0;border-block:1px solid #eef2f6}
.orgs-stats div{display:flex;gap:10px;font-size:12px}
.orgs-stats dt{color:var(--bh-muted)}
.orgs-stats dd{margin:0;font-weight:600}
.orgs-links{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}
.orgs-links .bh-button{min-height:38px;padding:8px 12px;font-size:12px}
.orgs-note{font-size:11px;color:#92a1af;margin-top:22px}
@media(max-width:600px){.orgs-grid{grid-template-columns:1fr}}
</style>
