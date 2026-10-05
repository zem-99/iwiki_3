<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { researchSpaceApi } from '@/services/research-space-api';
import type { MeetingScheduleDto } from '@/types/research-space';
import { copyMeetingCode as copyMeetingCodeSafely, isPublicMeetingCurrent, meetingAccessLabel, meetingCalendarFilename, meetingCalendarIcs, meetingModeLabel, meetingOccursToday, meetingTimeLabel } from './meetings-view-model';

const meetings = ref<MeetingScheduleDto[]>([]);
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
    // The public API enforces this rule; keep the interface defensive if a
    // stale or misconfigured server returns an out-of-contract schedule.
    const today = new Date().toISOString().slice(0, 10);
    meetings.value = items.filter((meeting) => isPublicMeetingCurrent(meeting, today));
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

function addMeetingToCalendar(meeting: MeetingScheduleDto) {
  const blob = new Blob([meetingCalendarIcs(meeting)], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = meetingCalendarFilename(meeting);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 0);
}

function handleEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && selectedMeeting.value) closeMeetingDetails();
}

onMounted(() => {
  loadMeetings();
  window.addEventListener('keydown', handleEscape);
});
onBeforeUnmount(() => window.removeEventListener('keydown', handleEscape));
</script>

<template>
  <div class="research-page">
    <header class="research-page__header">
      <h1>组会橱窗</h1>
      <p>查看公开组会的讨论主题、时间与参与方式。</p>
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
          <span class="meeting-card__group">{{ meeting.group.name }}</span>
          <span class="meeting-card__badge">{{ meetingAccessLabel(meeting) }}</span>
        </div>
        <p class="meeting-card__professor">
          {{ meeting.professor?.name || '导师信息暂未提供' }}<span v-if="meeting.professor?.title"> · {{ meeting.professor.title }}</span>
        </p>
        <h2>{{ meeting.subgroupName || meeting.group.name }}</h2>
        <p class="meeting-card__topic">{{ meeting.topic || '讨论主题待更新' }}</p>

        <div class="meeting-card__time">
          <span class="meeting-card__eyebrow">每周固定时间</span>
          <strong>{{ meetingTimeLabel(meeting) }}</strong>
          <span class="meeting-card__timezone">{{ meeting.timezone }}</span>
        </div>

        <dl class="meeting-card__details">
          <div><dt>会议方式</dt><dd>{{ meetingModeLabel(meeting.meetingMode) }}</dd></div>
          <div v-if="meeting.location"><dt>会议地点</dt><dd>{{ meeting.location }}</dd></div>
          <div v-if="meeting.joinNote"><dt>参与说明</dt><dd>{{ meeting.joinNote }}</dd></div>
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
            打开会议入口<span aria-hidden="true">↗</span>
          </a>
          <span v-if="!meeting.meetingCode && !meeting.joinUrl" class="meeting-card__no-access">{{ meeting.location || '参与方式请查看组会说明' }}</span>
          <div class="meeting-card__actions">
            <button type="button" @click="openMeetingDetails(meeting)">查看详情</button>
            <button type="button" @click="addMeetingToCalendar(meeting)">添加到日历</button>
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
            <div><dt>固定时间</dt><dd>{{ meetingTimeLabel(selectedMeeting) }}（{{ selectedMeeting.timezone }}）</dd></div>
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
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; padding-bottom: 2rem; }
.research-page__header { margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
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
@media (max-width: 720px) { .meeting-grid { grid-template-columns: minmax(0, 1fr); } .meeting-card { padding: 1rem; } .meeting-scope { width: 100%; } .meeting-scope button { flex: 1; } .meeting-filters__field { flex: 1 1 100%; } .meeting-dialog { padding: 1.25rem; } }
</style>
