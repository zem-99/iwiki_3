<script setup lang="ts">
/**
 * 党务老师端「材料汇总」（PRD 2.2）。
 *
 * 分班展示报送状态、预览/批量下载入口（文档引擎接入前统一「敬请期待」）、
 * 未提交班级发提醒、已提交批次归档（归档后才合成老师的签名）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { partyApi } from './api';
import type { CollectClassRow, CollectOverview, ReportFileRow, ReportSubmission } from './types';

const data = ref<CollectOverview | null>(null);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const busy = ref('');
/** 展开中的班级 → 该批次明细（老师要能看签字照与会议照片） */
const opened = ref('');
const detail = ref<ReportSubmission | null>(null);
const thumbs = reactive(new Map<string, string>());

const classes = computed(() => data.value?.classes ?? []);
const submitted = computed(() => classes.value.filter((row) => row.status === 'submitted' || row.status === 'archived'));

async function toggleDetail(row: CollectClassRow) {
  if (opened.value === row.classId) {
    opened.value = '';
    detail.value = null;
    return;
  }
  if (!row.submissionId) return;
  busy.value = row.classId;
  error.value = '';
  try {
    detail.value = (await partyApi.reportSubmission(row.submissionId)).submission;
    opened.value = row.classId;
    for (const file of detail.value.files ?? []) {
      if (thumbs.has(file.id)) continue;
      if (file.kind !== 'signature-sheet' && file.kind !== 'meeting-photo') continue;
      try {
        thumbs.set(file.id, URL.createObjectURL(await partyApi.reportFileBlob(file.id)));
      } catch { /* 略过单张失败 */ }
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '材料明细加载失败';
  } finally {
    busy.value = '';
  }
}

/** 与后端 report-names.ts 同规则的压缩包名（服务端接入后以 DTO 为准） */
function zipNameOf(row: CollectClassRow) {
  return detail.value?.names?.zip ?? `${row.classLabel}推优材料${detail.value?.term ? `_${detail.value.term}` : ''}.zip`;
}

function filesOf(kind: ReportFileRow['kind']) {
  return (detail.value?.files ?? []).filter((file) => file.kind === kind);
}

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
onBeforeUnmount(() => {
  for (const url of thumbs.values()) URL.revokeObjectURL(url);
  thumbs.clear();
});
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
            <button
              v-if="row.submissionId"
              class="pa-button is-small"
              type="button"
              :disabled="busy === row.classId"
              @click="toggleDetail(row)"
            >
              {{ opened === row.classId ? '收起材料' : '查看材料' }}
            </button>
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
          <div v-if="opened === row.classId && detail" class="pa-collect__detail">
            <p v-if="detail.meetingAt" class="pa-collect__detail-line">
              推优时间 {{ detail.meetingAt }} · 地点 {{ detail.meetingPlace || '—' }} ·
              出席 {{ detail.attendCount }}/{{ detail.memberTotal }} 人
            </p>
            <div v-if="filesOf('signature-sheet').length" class="pa-collect__block">
              <strong>出席团员签字（{{ filesOf('signature-sheet').length }}）</strong>
              <ul class="pa-collect__thumbs">
                <li v-for="file in filesOf('signature-sheet')" :key="file.id">
                  <img v-if="thumbs.get(file.id)" :src="thumbs.get(file.id)" :alt="file.name" />
                  <span v-else class="pa-collect__ph">图片</span>
                  <small v-if="file.processing">待白底化</small>
                </li>
              </ul>
            </div>
            <div v-if="filesOf('meeting-photo').length" class="pa-collect__block">
              <strong>会议照片（{{ filesOf('meeting-photo').length }}）</strong>
              <ul class="pa-collect__thumbs">
                <li v-for="file in filesOf('meeting-photo')" :key="file.id">
                  <img v-if="thumbs.get(file.id)" :src="thumbs.get(file.id)" :alt="file.name" />
                  <span v-else class="pa-collect__ph">图片</span>
                </li>
              </ul>
            </div>
            <p v-if="!detail.files?.length" class="pa-collect__hint">该批次暂无上传附件。</p>
            <p v-if="detail.newsText" class="pa-collect__news">{{ detail.newsText }}</p>
            <p class="pa-collect__detail-line">班级压缩包：{{ zipNameOf(row) }}</p>
            <p class="pa-collect__hint">
              Word 表格与班级压缩包由文档引擎生成，接入前敬请期待；归档后才会合成指导老师签名。
            </p>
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
.pa-collect__detail{margin-top:12px;padding-top:12px;border-top:1px dashed var(--pa-line);display:grid;gap:12px}
.pa-collect__detail-line{margin:0;font-size:12px;color:var(--pa-muted)}
.pa-collect__block strong{display:block;font-size:12px;margin-bottom:8px}
.pa-collect__thumbs{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px}
.pa-collect__thumbs li{position:relative;border:1px solid var(--pa-line);border-radius:8px;overflow:hidden;background:#fdfbfa}
.pa-collect__thumbs img{display:block;width:100%;height:80px;object-fit:cover}
.pa-collect__thumbs small{display:block;padding:3px 6px;font-size:10px;color:#9a5a1e;background:#fdf1e6}
.pa-collect__ph{display:grid;place-items:center;height:80px;font-size:11px;color:var(--pa-muted)}
.pa-collect__news{margin:0;padding:12px;border-radius:8px;background:#fcfaf9;font-size:12px;line-height:1.9;color:var(--pa-ink);white-space:pre-wrap}
</style>
