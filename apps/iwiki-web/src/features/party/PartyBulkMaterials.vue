<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { formatDateTime, partyApi, saveBlob, PartyApiError, type BulkMaterialsBatch, type BulkMaterialsJob } from './api';
import PartyIcon from './PartyIcon.vue';

const batches = ref<BulkMaterialsBatch[]>();
const selectedClasses = ref<string[]>([]);
const revisions = ref<Record<string, string>>({});
const groups = computed(() => {
  const classes = new Map<string, { id: string; label: string; versions: BulkMaterialsBatch[] }>();
  for (const batch of batches.value ?? []) {
    let group = classes.get(batch.classId);
    if (!group) {
      group = { id: batch.classId, label: batch.label, versions: [] };
      classes.set(batch.classId, group);
    }
    group.versions.push(batch);
  }
  return [...classes.values()];
});
const selected = computed(() => selectedClasses.value.map(classId => revisions.value[classId]));
const MAX_CLASSES = 4;

function batchCaption(batch: BulkMaterialsBatch) {
  return [batch.archivedAt ? formatDateTime(batch.archivedAt) : undefined,
    batch.meetingId, '版本 ' + batch.revision.slice(0, 8), batch.count + ' 份 Word'].filter(Boolean).join(' · ');
}
const job = ref<BulkMaterialsJob>();
const error = ref('');
const pollError = ref('');
const busy = ref(false);
const working = computed(() => job.value?.status === 'queued' || job.value?.status === 'running');
let mounted = true;
let pollGeneration = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

async function load() {
  error.value = '';
  try {
    batches.value = await partyApi.bulkMaterialsBatches();
    revisions.value = Object.fromEntries(groups.value.map(group => [group.id, group.versions[0].id]));
    selectedClasses.value = groups.value.slice(0, MAX_CLASSES).map(group => group.id);
  } catch (failure) {
    if (failure instanceof PartyApiError && [403, 404].includes(failure.status)) return;
    error.value = '多班材料暂不可用，请重新加载。';
  }
}

function message(value: unknown) {
  return value instanceof Error ? value.message : '操作失败，请重试。';
}

function poll() {
  clearTimeout(timer);
  const id = job.value?.id;
  if (!mounted || !id || !working.value) return;
  const generation = ++pollGeneration;
  timer = setTimeout(async () => {
    try {
      const current = await partyApi.bulkMaterialsJob(id);
      if (mounted && generation === pollGeneration && job.value?.id === id) {
        job.value = current;
        pollError.value = '';
      }
    } catch (failure) {
      if (mounted && generation === pollGeneration && job.value?.id === id) {
        pollError.value = message(failure);
        if (failure instanceof PartyApiError && [401, 403, 404].includes(failure.status)) job.value = undefined;
      }
    } finally {
      if (generation === pollGeneration) poll();
    }
  }, 850);
}

async function start() {
  if (busy.value || working.value || !selected.value.length) return;
  busy.value = true;
  error.value = '';
  try {
    pollError.value = '';
    job.value = await partyApi.startBulkMaterials(selected.value);
    poll();
  } catch (failure) {
    error.value = message(failure);
  } finally {
    busy.value = false;
  }
}

async function cancel() {
  if (!job.value || busy.value) return;
  busy.value = true;
  error.value = '';
  clearTimeout(timer);
  pollGeneration++;
  const id = job.value.id;
  try {
    job.value = await partyApi.cancelBulkMaterials(id);
  } catch (failure) {
    error.value = message(failure);
  } finally {
    busy.value = false;
    poll();
  }
}

async function download() {
  if (!job.value || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const { blob, name } = await partyApi.bulkMaterialsFile(job.value);
    if (!mounted) return;
    saveBlob(blob, name);
  } catch (failure) {
    error.value = message(failure);
    if (failure instanceof PartyApiError && [403, 404, 409].includes(failure.status)) job.value = undefined;
  } finally {
    busy.value = false;
  }
}

onMounted(load);
onUnmounted(() => {
  mounted = false;
  pollGeneration++;
  clearTimeout(timer);
});
</script>

<template>
  <section v-if="batches || error" class="pa-card bulk-materials" aria-labelledby="bulk-materials-title">
    <h2 id="bulk-materials-title">多班材料总包</h2>
    <p class="bulk-note">选择最多 4 个班级，每班可指定一个已归档版本。总包内每班一个文件夹。</p>
    <fieldset v-if="batches?.length" :disabled="working || busy">
      <legend class="pa-sr-only">选择班级</legend>
      <div v-for="group in groups" :key="group.id" class="bulk-class">
        <label>
          <input v-model="selectedClasses" type="checkbox" :value="group.id"
                 :disabled="selectedClasses.length >= MAX_CLASSES && !selectedClasses.includes(group.id)"
                 @change="job = undefined">
          <strong>{{ group.label }}</strong>
        </label>
        <select v-if="group.versions.length > 1" v-model="revisions[group.id]" class="pa-input"
                :aria-label="group.label + '归档版本'" @change="job = undefined">
          <option v-for="batch in group.versions" :key="batch.id" :value="batch.id">{{ batchCaption(batch) }}</option>
        </select>
        <small v-else>{{ batchCaption(group.versions[0]) }}</small>
      </div>
    </fieldset>
    <p v-else-if="batches" class="bulk-note">当前没有可下载的已审核材料。</p>
    <p v-if="error || pollError || job?.status === 'failed'" class="pa-error" role="alert">{{ error || pollError || job?.message }}</p>
    <div class="bulk-actions" v-if="batches?.length">
      <button v-if="job?.status === 'ready'" class="pa-button is-primary" type="button" :disabled="busy" @click="download">
        <PartyIcon name="download" :size="16" />下载总包
      </button>
      <button v-else class="pa-button is-primary" type="button" :disabled="busy || working || !selected.length" @click="start">
        生成总包
      </button>
      <button v-if="working" class="pa-button" type="button" :disabled="busy" @click="cancel">取消任务</button>
      <span v-if="job" class="bulk-note" role="status">{{ {
        queued: '排队中', running: '正在核对并打包…', ready: '总包已就绪',
        failed: '生成未完成', cancelled: '任务已取消',
      }[job.status] }}</span>
    </div>
    <button v-else-if="error && !batches" class="pa-button" type="button" @click="load">重载班级清单</button>
  </section>
</template>

<style scoped>
.bulk-materials { max-width: 870px; margin-top: 16px; }
.bulk-materials h2 { font-size: 18px; font-weight: 650; }
.bulk-materials .bulk-note { color: var(--pa-muted); font-size: 13px; margin-top: 6px; }
.bulk-materials fieldset { border: 0; margin: 14px 0; padding: 0; min-width: 0; }
.bulk-class { display: flex; align-items: center; flex-wrap: wrap; column-gap: 12px; padding: 4px 0 10px; border-top: 1px solid var(--pa-line); }
.bulk-class label { display: flex; gap: 10px; align-items: center; min-height: 44px; }
.bulk-class select { flex: 1 1 250px; min-width: 0; text-overflow: ellipsis; }
.bulk-class input { accent-color: var(--pa-red); }
.bulk-class small { color: var(--pa-muted); overflow-wrap: anywhere; }
.bulk-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
</style>
