<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { academicYearForDate, academicYearLabel, academicYearOptions } from './academic-year';
import { heritageApi } from './api';
import { useHeritageSession } from './store';
import type { Application, Department } from './types';
import './library-shared.css';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();
const yearDraft = ref(typeof route.query.academicYear === 'string' ? route.query.academicYear : '');
const academicYear = computed(() => /^\d{4}$/.test(String(route.query.academicYear ?? '')) ? Number(route.query.academicYear) : undefined);
const knownYears = computed(() => academicYearOptions([academicYear.value,...session.state.memberships.flatMap(item => [academicYearForDate(item.startedAt),academicYearForDate(item.endedAt || '')])]));
function setYear() {
  if (yearDraft.value && !/^\d{4}$/.test(yearDraft.value)) return;
  void router.replace({ query: { ...route.query, academicYear: yearDraft.value || undefined } });
}
const gradeByOrg = ref<Record<string, string>>({});
const classByOrg = ref<Record<string, string>>({});
const gradesFor = (id: string) => (summaries.value.find(item=>item.id===id)?.departments ?? session.departmentsOf(id)).filter(item => !item.parentId);
const classesFor = (id: string) => (summaries.value.find(item=>item.id===id)?.departments ?? session.departmentsOf(id)).filter(item => item.parentId === gradeByOrg.value[id]);
const orgQuery = (id: string) => ({ academicYear: academicYear.value === undefined ? undefined : String(academicYear.value), department: classByOrg.value[id] || gradeByOrg.value[id] || undefined });

interface OrgSummary {
  id: string;
  name: string;
  description: string;
  memberCount: number | null;
  departmentCount: number | null;
  departments:Department[];
  pendingCount: number | null;
  error: string;
}
const summaries = ref<OrgSummary[]>([]);
const loading = ref(true);
const error = ref('');

let revision = 0;
async function load() {
  const current = ++revision;
  loading.value = true;
  error.value = '';
  gradeByOrg.value={};classByOrg.value={};
  try {
    if (!session.state.loaded) await session.loadSession();
    // 教师总览：并行取回五个组织的结构与待审批数量；单个失败不阻塞其余。
    const items = await Promise.all(session.state.organizations.map(async org => {
      const base: OrgSummary = { id: org.id, name: org.name, description: org.description, memberCount: null, departmentCount: null, departments:[], pendingCount: null, error: '' };
      try {
        const detail = await heritageApi.getOrganization(org.id, academicYear.value);
        base.memberCount = detail.rosterCount ?? detail.members.length;
        base.departmentCount = detail.departments.length;
        base.departments=detail.departments;
      } catch (cause) {
        base.error = cause instanceof Error ? cause.message : '暂时无法载入该组织。';
      }
      try {
        const applications: Application[] = await heritageApi.listApplications(org.id);
        base.pendingCount = applications.filter(item => item.status === 'pending').length;
      } catch {
        base.pendingCount = null;
      }
      return base;
    }));
    if (current === revision) summaries.value = items;
  } catch (cause) {
    if (current === revision) error.value = cause instanceof Error ? cause.message : '组织总览载入失败，请稍后重试。';
  } finally {
    if (current === revision) loading.value = false;
  }
}
watch(academicYear, () => { yearDraft.value = academicYear.value === undefined ? '' : String(academicYear.value); void load(); }, { immediate: true });
onBeforeUnmount(() => { ++revision; });
</script>

<template>
  <div class="orgs-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">All Organizations</p>
        <h1 class="bh-heading">所有组织</h1>
        <p class="bh-lead">浏览组织架构与成员足迹，接着查看历年任职、活动与传承资料。</p>
      </div>
      <div class="orgs-year"><RouterLink v-if="session.state.isTeacher || session.state.isPlatformAdmin" class="bh-button is-primary" :to="{name:'bluehub-profile',query:{view:'review'}}">审批负责人申请</RouterLink><label>查看学年<select aria-label="学年起始年份" class="bh-input" v-model="yearDraft" @change="setYear"><option value="">当前有效任职</option><option v-for="year in knownYears" :key="year" :value="String(year)">{{ academicYearLabel(year) }}</option></select></label><button v-if="academicYear !== undefined" class="bh-button is-soft" @click="yearDraft = ''; setYear()">回到当前</button></div>
    </header>

    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入组织总览…</h2></div>
    <p v-else-if="error" class="bh-error" role="alert">{{ error }}</p>
    <div v-else class="orgs-grid">
      <article v-for="(summary, index) in summaries" :key="summary.id" class="orgs-card" :style="{ '--org-accent': ['#3e699a','#427763','#986346','#776294','#3d7781'][index % 5] }">
        <div class="orgs-card-index"><span>{{ String(index + 1).padStart(2, '0') }}</span><span>{{ academicYear === undefined ? '组织传承' : academicYearLabel(academicYear) }}</span></div>
        <div class="orgs-head">
          <h2>{{ summary.name }}</h2>
          <span v-if="summary.pendingCount" class="orgs-badge">{{ summary.pendingCount }} 条待审批</span>
        </div>
        <p class="orgs-desc">{{ summary.description || '（暂无组织介绍）' }}</p>
        <dl class="orgs-stats">
          <div><dt>{{ academicYear === undefined ? '成员' : '学年成员' }}</dt><dd>{{ summary.memberCount ?? '—' }}</dd></div>
          <div><dt>部门</dt><dd>{{ summary.departmentCount ?? '—' }}</dd></div>
        </dl>
        <p v-if="summary.error" class="bh-error" role="alert">{{ summary.error }}</p>
        <div v-if="summary.name === '行政班'" class="orgs-class-select">
          <label>年级<select class="bh-input" aria-label="组织年级" :value="gradeByOrg[summary.id] || ''" @change="gradeByOrg[summary.id] = ($event.target as HTMLSelectElement).value; classByOrg[summary.id] = ''"><option value="">全部年级</option><option v-for="grade in gradesFor(summary.id)" :key="grade.id" :value="grade.id">{{ grade.name }}</option></select></label>
          <label>班级<select class="bh-input" aria-label="组织班级" :value="classByOrg[summary.id] || ''" @change="classByOrg[summary.id] = ($event.target as HTMLSelectElement).value" :disabled="!gradeByOrg[summary.id]"><option value="">全部班级</option><option v-for="item in classesFor(summary.id)" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
        </div>
        <div class="orgs-links">
          <RouterLink class="bh-button is-primary" :to="{ name: 'bluehub-atlas', params: { orgId: summary.id }, query: orgQuery(summary.id) }">组织图谱 →</RouterLink>
          <RouterLink class="bh-button" :to="{ name: 'bluehub-library', query: { org: summary.id } }">书房资料</RouterLink>
          <RouterLink class="bh-button" :to="{ name: 'bluehub-library', query: { org: summary.id, pool: 'reflection' } }">复盘成果</RouterLink>
        </div>
      </article>
    </div>
    <p class="orgs-note">教师可以查看全部组织，并在「审批负责人申请」中处理组织、部门负责人的任职申请；组织结构由对应负责人维护。</p>
  </div>
</template>

<style scoped>
.orgs-year{display:flex;align-items:end;gap:12px;flex-wrap:wrap}.orgs-year label{display:grid;gap:7px;font-size:12px;color:var(--bh-muted)}.orgs-year select{min-width:190px}.orgs-year>span{font-size:12px;color:var(--bh-muted);padding-bottom:10px}.orgs-card-index{display:flex;justify-content:space-between;color:var(--org-accent);font-size:11px;letter-spacing:.08em}.orgs-card-index>span:first-child{font:28px Georgia,serif}.orgs-class-select{display:flex;gap:10px}.orgs-class-select label{display:grid;gap:5px;min-width:0;flex:1;font-size:11px;color:var(--bh-muted)}.orgs-class-select select{min-width:0;width:100%;font-size:12px}
.orgs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px}
.orgs-card{display:flex;flex-direction:column;gap:14px;background:linear-gradient(160deg,#fff 60%,#f5f8fb);border:1px solid var(--bh-line);border-top:3px solid var(--org-accent);border-radius:14px;padding:24px}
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
@media(max-width:600px){.orgs-grid{grid-template-columns:1fr}.orgs-head{flex-wrap:wrap}}
</style>
