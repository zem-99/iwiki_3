<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { partyApi, saveBlob, PartyApiError, type ClassMaterialsArchive, type ClassMaterialsPlan } from './api';
import PartyIcon from './PartyIcon.vue';
import PartyBulkMaterials from './PartyBulkMaterials.vue';
import { usePartySession } from './store';

const session = usePartySession();
const plan = ref<ClassMaterialsPlan>();
const archive = ref<ClassMaterialsArchive>();
const busy = ref<'load' | 'prepare' | 'download' | ''>('load');
const error = ref('');
let active = true;

async function load() {
  busy.value = 'load';
  error.value = '';
  try {
    plan.value = await partyApi.classMaterialsPlan();
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '清单加载失败，请重试。';
  } finally {
    busy.value = '';
  }
}

async function prepare() {
  if (busy.value || !plan.value) return;
  busy.value = 'prepare';
  error.value = '';
  const { classId, batchId } = plan.value;
  try {
    archive.value = await partyApi.prepareClassMaterials({ classId, batchId });
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '材料包生成失败，请重试。';
  } finally {
    busy.value = '';
  }
}

async function download() {
  if (busy.value || !archive.value) return;
  busy.value = 'download';
  error.value = '';
  try {
    const { blob, name } = await partyApi.classMaterialsFile(archive.value);
    if (!active) return;
    saveBlob(blob, name);
  } catch (failure) {
    if (failure instanceof PartyApiError && failure.status === 404) archive.value = undefined;
    error.value = failure instanceof Error ? failure.message : '下载未完成，请重试。';
  } finally {
    busy.value = '';
  }
}

onMounted(load);
onUnmounted(() => { active = false; });
</script>

<template>
  <section class="pa-card class-materials" aria-labelledby="class-materials-title"
           :aria-busy="busy === 'load' || busy === 'prepare'">
    <header class="class-materials-head">
      <div>
        <h2 id="class-materials-title">{{ plan ? plan.classLabel + '推优材料' : '班级材料清单' }}</h2>
        <p v-if="plan" class="class-materials-note">{{ plan.recommendedOn }} · 本地试用数据</p>
      </div>
      <span v-if="plan" class="class-materials-count">{{ plan.entries.length }} 份 Word</span>
    </header>
    <ul v-if="plan" class="class-materials-files" aria-label="ZIP 内的文件">
      <li v-for="entry in plan.entries" :key="entry.id">
        <PartyIcon name="file" :size="18" />
        <div><strong>{{ entry.label }}</strong><small>{{ entry.name }}</small></div>
      </li>
    </ul>
    <p v-if="plan?.skipped.length" class="class-materials-note">{{ plan.skipped.join('、') }}投票未通过，未列入材料包。</p>
    <p v-if="error" class="pa-error class-materials-error" role="alert">{{ error }}</p>
    <button v-if="!plan && error" type="button" class="pa-button" :disabled="!!busy" @click="load">重新加载清单</button>
    <footer v-if="plan" class="class-materials-footer">
      <button v-if="archive" type="button" class="pa-button is-primary" :disabled="!!busy" @click="download">
        <PartyIcon name="download" :size="16" />{{ busy === 'download' ? '正在下载…' : '下载 ZIP' }}
      </button>
      <button v-else type="button" class="pa-button is-primary" :disabled="!!busy" @click="prepare">
        <PartyIcon name="file" :size="16" />{{ busy === 'prepare' ? '正在生成…' : '生成 ZIP' }}
      </button>
      <p v-if="archive" class="class-materials-note class-materials-ready" role="status">
        <PartyIcon name="check" :size="16" />{{ archive.name }} 已就绪
      </p>
      <p v-else-if="busy === 'prepare'" class="class-materials-note" role="status">正在生成 Word 并校验材料完整性…</p>
    </footer>
    <p v-if="busy === 'load'" class="class-materials-note" role="status">正在加载材料清单…</p>
  </section>
  <PartyBulkMaterials v-if="session.state.role === 'teacher'" />
</template>

<style scoped>
.class-materials { max-width: 870px; }
.class-materials-head { display: flex; justify-content: space-between; align-items: start; gap: 10px; flex-wrap: wrap; }
.class-materials-head h2 { color: var(--pa-ink); font-size: 18px; font-weight: 650; }
.class-materials .class-materials-note { margin-top: 6px; color: var(--pa-muted); font-size: 13px; overflow-wrap: anywhere; }
.class-materials-count { font-size: 13px; color: var(--pa-muted); }
.class-materials-files { margin: 16px 0 10px; padding: 0; list-style: none; border-bottom: 1px solid var(--pa-line); }
.class-materials-files li { min-height: 58px; padding: 10px 0; border-top: 1px solid var(--pa-line); display: flex; gap: 12px; align-items: center; }
.class-materials-files svg { flex: none; color: var(--pa-muted); }
.class-materials-files div { min-width: 0; }
.class-materials-files strong, .class-materials-files small { display: block; overflow-wrap: anywhere; }
.class-materials-files strong { font-size: 14px; color: var(--pa-ink); }
.class-materials-files small { margin-top: 2px; color: var(--pa-muted); font-size: 12px; }
.class-materials .class-materials-error { margin-top: 12px; }
.class-materials-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 9px 14px; margin-top: 18px; }
.class-materials-footer .class-materials-note { margin: 0; }
.class-materials .class-materials-ready { display: inline-flex; align-items: center; column-gap: 6px; color: #257746; }
.class-materials-ready svg { flex: none; }
</style>
