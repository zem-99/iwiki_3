<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { HeritageApiError, heritageApi, formatDate, nameColor } from './api';
import { archiveLabel } from './archive-display';
import EvaluationExport from './EvaluationExport.vue';
import { useHeritageSession } from './store';
import { departmentPath, departmentLeaderLabel } from './department-path';
import { ROLE_LABEL } from './types';
import type { ArchiveRatingSummary, ArchivedPerson, EvaluationView, OrganizationDetail, OrganizationMember, Rating, Role } from './types';

const session = useHeritageSession();

interface OrgState {
  detail: OrganizationDetail;
  people: ArchivedPerson[];
  ratings: Record<string, ArchiveRatingSummary>;
  evals: EvaluationView[];
}
interface EvalsRow {
  key: string;
  kind: 'live' | 'archive';
  name: string;
  sub: string;
  leader: boolean;
  member?: OrganizationMember;
  person?: ArchivedPerson;
}
interface EvalsGroup {
  organizationId: string;
  name: string;
  sections: Array<{ departmentId: string; name: string; rows: EvalsRow[] }>;
  total: number;
  evaluated: number;
}

const orgStates = ref<Record<string, OrgState>>({});
const loading = ref(true);
const error = ref('');
const orgFilter = ref('');
const notice = ref('');

const RATINGS: Rating[] = ['优秀', '称职', '不称职'];
const ROLE_ORDER: Record<Role, number> = { organization_leader: 0, department_leader: 1, member: 2 };

let loadRevision = 0;
onBeforeUnmount(() => { ++loadRevision; });

/** 花名册、档案名录、评级与评价分开取：任一接口失败只影响对应板块，不整页报错。 */
async function load() {
  const revision = ++loadRevision;
  loading.value = true;
  error.value = '';
  try {
    if (!session.state.loaded) await session.loadSession();
    const orgIds = session.state.organizations.map(org => org.id);
    const entries = await Promise.all(orgIds.map(async orgId => {
      const [detail, people, ratingsState, evals] = await Promise.all([
        heritageApi.getOrganization(orgId).catch(() => undefined),
        heritageApi.archivedPeopleAll(orgId).catch(() => [] as ArchivedPerson[]),
        heritageApi.archiveRatings(orgId).catch(() => undefined),
        heritageApi.listEvaluations({ organizationId: orgId }).catch(() => [] as EvaluationView[]),
      ]);
      return [orgId, detail ? {
        detail,
        people,
        ratings: Object.fromEntries((ratingsState?.ratings ?? []).map(item => [item.personId, item])),
        evals,
      } : undefined] as const;
    }));
    if (revision !== loadRevision) return;
    orgStates.value = Object.fromEntries(entries.filter((entry): entry is readonly [string, OrgState] => Boolean(entry[1])));
  } catch (cause) {
    if (revision === loadRevision) error.value = cause instanceof Error ? cause.message : '评测记录载入失败，请稍后重试。';
  } finally {
    if (revision === loadRevision) loading.value = false;
  }
}
onMounted(load);

const allEvaluations = computed(() => Object.values(orgStates.value).flatMap(state => state.evals));
const evalsByMembership = computed(() => {
  const map = new Map<string, EvaluationView[]>();
  for (const item of allEvaluations.value) {
    const list = map.get(item.membershipId);
    if (list) list.push(item);
    else map.set(item.membershipId, [item]);
  }
  return map;
});

const ratingsOf = (organizationId: string, personId: string) => orgStates.value[organizationId]?.ratings[personId];
const archiveSub = (person: ArchivedPerson) =>
  [archiveLabel(person.roleTitle || person.contextLabel), archiveLabel(person.termLabel || '')].filter(Boolean).join(' · ');

/** 按部门依次展示全体学生：在册任职与历届档案合并去重（同部门同账号只留一条）。 */
const groups = computed<EvalsGroup[]>(() => session.state.organizations
  .filter(org => !orgFilter.value || org.id === orgFilter.value)
  .flatMap(org => {
    const state = orgStates.value[org.id];
    if (!state) return [];
    const names = new Map(state.detail.departments.map(dept => [dept.id, dept.name]));
    const order = new Map(state.detail.departments.map((dept, index) => [dept.id, index]));
    const sections = new Map<string, EvalsRow[]>();
    const push = (departmentId: string, row: EvalsRow) => {
      const list = sections.get(departmentId);
      if (list) list.push(row);
      else sections.set(departmentId, [row]);
    };
    for (const member of [...state.detail.members].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name, 'zh-CN'))) {
      push(member.departmentId ?? '', {
        key: `m-${member.id}`, kind: 'live', name: member.name,
        sub: [member.positionTitle || (member.role === 'department_leader' ? departmentLeaderLabel(state.detail.departments, member.departmentId) : ROLE_LABEL[member.role]), departmentPath(state.detail.departments, member.departmentId)].filter(Boolean).join(' · '), leader: member.role !== 'member', member,
      });
    }
    const liveKeys = new Set(state.detail.members.map(member => `${member.personKey || member.userId}|${member.departmentId ?? ''}`));
    for (const person of state.people) {
      if ((person.personKey || person.linkedUserId) && liveKeys.has(`${person.personKey || person.linkedUserId}|${person.departmentId ?? ''}`)) continue;
      push(person.departmentId ?? '', {
        key: `p-${person.id}`, kind: 'archive', name: person.name,
        sub: archiveSub(person), leader: /^(?:会长|社长|主席|总负责人|队长|部长|主任|副会长|副主席)$/.test((person.roleTitle || '').trim()), person,
      });
    }
    const built = [...sections.entries()]
      .map(([departmentId, rows]) => ({
        departmentId,
        name: departmentId ? names.get(departmentId) ?? '原部门已删除' : '组织级',
        rows: [...rows].sort((a, b) => Number(b.leader) - Number(a.leader) || a.name.localeCompare(b.name, 'zh-CN')),
      }))
      .sort((a, b) => (a.departmentId ? order.get(a.departmentId) ?? 999 : -1) - (b.departmentId ? order.get(b.departmentId) ?? 999 : -1));
    const total = built.reduce((sum, section) => sum + section.rows.length, 0);
    if (!total) return [];
    const evaluated = built.reduce((sum, section) => sum + section.rows.filter(row =>
      row.kind === 'live'
        ? evalsByMembership.value.get(row.member!.id)?.length
        : ratingsOf(org.id, row.person!.id)?.evaluations.length).length, 0);
    return [{ organizationId: org.id, name: org.name, sections: built, total, evaluated }];
  }));

/** 花名册缺失期间产生的评价（接口暂时不可用等）按组织兜底列出，保证每条评价都可见。 */
const leftover = computed(() => {
  const covered = new Set(groups.value.flatMap(group => group.sections.flatMap(section =>
    section.rows.map(row => row.kind === 'live' ? row.member!.id : ''))));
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

// ---- 在册学生就地评价：同一时刻只展开一名学生，期间默认任职起点到今天 ----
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
  const revision = loadRevision;
  const state = orgStates.value[organizationId];
  const evals = await heritageApi.listEvaluations({ organizationId });
  if (state && revision === loadRevision) orgStates.value = { ...orgStates.value, [organizationId]: { ...state, evals } };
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
  const revision = loadRevision;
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
    if (revision !== loadRevision) return;
    notice.value = wasUpdate ? '评价已更新。' : '评价已保存。';
    form.membershipId = '';
    await refreshOrgEvaluations(form.organizationId);
  } catch (cause) {
    if (revision !== loadRevision) return;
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

const latestEvaluation = (membershipId: string) => [...evalsByMembership.value.get(membershipId) ?? []].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.updatedAt.localeCompare(a.updatedAt))[0];
async function rateLive(member: OrganizationMember, rating: Rating) {
  if (ratingBusy.value || !RATINGS.includes(rating)) return;
  ratingBusy.value = member.id; ratingError.value = '';
  const existing = latestEvaluation(member.id);
  const revision = loadRevision;
  try {
    await heritageApi.createEvaluation({ membershipId: member.id,
      periodStart: existing?.periodStart || member.startedAt.slice(0, 10),
      periodEnd: existing?.periodEnd || member.endedAt?.slice(0, 10) || today(),
      rating, comment: existing?.comment ?? '', expectedVersion: existing?.version });
    if (revision !== loadRevision) return;
    await refreshOrgEvaluations(member.organizationId);
    notice.value = `已为 ${member.name} 记录评级：${rating}。`;
  } catch (cause) {
    if (revision !== loadRevision) return;
    ratingError.value = cause instanceof Error ? cause.message : '评级保存失败，请重试。';
    if (cause instanceof HeritageApiError && cause.status === 409) await refreshOrgEvaluations(member.organizationId).catch(() => {});
  } finally { ratingBusy.value = ''; }
}

// ---- 历届档案一键评级：与档案时间轴右上角同一接口，重复评级即覆盖 ----
const ratingBusy = ref('');
const ratingError = ref('');
watch(() => [session.state.user.id, session.state.isTeacher, session.state.memberships], () => {
  orgStates.value = {}; form.membershipId = ''; form.error = ''; notice.value = ''; ratingError.value = '';
  void load();
});
async function rateArchive(person: ArchivedPerson, rating: Rating) {
  if (ratingBusy.value) return;
  const revision = loadRevision;
  ratingBusy.value = person.id;
  ratingError.value = '';
  try {
    const state = await heritageApi.rateArchivePerson(person.id, rating);
    if (revision !== loadRevision) return;
    const org = orgStates.value[person.organizationId];
    if (org) org.ratings = { ...org.ratings, [person.id]: { personId: person.id, mine: state.mine, evaluations: state.evaluations } };
    notice.value = `已为 ${person.name} 记录评级：${rating}。`;
  } catch (cause) {
    if (revision !== loadRevision) return;
    ratingError.value = cause instanceof Error ? cause.message : '评级失败，请稍后重试。';
  } finally {
    ratingBusy.value = '';
  }
}
</script>

<template>
  <div class="evals-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">Teacher Evaluations</p>
        <h1 class="bh-heading">评测记录</h1>
        <p class="bh-lead">按部门查看在册与历届成员，选择优秀、称职或不称职即可保存。已有考核期间与评语会保留；可展开期间设置或进入时间轴查看详情。</p>
      </div>
      <div class="evals-tools">
        <label class="evals-filter">
          <span class="bh-sr-only">按组织筛选</span>
          <select v-model="orgFilter" class="bh-input" @change="load">
            <option value="">全部组织</option>
            <option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
          </select>
        </label>
        <EvaluationExport v-if="session.state.isTeacher" :initial-organization-id="orgFilter" />
      </div>
    </header>

    <p v-if="notice" class="bh-toast" role="status">{{ notice }}</p>
    <p v-if="ratingError" class="bh-error" role="alert">{{ ratingError }}</p>
    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入评测记录…</h2></div>
    <p v-else-if="error" class="bh-error" role="alert">{{ error }} <button class="bh-button is-soft" @click="load">重试</button></p>
    <template v-else>
      <section v-for="group in groups" :key="group.organizationId" class="evals-group">
        <h2>{{ group.name }}<span>{{ group.total }} 名学生<template v-if="session.state.isTeacher"> · 已评价 {{ group.evaluated }}</template></span></h2>
        <div v-for="section in group.sections" :key="section.departmentId || '__org__'" class="evals-dept">
          <h3>{{ section.name }}<span>{{ section.rows.length }} 人</span></h3>
          <article v-for="row in section.rows" :key="row.key" class="evals-row" :class="{ open: form.membershipId === row.member?.id }">
            <div class="evals-row-main">
              <span class="evals-avatar" :style="{ background: nameColor(row.name) }" aria-hidden="true">{{ row.name.slice(-2) }}</span>
              <div class="evals-who">
                <strong>{{ row.name }}</strong>
                <small>{{ row.sub }}</small>
              </div>
              <div class="evals-state">
                <template v-if="row.kind === 'live'">
                  <strong v-for="item in evalsByMembership.get(row.member!.id) ?? []" :key="item.id" class="evals-rating" :data-rating="item.rating" :title="`${item.periodStart} ~ ${item.periodEnd}`">{{ item.rating }}</strong>
                  <span v-if="session.state.isTeacher && !evalsByMembership.get(row.member!.id)?.length" class="evals-pending">未评价</span>
                </template>
                <template v-else>
                  <strong v-for="item in ratingsOf(group.organizationId, row.person!.id)?.evaluations ?? []" :key="item.teacherId" class="evals-rating" :data-rating="item.rating" :title="item.teacherName ?? ''">{{ item.rating }}</strong>
                  <span v-if="session.state.isTeacher && !ratingsOf(group.organizationId, row.person!.id)?.evaluations.length" class="evals-pending">未评级</span>
                </template>
              </div>
              <div class="evals-actions">
                <select v-if="session.state.isTeacher" class="bh-input simple-rating" :aria-label="`给 ${row.name} 评级`"
                  :value="row.kind === 'live' ? latestEvaluation(row.member!.id)?.rating || '' : ratingsOf(group.organizationId, row.person!.id)?.mine?.rating || ''"
                  :disabled="Boolean(ratingBusy)" @change="row.kind === 'live' ? rateLive(row.member!, ($event.target as HTMLSelectElement).value as Rating) : rateArchive(row.person!, ($event.target as HTMLSelectElement).value as Rating)">
                  <option value="" disabled>选择评级</option><option v-for="rating in RATINGS" :key="rating" :value="rating">{{ rating }}</option>
                </select>
                <button v-if="row.kind === 'live' && session.state.isTeacher" class="bh-button is-soft" @click="openForm(row.member!, group.organizationId)">
                  {{ form.membershipId === row.member!.id ? '收起' : '期间与评语' }}
                </button>
                <RouterLink v-if="row.kind === 'live' && row.member!.canViewTimeline" class="evals-timeline" :to="{ name: 'bluehub-person', params: { userId: row.member!.userId }, query: { org: group.organizationId } }">时间轴 ↗</RouterLink>
                <RouterLink v-else-if="row.kind === 'archive' && row.person!.canViewTimeline" class="evals-timeline" :to="{ name: 'bluehub-archive-person', params: { personId: row.person!.id } }">时间轴 ↗</RouterLink>
              </div>
            </div>
            <form v-if="row.kind === 'live' && session.state.isTeacher && form.membershipId === row.member!.id" class="evals-form" @submit.prevent="submitForm">
              <div class="evals-period">
                <label>期间开始<input v-model="form.periodStart" type="date" class="bh-input" required></label>
                <label>期间结束<input v-model="form.periodEnd" type="date" class="bh-input" required></label>
                <fieldset class="rating-group">
                  <legend>评级</legend>
                  <label v-for="rating in RATINGS" :key="rating" class="rating-option">
                    <input v-model="form.rating" type="radio" :name="`rating-${row.member!.id}`" :value="rating">{{ rating }}
                  </label>
                </fieldset>
              </div>
              <p v-if="formExisting" class="evals-existing">该期间已有评价：{{ formExisting.rating }}。再次保存将更新它。</p>
              <label class="evals-comment">评语<textarea v-model="form.comment" class="bh-input" rows="3" maxlength="5000" placeholder="结合具体贡献、协作表现与改进方向。"></textarea></label>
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
        <p>评测按组织花名册与历届档案展示；你当前可见的组织里还没有学生，也暂无评价记录。</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.simple-rating{min-height:32px;padding:5px 8px;min-width:104px;font-size:12px}.evals-tools{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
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
.evals-who small{font-size:10px;color:var(--bh-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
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
