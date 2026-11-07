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

// ---- 活动新增/编辑（原「活动图谱」页职责并入活动概览，2026-11 测试反馈） ----
const canCreateActivity = computed(() => session.state.role === 'teacher');
const canManageActivity = (_activity: PartyActivity) => session.state.role === 'teacher';
const deletingActivity = ref('');
async function deleteActivity(activity: PartyActivity) {
  if (deletingActivity.value || !window.confirm(`确认删除活动「${activity.title}」？关联文档将保留。`)) return;
  deletingActivity.value = activity.id;
  try { await partyApi.deleteActivity(activity.id, activity.version); await loadActivities(); }
  catch (cause) { activitiesError.value = cause instanceof Error ? cause.message : '删除失败，请重试。'; }
  finally { deletingActivity.value = ''; }
}

const activityForm = reactive({
  open: false,
  editing: null as PartyActivity | null,
  classId: '',
  title: '',
  brief: '',
  category: '实践学习',
  categoryLabel: '',
  location: '',
  occurredAt: new Date().toISOString().slice(0, 10),
  createDoc: true,
  busy: false,
  error: '',
});
const activityDialog = ref<HTMLDialogElement>();
watch(() => activityForm.open, open => {
  const element = activityDialog.value;
  if (!element) return;
  if (open && !element.open) element.showModal();
  else if (!open && element.open) element.close();
}, { flush: 'post' });

const myClassId = computed(() => session.state.membership?.classId ?? '');
const classOptions = ref<Array<{ id: string; grade: string; name: string }>>([]);
const classesForForm = computed(() => {
  if (session.state.role === 'teacher') return classOptions.value;
  return classOptions.value.filter(item => item.id === myClassId.value);
});

function openCreateActivity() {
  activityForm.editing = null;
  activityForm.classId = session.state.role === 'teacher' ? (classesForForm.value[0]?.id ?? '') : myClassId.value;
  activityForm.title = '';
  activityForm.brief = '';
  activityForm.category = '实践学习';
  activityForm.categoryLabel = '';
  activityForm.location = '';
  activityForm.occurredAt = new Date().toISOString().slice(0, 10);
  activityForm.createDoc = true;
  activityForm.error = '';
  activityForm.open = true;
  if (!classOptions.value.length) {
    partyApi.classes()
      .then(options => { classOptions.value = options; })
      .catch(() => { /* 表单内选择班级时再报错 */ });
  }
}
function openEditActivity(activity: PartyActivity) {
  activityForm.editing = activity;
  activityForm.classId = activity.classId;
  activityForm.title = activity.title;
  activityForm.brief = activity.brief;
  activityForm.category = activity.category;
  activityForm.categoryLabel = activity.categoryLabel;
  activityForm.location = activity.location;
  activityForm.occurredAt = activity.occurredAt.slice(0, 10);
  activityForm.createDoc = false;
  activityForm.error = '';
  activityForm.open = true;
}
async function submitActivity() {
  if (activityForm.busy) return;
  activityForm.error = '';
  if (!activityForm.classId) { activityForm.error = '请选择班级。'; return; }
  if (!activityForm.title.trim()) { activityForm.error = '请填写活动名称。'; return; }
  if (activityForm.category === '其他' && !activityForm.categoryLabel.trim()) { activityForm.error = '自定义类别需填写类别名称。'; return; }
  activityForm.busy = true;
  try {
    const body = {
      classId: activityForm.classId,
      title: activityForm.title.trim(),
      brief: activityForm.brief.trim(),
      category: activityForm.category,
      categoryLabel: activityForm.category === '其他' ? activityForm.categoryLabel.trim() : '',
      location: activityForm.location.trim(),
      occurredAt: activityForm.occurredAt,
    };
    if (activityForm.editing) {
      await partyApi.updateActivity(activityForm.editing.id, {
        ...body,
        createDoc: activityForm.createDoc === true,
        expectedVersion: activityForm.editing.version,
      });
    } else {
      await partyApi.createActivity({ ...body, createDoc: activityForm.createDoc === true });
    }
    activityForm.open = false;
    activityDialog.value?.close();
    await loadActivities();
  } catch (cause) {
    activityForm.error = cause instanceof PartyApiError ? cause.message : '保存失败，请重试。';
  } finally {
    activityForm.busy = false;
  }
}

function openMember(targetUserId: string) {
  void router.push({ name: 'party-member', params: { userId: targetUserId } });
}

// ---- 成员管理（老师 / 本班团支书）：组织页直接编辑或移出成员 ----
function canManageClassMembers(classId: string) {
  if (session.state.role === 'teacher') return true;
  return session.state.role === 'secretary' && myClassId.value === classId;
}
function canRemoveMember(classId: string, member: { memberType: string; userId: string }) {
  if (session.state.role === 'teacher') return true;
  return session.state.role === 'secretary'
    && myClassId.value === classId
    && member.memberType !== 'secretary'
    && member.userId !== session.state.user.id;
}
const memberBusy = ref('');
async function removeMember(classId: string, member: { userId: string; name: string; version: number }) {
  if (!window.confirm(`确认将「${member.name}」移出本班？移出后其历史记录保留。`)) return;
  memberBusy.value = member.userId;
  error.value = '';
  try {
    await partyApi.updateMember(member.userId, { ended: true, expectedVersion: member.version });
    await loadGraph();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '移出成员失败，请重试。';
  } finally {
    memberBusy.value = '';
  }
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
                    <li v-for="member in klass.members.filter(item => item.politicalStatus === status)" :key="member.memberId" class="member-row">
                      <button class="member-chip" :class="{ 'is-self': member.isSelf }" @click="openMember(member.userId)">
                        <i :style="{ background: STATUS_COLOR[member.politicalStatus] }"/>
                        <span>{{ member.name }}</span>
                        <small v-if="member.memberType === 'secretary'">{{ MEMBER_TYPE_LABEL.secretary }}</small>
                        <small v-else-if="member.verdict" :data-verdict="member.verdict">{{ member.verdict }}</small>
                      </button>
                      <span v-if="canManageClassMembers(klass.id)" class="member-ops">
                        <button class="member-op" :title="`编辑 ${member.name} 的资料`" @click="router.push({ name: 'party-member', params: { userId: member.userId }, query: { edit: '1' } })">编辑</button>
                        <button v-if="canRemoveMember(klass.id, member)" class="member-op is-danger" :disabled="memberBusy === member.userId" :title="`将 ${member.name} 移出本班`" @click="removeMember(klass.id, member)">移出</button>
                      </span>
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
      <section v-else-if="activities.length" class="activities-section" aria-label="活动概览">
        <header class="activities-head">
          <p class="activities-total">共 {{ activities.length }} 个活动</p>
          <button v-if="canCreateActivity" class="pa-button is-primary" @click="openCreateActivity"><PartyIcon name="plus" :size="15"/>新增活动</button>
        </header>
        <div class="activity-grid">
          <article v-for="activity in activities" :key="activity.id" class="activity-item">
            <component
              :is="activityDocPath(activity) ? 'router-link' : 'div'"
              class="activity-card pa-card"
              :to="activityDocPath(activity) ?? undefined">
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
            </component>
            <div v-if="canManageActivity(activity)" class="activity-edit"><button class="pa-button is-small" @click="openEditActivity(activity)">编辑</button> <button class="pa-button is-small is-danger" :disabled="Boolean(deletingActivity)" @click="deleteActivity(activity)">删除</button></div>
          </article>
        </div>
      </section>
      <div v-else class="pa-empty">
        <h2>还没有活动</h2>
        <p>{{ canCreateActivity ? '点击「新增活动」创建第一个班级活动，并生成对应的活动文档。' : '等待老师或管理员发布班级活动。' }}</p>
        <button v-if="canCreateActivity" class="pa-button is-primary" @click="openCreateActivity"><PartyIcon name="plus" :size="15"/>新增活动</button>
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

    <dialog ref="activityDialog" @close="activityForm.open = false">
      <div class="pa-dialog-head">
        <h2>{{ activityForm.editing ? '编辑活动' : '新增活动' }}</h2>
        <button class="pa-button is-small" aria-label="关闭" @click="activityForm.open = false; activityDialog?.close()"><PartyIcon name="close" :size="15"/></button>
      </div>
      <form class="pa-dialog-body" @submit.prevent="submitActivity">
        <label class="pa-field">班级
          <select v-model="activityForm.classId" class="pa-input" :disabled="!!activityForm.editing">
            <option v-for="klass in classesForForm" :key="klass.id" :value="klass.id">{{ klass.grade }}{{ klass.name }}</option>
          </select>
        </label>
        <label class="pa-field">活动名称<input v-model="activityForm.title" class="pa-input" maxlength="100"></label>
        <label class="pa-field">类别
          <select v-model="activityForm.category" class="pa-input">
            <option value="实践学习">实践学习</option>
            <option value="理论学习">理论学习</option>
            <option value="其他">其他</option>
          </select>
        </label>
        <label v-if="activityForm.category === '其他'" class="pa-field">类别名称<input v-model="activityForm.categoryLabel" class="pa-input" maxlength="30" placeholder="如 主题党日"></label>
        <label class="pa-field">日期<input v-model="activityForm.occurredAt" type="date" class="pa-input" required></label>
        <label class="pa-field">地点<input v-model="activityForm.location" class="pa-input" maxlength="100"></label>
        <label class="pa-field">活动简介<textarea v-model="activityForm.brief" class="pa-input" maxlength="2000" placeholder="选填；创建文档时作为文档初始内容"></textarea></label>
        <label class="activity-doc-check">
          <input v-model="activityForm.createDoc" type="checkbox" :disabled="!!activityForm.editing?.docPageId">
          <span>{{ activityForm.editing?.docPageId ? '已生成活动文档' : '同时在知识空间创建活动文档（班级成员可见，团支书与老师可编辑）' }}</span>
        </label>
        <p v-if="activityForm.error" class="pa-error" role="alert">{{ activityForm.error }}</p>
      </form>
      <div class="pa-dialog-foot">
        <button type="button" class="pa-button" @click="activityForm.open = false; activityDialog?.close()">取消</button>
        <button type="button" class="pa-button is-primary" :disabled="activityForm.busy" @click="submitActivity">{{ activityForm.busy ? '正在保存…' : '保存' }}</button>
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
.member-row{display:grid;gap:4px}
.member-ops{display:flex;gap:6px;justify-content:flex-end}
.member-op{border:1px solid var(--pa-line);background:#fff;border-radius:6px;padding:2px 8px;font-size:11px;color:var(--pa-muted);cursor:pointer}
.member-op:hover{border-color:var(--pa-red);color:var(--pa-red)}
.member-op.is-danger:hover{border-color:#9e3a30;color:#9e3a30}
.member-op:disabled{opacity:.5;cursor:default}
.member-chip{display:flex;gap:8px;align-items:center;width:100%;text-align:left;border:1px solid var(--pa-line);background:#fff;border-radius:7px;padding:7px 10px;font-size:12px;transition:border-color .15s,background .15s}
.member-chip:hover{border-color:var(--c);background:var(--pa-soft)}
.member-chip.is-self{border-color:var(--pa-red);font-weight:600}
.member-chip i{width:8px;height:8px;border-radius:50%;flex-shrink:0}
.member-chip span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.member-chip small{color:var(--pa-muted);flex-shrink:0;font-size:10px}
.member-chip small[data-verdict='不符合']{color:#9e3a30}
.activities-section{display:grid;gap:14px}
.activities-head{display:flex;gap:12px;align-items:center;justify-content:space-between}
.activities-total{font-size:12px;color:var(--pa-muted)}
.activity-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.activity-item{position:relative}
.activity-edit{position:absolute;top:12px;right:12px;z-index:1}
.activity-card{display:grid;gap:9px;transition:border-color .18s,transform .18s}
a.activity-card:hover{border-color:#d3a49e;transform:translateY(-2px)}
.activity-top{display:flex;gap:8px;align-items:center;justify-content:space-between}
.activity-date{font-size:12px;color:var(--pa-muted)}
.activity-card h3{font-size:15px;font-weight:600;line-height:1.5}
.activity-brief{font-size:12px;color:var(--pa-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.activity-foot{display:flex;gap:8px;align-items:center;justify-content:space-between;font-size:11px;color:var(--pa-muted);border-top:1px dashed var(--pa-line);padding-top:9px}
.activity-doc{display:inline-flex;gap:5px;align-items:center;color:var(--pa-red)}
.activity-doc-check{display:flex;gap:9px;align-items:flex-start;font-size:12px;color:var(--pa-muted);line-height:1.6}
.activity-doc-check input{margin-top:3px}
@media(max-width:800px){.status-columns{grid-template-columns:repeat(2,1fr)}}
@media(max-width:420px){.status-columns{grid-template-columns:1fr}}
</style>
