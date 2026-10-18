<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import ArchiveAccountBinding from './ArchiveAccountBinding.vue';
import { heritageApi } from './api';
import { useHeritageSession } from './store';
import type { ArchivedEntry, ArchivedPerson } from './types';

const route = useRoute();
const session = useHeritageSession();
const person = ref<ArchivedPerson>();
const entries = ref<ArchivedEntry[]>([]);
const error = ref('');
const loading = ref(false);
const labels = { planned: '计划分工 · 待确认完成情况', reported: '文件记载', authored: '署名成果' };
let requestId = 0;
async function load() {
  const current = ++requestId;
  person.value = undefined; entries.value = []; error.value = ''; loading.value = true;
  try {
    const data = await heritageApi.archivedTimeline(String(route.params.personId || ''));
    if (current === requestId) { person.value = data.person; entries.value = data.entries; }
  } catch (cause) {
    if (current === requestId) error.value = cause instanceof Error ? cause.message : '历史档案载入失败';
  } finally { if (current === requestId) loading.value = false; }
}
watch(() => route.params.personId, load, { immediate: true });
</script>

<template>
  <div class="archive-page">
    <RouterLink :to="{ name: 'bluehub-atlas', params: { orgId: person?.organizationId } }">← 组织图谱</RouterLink>
    <div v-if="loading" class="bh-empty" role="status">正在载入历史时间轴…</div>
    <section v-else-if="error" class="bh-empty"><h1>历史档案暂时无法载入</h1><p>{{ error }}</p><button class="bh-button" @click="load">重试</button></section>
    <template v-else-if="person">
      <header class="archive-hero bh-card">
        <p class="bh-eyebrow">成员档案 · {{ person.linkedUserId ? '已绑定账号' : '待绑定账号' }}</p>
        <h1 class="bh-heading">{{ person.name }}的时间轴</h1>
        <p>{{ session.organizationName(person.organizationId) }} · {{ person.contextLabel }}</p>
        <p class="bh-lead">岗位、任期与工作记录依据组织资料整理，共 {{ entries.length }} 条，推定部分已标注。</p>
        <small v-if="person.linkedUserId">已连接账号：{{ person.linkedUserName }}</small>
        <small v-else>账号待绑定，成员岗位与时间轴已保留。</small>
        <ArchiveAccountBinding :person="person" @bound="person={...person,...$event}; session.loadSession()" />
      </header>
      <section class="archive-timeline" aria-label="历史时间轴">
        <article v-for="entry in entries" :key="entry.id" class="archive-entry bh-card">
          <div class="archive-entry-meta"><time v-if="entry.date" :datetime="entry.date">{{ entry.dateLabel }}</time><span v-else>{{ entry.dateLabel }}</span><span>{{ labels[entry.evidenceKind] }}</span></div>
          <h2>{{ entry.title }}</h2>
          <p class="archive-entry-content">{{ entry.content }}</p>
          <details><summary>查看文件来源（{{ entry.sources.length }}）</summary><ul><li v-for="source in entry.sources" :key="source.sha256 + source.locator"><strong>{{ source.file }}</strong><p>{{ source.locator }}</p></li></ul></details>
        </article>
      </section>
    </template>
  </div>
</template>

<style scoped>
.archive-page { display: grid; gap: 24px; max-width: 1040px; margin: auto; }
.archive-hero { padding: 32px; }
.archive-hero .bh-heading { margin: 12px 0; }
.archive-hero small { color: var(--bh-muted, #65728a); }
.archive-timeline { border-left: 2px solid #d9e4f6; padding-left: 24px; display: grid; gap: 20px; }
.archive-entry { padding: 26px; position: relative; }
.archive-entry::before { content: ''; position: absolute; top: 30px; left: -31px; width: 10px; height: 10px; border-radius: 50%; background: #4679df; border: 2px solid white; }
.archive-entry h2 { font-size: 20px; margin: 14px 0; }
.archive-entry-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; color: #526a94; font-size: 13px; }
.archive-entry-content { white-space: pre-wrap; line-height: 1.9; overflow-wrap: anywhere; }
details { margin-top: 20px; font-size: 13px; color: #65728a; }
summary { cursor: pointer; }
li { overflow-wrap: anywhere; margin-top: 12px; }
@media (max-width: 600px) { .archive-hero, .archive-entry { padding: 20px; } .archive-timeline { padding-left: 16px; } .archive-entry::before { left: -23px; } }
</style>
