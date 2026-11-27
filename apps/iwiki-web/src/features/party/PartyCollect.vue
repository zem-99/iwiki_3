<script setup lang="ts">
/**
 * 党务老师端「材料汇总」（PRD 2.2）。
 *
 * 已提交班级直接平铺文件清单（会议登记表 + 个人推优表），
 * 推优名单 / 附件 / 新闻稿按需展开；未提交班级一键催办。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { partyApi } from './api';
import type { CollectClassRow, CollectOverview, ReportSubmission } from './types';

const data = ref<CollectOverview | null>(null);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const busy = ref('');
/** classId → 批次明细：已提交班级进页面就预取，文件清单直接铺开 */
const details = reactive(new Map<string, ReportSubmission>());
/** 展开「推优名单 / 附件 / 新闻稿」的班级 */
const opened = ref('');
const thumbs = reactive(new Map<string, string>());

const classes = computed(() => data.value?.classes ?? []);
const submitted = computed(() => classes.value.filter((row) => row.status === 'submitted' || row.status === 'archived'));
/** 交过材料的排前面，没交的沉到下面（sort 稳定，组内仍按年级班级顺序） */
const orderedClasses = computed(() => [...classes.value].sort(
  (a, b) => (a.submittedAt ? 0 : 1) - (b.submittedAt ? 0 : 1),
));
/** 需要铺开文件清单的班级：已提交 / 已归档 / 已退回。草稿和未开始只是「没交」，按单行显示 */
const cardRows = computed(() => classes.value.filter((row) => row.status !== 'missing' && row.status !== 'draft'));
/** 正在拉明细的班级，用来区分「读取中」和「读取失败」 */
const pendingDetails = reactive(new Set<string>());
/** 本次会话里已成功催办过的班级，行内给个「已提醒」 */
const reminded = reactive(new Set<string>());
/** 老师签名是否就绪：归档要把老师签名合成进个人推优表，缺签名先提示、且不让点归档 */
const signatureReady = computed(() => data.value?.signature?.hasSignature === true);

async function loadThumbs(the: ReportSubmission) {
  for (const file of the.files ?? []) {
    if (thumbs.has(file.id)) continue;
    if (file.kind !== 'signature-sheet' && file.kind !== 'meeting-photo') continue;
    try {
      thumbs.set(file.id, URL.createObjectURL(await partyApi.reportFileBlob(file.id)));
    } catch { /* 单张失败不影响清单 */ }
  }
}

async function ensureDetail(row: CollectClassRow) {
  if (!row.submissionId || details.has(row.classId) || pendingDetails.has(row.classId)) return;
  pendingDetails.add(row.classId);
  try {
    const submission = (await partyApi.reportSubmission(row.submissionId)).submission;
    details.set(row.classId, submission);
    void loadThumbs(submission);
  } catch { /* 明细失败不挡列表，展开时再试 */ }
  finally { pendingDetails.delete(row.classId); }
}

function detailOf(row: CollectClassRow) {
  return details.get(row.classId) ?? null;
}

function toggleExtras(row: CollectClassRow) {
  opened.value = opened.value === row.classId ? '' : row.classId;
  // 预取失败过的班级，展开时再补一次
  if (opened.value) void ensureDetail(row);
}

/** 与后端 report-names.ts 同规则的压缩包名（文档引擎接入后以 DTO 为准） */
function zipNameOf(row: CollectClassRow) {
  const the = detailOf(row);
  return the?.names?.zip ?? `${row.classLabel}推优材料${the?.term ? `_${the.term}` : ''}.zip`;
}

function statusText(status: CollectClassRow['status']) {
  return { draft: '草稿', submitted: '已提交', returned: '已退回', archived: '已归档', missing: '未提交' }[status];
}

async function load(term?: string) {
  loading.value = true;
  error.value = '';
  try {
    data.value = await partyApi.collectOverview(term ? { term } : {});
    details.clear();
    opened.value = '';
    void Promise.all(cardRows.value.map((row) => ensureDetail(row)));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '材料汇总加载失败';
  } finally {
    loading.value = false;
  }
}

async function remind(row: CollectClassRow) {
  busy.value = row.classId;
  error.value = '';
  try {
    // 按班级催办：未提交（连草稿都没有）的班级没有 submissionId，也要能提醒
    await partyApi.remindReportClass(row.classId);
    reminded.add(row.classId);
    notice.value = `已提醒 ${row.classLabel} 的团支书`;
  } catch (cause) {
    error.value = `${row.classLabel}：${cause instanceof Error ? cause.message : '提醒发送失败'}`;
  } finally {
    busy.value = '';
  }
}

async function archive(row: CollectClassRow) {
  if (!row.submissionId) return;
  if (!signatureReady.value) {
    error.value = '未上传电子签名，归档后个人表将缺章';
    return;
  }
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
  <section class="pc">
    <header class="pc-head">
      <div>
        <p class="pc-eyebrow">Material Collection</p>
        <h1 class="pc-title">材料汇总</h1>
        <p class="pc-sub">各班团支部提交的推优材料按班级归档，可在线预览，也可按班级整包下载。</p>
      </div>
      <label v-if="data" class="pc-select">
        <select class="pa-input" :value="data.term" @change="load(($event.target as HTMLSelectElement).value)">
          <option v-for="term in data.termOptions" :key="term" :value="term">{{ term }}</option>
        </select>
      </label>
    </header>

    <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>
    <p v-if="data && !signatureReady" class="pa-error" role="alert">
      未上传电子签名，归档后个人表将缺章。<RouterLink :to="{ name: 'party-signature' }" class="pc-link">去上传</RouterLink>
    </p>

    <div v-if="loading" class="pa-empty"><h2>正在加载…</h2></div>
    <template v-else-if="data">
      <div class="pc-toolbar">
        <div class="pc-stats">
          <span>已提交 <b>{{ data.summary.submitted }}</b></span>
          <span>已归档 <b>{{ data.summary.archived }}</b></span>
          <span>未提交 <b>{{ data.summary.missing }}</b></span>
          <span>共 <b>{{ data.summary.total }}</b> 个班</span>
        </div>
        <div class="pc-toolbar-right">
          <span class="pc-hint">批量下载时一个班一个压缩包，命名自动规范</span>
          <button class="pa-button is-primary is-small" type="button" disabled>批量下载（{{ submitted.length }} 个班）</button>
        </div>
      </div>

      <ul class="pc-list">
        <li
          v-for="row in orderedClasses"
          :key="row.classId"
          class="pc-class"
          :class="{ 'is-missing': !row.submissionId }"
        >
          <!-- 未提交：单行 -->
          <div v-if="row.status === 'missing' || row.status === 'draft'" class="pc-idle">
            <strong class="pc-name">{{ row.classLabel }}</strong>
            <span class="pc-chip" :class="`is-${row.status}`">{{ statusText(row.status) }}</span>
            <span v-if="row.secretary" class="pc-meta">团支书 {{ row.secretary.name }}</span>
            <span v-else class="pc-meta">未设团支书</span>
            <span class="pc-idle-act">
              <span v-if="reminded.has(row.classId)" class="pc-note is-ok">已提醒</span>
              <button
                class="pa-button is-small"
                type="button"
                :disabled="!row.secretary || busy === row.classId"
                :title="row.secretary ? undefined : '该班还没有团支书，无法发送提醒'"
                @click="remind(row)"
              >
                发送提醒
              </button>
            </span>
          </div>

          <!-- 已提交 / 已归档 / 已退回 -->
          <template v-else>
            <div class="pc-class-head">
              <div class="pc-class-title">
                <span v-if="row.status === 'submitted' || row.status === 'archived'" class="pc-ok" aria-hidden="true">✓</span>
                <strong class="pc-name">{{ row.classLabel }}</strong>
                <span class="pc-chip" :class="`is-${row.status}`">{{ statusText(row.status) }}</span>
                <span class="pc-meta">
                  提交人 {{ row.secretary?.name ?? '未设置' }}<template v-if="row.submittedAt"> · {{ row.submittedAt.slice(0, 16).replace('T', ' ') }}</template><template v-if="row.fileCount"> · {{ row.fileCount }} 个文件</template>
                </span>
              </div>
              <div class="pc-class-actions">
                <button class="pa-button is-small" type="button" @click="toggleExtras(row)">
                  {{ opened === row.classId ? '收起' : '查看名单' }}
                </button>
                <button class="pa-button is-small is-primary" type="button" disabled>下载班级压缩包</button>
              </div>
            </div>

            <p v-if="row.status === 'returned' && row.returnReason" class="pc-reason">退回原因：{{ row.returnReason }}</p>

            <div class="pc-files">
              <div class="pc-files-head">
                <span>文件名称（Word）</span><span>类型</span><span>大小</span><span>操作</span>
              </div>
              <template v-if="detailOf(row)">
                <div class="pc-file-row">
                  <span class="pc-file-name"><i class="pc-doc" aria-hidden="true" />{{ detailOf(row)?.names?.meeting }}</span>
                  <span class="pc-muted">汇总表（2 页）</span>
                  <span class="pc-muted">—</span>
                  <span class="pc-file-act"><button class="pc-link" type="button" disabled>预览</button><button class="pc-link" type="button" disabled>下载</button></span>
                </div>
                <div v-for="doc in detailOf(row)?.personalDocs ?? []" :key="doc.userId" class="pc-file-row">
                  <span class="pc-file-name"><i class="pc-doc" aria-hidden="true" />{{ doc.fileName }}</span>
                  <span class="pc-muted">个人表</span>
                  <span class="pc-muted">—</span>
                  <span class="pc-file-act"><button class="pc-link" type="button" disabled>预览</button><button class="pc-link" type="button" disabled>下载</button></span>
                </div>
                <p v-if="!detailOf(row)?.personalDocs?.length" class="pc-files-empty">没有票数过半的推优对象，不生成个人表。</p>
              </template>
              <p v-else class="pc-files-empty">{{ pendingDetails.has(row.classId) ? '正在读取清单…' : '清单读取失败，点「查看名单」重试' }}</p>
            </div>
            <div class="pc-card-foot">
              <span class="pc-zip">班级压缩包：{{ zipNameOf(row) }}</span>
              <span v-if="row.status === 'submitted'" class="pc-foot-acts">
                <button class="pc-foot-link" type="button" :disabled="busy === row.classId" @click="returnForFix(row)">退回补正</button>
                <button
                  class="pc-foot-link"
                  type="button"
                  :disabled="busy === row.classId || !signatureReady"
                  :title="signatureReady ? undefined : '请先上传你的电子签名'"
                  @click="archive(row)"
                >
                  归档
                </button>
              </span>
            </div>

            <div v-if="opened === row.classId" class="pc-extras">
              <div v-if="detailOf(row)?.members?.length" class="pc-block">
                <h4>推优名单（{{ detailOf(row)?.members?.length }} 人 · 过半 {{ detailOf(row)?.members?.filter((m) => m.passed === 1).length }} 人）</h4>
                <div class="pc-table-wrap">
                  <table class="pc-table">
                    <thead><tr><th>姓名</th><th>学号</th><th>同意票数</th><th>结果</th><th>方式</th></tr></thead>
                    <tbody>
                      <tr v-for="member in detailOf(row)?.members ?? []" :key="member.userId">
                        <td class="pc-strong">{{ member.name }}</td>
                        <td class="pc-muted">{{ member.studentNo || '—' }}</td>
                        <td>{{ member.votes }}</td>
                        <td>
                          <span v-if="member.passed === 1" class="pc-note is-ok">过半</span>
                          <span v-else-if="member.passed === 0" class="pc-note is-bad">未过半</span>
                          <span v-else class="pc-muted">—</span>
                        </td>
                        <td class="pc-muted">{{ member.applyMode === 'proxy' ? '代发' : '一键确认' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div class="pc-cols">
                <div class="pc-block">
                  <h4>会议信息</h4>
                  <p class="pc-line">时间 {{ detailOf(row)?.meetingAt || '—' }} · 地点 {{ detailOf(row)?.meetingPlace || '—' }}</p>
                  <p class="pc-line">出席 {{ detailOf(row)?.attendCount }} / {{ detailOf(row)?.memberTotal }} 人</p>
                  <p v-if="detailOf(row)?.submitNote" class="pc-line">提交说明：{{ detailOf(row)?.submitNote }}</p>
                </div>
                <div class="pc-block">
                  <h4>附件</h4>
                  <p v-if="!detailOf(row)?.files?.length" class="pc-line pc-muted">未上传</p>
                  <ul v-else class="pc-thumbs">
                    <li v-for="file in (detailOf(row)?.files ?? []).filter((f) => f.kind === 'signature-sheet' || f.kind === 'meeting-photo')" :key="file.id">
                      <img v-if="thumbs.get(file.id)" :src="thumbs.get(file.id)" :alt="file.name" />
                      <span v-else class="pc-thumb-ph">图片</span>
                    </li>
                  </ul>
                </div>
              </div>

              <div v-if="detailOf(row)?.newsText" class="pc-block">
                <h4>新闻稿</h4>
                <p class="pc-news">{{ detailOf(row)?.newsText }}</p>
              </div>
            </div>
          </template>
        </li>
      </ul>

      <p class="pc-foot-note">班级压缩包命名：班级名称 + 推优材料.zip，包内文件名与上表一致；未提交班级可点「发送提醒」催办团支书。</p>
    </template>
  </section>
</template>

<style scoped>
.pc{max-width:1060px}
.pc-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin-bottom:18px;flex-wrap:wrap}
.pc-eyebrow{margin:0 0 8px;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:#9aa0a6;font-weight:600}
.pc-title{margin:0;font-size:28px;font-weight:700;letter-spacing:-.01em}
.pc-sub{margin:6px 0 0;font-size:13px;color:#6b7280;line-height:1.7}
.pc-select .pa-input{min-height:34px;padding:6px 10px;width:auto;min-width:130px;font-size:12px;border-color:#e3e3e3}

.pc-toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:12px;flex-wrap:wrap}
.pc-stats{display:flex;gap:16px;font-size:12px;color:#8b8f95}
.pc-stats b{color:#3c4043;font-weight:600}
.pc-toolbar-right{display:flex;align-items:center;gap:10px}
.pc-hint{font-size:11px;color:#a1a5aa}

.pc-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.pc-class{background:#fff;border:1px solid #ececec;border-radius:10px;padding:14px 18px;box-shadow:0 1px 2px #00000005}
.pc-class.is-missing{padding:11px 18px;background:#fcfcfc}

/* 未提交：一行说完 */
.pc-idle{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pc-idle-act{margin-left:auto;display:flex;align-items:center;gap:8px}

.pc-class-head{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.pc-class-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
.pc-ok{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#eaf5ea;color:#2c8a3e;font-size:10px;font-weight:700;flex:none}
.pc-name{font-size:14px;font-weight:600}
.pc-meta{font-size:11px;color:#9aa0a6}
.pc-class-actions{display:flex;gap:8px;flex-wrap:wrap}
.pc-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:5px;background:#f4f4f5;color:#6b7280;font-size:11px;white-space:nowrap;line-height:1.6}
.pc-chip.is-submitted{background:#eaf5ea;color:#2c8a3e}
.pc-chip.is-archived{background:#eaf5ea;color:#2c8a3e}
.pc-chip.is-returned{background:#fdecea;color:#b02f37}
.pc-chip.is-missing,.pc-chip.is-draft{background:#fdf3e6;color:#9a5a1e}
.pc-reason{margin:10px 0 0;font-size:12px;color:#b02f37}

/* 文件清单：不用展开就能看全 */
.pc-files{margin-top:12px;border-top:1px solid #f2f2f2}
.pc-files-head,.pc-file-row{display:grid;grid-template-columns:minmax(0,1fr) 110px 84px 104px;gap:12px;align-items:center;padding:9px 0}
.pc-files-head{padding-top:10px;font-size:11px;color:#8b8f95;border-bottom:1px solid #f4f4f4}
.pc-file-row{border-bottom:1px solid #f7f7f7;font-size:12px}
.pc-file-row:last-child{border-bottom:0}
.pc-file-name{color:#3c4043;overflow-wrap:anywhere;min-width:0}
.pc-doc{display:inline-block;width:11px;height:13px;margin-right:8px;border:1px solid #c3c8d0;border-radius:2px;background:linear-gradient(#fff,#f2f4f7);vertical-align:-2px}
.pc-file-act{display:flex;gap:4px;justify-content:flex-start}
.pc-files-empty{margin:10px 0 0;font-size:11px;color:#a1a5aa}
.pc-card-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px;flex-wrap:wrap}
.pc-zip{margin:0;font-size:11px;color:#a1a5aa;overflow-wrap:anywhere;min-width:0}
.pc-foot-acts{display:flex;gap:14px;flex-shrink:0}
.pc-foot-link{border:0;background:none;padding:0;font-size:11px;color:#8b8f95;cursor:pointer}
.pc-foot-link:hover{color:var(--pa-red)}
.pc-foot-link:disabled{color:#c9c9c9;cursor:not-allowed}

.pc-extras{margin-top:12px;padding-top:12px;border-top:1px dashed #eee;display:grid;gap:14px}
.pc-block h4{margin:0 0 8px;font-size:12px;font-weight:600;color:#5f6368}
.pc-cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.pc-line{margin:0;font-size:12px;color:#4a4f55;line-height:1.9;overflow-wrap:anywhere}
.pc-muted{color:#8b8f95;font-size:12px}
.pc-strong{font-weight:600}
.pc-note{font-size:12px}
.pc-note.is-ok{color:#2c8a3e}
.pc-note.is-bad{color:#c0392b}
.pc-foot-note{margin:12px 0 0;font-size:11px;color:#a1a5aa;line-height:1.7;overflow-wrap:anywhere}
.pc-news{margin:0;padding:12px 14px;border-radius:8px;background:#fafafa;font-size:12px;line-height:1.9;color:#3c4043;white-space:pre-wrap}
.pc-link{color:var(--pa-red);font-size:12px;margin-left:4px}
.pc-link:disabled{color:#c9c9c9;cursor:not-allowed;background:none;border:0;padding:0 2px}
.pc-file-act .pc-link{border:0;background:none;padding:0 2px;font-size:12px;cursor:pointer}

.pc-table-wrap{overflow-x:auto}
.pc-table{width:100%;border-collapse:collapse;font-size:12px;min-width:520px}
.pc-table th{font-size:11px;font-weight:500;color:#8b8f95;text-align:left;padding:0 10px 8px;border-bottom:1px solid #eee;white-space:nowrap}
.pc-table td{padding:9px 10px;border-bottom:1px solid #f5f5f5;vertical-align:middle}
.pc-table tr:last-child td{border-bottom:0}
.pc-table th:first-child,.pc-table td:first-child{padding-left:0}

.pc-thumbs{list-style:none;margin:0;padding:0;display:flex;gap:8px;flex-wrap:wrap}
.pc-thumbs li{width:76px;height:58px;border:1px solid #eee;border-radius:6px;overflow:hidden;background:#fff}
.pc-thumbs img{display:block;width:100%;height:100%;object-fit:cover}
.pc-thumb-ph{display:grid;place-items:center;height:100%;font-size:11px;color:#a1a5aa}

@media (max-width:720px){
  .pc-cols{grid-template-columns:1fr}
  .pc-class-actions .pa-button{flex:1}
  .pc-files-head,.pc-file-row{grid-template-columns:minmax(0,1fr) 84px 76px}
  .pc-files-head span:last-child,.pc-file-act{display:none}
}
</style>
