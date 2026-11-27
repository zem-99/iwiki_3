<script setup lang="ts">
/**
 * 党务老师端「材料汇总」（PRD 2.2）。
 *
 * 分班展示报送状态、预览/批量下载入口（文档引擎接入前统一「敬请期待」）、
 * 未提交班级发提醒、已提交批次归档（归档后才合成老师的签名）。
 */
import { computed, onMounted, ref } from 'vue';
import { partyApi } from './api';
import type { CollectClassRow, CollectOverview } from './types';

const data = ref<CollectOverview | null>(null);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const busy = ref('');

const classes = computed(() => data.value?.classes ?? []);
const submitted = computed(() => classes.value.filter((row) => row.status === 'submitted' || row.status === 'archived'));

function statusText(status: CollectClassRow['status']) {
  return { draft: '草稿', submitted: '已提交', returned: '已退回', archived: '已归档', missing: '未提交' }[status];
}

async function load(term?: string) {
  loading.value = true;
  error.value = '';
  try {
    data.value = await partyApi.collectOverview(term ? { term } : {});
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '材料汇总加载失败';
  } finally {
    loading.value = false;
  }
}

async function remind(row: CollectClassRow) {
  if (!row.submissionId) {
    error.value = '该班还没有开始填报，无法提醒（需团支书先进入材料报送）';
    return;
  }
  busy.value = row.classId;
  error.value = '';
  try {
    await partyApi.remindReport(row.submissionId);
    notice.value = `已提醒 ${row.classLabel} 的团支书`;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '提醒发送失败';
  } finally {
    busy.value = '';
  }
}

async function archive(row: CollectClassRow) {
  if (!row.submissionId) return;
  if (!window.confirm(`归档 ${row.classLabel} 的本批次材料？归档后团支书不能再修改。`)) return;
  busy.value = row.classId;
  error.value = '';
  try {
    await partyApi.archiveReport(row.submissionId);
    notice.value = `${row.classLabel} 已归档`;
    await load(data.value?.term);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '归档失败';
  } finally {
    busy.value = '';
  }
}

async function returnForFix(row: CollectClassRow) {
  if (!row.submissionId) return;
  const reason = window.prompt('退回原因（会以站内消息通知团支书）');
  if (!reason?.trim()) return;
  busy.value = row.classId;
  error.value = '';
  try {
    await partyApi.returnReport(row.submissionId, reason.trim());
    notice.value = `${row.classLabel} 已退回补正`;
    await load(data.value?.term);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '退回失败';
  } finally {
    busy.value = '';
  }
}

onMounted(() => void load());
</script>

<template>
  <section class="pa-collect">
    <header class="pa-section-head">
      <div>
        <h2>材料汇总</h2>
        <p>按班级归档推优材料；归档后才合成指导老师签名。</p>
      </div>
      <label v-if="data" class="pa-collect__term">
        学期
        <select class="pa-input" :value="data.term" @change="load(($event.target as HTMLSelectElement).value)">
          <option v-for="term in data.termOptions" :key="term" :value="term">{{ term }}</option>
        </select>
      </label>
    </header>

    <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>

    <div v-if="loading" class="pa-empty"><h2>正在汇总材料…</h2></div>
    <template v-else-if="data">
      <ul class="pa-collect__stats">
        <li><strong>{{ data.summary.submitted }}</strong><span>已提交待归档</span></li>
        <li><strong>{{ data.summary.archived }}</strong><span>已归档</span></li>
        <li><strong>{{ data.summary.missing }}</strong><span>未提交</span></li>
        <li><strong>{{ data.summary.total }}</strong><span>班级总数</span></li>
      </ul>

      <div class="pa-collect__batch">
        <button class="pa-button is-primary" type="button" disabled>
          批量下载（{{ submitted.length }} 个班）
        </button>
        <span class="pa-collect__hint">在线打包正在接入中，敬请期待</span>
      </div>

      <ul class="pa-collect__list">
        <li v-for="row in classes" :key="row.classId" :class="[`is-${row.status}`]">
          <div class="pa-collect__head">
            <strong>{{ row.classLabel }}</strong>
            <span class="pa-collect__badge" :class="`is-${row.status}`">{{ statusText(row.status) }}</span>
            <span v-if="row.receiptNo" class="pa-tag">{{ row.receiptNo }}</span>
          </div>
          <dl class="pa-collect__meta">
            <div><dt>团支书</dt><dd>{{ row.secretary?.name ?? '未设置' }}</dd></div>
            <div><dt>推优人数</dt><dd>{{ row.memberCount || '—' }}</dd></div>
            <div><dt>提交时间</dt><dd>{{ row.submittedAt ? row.submittedAt.slice(0, 16).replace('T', ' ') : '—' }}</dd></div>
            <div><dt>文件</dt><dd>{{ row.fileCount }} 份</dd></div>
          </dl>
          <p v-if="row.status === 'returned' && row.returnReason" class="pa-collect__reason">退回原因：{{ row.returnReason }}</p>
          <div class="pa-collect__actions">
            <button class="pa-button is-small" type="button" disabled>预览</button>
            <button class="pa-button is-small" type="button" disabled>下载班级压缩包</button>
            <button
              v-if="row.status === 'missing' || row.status === 'draft'"
              class="pa-button is-small is-soft"
              type="button"
              :disabled="busy === row.classId || !row.submissionId"
              @click="remind(row)"
            >
              发送提醒
            </button>
            <button
              v-if="row.status === 'submitted'"
              class="pa-button is-small"
              type="button"
              :disabled="busy === row.classId"
              @click="returnForFix(row)"
            >
              退回补正
            </button>
            <button
              v-if="row.status === 'submitted'"
              class="pa-button is-small is-primary"
              type="button"
              :disabled="busy === row.classId"
              @click="archive(row)"
            >
              归档
            </button>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.pa-collect__term{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--pa-muted)}
.pa-collect__term .pa-input{width:auto;min-height:36px;padding:6px 10px}
.pa-collect__stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;list-style:none;margin:0 0 18px;padding:0}
.pa-collect__stats li{display:flex;flex-direction:column;gap:4px;padding:14px 16px;border:1px solid var(--pa-line);border-radius:10px;background:#fff}
.pa-collect__stats strong{font-size:22px;font-weight:600;color:var(--pa-red)}
.pa-collect__stats span{font-size:12px;color:var(--pa-muted)}
.pa-collect__batch{display:flex;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap}
.pa-collect__hint{font-size:12px;color:var(--pa-muted)}
.pa-collect__list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.pa-collect__list > li{padding:16px 18px;border:1px solid var(--pa-line);border-radius:11px;background:#fff}
.pa-collect__list > li.is-missing,.pa-collect__list > li.is-draft{background:#fcfbfa}
.pa-collect__head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.pa-collect__head strong{font-size:15px;font-weight:600}
.pa-collect__badge{padding:2px 9px;border-radius:5px;font-size:11px;background:#f2eeec;color:#7a6a63}
.pa-collect__badge.is-submitted{background:#fdf1e6;color:#9a5a1e}
.pa-collect__badge.is-archived{background:#eef7ed;color:#2c6a33}
.pa-collect__badge.is-returned{background:#fff0ed;color:#9e3a30}
.pa-collect__meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:0 0 10px}
.pa-collect__meta dt{font-size:11px;color:var(--pa-muted)}
.pa-collect__meta dd{margin:2px 0 0;font-size:13px}
.pa-collect__reason{margin:0 0 10px;font-size:12px;color:#9e3a30}
.pa-collect__actions{display:flex;gap:8px;flex-wrap:wrap}
</style>
