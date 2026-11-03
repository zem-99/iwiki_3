<script setup lang="ts">
/**
 * 党团组织：党团图谱（年级 → 班级 → 团支书 → 按政治面貌分列的成员）+ 活动概览。
 * 普通成员仅见本班结构与自己；老师/团支书见全部（权限由后端裁剪）。
 */
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { activityDocPath, PartyApiError, partyApi } from './api';
import { usePartySession } from './store';
import { MEMBER_TYPE_LABEL, STATUS_COLOR } from './types';
import type { OrganizationState, PartyActivity, PartyClass } from './types';
import PartyIcon from './PartyIcon.vue';

const session = usePartySession();
const router = useRouter();
const tab = ref<'graph' | 'activities'>('graph');
const org = ref<OrganizationState>();
const loading = ref(false);
const error = ref('');

async function loadGraph() {
  loading.value = true;
  error.value = '';
  try {
    org.value = await partyApi.organization();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '组织图谱载入失败。';
  } finally {
    loading.value = false;
  }
}
watch(() => session.state.loaded, loaded => {
  if (loaded && session.state.role !== 'guest') void loadGraph();
}, { immediate: true });

const isTeacherRole = computed(() => session.state.role === 'teacher');
const canSeeAll = computed(() => org.value?.canSeeAllMembers ?? false);

// ---- 班级管理（老师） ----
const classForm = reactive({ open: false, editing: null as PartyClass | null, grade: '', name: '', busy: false, error: '' });
const classDialog = ref<HTMLDialogElement>();
watch(() => classForm.open, open => {
  const element = classDialog.value;
  if (!element) return;
  if (open && !element.open) element.showModal();
  else if (!open && element.open) element.close();
}, { flush: 'post' });
function openCreateClass() {
  classForm.editing = null;
  classForm.grade = '';
  classForm.name = '';
  classForm.error = '';
  classForm.open = true;
}
function openEditClass(klass: PartyClass) {
  classForm.editing = klass;
  classForm.grade = klass.grade;
  classForm.name = klass.name;
  classForm.error = '';
  classForm.open = true;
}
async function submitClass() {
  if (classForm.busy) return;
  classForm.error = '';
  if (!classForm.grade.trim() || !classForm.name.trim()) {
    classForm.error = '请填写年级与班级名称。';
    return;
  }
  classForm.busy = true;
  try {
    if (classForm.editing) {
      await partyApi.updateClass(classForm.editing.id, {
        grade: classForm.grade.trim(),
        name: classForm.name.trim(),
        expectedVersion: classForm.editing.version,
      });
    } else {
      await partyApi.createClass({ grade: classForm.grade.trim(), name: classForm.name.trim() });
    }
    classForm.open = false;
    classDialog.value?.close();
    await loadGraph();
  } catch (cause) {
    classForm.error = cause instanceof PartyApiError && cause.status === 409
      ? '同年级下已有同名班级。'
      : cause instanceof Error ? cause.message : '保存失败，请重试。';
  } finally {
    classForm.busy = false;
  }
}

// ---- 活动概览 ----
const activities = ref<PartyActivity[]>([]);
const activitiesLoading = ref(false);
const activitiesError = ref('');
async function loadActivities() {
  if (!session.isActiveMember.value) return;
  activitiesLoading.value = true;
  activitiesError.value = '';
  try {
    activities.value = await partyApi.activities();
  } catch (cause) {
    activitiesError.value = cause instanceof Error ? cause.message : '活动载入失败。';
  } finally {
    activitiesLoading.value = false;
  }
}
watch(tab, value => {
  if (value === 'activities' && !activities.value.length) void loadActivities();
});
const categoryLabel = (activity: PartyActivity) =>
  activity.category === '其他' && activity.categoryLabel ? activity.categoryLabel : activity.category;

function openMember(targetUserId: string) {
  void router.push({ name: 'party-member', params: { userId: targetUserId } });
}
</script>

<template>
  <div class="org-page">
    <header class="pa-section-head">
      <div>
        <p class="pa-eyebrow">Party Organization</p>
        <h1 class="pa-heading">党团组织</h1>
        <p class="pa-lead">行政班的党团结构、政治面貌分布与班级活动。{{ canSeeAll ? '你可以查看全部班级成员。' : '普通成员仅可见本班结构与自己的详情。' }}</p>
      </div>
      <button v-if="isTeacherRole" class="pa-button is-primary" @click="openCreateClass"><PartyIcon name="plus" :size="15"/>新建班级</button>
    </header>

    <nav class="pa-tabs" aria-label="组织页标签">
      <button :class="{ 'is-active': tab === 'graph' }" @click="tab = 'graph'">党团图谱</button>
      <button :class="{ 'is-active': tab === 'activities' }" @click="tab = 'activities'">活动概览</button>
    </nav>

    <template v-if="tab === 'graph'">
      <p v-if="session.state.role === 'guest'" class="pa-empty">
        <h2>你还没有加入行政班</h2>
        <p>提交加入申请并通过审批后，即可查看党团组织与维护个人足迹。</p>
        <RouterLink class="pa-button is-primary" :to="{ name: 'party-apply' }">申请加入</RouterLink>
      </p>
      <p v-else-if="loading && !org" class="pa-empty" role="status">正在载入组织图谱…</p>
      <p v-else-if="error" class="pa-error" role="alert">{{ error }} <button class="pa-button is-soft" @click="loadGraph">重试</button></p>
      <section v-else-if="org" class="graph" aria-label="党团图谱">
        <div v-for="gradeGroup in org.grades" :key="gradeGroup.grade" class="grade-block" :data-graduated="gradeGroup.graduated">
          <h2 class="grade-title">{{ gradeGroup.grade }}<small v-if="gradeGroup.graduated">（已毕业）</small></h2>
          <div class="grade-classes">
            <article v-for="klass in gradeGroup.classes" :key="klass.id" class="class-card pa-card">
              <header class="class-head">
                <h3>{{ klass.name }}</h3>
                <span class="pa-tag">{{ klass.memberCount }} 人</span>
                <span v-if="klass.secretary" class="pa-tag class-secretary"><PartyIcon name="flag" :size="12"/>团支书 · {{ klass.secretary.name }}</span>
                <span v-else class="pa-tag class-secretary is-missing">暂无团支书</span>
                <button v-if="isTeacherRole" class="pa-button is-small class-edit" @click="openEditClass(klass)">编辑</button>
              </header>
              <div class="status-columns">
                <div v-for="status in ['共青团员','入党积极分子','发展对象','预备党员']" :key="status" class="status-column" :style="{ '--c': STATUS_COLOR[status as keyof typeof STATUS_COLOR] }">
                  <h4>{{ status }}</h4>
                  <ul>
                    <li v-for="member in klass.members.filter(item => item.politicalStatus === status)" :key="member.memberId">
                      <button class="member-chip" :class="{ 'is-self': member.isSelf }" @click="openMember(member.userId)">
                        <i :style="{ background: STATUS_COLOR[member.politicalStatus] }"/>
                        <span>{{ member.name }}</span>
                        <small v-if="member.memberType === 'secretary'">{{ MEMBER_TYPE_LABEL.secretary }}</small>
                        <small v-else-if="member.verdict" :data-verdict="member.verdict">{{ member.verdict }}</small>
                      </button>
                    </li>
                  </ul>
                </div>
              </div>
            </article>
          </div>
        </div>
        <div v-if="!org.grades.length" class="pa-empty"><h2>还没有班级</h2><p>等待老师建立行政班后，这里会展示党团图谱。</p></div>
      </section>
    </template>

    <template v-else>
      <p v-if="activitiesLoading" class="pa-empty" role="status">正在载入活动…</p>
      <p v-else-if="activitiesError" class="pa-error" role="alert">{{ activitiesError }} <button class="pa-button is-soft" @click="loadActivities">重试</button></p>
      <section v-else-if="activities.length" class="activity-grid" aria-label="活动概览">
        <RouterLink v-for="activity in activities" :key="activity.id" class="activity-card pa-card"
          :to="activityDocPath(activity) ?? { name: 'party-atlas' }">
          <div class="activity-top">
            <span class="pa-tag">{{ categoryLabel(activity) }}</span>
            <span class="activity-date">{{ activity.occurredAt.slice(0, 10) }}</span>
          </div>
          <h3>{{ activity.title }}</h3>
          <p class="activity-brief">{{ activity.brief || '暂无简介' }}</p>
          <footer class="activity-foot">
            <span>{{ activity.grade }}{{ activity.className }}<template v-if="activity.location"> · {{ activity.location }}</template></span>
            <span v-if="activityDocPath(activity)" class="activity-doc"><PartyIcon name="doc" :size="13"/>活动文档</span>
          </footer>
        </RouterLink>
      </section>
      <div v-else class="pa-empty">
        <h2>本班还没有活动</h2>
        <p>团支书可以在活动图谱中新增活动并生成活动文档。</p>
        <RouterLink v-if="session.state.role !== 'member'" class="pa-button is-primary" :to="{ name: 'party-atlas' }">去活动图谱</RouterLink>
      </div>
    </template>

    <dialog ref="classDialog" @close="classForm.open = false">
      <div class="pa-dialog-head">
        <h2>{{ classForm.editing ? '编辑班级' : '新建班级' }}</h2>
        <button class="pa-button is-small" aria-label="关闭" @click="classForm.open = false; classDialog?.close()"><PartyIcon name="close" :size="15"/></button>
      </div>
      <form class="pa-dialog-body" @submit.prevent="submitClass">
        <label class="pa-field">年级（如 2023级）<input v-model="classForm.grade" class="pa-input" maxlength="20" placeholder="2023级"></label>
        <label class="pa-field">班级名称<input v-model="classForm.name" class="pa-input" maxlength="50" placeholder="如 软件工程1班"></label>
        <p v-if="classForm.error" class="pa-error" role="alert">{{ classForm.error }}</p>
      </form>
      <div class="pa-dialog-foot">
        <button type="button" class="pa-button" @click="classForm.open = false; classDialog?.close()">取消</button>
        <button type="button" class="pa-button is-primary" :disabled="classForm.busy" @click="submitClass">{{ classForm.busy ? '正在保存…' : '保存' }}</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.grade-block{margin-bottom:26px}
.grade-block[data-graduated='true']{opacity:.62}
.grade-title{font-size:17px;font-weight:600;margin-bottom:12px}
.grade-title small{font-size:11px;color:var(--pa-muted);font-weight:400;margin-left:6px}
.grade-classes{display:grid;gap:14px}
.class-card{display:grid;gap:14px}
.class-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.class-head h3{font-size:15px;font-weight:600;margin-right:4px}
.class-secretary{background:var(--pa-soft);color:var(--pa-red)}
.class-secretary.is-missing{background:#f1f2f4;color:var(--pa-muted)}
.class-edit{margin-left:auto}
.status-columns{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.status-column{border:1px solid var(--pa-line);border-radius:9px;padding:10px;background:#fdfaf8;display:grid;gap:8px;align-content:start}
.status-column h4{font-size:11px;color:var(--c);font-weight:600;display:flex;gap:6px;align-items:center}
.status-column h4::before{content:'';width:8px;height:8px;border-radius:50%;background:var(--c)}
.status-column ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.member-chip{display:flex;gap:8px;align-items:center;width:100%;text-align:left;border:1px solid var(--pa-line);background:#fff;border-radius:7px;padding:7px 10px;font-size:12px;transition:border-color .15s,background .15s}
.member-chip:hover{border-color:var(--c);background:var(--pa-soft)}
.member-chip.is-self{border-color:var(--pa-red);font-weight:600}
.member-chip i{width:8px;height:8px;border-radius:50%;flex-shrink:0}
.member-chip span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.member-chip small{color:var(--pa-muted);flex-shrink:0;font-size:10px}
.member-chip small[data-verdict='不符合']{color:#9e3a30}
.activity-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.activity-card{display:grid;gap:9px;transition:border-color .18s,transform .18s}
.activity-card:hover{border-color:#d3a49e;transform:translateY(-2px)}
.activity-top{display:flex;gap:8px;align-items:center;justify-content:space-between}
.activity-date{font-size:12px;color:var(--pa-muted)}
.activity-card h3{font-size:15px;font-weight:600;line-height:1.5}
.activity-brief{font-size:12px;color:var(--pa-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.activity-foot{display:flex;gap:8px;align-items:center;justify-content:space-between;font-size:11px;color:var(--pa-muted);border-top:1px dashed var(--pa-line);padding-top:9px}
.activity-doc{display:inline-flex;gap:5px;align-items:center;color:var(--pa-red)}
@media(max-width:800px){.status-columns{grid-template-columns:repeat(2,1fr)}}
@media(max-width:420px){.status-columns{grid-template-columns:1fr}}
</style>
