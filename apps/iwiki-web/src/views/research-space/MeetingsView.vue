<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { researchSpaceApi } from '@/services/research-space-api';
import type { MeetingScheduleDto } from '@/types/research-space';
import { copyMeetingCode as copyMeetingCodeSafely, isPublicMeetingCurrent, meetingAccessLabel, meetingModeLabel, meetingTimeLabel } from './meetings-view-model';

const meetings = ref<MeetingScheduleDto[]>([]);
const loading = ref(true);
const error = ref(false);
const professorFilter = ref('');
const groupFilter = ref('');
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

onMounted(loadMeetings);
</script>

<template>
  <div class="research-page">
    <header class="research-page__header">
      <h1>组会橱窗</h1>
      <p>查看公开组会的讨论主题、时间与参与方式。</p>
    </header>

    <section v-if="!loading && !error && meetings.length" class="meeting-filters" aria-label="筛选组会">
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
        </div>
      </article>
    </section>
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; padding-bottom: 2rem; }
.research-page__header { margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
.meeting-filters { display: flex; flex-wrap: wrap; gap: 0.75rem; margin: 1.25rem 0 1.5rem; }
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
@media (max-width: 720px) { .meeting-grid { grid-template-columns: minmax(0, 1fr); } .meeting-card { padding: 1rem; } }
</style>
