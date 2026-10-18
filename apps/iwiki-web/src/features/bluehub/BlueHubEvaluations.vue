<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { HeritageApiError, heritageApi, formatDate, nameColor } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import type { EvaluationView, OrganizationDetail, OrganizationMember, Rating, Role } from './types';

const session = useHeritageSession();

const rosters = ref<Record<string, OrganizationDetail>>({});
const evaluationsByOrg = ref<Record<string, EvaluationView[]>>({});
const loading = ref(true);
const error = ref('');
const orgFilter = ref('');
const notice = ref('');

const RATINGS: Rating[] = ['优秀', '称职', '不称职'];
const ROLE_ORDER: Record<Role, number> = { organization_leader: 0, department_leader: 1, member: 2 };

/** 花名册与评价分开取：花名册拿不到的组织自动跳过，评价仍然完整展示。 */
async function load() {
  loading.value = true;
  error.value = '';
  try {
    if (!session.state.loaded) await session.loadSession();
    const orgIds = session.state.organizations.map(org => org.id);
    const [rosterEntries, evaluationEntries] = await Promise.all([
      Promise.all(orgIds.map(async orgId => [orgId, await heritageApi.getOrganization(orgId).catch(() => undefined)] as const)),
      Promise.all(orgIds.map(async orgId => [orgId, await heritageApi.listEvaluations({ organizationId: orgId }).catch(() => [] as EvaluationView[])] as const)),
    ]);
    rosters.value = Object.fromEntries(rosterEntries.filter((entry): entry is readonly [string, OrganizationDetail] => Boolean(entry[1])));
    evaluationsByOrg.value = Object.fromEntries(evaluationEntries);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '评测记录载入失败，请稍后重试。';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const allEvaluations = computed(() => Object.values(evaluationsByOrg.value).flat());
const evalsByMembership = computed(() => {
  const map = new Map<string, EvaluationView[]>();
  for (const item of allEvaluations.value) {
    const list = map.get(item.membershipId);
    if (list) list.push(item);
    else map.set(item.membershipId, [item]);
  }
  return map;
});

const sortMembers = (list: OrganizationMember[]) =>
  [...list].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name, 'zh-CN'));

/** 按部门依次展示全体学生：组织级在最前，其余保持服务端部门顺序；没有花名册的组织不出现。 */
const groups = computed(() => session.state.organizations
  .filter(org => !orgFilter.value || org.id === orgFilter.value)
  .map(org => {
    const detail = rosters.value[org.id];
    if (!detail) return null;
    const names = new Map(detail.departments.map(dept => [dept.id, dept.name]));
    const byDept = new Map<string, OrganizationMember[]>();
    for (const member of detail.members) {
      const key = member.departmentId ?? '';
      const list = byDept.get(key);
      if (list) list.push(member);
      else byDept.set(key, [member]);
    }
    const sections = [...byDept.entries()]
      .map(([departmentId, list]) => ({
        departmentId,
        name: departmentId ? names.get(departmentId) ?? '原部门已删除' : '组织级',
        list: sortMembers(list),
      }))
      .sort((a, b) => (a.departmentId ? 1 : 0) - (b.departmentId ? 1 : 0));
    return { organizationId: org.id, name: org.name, sections, total: detail.members.length };
  })
  .filter((group): group is NonNullable<typeof group> => Boolean(group)));

const evaluatedCount = (group: { sections: Array<{ list: OrganizationMember[] }> }) =>
  group.sections.reduce((sum, section) =>
    sum + section.list.filter(member => evalsByMembership.value.get(member.id)?.length).length, 0);

/** 花名册缺失期间产生的评价（如接口暂时不可用）按组织兜底列出，保证每条评价都可见。 */
const leftover = computed(() => {
  const covered = new Set(groups.value.flatMap(group => group.sections.flatMap(section => section.list.map(member => member.id))));
  const map = new Map<string, EvaluationView[]>();
  for (const item of allEvaluations.value) {
    if (covered.has(item.membershipId)) continue;
    const list = map.get(item.organizationId);
    if (list) list.push(item);
    else map.set(item.organizationId, [item]);
  }
  return [...map.entries()].map(([organizationId, list]) => ({
    organizationId,
    name: session.organizationName(organizationId),
    list: [...list].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd)),
  }));
});

const departmentLabel = (evaluation: EvaluationView) =>
  evaluation.departmentId ? session.departmentName(evaluation.departmentId) || '' : '组织级';

// ---- 就地评价：同一时刻只展开一名学生，期间默认任职起点到今天 ----
const form = reactive({
  membershipId: '',
  organizationId: '',
  periodStart: '',
  periodEnd: '',
  rating: '称职' as Rating,
  comment: '',
  busy: false,
  error: '',
});
const today = () => new Date().toISOString().slice(0, 10);

function openForm(member: OrganizationMember, organizationId: string) {
  if (form.membershipId === member.id) {
    form.membershipId = '';
    return;
  }
  const existing = [...evalsByMembership.value.get(member.id) ?? []]
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  form.membershipId = member.id;
  form.organizationId = organizationId;
  form.periodStart = existing?.periodStart || member.startedAt.slice(0, 10);
  form.periodEnd = existing?.periodEnd || today();
  form.rating = existing?.rating ?? '称职';
  form.comment = existing?.comment ?? '';
  form.error = '';
}
const formExisting = computed(() => allEvaluations.value.find(item =>
  item.membershipId === form.membershipId
  && item.periodStart === form.periodStart
  && item.periodEnd === form.periodEnd));

async function refreshOrgEvaluations(organizationId: string) {
  evaluationsByOrg.value = {
    ...evaluationsByOrg.value,
    [organizationId]: await heritageApi.listEvaluations({ organizationId }),
  };
}

async function submitForm() {
  if (form.busy) return;
  form.error = '';
  if (!form.periodStart || !form.periodEnd) {
    form.error = '请填写完整的考核期间。';
    return;
  }
  if (form.periodEnd < form.periodStart) {
    form.error = '考核结束时间不能早于开始时间。';
    return;
  }
  form.busy = true;
  const wasUpdate = Boolean(formExisting.value);
  try {
    await heritageApi.createEvaluation({
      membershipId: form.membershipId,
      periodStart: form.periodStart,
      periodEnd: form.periodEnd,
      rating: form.rating,
      comment: form.comment.trim(),
      expectedVersion: formExisting.value?.version,
    });
    notice.value = wasUpdate ? '评价已更新。' : '评价已保存。';
    form.membershipId = '';
    await refreshOrgEvaluations(form.organizationId);
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      form.error = '该期间的评价已存在且刚被修改，已刷新，请重新确认。';
      await refreshOrgEvaluations(form.organizationId);
    } else {
      form.error = cause instanceof Error ? cause.message : '评价保存失败，请重试。';
    }
  } finally {
    form.busy = false;
  }
}
</script>

<template>
  <div class="evals-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">Teacher Evaluations</p>
        <h1 class="bh-heading">评测记录</h1>
        <p class="bh-lead">全体学生按部门依次展示，包括还没有评价的：可在本页直接评价，或点「时间轴」进入个人足迹页评价。每条评价都精确绑定一条任职与考核期间。</p>
      </div>
      <!-- 导出实现后续补充：先占位，不做任何请求。 -->
      <div class="evals-tools">
        <label class="evals-filter">
          <span class="bh-sr-only">按组织筛选</span>
          <select v-model="orgFilter" class="bh-input" @change="load">
            <option value="">全部组织</option>
            <option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
          </select>
        </label>
        <button class="bh-button" type="button" title="导出功能即将上线">一键导出表格</button>
      </div>
    </header>

    <p v-if="notice" class="bh-toast" role="status">{{ notice }}</p>
    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入评测记录…</h2></div>
    <p v-else-if="error" class="bh-error" role="alert">{{ error }} <button class="bh-button is-soft" @click="load">重试</button></p>
    <template v-else>
      <section v-for="group in groups" :key="group.organizationId" class="evals-group">
        <h2>{{ group.name }}<span>{{ group.total }} 名学生<template v-if="session.state.isTeacher"> · 已评价 {{ evaluatedCount(group) }}</template></span></h2>
        <div v-for="section in group.sections" :key="section.departmentId || '__org__'" class="evals-dept">
          <h3>{{ section.name }}<span>{{ section.list.length }} 人</span></h3>
          <article v-for="member in section.list" :key="member.id" class="evals-row" :class="{ open: form.membershipId === member.id }">
            <div class="evals-row-main">
              <span class="evals-avatar" :style="{ background: nameColor(member.name) }" aria-hidden="true">{{ member.name.slice(-2) }}</span>
              <div class="evals-who">
                <strong>{{ member.name }}</strong>
                <small>{{ ROLE_LABEL[member.role] }}</small>
              </div>
              <div class="evals-state">
                <strong v-for="item in evalsByMembership.get(member.id) ?? []" :key="item.id" class="evals-rating" :data-rating="item.rating" :title="`${item.periodStart} ~ ${item.periodEnd}`">{{ item.rating }}</strong>
                <span v-if="session.state.isTeacher && !evalsByMembership.get(member.id)?.length" class="evals-pending">未评价</span>
              </div>
              <div class="evals-actions">
                <button v-if="session.state.isTeacher" class="bh-button is-soft" @click="openForm(member, group.organizationId)">
                  {{ form.membershipId === member.id ? '收起' : (evalsByMembership.get(member.id)?.length ? '继续评价' : '评价') }}
                </button>
                <RouterLink v-if="member.canViewTimeline" class="evals-timeline" :to="{ name: 'bluehub-person', params: { userId: member.userId }, query: { org: group.organizationId } }">时间轴 ↗</RouterLink>
              </div>
            </div>
            <form v-if="session.state.isTeacher && form.membershipId === member.id" class="evals-form" @submit.prevent="submitForm">
              <div class="evals-period">
                <label>期间开始<input v-model="form.periodStart" type="date" class="bh-input" required></label>
                <label>期间结束<input v-model="form.periodEnd" type="date" class="bh-input" required></label>
                <fieldset class="rating-group">
                  <legend>评级</legend>
                  <label v-for="rating in RATINGS" :key="rating" class="rating-option">
                    <input v-model="form.rating" type="radio" :name="`rating-${member.id}`" :value="rating">{{ rating }}
                  </label>
                </fieldset>
              </div>
              <p v-if="formExisting" class="evals-existing">该期间已有评价：{{ formExisting.rating }}。再次保存将更新它。</p>
              <label class="evals-comment">评语<textarea v-model="form.comment" class="bh-input" rows="3" maxlength="5000" required placeholder="结合具体贡献、协作表现与改进方向。"></textarea></label>
              <p v-if="form.error" class="bh-error" role="alert">{{ form.error }}</p>
              <button class="bh-button is-primary" :disabled="form.busy">{{ form.busy ? '正在保存…' : (formExisting ? '更新本期间评价' : '保存评价') }}</button>
            </form>
          </article>
        </div>
      </section>

      <!-- 无花名册时的兜底列表：只读展示已有评价 -->
      <section v-for="group in leftover" :key="group.organizationId" class="evals-group">
        <h2>{{ group.name }}<span>{{ group.list.length }} 条</span></h2>
        <article v-for="item in group.list" :key="item.id" class="evals-entry">
          <strong class="evals-rating" :data-rating="item.rating">{{ item.rating }}</strong>
          <div class="evals-body">
            <header>
              <RouterLink :to="{ name: 'bluehub-person', params: { userId: item.userId }, query: { org: item.organizationId } }">{{ item.memberName }} ↗</RouterLink>
              <span>{{ ROLE_LABEL[item.role] }}{{ departmentLabel(item) ? ` · ${departmentLabel(item)}` : '' }}</span>
              <time>{{ item.periodStart }} ~ {{ item.periodEnd }}</time>
            </header>
            <p>{{ item.comment }}</p>
            <small>更新于 {{ formatDate(item.updatedAt) }}</small>
          </div>
        </article>
      </section>

      <div v-if="!groups.length && !leftover.length" class="bh-empty">
        <h2>还没有可展示的学生</h2>
        <p>评测按组织花名册展示；你当前可见的组织里还没有在读成员，也暂无评价记录。</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.evals-tools{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.evals-filter select{min-width:180px}
.evals-group{margin-bottom:34px}
.evals-group h2{font-size:20px;margin-bottom:14px}
.evals-group h2 span{font-size:11px;color:var(--bh-muted);font-weight:400;margin-left:12px}
.evals-dept{border:1px solid var(--bh-line);border-radius:12px;background:#fff;margin-bottom:14px;overflow:hidden}
.evals-dept h3{display:flex;align-items:baseline;gap:10px;font-size:14px;margin:0;padding:11px 16px;background:var(--bh-bg);border-bottom:1px solid var(--bh-line)}
.evals-dept h3 span{font-size:10px;color:var(--bh-muted);font-weight:400}
.evals-row{border-bottom:1px solid var(--bh-line)}
.evals-row:last-child{border-bottom:0}
.evals-row-main{display:flex;align-items:center;gap:12px;padding:10px 16px}
.evals-avatar{width:26px;height:26px;border-radius:7px;display:grid;place-items:center;color:#fff;font-size:10px;flex-shrink:0}
.evals-who{display:grid;gap:1px;min-width:0;flex:1}
.evals-who strong{font-size:13px;font-weight:600}
.evals-who small{font-size:10px;color:var(--bh-muted)}
.evals-state{display:flex;align-items:center;gap:6px;flex-shrink:0}
.evals-rating{flex-shrink:0;min-width:52px;height:26px;display:grid;place-items:center;border-radius:7px;font-size:12px;background:#eef4fb;color:var(--bh-blue);padding:0 8px}
.evals-rating[data-rating='优秀']{background:#e8f4ee;color:#1c6951}
.evals-rating[data-rating='不称职']{background:#fff0ed;color:#9e3a30}
.evals-pending{font-size:10px;color:#92a1af;border:1px dashed #c9d5e3;border-radius:7px;padding:3px 8px}
.evals-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}
.evals-actions .bh-button{min-height:32px;padding:5px 12px;font-size:12px}
.evals-timeline{font-size:12px;color:var(--bh-blue);text-decoration:none;white-space:nowrap}
.evals-timeline:hover{text-decoration:underline}
.evals-row.open{background:#f8fbff}
.evals-form{display:grid;gap:10px;padding:4px 16px 16px;border-top:1px dashed var(--bh-line)}
.evals-period{display:flex;gap:14px;flex-wrap:wrap;align-items:end}
.evals-period>label{display:grid;gap:5px;font-size:11px;color:var(--bh-muted)}
.evals-period .bh-input{min-height:36px}
.rating-group{border:1px solid var(--bh-line);border-radius:9px;padding:8px 12px;margin:0;display:flex;gap:12px;flex-wrap:wrap}
.rating-group legend{font-size:11px;color:var(--bh-muted);padding:0 6px}
.rating-option{display:inline-flex;align-items:center;gap:6px;font-size:12px}
.evals-existing{font-size:11px;line-height:1.8;color:var(--bh-teal);margin:0}
.evals-comment{display:grid;gap:5px;font-size:11px;color:var(--bh-muted)}
.evals-form>.bh-button{justify-self:start;min-height:36px}
.evals-entry{display:flex;gap:18px;padding:18px 0;border-top:1px solid var(--bh-line)}
.evals-entry .evals-rating{width:68px;height:34px}
.evals-body{min-width:0;flex:1}
.evals-body header{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;font-size:13px;margin-bottom:8px}
.evals-body header a{font-weight:600;color:var(--bh-ink)}
.evals-body header span{font-size:11px;color:var(--bh-muted)}
.evals-body time{font-size:11px;color:#92a1af;margin-left:auto}
.evals-body p{font-size:12px;line-height:1.9;color:#506274;margin:0 0 8px;white-space:pre-wrap}
.evals-body small{font-size:10px;color:#92a1af}
@media(max-width:640px){
  .evals-row-main{flex-wrap:wrap}
  .evals-state{width:100%;order:3}
  .evals-actions{margin-left:auto}
  .evals-body time{margin-left:0}
  .evals-period{align-items:stretch}
}
</style>
