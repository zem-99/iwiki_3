<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ArchiveAccountBinding from './ArchiveAccountBinding.vue';
import { heritageApi } from './api';
import { archiveLabel, archiveContent } from './archive-display';
import { useHeritageSession } from './store';
import type { ArchivedEntry, ArchivedPerson, ArchivedEvaluationState, Rating } from './types';

const route = useRoute();
const router = useRouter();
const session = useHeritageSession();
const person = ref<ArchivedPerson>();
const entries = ref<ArchivedEntry[]>([]);
const error = ref('');
const loading = ref(false);
const RATING_CHOICES: Rating[] = ['优秀', '称职', '不称职'];
const evaluation = ref<ArchivedEvaluationState>();
const ratingBusy = ref(false);
const ratingError = ref('');
let requestId = 0;
async function load() {
  const current = ++requestId;
  person.value = undefined; entries.value = []; error.value = ''; loading.value = true;
  evaluation.value = undefined; ratingError.value = '';
  try {
    const data = await heritageApi.archivedTimeline(String(route.params.personId || ''));
    if (current === requestId) {
      person.value = data.person; entries.value = data.entries;
      loadEvaluation(current);
    }
  } catch (cause) {
    if (current === requestId) error.value = cause instanceof Error ? cause.message : '历史档案载入失败';
  } finally { if (current === requestId) loading.value = false; }
}
/** 评级属增量信息：载入失败或形状不符时静默降级，不打断时间轴阅读。 */
async function loadEvaluation(current: number) {
  try {
    const state = await heritageApi.archiveEvaluation(String(route.params.personId || ''));
    if (current === requestId && state && Array.isArray(state.evaluations) && typeof state.canRate === 'boolean')
      evaluation.value = state;
  } catch { if (current === requestId) evaluation.value = undefined; }
}
async function rate(rating: Rating) {
  if (!person.value || ratingBusy.value) return;
  ratingBusy.value = true; ratingError.value = '';
  try {
    evaluation.value = await heritageApi.rateArchivePerson(person.value.id, rating);
  } catch (cause) {
    ratingError.value = cause instanceof Error ? cause.message : '评级失败，请稍后重试';
  } finally { ratingBusy.value = false; }
}
/** 返回上级：从哪里进来就退回哪里；直达链接（无历史）时回组织图谱。 */
function goBack() {
  if (router.options.history.state.back) {
    router.back();
    return;
  }
  const orgId = person.value?.organizationId;
  void router.push(orgId ? { name: 'bluehub-atlas', params: { orgId } } : { name: 'bluehub-atlas' });
}
watch(() => route.params.personId, load, { immediate: true });
</script>

<template>
  <div class="archive-page">
    <button class="back-link" type="button" @click="goBack">← 返回上级</button>
    <div v-if="loading" class="bh-empty" role="status">正在载入历史时间轴…</div>
    <section v-else-if="error" class="bh-empty"><h1>历史档案暂时无法载入</h1><p>{{ error }}</p><button class="bh-button" @click="load">重试</button></section>
    <template v-else-if="person">
      <header class="archive-hero bh-card">
        <div v-if="evaluation" class="hero-rating">
          <details v-if="evaluation.canRate" class="rate-menu">
            <summary class="rate-trigger">
              {{ evaluation.mine ? `我的评级：${evaluation.mine.rating}` : '评级' }}
              <b aria-hidden="true">▾</b>
            </summary>
            <div class="rate-options" role="menu" aria-label="选择评级">
              <button v-for="choice in RATING_CHOICES" :key="choice" type="button" role="menuitemradio"
                :aria-checked="evaluation.mine?.rating === choice" :disabled="ratingBusy"
                :class="{ active: evaluation.mine?.rating === choice }" @click="rate(choice)">{{ choice }}</button>
            </div>
          </details>
          <p v-if="evaluation.evaluations.length" class="rate-summary">
            <span>教师评级</span>
            <b v-for="item in evaluation.evaluations" :key="item.teacherId">
              {{ item.rating }}<template v-if="item.teacherName"> · {{ item.teacherName }}</template>
            </b>
          </p>
          <p v-if="ratingError" class="rate-error" role="alert">{{ ratingError }}</p>
        </div>
        <p class="bh-eyebrow">成员档案 · {{ person.linkedUserId ? '已绑定账号' : '待绑定账号' }}</p>
        <h1 class="bh-heading">{{ person.name }}的时间轴</h1>
        <p>{{ session.organizationName(person.organizationId) }} · {{ archiveLabel(person.contextLabel) }}</p>
        <small v-if="person.linkedUserId">已连接账号：{{ person.linkedUserName }}</small>
        <ArchiveAccountBinding :person="person" @bound="person={...person,...$event}; session.loadSession()" />
      </header>
      <section class="archive-timeline" aria-label="历史时间轴">
        <article v-for="entry in entries" :key="entry.id" class="archive-entry bh-card">
          <div class="archive-entry-meta"><time v-if="entry.date" :datetime="entry.date">{{ archiveLabel(entry.dateLabel) }}</time><span v-else>{{ archiveLabel(entry.dateLabel) }}</span></div>
          <h2>{{ archiveLabel(entry.title) }}</h2>
          <p class="archive-entry-content">{{ archiveContent(entry.content) }}</p>
          <details><summary>查看文件来源（{{ entry.sources.length }}）</summary><ul>
            <li v-for="source in entry.sources" :key="source.sha256 + source.locator">
              <RouterLink v-if="source.documentId" class="source-doc" :to="{ name: 'bluehub-archive-doc', params: { docId: source.documentId } }">
                <strong>{{ archiveLabel(source.file) }} <b aria-hidden="true">↗</b></strong>
                <span>打开策划案文稿</span>
              </RouterLink>
              <template v-else><strong>{{ archiveLabel(source.file) }}</strong></template>
              <p>{{ archiveLabel(source.locator) }}</p>
            </li>
          </ul></details>
        </article>
      </section>
    </template>
  </div>
</template>

<style scoped>
.archive-page { display: grid; gap: 24px; max-width: 1040px; margin: auto; }
.back-link { justify-self: start; background: none; border: 0; padding: 0; font-size: 13px; color: #65728a; cursor: pointer; }
.back-link:hover { color: #1f335c; }
.archive-hero { padding: 32px; position: relative; }
.hero-rating { position: absolute; top: 26px; right: 30px; display: grid; justify-items: end; gap: 8px; max-width: 46%; }
.rate-menu { position: relative; }
.rate-trigger { list-style: none; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 999px; background: var(--bh-blue); color: #fff; font-size: 13px; font-weight: 600; }
.rate-trigger::-webkit-details-marker { display: none; }
.rate-options { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; display: grid; gap: 3px; min-width: 128px; padding: 5px; background: #fff; border: 1px solid #d9e4f6; border-radius: 12px; box-shadow: 0 14px 34px rgba(31, 51, 102, 0.16); }
.rate-options button { border: 0; background: transparent; text-align: left; padding: 8px 11px; border-radius: 8px; cursor: pointer; font-size: 13px; color: #1f335c; }
.rate-options button:hover { background: #eef4fd; }
.rate-options button.active { background: var(--bh-blue); color: #fff; }
.rate-options button:disabled { opacity: 0.6; cursor: default; }
.rate-summary { display: grid; gap: 3px; justify-items: end; text-align: right; font-size: 12px; color: #526a94; }
.rate-summary b { font-weight: 600; color: #1f335c; }
.rate-error { font-size: 12px; color: #a83a5e; }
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
.source-doc { display: grid; gap: 3px; text-decoration: none; color: inherit; }
.source-doc strong { color: var(--bh-blue); }
.source-doc:hover strong { text-decoration: underline; }
.source-doc span { font-size: 11px; color: #65728a; }
@media (max-width: 600px) { .archive-hero, .archive-entry { padding: 20px; } .hero-rating { top: 14px; right: 14px; max-width: 62%; } .archive-timeline { padding-left: 16px; } .archive-entry::before { left: -23px; } }
</style>
