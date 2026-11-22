<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { SlMarkdownView } from '@sse/ui';
import { HeritageApiError, heritageApi, formatBytes, formatDate, nameColor, tagColor } from './api';
import { useHeritageSession } from './store';
import type { ActivityDetail, WorkRecord } from './types';
import './library-shared.css';

const session = useHeritageSession();
const route = useRoute();

const activityId = computed(() => String(route.params.activityId || ''));
const detail = ref<ActivityDetail>();
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const notice = ref('');
const downloadError = ref('');
const downloading = ref('');
let loadRevision = 0;

interface ContributorGroup {
  key: string;
  name: string;
  records: WorkRecord[];
  files: Array<{ id: string; name: string; sizeBytes: number; recordTitle: string }>;
}

/** 活动详情按“人”拆分贡献：工作内容在前，附件文档在后。 */
const contributors = computed<ContributorGroup[]>(() => [...(detail.value?.contributions ?? [])
  .reduce((groups, record) => {
    const key = record.userId || record.membershipId;
    const group = groups.get(key);
    if (group) group.records.push(record);
    else groups.set(key, { key, name: record.authorName, records: [record], files: [] });
    return groups;
  }, new Map<string, ContributorGroup>()).values()]
  .map(group => {
    const records = group.records.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return {
      ...group,
      records,
      files: records.flatMap(record => record.files.map(file => ({ id: file.id, name: file.name, sizeBytes: file.sizeBytes, recordTitle: record.title }))),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')));

function excerpt(text: string, limit = 600) {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function contributorDepartments(group: ContributorGroup) {
  const ids = [...new Set(group.records.map(record => record.departmentId).filter((id): id is string => Boolean(id)))];
  return ids.length ? ids.map(id => session.departmentName(id)).join(' · ') : '组织记录';
}

async function download(file: { id: string; name: string }) {
  if (downloading.value) return;
  downloadError.value = '';
  downloading.value = file.id;
  try {
    const { blob, name } = await heritageApi.downloadFile(file.id);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name || file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (cause) {
    downloadError.value = cause instanceof Error ? cause.message : '附件下载失败，请重试。';
  } finally {
    downloading.value = '';
  }
}

const edit = reactive({ open: false, title: '', content: '', date: '', busy: false, error: '' });

async function load() {
  const revision = ++loadRevision;
  const id = activityId.value;
  const isCurrent = () => revision === loadRevision && activityId.value === id;
  if (!id) return;
  loading.value = true;
  error.value = '';
  errorStatus.value = 0;
  detail.value = undefined;
  try {
    const result = await heritageApi.getActivity(id);
    if (!isCurrent()) return;
    detail.value = result;
    // 直接打开活动链接时，身份上下文跟随活动所属组织，而不是沿用旧的组织选择。
    if (detail.value && detail.value.organizationId && session.state.currentOrganizationId !== detail.value.organizationId) {
      session.setCurrentOrganization(detail.value.organizationId);
    }
  } catch (cause) {
    if (!isCurrent()) return;
    errorStatus.value = cause instanceof HeritageApiError ? cause.status : 0;
    error.value = cause instanceof Error ? cause.message : '活动载入失败。';
  } finally {
    if (isCurrent()) loading.value = false;
  }
}
watch(activityId, load, { immediate: true });
onBeforeUnmount(() => { loadRevision += 1; });

function openEdit() {
  if (!detail.value) return;
  edit.open = true;
  edit.title = detail.value.title;
  edit.content = detail.value.content;
  edit.date = detail.value.date;
  edit.error = '';
}
async function submitEdit() {
  if (edit.busy || !detail.value) return;
  edit.error = '';
  if (!edit.title.trim() || !edit.date) {
    edit.error = '请填写活动名称与日期。';
    return;
  }
  edit.busy = true;
  try {
    await heritageApi.updateActivity(activityId.value, {
      title: edit.title.trim(),
      content: edit.content,
      date: edit.date,
      expectedVersion: detail.value.version,
    });
    notice.value = '活动文档已更新。';
    edit.open = false;
    await load();
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      edit.error = '活动刚被其他人修改，已为你刷新，请确认后重试。';
      await load();
      edit.open = false;
    } else {
      edit.error = cause instanceof Error ? cause.message : '保存失败，请重试。';
    }
  } finally {
    edit.busy = false;
  }
}
</script>

<template>
  <div class="activity-page">
    <nav class="activity-topbar">
      <RouterLink :to="detail ? { name: 'bluehub-library', query: { org: detail.organizationId } } : { name: 'bluehub-library' }">← 传承书房</RouterLink>
    </nav>

    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入活动…</h2></div>
    <section v-else-if="error" class="bh-empty">
      <h2>{{ errorStatus === 403 ? '这个活动暂不对你开放' : '活动暂时无法载入' }}</h2>
      <p>{{ errorStatus === 403 ? '活动文档仅对组织成员、指导教师与平台管理员开放。' : error }}</p>
      <RouterLink class="bh-button is-primary" :to="{ name: 'bluehub-library' }">返回传承书房</RouterLink>
    </section>

    <template v-else-if="detail">
      <p v-if="notice" class="bh-toast" role="status">{{ notice }}</p>
      <header class="activity-header">
        <div>
          <p class="bh-eyebrow">{{ session.organizationName(detail.organizationId) }}<template v-if="detail.departmentId"> · {{ session.departmentName(detail.departmentId) }}</template><template v-else> · 组织级活动</template></p>
          <h1>{{ detail.title }}</h1>
          <p class="activity-date">{{ detail.date }} · 活动主文档 · {{ contributors.length }} 位成员 · {{ detail.contributions.length }} 份工作记录</p>
        </div>
        <button v-if="detail.canManage" class="bh-button" @click="openEdit">编辑活动文档</button>
      </header>

      <div class="activity-layout">
        <article class="paper-document activity-master" aria-label="活动主文档">
          <div class="paper-title-rule" :style="{ background: tagColor(detail.title) }"></div>
          <div class="bh-markdown activity-content"><SlMarkdownView :content="detail.content || '（暂无活动说明。）'" /></div>
        </article>

        <section class="activity-contributions" aria-label="成员贡献">
          <div class="collection-title"><h2>成员贡献</h2><span>{{ contributors.length }} 位成员 · {{ detail.contributions.length }} 份工作记录</span></div>
          <p v-if="downloadError" class="bh-error" role="alert">{{ downloadError }}</p>
          <div v-if="!detail.contributions.length" class="bh-empty">
            <h2>还没有成员把工作记录到这个活动</h2>
            <p>成员在个人时间轴记录工作并选择这个活动后，记录会自动出现在这里。</p>
          </div>
          <div v-else class="contributor-columns">
            <article v-for="group in contributors" :key="group.key" class="contributor-column" :data-contributor="group.key" :aria-label="`${group.name} 的工作贡献`">
              <header class="contributor-head">
                <span class="contributor-avatar" :style="{ background: nameColor(group.name) }">{{ group.name.slice(-2) }}</span>
                <div><h3>{{ group.name }}</h3><p>{{ contributorDepartments(group) }} · {{ group.records.length }} 份工作记录</p></div>
              </header>
              <div class="contributor-works">
                <section v-for="record in group.records" :key="record.id" class="contributor-work">
                  <div class="work-head"><h4>{{ record.title }}</h4><span>{{ formatDate(record.updatedAt) }}</span></div>
                  <div class="work-content">{{ excerpt(record.content) }}</div>
                  <section v-if="record.reflection" class="work-reflection"><strong>{{ record.reflectionTitle || '复盘成果' }}</strong><p>{{ excerpt(record.reflection, 240) }}</p></section>
                  <div v-if="record.tags.length" class="work-tags"><span v-for="tag in record.tags.slice(0, 3)" :key="tag" :style="{ background: `${tagColor(tag)}14`, color: tagColor(tag) }">{{ tag }}</span></div>
                  <RouterLink class="work-open" :to="{ name: 'bluehub-document', params: { recordId: record.id } }">阅读全文 →</RouterLink>
                </section>
              </div>
              <section class="contributor-documents" aria-label="文档">
                <h4>文档（{{ group.files.length }}）</h4>
                <button v-for="file in group.files" :key="file.id" class="document-row" :disabled="downloading === file.id" @click="download(file)">
                  <span class="document-name">{{ file.name }}</span>
                  <small>{{ formatBytes(file.sizeBytes) }} · {{ file.recordTitle }} · {{ downloading === file.id ? '下载中…' : '认证下载' }}</small>
                  <b aria-hidden="true">↓</b>
                </button>
                <p v-if="!group.files.length" class="document-empty">这位成员暂未上传附件文档。</p>
              </section>
            </article>
          </div>
          <p class="activity-note">贡献按你的可见权限实时过滤；私密记录只出现在作者自己的时间轴里。</p>
        </section>
      </div>
    </template>

    <dialog :open="edit.open" aria-label="编辑活动文档">
      <form v-if="edit.open" class="edit-form" @submit.prevent="submitEdit">
        <h2>编辑活动文档</h2>
        <p class="edit-hint">活动的组织与部门归属创建后不可更改。</p>
        <label class="bh-field">活动名称<input v-model="edit.title" class="bh-input" required maxlength="200"></label>
        <label class="bh-field">活动日期<input v-model="edit.date" type="date" class="bh-input" required></label>
        <label class="bh-field">活动说明（Markdown）<textarea v-model="edit.content" class="bh-input" rows="7"></textarea></label>
        <p v-if="edit.error" class="bh-error" role="alert">{{ edit.error }}</p>
        <div class="dialog-actions">
          <button type="button" class="bh-button" :disabled="edit.busy" @click="edit.open = false">取消</button>
          <button type="submit" class="bh-button is-primary" :disabled="edit.busy">{{ edit.busy ? '正在保存…' : '保存' }}</button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.activity-topbar{margin-bottom:12px}
.activity-topbar a{font-size:13px;color:var(--bh-muted);text-decoration:none}
.activity-header{display:flex;justify-content:space-between;align-items:end;gap:22px;margin-bottom:26px}
.activity-header h1{font-size:31px;font-weight:600;line-height:1.5;margin:10px 0 12px;overflow-wrap:anywhere}
.activity-date{font-size:12px;color:var(--bh-muted)}
.activity-layout{display:grid;gap:30px}
.activity-master{padding:30px 38px}
.activity-content{font-size:15px;line-height:2.1;color:#344b5d}
.activity-contributions{margin-top:6px}
.activity-contributions .collection-title h2{font-family:'Songti SC','STSong',serif;font-size:24px;font-weight:600}
.contributor-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:18px;align-items:start}
.contributor-column{min-width:0;border:1px solid var(--bh-line);border-radius:12px;background:#fff;padding:18px 18px 16px}
.contributor-head{display:flex;align-items:center;gap:12px;padding-bottom:14px;border-bottom:1px solid #edf1f7}
.contributor-avatar{width:38px;height:38px;border-radius:11px;display:grid;place-items:center;color:#fff;font-size:12px;flex-shrink:0}
.contributor-head h3{font-size:16px;margin:0;overflow-wrap:anywhere}
.contributor-head p{font-size:11px;color:var(--bh-muted);margin:5px 0 0}
.contributor-works{display:grid;gap:14px;margin-top:14px}
.contributor-work{border:1px solid #edf1f7;border-radius:9px;padding:12px 14px;background:#fbfdff}
.work-head{display:flex;align-items:start;justify-content:space-between;gap:10px}
.work-head h4{font-size:14px;line-height:1.6;margin:0;overflow-wrap:anywhere}
.work-head span{flex-shrink:0;font-size:10px;color:var(--bh-muted)}
.work-content{font-size:12.5px;line-height:1.9;color:#344b5d;margin-top:9px;white-space:pre-wrap;overflow-wrap:anywhere}
.work-reflection{margin-top:10px;padding:9px 11px;border-left:2px solid #b9cff0;background:#f4f8ff;font-size:12px;line-height:1.8}
.work-reflection strong{display:block;font-size:11px;color:var(--bh-blue);margin-bottom:4px}
.work-reflection p{margin:0;color:#344b5d;white-space:pre-wrap;overflow-wrap:anywhere}
.work-tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:10px}
.work-tags span{border-radius:10px;padding:2px 8px;font-size:10px}
.work-open{display:inline-block;margin-top:10px;color:var(--bh-blue);font-size:11px;text-decoration:none}
.contributor-documents{margin-top:14px;padding-top:12px;border-top:1px solid #edf1f7}
.contributor-documents h4{font-size:12px;margin:0 0 8px;color:var(--bh-ink)}
.document-row{display:flex;width:100%;align-items:center;gap:10px;border:1px solid var(--bh-line);border-radius:8px;background:#fff;padding:9px 11px;margin-top:6px;text-align:left;color:var(--bh-ink);cursor:pointer;font:inherit}
.document-row:hover{border-color:var(--bh-blue);background:#f6f9ff}
.document-row:disabled{opacity:.6;cursor:default}
.document-row span{flex:1;min-width:0;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.document-row small{font-size:10px;color:var(--bh-muted);white-space:nowrap}
.document-row b{color:var(--bh-blue);font-size:13px}
.document-empty{font-size:11px;color:var(--bh-muted);margin:6px 0 0}
.activity-note{font-size:11px;color:#92a1af;margin-top:16px}
.edit-form{display:grid;gap:14px;min-width:min(540px,86vw);max-width:620px;padding:8px}
.edit-form h2{font-size:18px;margin:0}
.edit-hint{font-size:12px;color:var(--bh-muted)}
.dialog-actions{display:flex;justify-content:end;gap:10px}
button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:760px){.activity-header{align-items:start;flex-direction:column;gap:14px}.activity-header h1{font-size:26px}.activity-master{padding:22px 20px}.activity-content{font-size:14px;line-height:2}.document-collection.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px}}
</style>
