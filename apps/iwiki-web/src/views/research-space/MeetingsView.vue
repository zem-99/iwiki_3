<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { researchSpaceApi } from '@/services/research-space-api';
import type { MeetingScheduleDto, ResearchGroupDto } from '@/types/research-space';
import { copyMeetingCode as copyMeetingCodeSafely, isPublicMeetingVisible, meetingCalendarFilename, meetingCalendarIcs, meetingModeLabel, meetingOccursToday } from './meetings-view-model';

const meetings = ref<MeetingScheduleDto[]>([]);
const meetingGroups = ref<ResearchGroupDto[]>([]);
const canPublishMeeting = ref(false);
const loading = ref(true);
const error = ref(false);
const professorFilter = ref('');
const groupFilter = ref('');
const timeScope = ref<'today' | 'week'>('week');
const selectedMeeting = ref<MeetingScheduleDto | null>(null);
const detailLoading = ref(false);
const detailError = ref(false);
const copiedMeetingId = ref('');
const copyFailedMeetingId = ref('');
const editingMeeting = ref<MeetingScheduleDto | null>(null);
const creatingMeeting = ref(false);
const meetingActionError = ref('');
const savingMeeting = ref(false);
const meetingForm = ref({ groupId: '', subgroupName: '', topic: '', validFrom: '', weekday: 1, startTime: '', endTime: '', meetingMode: 'online' as MeetingScheduleDto['meetingMode'], location: '', meetingCode: '', joinUrl: '', joinNote: '', audienceNote: '', isPublic: true });
let copyFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

const professors = computed(() => {
  const unique = new Map<string, string>();
  meetings.value.forEach(({ professor }) => { if (professor) unique.set(professor.id, professor.name); });
  return [...unique].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
});
const groups = computed(() => {
  const unique = new Map<string, string>();
  meetings.value.forEach(({ group }) => unique.set(group.id, group.name));
  return [...unique].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
});
const visibleMeetings = computed(() => meetings.value.filter((meeting) =>
  (!professorFilter.value || meeting.professor?.id === professorFilter.value)
  && (!groupFilter.value || meeting.group.id === groupFilter.value)
  && (timeScope.value === 'week' || meetingOccursToday(meeting))
));

async function loadMeetings() {
  loading.value = true;
  error.value = false;
  try {
    const firstPage = await researchSpaceApi.getMeetings({ page: 1, pageSize: 100 });
    const items = [...firstPage.items];
    for (let page = 2; page <= firstPage.totalPages; page += 1) {
      const result = await researchSpaceApi.getMeetings({ page, pageSize: 100 });
      items.push(...result.items);
    }
    // 橱窗口径：未结束的公开组会都要展示（含尚未开始的排期）；
    // 防御性兜底，避免过期数据误入列表。
    const today = new Date().toISOString().slice(0, 10);
    meetings.value = items.filter((meeting) => isPublicMeetingVisible(meeting, today));
  } catch {
    error.value = true;
    meetings.value = [];
  } finally {
    loading.value = false;
  }
}

async function copyMeetingCode(meeting: MeetingScheduleDto, event: MouseEvent) {
  try {
    await copyMeetingCodeSafely(meeting.meetingCode ?? '', event, navigator.clipboard);
    copiedMeetingId.value = meeting.id;
    copyFailedMeetingId.value = '';
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = setTimeout(() => { copiedMeetingId.value = ''; }, 1800);
  } catch {
    copiedMeetingId.value = '';
    copyFailedMeetingId.value = meeting.id;
  }
}

async function openMeetingDetails(meeting: MeetingScheduleDto) {
  selectedMeeting.value = meeting;
  detailLoading.value = true;
  detailError.value = false;
  try {
    selectedMeeting.value = await researchSpaceApi.getMeeting(meeting.id);
  } catch {
    detailError.value = true;
  } finally {
    detailLoading.value = false;
  }
}

function closeMeetingDetails() {
  selectedMeeting.value = null;
  detailError.value = false;
}

async function loadMeetingPermissionsAndGroups() {
  try {
    const [capabilities, groupPage] = await Promise.all([
      researchSpaceApi.getCapabilities(),
      researchSpaceApi.getResearchGroups({ page: 1, pageSize: 100, status: 'active' }),
    ]);
    canPublishMeeting.value = capabilities.canPublishMeeting;
    meetingGroups.value = groupPage.items;
  } catch {
    // A public meeting list remains usable when the signed-in capability lookup fails.
    canPublishMeeting.value = false;
    meetingGroups.value = [];
  }
}

function openMeetingEditor(meeting: MeetingScheduleDto) {
  meetingActionError.value = '';
  editingMeeting.value = meeting;
  meetingForm.value = {
    groupId: meeting.group.id,
    subgroupName: meeting.subgroupName,
    topic: meeting.topic,
    validFrom: meeting.validFrom ?? '',
    weekday: meeting.weekday,
    startTime: meeting.startTime,
    endTime: meeting.endTime,
    meetingMode: meeting.meetingMode,
    location: meeting.location ?? '',
    meetingCode: meeting.meetingCode ?? '',
    joinUrl: meeting.joinUrl ?? '',
    joinNote: meeting.joinNote,
    audienceNote: meeting.audienceNote,
    isPublic: meeting.isPublic,
  };
}

function openMeetingCreator() {
  if (!canPublishMeeting.value) return;
  meetingActionError.value = '';
  creatingMeeting.value = true;
  meetingForm.value = {
    groupId: meetingGroups.value[0]?.id ?? '', subgroupName: '', topic: '', validFrom: '', weekday: 1,
    startTime: '10:00', endTime: '11:00', meetingMode: 'online', location: '', meetingCode: '', joinUrl: '',
    joinNote: '', audienceNote: '', isPublic: true,
  };
}

function closeMeetingEditor() {
  editingMeeting.value = null;
  creatingMeeting.value = false;
  meetingActionError.value = '';
}

async function saveMeetingEditor() {
  const meeting = editingMeeting.value;
  if ((!meeting && !creatingMeeting.value) || savingMeeting.value) return;
  savingMeeting.value = true;
  meetingActionError.value = '';
  try {
    const payload = {
      groupId: meetingForm.value.groupId,
      professorId: meeting?.professor?.id ?? null,
      subgroupName: meetingForm.value.subgroupName,
      topic: meetingForm.value.topic,
      validFrom: meetingForm.value.validFrom || null,
      validUntil: meeting?.validUntil ?? null,
      weekday: Number(meetingForm.value.weekday),
      startTime: meetingForm.value.startTime,
      endTime: meetingForm.value.endTime,
      timezone: meeting?.timezone ?? 'Asia/Shanghai',
      meetingMode: meetingForm.value.meetingMode,
      location: meetingForm.value.location || null,
      meetingCode: meetingForm.value.meetingCode || null,
      joinUrl: meetingForm.value.joinUrl || null,
      joinNote: meetingForm.value.joinNote,
      audienceNote: meetingForm.value.audienceNote,
      isPublic: meetingForm.value.isPublic,
      status: meeting?.status ?? 'active',
    };
    if (meeting) await researchSpaceApi.updateMeeting(meeting.id, { ...payload, expectedVersion: meeting.version });
    else await researchSpaceApi.createMeeting(payload);
    closeMeetingEditor();
    await loadMeetings();
  } catch (error) {
    meetingActionError.value = error instanceof Error ? error.message : '组会保存失败，请稍后重试。';
  } finally {
    savingMeeting.value = false;
  }
}

async function deactivateMeeting(meeting: MeetingScheduleDto) {
  if (!meeting.canEdit || !window.confirm(`确认撤销“${meetingTitle(meeting)}”吗？撤销后将不再在公开组会橱窗显示。`)) return;
  meetingActionError.value = '';
  try {
    await researchSpaceApi.deactivateMeeting(meeting.id, meeting.version);
    if (selectedMeeting.value?.id === meeting.id) closeMeetingDetails();
    await loadMeetings();
  } catch (error) {
    meetingActionError.value = error instanceof Error ? error.message : '组会撤销失败，请稍后重试。';
  }
}

function addMeetingToCalendar(meeting: MeetingScheduleDto) {
  const blob = new Blob([meetingCalendarIcs(meeting)], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = meetingCalendarFilename(meeting);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 0);
}

function meetingDateTimeLabel(meeting: MeetingScheduleDto) {
  return `${meeting.validFrom || '日期待定'} · ${meeting.startTime}–${meeting.endTime}`;
}

function meetingTimezoneLabel(timezone: string) {
  return timezone === 'Asia/Shanghai' ? 'GMT+8' : timezone;
}

function meetingTitle(meeting: MeetingScheduleDto) {
  return meeting.subgroupName || meeting.group.name;
}

function handleEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && selectedMeeting.value) closeMeetingDetails();
}

onMounted(() => {
  loadMeetings();
  loadMeetingPermissionsAndGroups();
  window.addEventListener('keydown', handleEscape);
});
onBeforeUnmount(() => window.removeEventListener('keydown', handleEscape));
</script>

<template>
  <div class="research-page">
    <header class="research-page__header">
      <div><h1>组会橱窗</h1><p>查看公开组会的讨论主题、时间与参与方式。</p></div>
      <button v-if="canPublishMeeting" type="button" class="meeting-create" @click="openMeetingCreator">发布组会</button>
    </header>

    <section v-if="!loading && !error && meetings.length" class="meeting-filters" aria-label="筛选组会">
      <div class="meeting-scope" role="group" aria-label="组会时间范围">
        <button type="button" :class="{ active: timeScope === 'today' }" @click="timeScope = 'today'">今天</button>
        <button type="button" :class="{ active: timeScope === 'week' }" @click="timeScope = 'week'">本周</button>
      </div>
      <label class="meeting-filters__field">
        <span>导师</span>
        <select v-model="professorFilter" aria-label="按导师筛选">
          <option value="">全部导师</option>
          <option v-for="professor in professors" :key="professor.id" :value="professor.id">{{ professor.name }}</option>
        </select>
      </label>
      <label class="meeting-filters__field">
        <span>课题组 / 实验室</span>
        <select v-model="groupFilter" aria-label="按课题组筛选">
          <option value="">全部课题组</option>
          <option v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}</option>
        </select>
      </label>
    </section>

    <ResearchState v-if="loading" kind="loading" title="正在加载公开组会" />
    <ResearchState v-else-if="error" kind="error" title="组会暂时无法加载" description="请检查网络后重试。" @retry="loadMeetings" />
    <ResearchState v-else-if="!meetings.length" kind="empty" title="暂无公开组会" description="公开排期准备完成后会在这里展示。" />
    <ResearchState v-else-if="!visibleMeetings.length" kind="empty" title="暂无符合条件的组会" description="试试更改导师或课题组筛选。" />

    <section v-else class="meeting-grid" aria-label="公开组会列表">
      <article v-for="meeting in visibleMeetings" :key="meeting.id" class="meeting-card">
        <div class="meeting-card__topline">
          <h2>{{ meetingTitle(meeting) }}</h2>
          <span class="meeting-card__badge">公开旁听</span>
        </div>
        <p class="meeting-card__professor">
          {{ meeting.group.name }}<span v-if="meeting.professor"> · {{ meeting.professor.name }}<template v-if="meeting.professor.title"> {{ meeting.professor.title }}</template></span>
        </p>
        <div class="meeting-card__agenda"><span>会议简介</span><p>{{ meeting.topic || meeting.joinNote || '会议简介待补充。' }}</p></div>

        <div class="meeting-card__time">
          <span class="meeting-card__eyebrow">会议时间</span>
          <strong>{{ meetingDateTimeLabel(meeting) }}</strong>
          <span class="meeting-card__timezone">{{ meetingTimezoneLabel(meeting.timezone) }}</span>
        </div>

        <dl class="meeting-card__details">
          <div><dt>平台</dt><dd>{{ meeting.location || meetingModeLabel(meeting.meetingMode) }}</dd></div>
        </dl>

        <div class="meeting-card__access">
          <div v-if="meeting.meetingCode" class="meeting-code">
            <div><span class="meeting-card__eyebrow">会议号</span><strong>{{ meeting.meetingCode }}</strong></div>
            <button type="button" class="meeting-code__copy" @click="copyMeetingCode(meeting, $event)">
              {{ copiedMeetingId === meeting.id ? '已复制' : '复制会议号' }}
            </button>
          </div>
          <span v-if="copyFailedMeetingId === meeting.id" class="meeting-card__copy-error" role="status">复制失败，请手动选择会议号复制</span>
          <a v-if="meeting.joinUrl" class="meeting-card__join" :href="meeting.joinUrl" target="_blank" rel="noopener noreferrer" @click.stop>
            进入会议<span aria-hidden="true">↗</span>
          </a>
          <span v-if="!meeting.meetingCode && !meeting.joinUrl" class="meeting-card__no-access">会议号：暂未提供</span>
          <div v-if="meeting.canEdit" class="meeting-card__manage">
            <button type="button" @click="openMeetingEditor(meeting)">编辑组会</button>
            <button type="button" class="meeting-card__withdraw" @click="deactivateMeeting(meeting)">撤销组会</button>
          </div>
        </div>
      </article>
    </section>

    <div v-if="selectedMeeting" class="meeting-dialog-backdrop" @click.self="closeMeetingDetails">
      <section class="meeting-dialog" role="dialog" aria-modal="true" aria-labelledby="meeting-dialog-title">
        <button type="button" class="meeting-dialog__close" aria-label="关闭组会详情" @click="closeMeetingDetails">×</button>
        <span class="meeting-card__eyebrow">{{ selectedMeeting.group.name }}</span>
        <h2 id="meeting-dialog-title">{{ selectedMeeting.subgroupName || selectedMeeting.group.name }}</h2>
        <ResearchState v-if="detailLoading" kind="loading" title="正在加载组会详情" />
        <ResearchState v-else-if="detailError" kind="error" title="详情暂时无法更新" description="当前仍展示列表中的公开信息。" @retry="openMeetingDetails(selectedMeeting)" />
        <template v-if="!detailLoading">
          <p class="meeting-dialog__topic">{{ selectedMeeting.topic || '讨论主题待更新' }}</p>
          <dl class="meeting-dialog__details">
            <div><dt>导师</dt><dd>{{ selectedMeeting.professor?.name || '导师信息暂未提供' }}</dd></div>
            <div><dt>会议时间</dt><dd>{{ meetingDateTimeLabel(selectedMeeting) }}（{{ selectedMeeting.timezone }}）</dd></div>
            <div><dt>会议方式</dt><dd>{{ meetingModeLabel(selectedMeeting.meetingMode) }}</dd></div>
            <div v-if="selectedMeeting.location"><dt>地点</dt><dd>{{ selectedMeeting.location }}</dd></div>
            <div v-if="selectedMeeting.audienceNote"><dt>旁听说明</dt><dd>{{ selectedMeeting.audienceNote }}</dd></div>
            <div v-if="selectedMeeting.joinNote"><dt>参与说明</dt><dd>{{ selectedMeeting.joinNote }}</dd></div>
            <div v-if="selectedMeeting.meetingCode"><dt>会议号</dt><dd>{{ selectedMeeting.meetingCode }}</dd></div>
          </dl>
          <div class="meeting-dialog__actions">
            <button type="button" @click="addMeetingToCalendar(selectedMeeting)">添加到日历</button>
            <a v-if="selectedMeeting.joinUrl" :href="selectedMeeting.joinUrl" target="_blank" rel="noopener noreferrer">打开会议入口 ↗</a>
          </div>
        </template>
      </section>
    </div>

    <div v-if="editingMeeting || creatingMeeting" class="meeting-dialog-backdrop" @click.self="closeMeetingEditor">
      <form class="meeting-editor" @submit.prevent="saveMeetingEditor">
        <div class="meeting-editor__head"><div><span>组会橱窗</span><h2>{{ creatingMeeting ? '发布组会' : '编辑组会' }}</h2></div><button type="button" aria-label="关闭组会编辑器" @click="closeMeetingEditor">×</button></div>
        <label>课题组 / 实验室<select v-model="meetingForm.groupId" required><option value="" disabled>请选择课题组 / 实验室</option><option v-for="group in meetingGroups" :key="group.id" :value="group.id">{{ group.name }}</option></select></label>
        <label>组会名称<input v-model="meetingForm.subgroupName" maxlength="200" /></label>
        <label>会议议程 / 说明<textarea v-model="meetingForm.topic" maxlength="1000" /></label>
        <div class="meeting-editor__grid"><label>日期<input v-model="meetingForm.validFrom" type="date" /></label><label>星期<select v-model.number="meetingForm.weekday"><option v-for="day in 7" :key="day" :value="day">周{{ ['一','二','三','四','五','六','日'][day - 1] }}</option></select></label><label>开始时间<input v-model="meetingForm.startTime" type="time" required /></label><label>结束时间<input v-model="meetingForm.endTime" type="time" required /></label></div>
        <div class="meeting-editor__grid"><label>会议方式<select v-model="meetingForm.meetingMode"><option value="online">线上</option><option value="offline">线下</option><option value="hybrid">线上 + 线下</option></select></label><label>地点 / 平台<input v-model="meetingForm.location" maxlength="500" /></label><label>会议号<input v-model="meetingForm.meetingCode" maxlength="200" /></label><label>会议链接<input v-model="meetingForm.joinUrl" type="url" /></label></div>
        <label>参与说明<textarea v-model="meetingForm.joinNote" maxlength="2000" /></label>
        <label>旁听说明<textarea v-model="meetingForm.audienceNote" maxlength="2000" /></label>
        <label class="meeting-editor__check"><input v-model="meetingForm.isPublic" type="checkbox" />公开旁听</label>
        <p v-if="meetingActionError" class="meeting-editor__error" role="alert">{{ meetingActionError }}</p>
        <div class="meeting-editor__actions"><button type="submit" :disabled="savingMeeting || !meetingForm.groupId">{{ savingMeeting ? '正在保存…' : creatingMeeting ? '发布组会' : '保存修改' }}</button><button type="button" @click="closeMeetingEditor">取消</button></div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; padding-bottom: 2rem; }
.research-page__header { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
.meeting-create { min-height: 2.6rem; padding: 0.5rem 0.85rem; border: 1px solid var(--iwiki-primary); border-radius: var(--iwiki-radius); background: var(--iwiki-primary); color: #fff; font: inherit; font-size: .875rem; font-weight: 600; cursor: pointer; white-space: nowrap; }
.meeting-filters { display: flex; flex-wrap: wrap; gap: 0.75rem; margin: 1.25rem 0 1.5rem; }
.meeting-scope { display: flex; align-self: flex-end; padding: 0.2rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); }
.meeting-scope button { min-height: 2.3rem; padding: 0.4rem 0.8rem; border: 0; border-radius: calc(var(--iwiki-radius) - 2px); background: transparent; color: var(--iwiki-fg-secondary); font: inherit; cursor: pointer; }
.meeting-scope button.active { background: var(--iwiki-primary); color: #fff; }
.meeting-filters__field { display: grid; gap: 0.35rem; min-width: min(100%, 13rem); color: var(--iwiki-fg-secondary); font-size: 0.8125rem; }
.meeting-filters__field select { min-height: 2.75rem; padding: 0.5rem 2.25rem 0.5rem 0.75rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; }
.meeting-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
.meeting-card { min-width: 0; padding: 1.25rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); box-shadow: 0 2px 10px rgb(15 23 42 / 4%); }
.meeting-card__topline { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem; }
.meeting-card__group { color: var(--iwiki-fg); font-size: 1.125rem; font-weight: 700; line-height: 1.35; }
.meeting-card__badge { flex: none; padding: 0.25rem 0.55rem; border-radius: 999px; background: color-mix(in srgb, var(--iwiki-primary) 10%, var(--iwiki-card)); color: var(--iwiki-primary); font-size: 0.75rem; }
.meeting-card__badge--upcoming { background: #eef8f3; color: #2f7d5d; }
.meeting-card__professor { margin: 0.45rem 0 1rem; color: var(--iwiki-fg-secondary); font-size: 0.875rem; }
.meeting-card h2 { margin: 0; color: var(--iwiki-fg); font-size: 1.125rem; }
.meeting-card__topic { margin: 0.4rem 0 1rem; color: var(--iwiki-fg-secondary); line-height: 1.6; overflow-wrap: anywhere; }
.meeting-card__time { display: grid; gap: 0.25rem; margin: 1rem 0; padding: 0.85rem 1rem; border-radius: var(--iwiki-radius); background: color-mix(in srgb, var(--iwiki-primary) 6%, var(--iwiki-card)); }
.meeting-card__eyebrow { display: block; color: var(--iwiki-fg-secondary); font-size: 0.75rem; }
.meeting-card__time strong { color: var(--iwiki-fg); font-size: 1.125rem; }
.meeting-card__timezone { color: var(--iwiki-fg-secondary); font-size: 0.75rem; }
.meeting-card__details { display: grid; gap: 0.7rem; margin: 0; }
.meeting-card__details div { display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: 0.5rem; }
.meeting-card__details dt { color: var(--iwiki-fg-secondary); font-size: 0.8125rem; }
.meeting-card__details dd { min-width: 0; margin: 0; color: var(--iwiki-fg); font-size: 0.875rem; overflow-wrap: anywhere; }
.meeting-card__access { display: grid; gap: 0.75rem; margin-top: 1.1rem; padding-top: 1rem; border-top: 1px solid var(--iwiki-border); }
.meeting-code { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
.meeting-code strong { display: block; margin-top: 0.2rem; color: var(--iwiki-fg); font-size: 1rem; letter-spacing: 0.04em; overflow-wrap: anywhere; }
.meeting-code__copy { flex: none; min-height: 2.75rem; padding: 0.5rem 0.85rem; border: 1px solid var(--iwiki-primary); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-primary); font: inherit; font-size: 0.8125rem; cursor: pointer; }
.meeting-code__copy:hover { background: color-mix(in srgb, var(--iwiki-primary) 7%, var(--iwiki-card)); }
.meeting-code__copy:focus-visible, .meeting-card__join:focus-visible, .meeting-filters__field select:focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 2px; }
.meeting-card__join { display: flex; min-height: 2.75rem; align-items: center; justify-content: center; gap: 0.5rem; border-radius: var(--iwiki-radius); background: var(--iwiki-primary); color: #fff; font-size: 0.875rem; font-weight: 600; text-decoration: none; }
.meeting-card__no-access { color: var(--iwiki-fg-secondary); font-size: 0.8125rem; }
.meeting-card__copy-error { color: var(--iwiki-fg-secondary); font-size: 0.75rem; }
.meeting-card__manage { display: flex; flex-wrap: wrap; gap: .5rem; padding-top: .1rem; }
.meeting-card__manage button { min-height: 2.25rem; padding: .42rem .7rem; border: 1px solid var(--iwiki-primary); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-primary); font: inherit; font-size: .78rem; cursor: pointer; }
.meeting-card__manage .meeting-card__withdraw { border-color: #e3b6b6; color: #a43f3f; }
.meeting-card__actions, .meeting-dialog__actions { display: flex; flex-wrap: wrap; gap: 0.6rem; }
.meeting-card__actions button, .meeting-dialog__actions button, .meeting-dialog__actions a { min-height: 2.5rem; padding: 0.5rem 0.75rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; font-size: 0.8125rem; text-decoration: none; cursor: pointer; }
.meeting-dialog-backdrop { position: fixed; z-index: 120; inset: 0; display: grid; place-items: center; padding: 1rem; background: rgb(15 23 42 / 45%); }
.meeting-dialog { position: relative; width: min(100%, 36rem); max-height: min(90vh, 44rem); overflow: auto; padding: 1.5rem; border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); box-shadow: 0 24px 60px rgb(15 23 42 / 24%); }
.meeting-dialog h2 { margin: 0.35rem 2rem 1rem 0; color: var(--iwiki-fg); }
.meeting-dialog__close { position: absolute; top: 0.75rem; right: 0.75rem; width: 2.5rem; height: 2.5rem; border: 0; border-radius: 50%; background: transparent; color: var(--iwiki-fg-secondary); font-size: 1.5rem; cursor: pointer; }
.meeting-dialog__topic { color: var(--iwiki-fg-secondary); line-height: 1.6; }
.meeting-dialog__details { display: grid; gap: 0.75rem; margin: 1.25rem 0; }
.meeting-dialog__details div { display: grid; grid-template-columns: 5rem minmax(0, 1fr); gap: 0.75rem; }
.meeting-dialog__details dt { color: var(--iwiki-fg-secondary); }
.meeting-dialog__details dd { margin: 0; color: var(--iwiki-fg); overflow-wrap: anywhere; }
.meeting-editor { width: min(100%, 42rem); max-height: min(92vh, 54rem); overflow: auto; padding: 1.35rem; border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); box-shadow: 0 24px 60px rgb(15 23 42 / 24%); }
.meeting-editor__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; margin-bottom: 1rem; }.meeting-editor__head span { color: var(--iwiki-primary); font-size: .75rem; font-weight: 700; }.meeting-editor__head h2 { margin: .25rem 0 0; font-size: 1.2rem; }.meeting-editor__head button { width: 2.5rem; height: 2.5rem; border: 0; border-radius: 50%; background: transparent; color: var(--iwiki-fg-secondary); font-size: 1.5rem; cursor: pointer; }
.meeting-editor>label, .meeting-editor__grid>label { display: grid; gap: .35rem; margin: .75rem 0; color: var(--iwiki-fg); font-size: .84rem; font-weight: 600; }.meeting-editor input:not([type="checkbox"]), .meeting-editor textarea, .meeting-editor select { box-sizing: border-box; width: 100%; min-height: 2.55rem; padding: .55rem .65rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-bg); color: var(--iwiki-fg); font: inherit; font-weight: 400; }.meeting-editor textarea { min-height: 4.6rem; resize: vertical; }.meeting-editor__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 .75rem; }.meeting-editor__check { display: flex !important; align-items: center; gap: .45rem; }.meeting-editor__error { margin: .75rem 0; color: #a43f3f; font-size: .84rem; }.meeting-editor__actions { display: flex; justify-content: flex-end; gap: .6rem; margin-top: 1.25rem; }.meeting-editor__actions button { min-height: 2.5rem; padding: .5rem .85rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; font-weight: 600; cursor: pointer; }.meeting-editor__actions button[type="submit"] { border-color: var(--iwiki-primary); background: var(--iwiki-primary); color: #fff; }.meeting-editor__actions button:disabled { opacity: .65; cursor: wait; }
@media (max-width: 720px) { .research-page__header { align-items: flex-start; } .meeting-grid { grid-template-columns: minmax(0, 1fr); } .meeting-card { padding: 1rem; } .meeting-scope { width: 100%; } .meeting-scope button { flex: 1; } .meeting-filters__field { flex: 1 1 100%; } .meeting-dialog, .meeting-editor { padding: 1.25rem; } .meeting-editor__grid { grid-template-columns: 1fr; } }
.research-page{width:min(100%,1020px);color:#25334b}.research-page__header h1{color:#25334b;font-size:24px}.research-page__header p{color:#8490a3;font-size:13px}.meeting-filters{padding:12px;border:1px solid #e8edf3;border-radius:9px;background:#f7f9fc}.meeting-scope,.meeting-filters__field select{border-color:#dfe6ef;border-radius:7px;background:#fff}.meeting-scope button{font-size:11px}.meeting-scope button.active{background:#3567d5}.meeting-grid{gap:14px;align-items:stretch}.meeting-card{display:flex;min-height:410px;flex-direction:column;padding:22px;border-color:#e4eaf3;border-radius:9px;box-shadow:0 5px 18px rgba(50,82,126,.06)}.meeting-card__topline{align-items:flex-start}.meeting-card__topline h2{position:relative;margin:0;padding-left:15px;color:#344d70;font-size:17px;line-height:1.55}.meeting-card__topline h2::before{content:'';position:absolute;top:.63em;left:0;width:6px;height:6px;border-radius:50%;background:#3567d5}.meeting-card__badge{border-radius:4px;background:#edf4ff;color:#3567b7;font-size:9px;white-space:nowrap}.meeting-card__professor{margin:6px 0 15px;padding-left:15px;color:#8490a3;font-size:10px}.meeting-card__agenda{min-height:78px;margin-bottom:14px;padding:13px 15px;border-left:2px solid #a7bddb;background:#fafcff}.meeting-card__agenda>span{display:block;margin-bottom:5px;color:#59708f;font-size:9px;font-weight:700}.meeting-card__agenda p{margin:0;color:#718198;font-size:11px;line-height:1.75}.meeting-card__agenda p+p{margin-top:4px}.meeting-card__time{padding:13px 15px;border:1px solid #e6edf7;border-radius:7px;background:#f7faff}.meeting-card__time strong{color:#3567b7;font-size:16px}.meeting-card__eyebrow,.meeting-card__timezone{font-size:9px}.meeting-card__details dt,.meeting-card__details dd{font-size:11px}.meeting-card__access{margin-top:auto;padding:14px;border:0;border-radius:7px;background:#f7f9fc}.meeting-code__copy{min-height:36px;border-color:#3567d5;border-radius:6px;color:#3567d5;font-size:10px}.meeting-card__join{min-height:40px;border-radius:6px;background:#3567d5;font-size:11px}.meeting-card__no-access{color:#7790b4;font-size:11px}
</style>
