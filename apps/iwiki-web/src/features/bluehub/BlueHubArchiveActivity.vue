<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { heritageApi } from './api';
import { archiveContent, archiveLabel } from './archive-display';
import { useHeritageSession } from './store';
import type { ArchivedEntry } from './types';

const route = useRoute();
const router = useRouter();
const session = useHeritageSession();
const entry = ref<ArchivedEntry>();
const organizationId = ref('');
const loading = ref(true);
const error = ref('');
let requestId = 0;

async function load() {
  const current = ++requestId;
  const personId = String(route.params.personId || '');
  const entryId = String(route.params.entryId || '');
  entry.value = undefined;
  organizationId.value = '';
  error.value = '';
  loading.value = true;
  if (!session.state.loaded) return;
  if (!personId || !entryId) {
    error.value = '未找到这条历史活动。';
    loading.value = false;
    return;
  }
  try {
    // 沿用档案接口的服务端权限检查，只呈现明确选中的活动条目。
    const result = await heritageApi.archivedTimeline(personId);
    if (current !== requestId) return;
    organizationId.value = result.person.organizationId;
    const selected = result.entries.find(item => item.id === entryId);
    if (selected) entry.value = selected;
    else error.value = '未找到这条历史活动，可能已被调整或移除。';
  } catch (cause) {
    if (current === requestId) error.value = cause instanceof Error ? cause.message : '历史活动载入失败，请稍后重试。';
  } finally {
    if (current === requestId) loading.value = false;
  }
}
function goBack() {
  if (router.options.history.state.back) router.back();
  else void router.push({ name: 'bluehub-atlas', params: { orgId: organizationId.value || undefined } });
}
watch(() => [route.params.personId, route.params.entryId, session.state.loaded, session.state.user.id,
  session.state.isTeacher, session.state.isPlatformAdmin, session.state.memberships, session.state.linkedProfiles], load, { immediate: true });
onBeforeUnmount(() => { ++requestId; });
</script>

<template>
  <div class="archive-activity-page">
    <button class="back-link" type="button" @click="goBack">← 返回上级</button>
    <div v-if="loading" class="bh-empty" role="status">正在载入历史活动…</div>
    <section v-else-if="error" class="bh-empty" role="alert">
      <h1>历史活动暂时无法载入</h1><p>{{ error }}</p>
      <button class="bh-button" type="button" @click="load">重试</button>
    </section>
    <article v-else-if="entry" class="archive-activity bh-card">
      <header>
        <p class="bh-eyebrow">历史活动</p>
        <h1 class="bh-heading">{{ archiveLabel(entry.title) }}</h1>
        <time v-if="entry.date" :datetime="entry.date">{{ archiveLabel(entry.dateLabel) }}</time>
        <span v-else class="archive-activity-date">{{ archiveLabel(entry.dateLabel) }}</span>
      </header>
      <p class="archive-activity-content">{{ archiveContent(entry.content) }}</p>
      <details v-if="entry.sources.length" open>
        <summary>文件来源（{{ entry.sources.length }}）</summary>
        <ul><li v-for="source in entry.sources" :key="source.sha256 + source.locator">
          <RouterLink v-if="source.documentId" class="source-doc" :to="{ name: 'bluehub-archive-doc', params: { docId: source.documentId } }">
            <strong>{{ archiveLabel(source.file) }} ↗</strong><span>查看原文</span>
          </RouterLink>
          <strong v-else>{{ archiveLabel(source.file) }}</strong>
          <p>{{ archiveLabel(source.locator) }}</p>
        </li></ul>
      </details>
    </article>
  </div>
</template>

<style scoped>
.archive-activity-page{display:grid;gap:24px;max-width:1040px;margin:auto}.back-link{justify-self:start;background:none;border:0;padding:0;font-size:13px;color:var(--bh-muted);cursor:pointer}.back-link:hover{color:var(--bh-blue)}.archive-activity{padding:32px;min-width:0}.archive-activity h1{margin:12px 0;overflow-wrap:anywhere}.archive-activity time,.archive-activity-date{font-size:13px;color:var(--bh-muted)}.archive-activity-content{white-space:pre-wrap;line-height:1.9;overflow-wrap:anywhere;margin:24px 0}.archive-activity details{margin-top:24px;font-size:13px;color:var(--bh-muted)}.archive-activity summary{cursor:pointer}.archive-activity li{overflow-wrap:anywhere;margin-top:12px}.source-doc{display:grid;gap:3px;text-decoration:none;color:var(--bh-blue)}.source-doc:hover strong{text-decoration:underline}.source-doc span{font-size:11px;color:var(--bh-muted)}@media(max-width:600px){.archive-activity{padding:20px}}
</style>
