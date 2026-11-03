<script setup lang="ts">
/**
 * 活动图谱：按年份组织的班级党团活动时间轴（中轴回环、卡片交错）。
 * 团支书（本班）与老师（全部）可新增/编辑活动并生成对应的知识空间文档。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { activityDocPath, PartyApiError, partyApi } from './api';
import { usePartySession } from './store';
import type { PartyActivity } from './types';
import PartyIcon from './PartyIcon.vue';

const session = usePartySession();
const activities = ref<PartyActivity[]>([]);
const loading = ref(false);
const error = ref('');
const yearFilter = ref('');
const classFilter = ref('');

const canCreate = computed(() => session.state.role === 'teacher' || session.state.role === 'secretary');
const canSeeAll = computed(() => session.state.role === 'teacher' || session.state.role === 'secretary');
const canManage = (activity: PartyActivity) => {
  if (session.state.role === 'teacher') return true;
  const mine = session.state.membership;
  return session.state.role === 'secretary' && !!mine && mine.classId === activity.classId;
};

async function load() {
  if (!session.isActiveMember.value) return;
  loading.value = true;
  error.value = '';
  try {
    activities.value = await partyApi.activities({
      classId: canSeeAll.value ? classFilter.value || undefined : undefined,
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '活动图谱载入失败。';
  } finally {
    loading.value = false;
  }
}
watch(() => session.state.loaded, loaded => {
  if (loaded) void load();
}, { immediate: true });
watch(classFilter, () => void load());

const years = computed(() =>
  [...new Set(activities.value.map(item => item.occurredAt.slice(0, 4)))].sort().reverse());
const filtered = computed(() =>
  yearFilter.value ? activities.value.filter(item => item.occurredAt.startsWith(yearFilter.value)) : activities.value);

/** 年份 → 该年活动按月份分组，形成中轴两侧交错的“回字形”环。 */
const yearRings = computed(() =>
  years.value
    .filter(year => !yearFilter.value || year === yearFilter.value)
    .map(year => ({
      year,
      months: Object.entries(
        filtered.value
          .filter(item => item.occurredAt.startsWith(year))
          .reduce<Record<string, PartyActivity[]>>((groups, item) => {
            const month = item.occurredAt.slice(5, 7);
            (groups[month] ??= []).push(item);
            return groups;
          }, {}),
      ).sort(([a], [b]) => a.localeCompare(b)),
    })));

// ---- 活动表单 ----
const form = reactive({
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
const formDialog = ref<HTMLDialogElement>();
watch(() => form.open, open => {
  const element = formDialog.value;
  if (!element) return;
  if (open && !element.open) element.showModal();
  else if (!open && element.open) element.close();
}, { flush: 'post' });
onBeforeUnmount(() => { formDialog.value?.close(); });

const myClassId = computed(() => session.state.membership?.classId ?? '');
const classesForForm = computed(() => {
  if (session.state.role === 'teacher') return classOptions.value;
  return classOptions.value.filter(item => item.id === myClassId.value);
});
const classOptions = ref<Array<{ id: string; grade: string; name: string }>>([]);
watch(() => session.state.loaded, async loaded => {
  if (!loaded || !canCreate.value) return;
  try {
    classOptions.value = await partyApi.classes();
  } catch { /* 表单打开时再报错 */ }
}, { immediate: true });

function openCreate() {
  form.editing = null;
  form.classId = session.state.role === 'teacher' ? (classesForForm.value[0]?.id ?? '') : myClassId.value;
  form.title = '';
  form.brief = '';
  form.category = '实践学习';
  form.categoryLabel = '';
  form.location = '';
  form.occurredAt = new Date().toISOString().slice(0, 10);
  form.createDoc = true;
  form.error = '';
  form.open = true;
}
function openEdit(activity: PartyActivity) {
  form.editing = activity;
  form.classId = activity.classId;
  form.title = activity.title;
  form.brief = activity.brief;
  form.category = activity.category;
  form.categoryLabel = activity.categoryLabel;
  form.location = activity.location;
  form.occurredAt = activity.occurredAt.slice(0, 10);
  form.createDoc = false;
  form.error = '';
  form.open = true;
}
async function submit() {
  if (form.busy) return;
  form.error = '';
  if (!form.classId) { form.error = '请选择班级。'; return; }
  if (!form.title.trim()) { form.error = '请填写活动名称。'; return; }
  if (form.category === '其他' && !form.categoryLabel.trim()) { form.error = '自定义类别需填写类别名称。'; return; }
  form.busy = true;
  try {
    const body = {
      classId: form.classId,
      title: form.title.trim(),
      brief: form.brief.trim(),
      category: form.category,
      categoryLabel: form.category === '其他' ? form.categoryLabel.trim() : '',
      location: form.location.trim(),
      occurredAt: form.occurredAt,
    };
    if (form.editing) {
      await partyApi.updateActivity(form.editing.id, {
        ...body,
        createDoc: form.createDoc === true,
        expectedVersion: form.editing.version,
      });
    } else {
      await partyApi.createActivity({ ...body, createDoc: form.createDoc === true });
    }
    form.open = false;
    formDialog.value?.close();
    await load();
  } catch (cause) {
    form.error = cause instanceof PartyApiError ? cause.message : '保存失败，请重试。';
  } finally {
    form.busy = false;
  }
}
const categoryLabel = (activity: PartyActivity) =>
  activity.category === '其他' && activity.categoryLabel ? activity.categoryLabel : activity.category;
</script>

<template>
  <div class="atlas-page">
    <header class="pa-section-head">
      <div>
        <p class="pa-eyebrow">Activity Atlas</p>
        <h1 class="pa-heading">活动图谱</h1>
        <p class="pa-lead">班级党团活动按年份环绕成环；点击卡片打开活动文档，集体痕迹按时间回溯。</p>
      </div>
      <div class="atlas-tools">
        <select v-if="canSeeAll" v-model="classFilter" class="pa-input atlas-filter" aria-label="班级筛选">
          <option value="">全部班级</option>
          <option v-for="klass in classOptions" :key="klass.id" :value="klass.id">{{ klass.grade }}{{ klass.name }}</option>
        </select>
        <select v-model="yearFilter" class="pa-input atlas-filter" aria-label="年份筛选">
          <option value="">全部年份</option>
          <option v-for="year in years" :key="year" :value="year">{{ year }} 年</option>
        </select>
        <button v-if="canCreate" class="pa-button is-primary" @click="openCreate"><PartyIcon name="plus" :size="15"/>新增活动</button>
      </div>
    </header>

    <p v-if="session.state.role === 'guest'" class="pa-empty">
      <h2>加入班级后可查看活动图谱</h2>
      <p>班级党团活动仅对本班成员与老师开放。</p>
    </p>
    <p v-else-if="loading && !activities.length" class="pa-empty" role="status">正在载入活动图谱…</p>
    <p v-else-if="error" class="pa-error" role="alert">{{ error }} <button class="pa-button is-soft" @click="load">重试</button></p>
    <div v-else-if="!filtered.length" class="pa-empty">
      <h2>还没有活动</h2>
      <p>{{ canCreate ? '点击「新增活动」创建第一个班级活动，并生成对应的活动文档。' : '等待团支书发布班级活动。' }}</p>
    </div>

    <div v-else class="loop" aria-label="活动时间轴">
      <div v-for="ring in yearRings" :key="ring.year" class="ring">
        <h2 class="ring-year"><span>{{ ring.year }}</span><small>共 {{ filtered.filter(item => item.occurredAt.startsWith(ring.year)).length }} 个活动</small></h2>
        <ol class="ring-track">
          <li v-for="[month, items] in ring.months" :key="month" class="ring-month">
            <span class="month-node">{{ Number(month) }} 月</span>
            <div class="month-cards">
              <article v-for="activity in items" :key="activity.id" class="loop-card">
                <component
                  :is="activityDocPath(activity) ? 'router-link' : 'div'"
                  class="loop-card-body"
                  :to="activityDocPath(activity) ?? undefined">
                  <div class="loop-card-top">
                    <span class="pa-tag">{{ categoryLabel(activity) }}</span>
                    <time>{{ activity.occurredAt.slice(0, 10) }}</time>
                  </div>
                  <h3>{{ activity.title }}</h3>
                  <p v-if="activity.brief">{{ activity.brief }}</p>
                  <footer>
                    <span class="loop-class">{{ activity.grade }}{{ activity.className }}<template v-if="activity.location"> · {{ activity.location }}</template></span>
                    <span v-if="activityDocPath(activity)" class="loop-doc"><PartyIcon name="doc" :size="13"/>文档</span>
                  </footer>
                </component>
                <button v-if="canManage(activity)" class="pa-button is-small loop-edit" @click="openEdit(activity)">编辑</button>
              </article>
            </div>
          </li>
        </ol>
      </div>
    </div>

    <dialog ref="formDialog" @close="form.open = false">
      <div class="pa-dialog-head">
        <h2>{{ form.editing ? '编辑活动' : '新增活动' }}</h2>
        <button class="pa-button is-small" aria-label="关闭" @click="form.open = false; formDialog?.close()"><PartyIcon name="close" :size="15"/></button>
      </div>
      <form class="pa-dialog-body" @submit.prevent="submit">
        <label class="pa-field">班级
          <select v-model="form.classId" class="pa-input" :disabled="!!form.editing">
            <option v-for="klass in classesForForm" :key="klass.id" :value="klass.id">{{ klass.grade }}{{ klass.name }}</option>
          </select>
        </label>
        <label class="pa-field">活动名称<input v-model="form.title" class="pa-input" maxlength="100"></label>
        <label class="pa-field">类别
          <select v-model="form.category" class="pa-input">
            <option value="实践学习">实践学习</option>
            <option value="理论学习">理论学习</option>
            <option value="其他">其他</option>
          </select>
        </label>
        <label v-if="form.category === '其他'" class="pa-field">类别名称<input v-model="form.categoryLabel" class="pa-input" maxlength="30" placeholder="如 主题党日"></label>
        <label class="pa-field">日期<input v-model="form.occurredAt" type="date" class="pa-input" required></label>
        <label class="pa-field">地点<input v-model="form.location" class="pa-input" maxlength="100"></label>
        <label class="pa-field">活动简介<textarea v-model="form.brief" class="pa-input" maxlength="2000" placeholder="选填；创建文档时作为文档初始内容"></textarea></label>
        <label class="atlas-doc-check">
          <input v-model="form.createDoc" type="checkbox" :disabled="!!form.editing?.docPageId">
          <span>{{ form.editing?.docPageId ? '已生成活动文档' : '同时在知识空间创建活动文档（班级成员可见，团支书与老师可编辑）' }}</span>
        </label>
        <p v-if="form.error" class="pa-error" role="alert">{{ form.error }}</p>
      </form>
      <div class="pa-dialog-foot">
        <button type="button" class="pa-button" @click="form.open = false; formDialog?.close()">取消</button>
        <button type="button" class="pa-button is-primary" :disabled="form.busy" @click="submit">{{ form.busy ? '正在保存…' : '保存' }}</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.atlas-tools{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.atlas-filter{min-height:44px;width:auto}
.loop{position:relative;padding:8px 0 20px}
.ring{position:relative;padding-left:0}
.ring-year{position:sticky;top:0;z-index:2;display:flex;gap:12px;align-items:baseline;background:var(--pa-wash);padding:12px 2px;font-size:20px;font-weight:600}
.ring-year small{font-size:11px;color:var(--pa-muted);font-weight:400}
.ring-track{list-style:none;margin:0;padding:0 0 0 86px;position:relative}
.ring-track::before{content:'';position:absolute;left:64px;top:0;bottom:0;width:3px;border-radius:2px;background:linear-gradient(180deg,#e5cec9,var(--pa-soft))}
.ring-month{position:relative;padding-bottom:22px}
.month-node{position:absolute;left:-86px;top:2px;width:52px;text-align:center;font-size:12px;font-weight:600;color:var(--pa-red);background:#fff;border:1px solid #e5cec9;border-radius:14px;padding:4px 0}
.month-node::after{content:'';position:absolute;right:-26px;top:50%;width:22px;height:2px;background:#e5cec9}
.month-cards{display:grid;gap:10px}
.loop-card{position:relative;display:grid;grid-template-columns:1fr auto;gap:8px;align-items:start}
.loop-card:nth-child(even) .loop-card-body{margin-left:min(48px,6vw)}
.loop-card-body{display:grid;gap:7px;border:1px solid var(--pa-line);border-radius:11px;padding:14px 16px;background:#fff;transition:border-color .18s,transform .18s}
a.loop-card-body:hover{border-color:#d3a49e;transform:translateY(-2px)}
.loop-card-top{display:flex;gap:8px;align-items:center;justify-content:space-between}
.loop-card-top time{font-size:11px;color:var(--pa-muted)}
.loop-card-body h3{font-size:14px;font-weight:600;line-height:1.5}
.loop-card-body p{font-size:12px;color:var(--pa-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.loop-card-body footer{display:flex;gap:8px;align-items:center;justify-content:space-between;font-size:11px;color:var(--pa-muted)}
.loop-doc{display:inline-flex;gap:5px;align-items:center;color:var(--pa-red)}
.loop-edit{align-self:start}
@media(max-width:640px){.ring-track{padding-left:0}.ring-track::before{display:none}.month-node{position:static;display:inline-block;margin-bottom:8px;padding:4px 12px}.month-node::after{display:none}.loop-card:nth-child(even) .loop-card-body{margin-left:0}}
</style>
