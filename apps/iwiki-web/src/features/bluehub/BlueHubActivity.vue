<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { SlMarkdownView } from '@sse/ui';
import { HeritageApiError, heritageApi, formatDate, tagColor } from './api';
import { useHeritageSession } from './store';
import type { ActivityDetail } from './types';
import './library-shared.css';

const session = useHeritageSession();
const route = useRoute();

const activityId = computed(() => String(route.params.activityId || ''));
const detail = ref<ActivityDetail>();
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const notice = ref('');
let loadRevision = 0;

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
          <p class="activity-date">{{ detail.date }} · 活动主文档 · {{ detail.contributions.length }} 份工作记录</p>
        </div>
        <button v-if="detail.canManage" class="bh-button" @click="openEdit">编辑活动文档</button>
      </header>

      <div class="activity-layout">
        <article class="paper-document activity-master" aria-label="活动主文档">
          <div class="paper-title-rule" :style="{ background: tagColor(detail.title) }"></div>
          <div class="bh-markdown activity-content"><SlMarkdownView :content="detail.content || '（暂无活动说明。）'" /></div>
        </article>

        <section class="activity-contributions" aria-label="成员贡献">
          <div class="collection-title"><h2>成员贡献</h2><span>{{ detail.contributions.length }} 份工作记录</span></div>
          <div v-if="!detail.contributions.length" class="bh-empty">
            <h2>还没有成员把工作记录到这个活动</h2>
            <p>成员在个人时间轴记录工作并选择这个活动后，记录会自动出现在这里。</p>
          </div>
          <div v-else class="document-collection grid">
            <RouterLink
              v-for="record in detail.contributions" :key="record.id"
              class="document-card" :to="{ name: 'bluehub-document', params: { recordId: record.id } }"
            >
              <div class="document-cover" :class="`cover-style-${record.id.length % 3}`" :style="{ '--cover-color': tagColor(record.tags[0] ?? record.organizationId) }">
                <span class="mini-imprint">{{ formatDate(record.updatedAt) }}</span>
                <span class="mini-category">{{ session.departmentName(record.departmentId) || '组织记录' }}</span>
                <h3>{{ record.title }}</h3>
                <span class="mini-author">{{ record.authorName }}<b>{{ record.reflection ? '含复盘' : '文稿' }}</b></span>
              </div>
              <div class="document-info">
                <h3>{{ record.title }}</h3>
                <div class="document-tags"><span v-for="tag in record.tags.slice(0, 3)" :key="tag" :style="{ background: `${tagColor(tag)}14`, color: tagColor(tag) }">{{ tag }}</span></div>
                <div class="document-meta"><span>{{ record.authorName }}</span><span>{{ formatDate(record.updatedAt) }}</span><span class="document-open" aria-hidden="true">↗</span></div>
              </div>
            </RouterLink>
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
.activity-note{font-size:11px;color:#92a1af;margin-top:16px}
.edit-form{display:grid;gap:14px;min-width:min(540px,86vw);max-width:620px;padding:8px}
.edit-form h2{font-size:18px;margin:0}
.edit-hint{font-size:12px;color:var(--bh-muted)}
.dialog-actions{display:flex;justify-content:end;gap:10px}
button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:760px){.activity-header{align-items:start;flex-direction:column;gap:14px}.activity-header h1{font-size:26px}.activity-master{padding:22px 20px}.activity-content{font-size:14px;line-height:2}.document-collection.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px}}
</style>
