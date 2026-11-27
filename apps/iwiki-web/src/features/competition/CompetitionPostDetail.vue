<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { competitionApi } from './api';
import CompetitionIcon from './CompetitionIcon.vue';
import FormEditView from '@/views/forms/FormEditView.vue';
import { useModalDialog } from './use-modal-dialog';
import { POST_LIMITS, POST_STATUS_LABEL, dateTime, type CompetitionPost } from './types';

const route = useRoute();
const router = useRouter();
const postId = String(route.params.id);
const post = ref<CompetitionPost>();
const loading = ref(true);
const error = ref('');
const notice = ref('');
const busy = ref(false);
const copied = ref(false);

const editOpen = ref(false);
const editing = reactive({ title: '', grade: '', summary: '', rolesNeeded: '', contact: '' });
const editDialog = ref<HTMLDialogElement>();
/** 报名问卷编辑器：以浮窗打开，关闭后回到组队帖详情。 */
const formEditorOpen = ref(false);
const editingFormId = ref('');
const formEditorDialog = ref<HTMLDialogElement>();
useModalDialog(editOpen, editDialog);
useModalDialog(formEditorOpen, formEditorDialog);

function openFormEditor() {
  const value = post.value;
  if (!value?.formId) return;
  editingFormId.value = value.formId;
  formEditorOpen.value = true;
}

async function closeFormEditor() {
  if (!formEditorOpen.value) return;
  formEditorOpen.value = false;
  await load();
}

async function onFormPublished() {
  if (!formEditorOpen.value) return;
  formEditorOpen.value = false;
  notice.value = '报名问卷已发布，组队帖状态已同步。';
  await load();
}

const isDraftOwner = computed(() => Boolean(post.value?.canManage && post.value.status === 'draft'));
const contactLabel = computed(() => post.value?.contact?.trim() || '未填写');

async function load() {
  loading.value = true; error.value = '';
  try { post.value = await competitionApi.post(postId); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '组队帖载入失败'; }
  finally { loading.value = false; }
}

function openEdit() {
  const value = post.value;
  if (!value) return;
  Object.assign(editing, {
    title: value.title, grade: value.grade, summary: value.summary,
    rolesNeeded: value.rolesNeeded.join('、'), contact: value.contact,
  });
  error.value = ''; editOpen.value = true;
}

async function saveEdit() {
  const value = post.value;
  if (!value || busy.value) return;
  busy.value = true; error.value = '';
  try {
    post.value = await competitionApi.updatePost(value.id, { ...editing, expectedVersion: value.version });
    editOpen.value = false;
    notice.value = '组队帖基础信息已更新';
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '保存失败'; }
  finally { busy.value = false; }
}

async function updateStatus(target: 'completed' | 'open') {
  const value = post.value;
  if (!value || busy.value) return;
  if (target === 'completed' && !window.confirm('标记为已完成后，帖子将显示「已完成」，确定继续吗？')) return;
  busy.value = true; error.value = '';
  try {
    post.value = target === 'completed'
      ? await competitionApi.completePost(value.id, value.version)
      : await competitionApi.reopenPost(value.id, value.version);
    notice.value = target === 'completed' ? '已标记为完成组队' : '已恢复招募';
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '操作失败'; }
  finally { busy.value = false; }
}

async function remove() {
  const value = post.value;
  if (!value || busy.value) return;
  if (!window.confirm(`确定删除组队帖「${value.title}」吗？删除后无法恢复。`)) return;
  busy.value = true; error.value = '';
  try {
    await competitionApi.deletePost(value.id, value.version);
    await router.push({ name: 'competition-square' });
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '删除失败'; busy.value = false; }
}

function apply() {
  const value = post.value;
  if (!value) return;
  if (value.signupMode === 'form') {
    if (value.formStatus === 'collecting' && value.formShareToken) {
      void router.push({
        name: 'form-fill',
        params: { token: value.formShareToken },
        query: { return: `/competition/post/${value.id}`, label: value.title, apply: '1' },
      });
    } else {
      notice.value = '报名问卷暂未开放，请先通过联系方式联系发起人。';
    }
    return;
  }
  void copyContact();
}

async function copyContact() {
  const value = post.value;
  if (!value) return;
  try { await navigator.clipboard.writeText(value.contact); copied.value = true; }
  catch { window.prompt('复制联系方式', value.contact); }
}

function goBind() {
  const value = post.value;
  if (!value) return;
  void router.push({ name: 'competition-square', query: { publish: value.id } });
}

onMounted(load);
</script>

<template>
  <section aria-labelledby="ct-detail-title">
    <p v-if="loading" class="ct-count">正在载入组队帖…</p>
    <p v-else-if="error && !post" class="ct-error" role="alert">{{ error }} <button class="ct-button is-small" @click="load">重试</button></p>
    <template v-else-if="post">
      <p v-if="notice" class="ct-toast" role="status">{{ notice }}</p>
      <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
      <div class="ct-detail">
        <article class="ct-detail__card">
          <div class="ct-post__top">
            <span class="ct-dot" :class="{ 'is-done': post.status === 'completed' }" />
            <span class="ct-post__state" :class="{ 'is-done': post.status === 'completed' }">{{ POST_STATUS_LABEL[post.status] }}</span>
            <span class="ct-tag">{{ post.signupMode === 'form' ? '问卷报名' : '直接联系' }}</span>
            <span v-if="post.grade" class="ct-tag is-grey">{{ post.grade }}</span>
          </div>
          <h1 id="ct-detail-title" class="ct-detail__title">{{ post.title }}</h1>
          <div class="ct-detail__rows">
            <div class="ct-detail__row"><b>发起人</b><span>{{ post.userName }}</span></div>
            <div class="ct-detail__row"><b>发布时间</b><span>{{ dateTime(post.createdAt) }}</span></div>
            <div class="ct-detail__row"><b>队伍简介</b><span>{{ post.summary }}</span></div>
            <div class="ct-detail__row">
              <b>缺口角色</b>
              <span v-if="post.rolesNeeded.length" class="ct-comp__tags"><span v-for="role in post.rolesNeeded" :key="role" class="ct-tag">缺 {{ role }}</span></span>
              <span v-else>不限</span>
            </div>
            <div class="ct-detail__row"><b>联系方式</b><span>{{ contactLabel }}<button class="ct-button is-small is-ghost" @click="copyContact">{{ copied ? '已复制' : '复制' }}</button></span></div>
          </div>

          <div v-if="post.signupMode === 'form'" class="ct-bound">
            <div class="ct-bound__text">
              <strong>{{ post.formTitle || '报名问卷' }}</strong>
              <small>{{ post.status === 'draft' ? '问卷尚未绑定完成，组队帖暂未上架' : `已有 ${post.applicationCount} 份申请` }}</small>
            </div>
            <div class="ct-bound__actions">
              <RouterLink v-if="post.canManage" class="ct-button is-small" :to="{ name: 'competition-signups', params: { postId: post.id } }">报名汇总<CompetitionIcon name="arrow" :size="13" /></RouterLink>
              <button v-if="post.canManage && post.formId" class="ct-button is-small" @click="openFormEditor">编辑问卷</button>
            </div>
          </div>

          <div class="ct-detail__actions">
            <button v-if="post.canApply" class="ct-button is-primary" @click="apply"><CompetitionIcon name="users" :size="16" />{{ post.signupMode === 'form' ? '申请入队' : '联系发起人' }}</button>
            <button v-if="isDraftOwner" class="ct-button is-primary" @click="goBind">继续绑定问卷</button>
            <button v-if="post.canManage && post.status === 'open'" class="ct-button" :disabled="busy" @click="updateStatus('completed')"><CompetitionIcon name="check" :size="15" />标记完成</button>
            <button v-if="post.canManage && post.status === 'completed'" class="ct-button" :disabled="busy" @click="updateStatus('open')">恢复招募</button>
            <button v-if="post.canManage" class="ct-button" @click="openEdit"><CompetitionIcon name="edit" :size="15" />编辑基础信息</button>
            <button v-if="post.canManage" class="ct-button is-danger" :disabled="busy" @click="remove"><CompetitionIcon name="trash" :size="15" />删除</button>
            <RouterLink class="ct-button is-soft" :to="{ name: 'competition-square' }">返回广场</RouterLink>
          </div>
        </article>
      </div>

      <!-- 编辑基础信息：不修改报名问卷（PRD 权限⑤）。 -->
      <dialog ref="editDialog" aria-labelledby="ct-edit-dialog" @close="editOpen = false">
        <form @submit.prevent="saveEdit">
          <div class="ct-dialog-head"><h2 id="ct-edit-dialog">编辑组队帖</h2><button type="button" class="ct-button is-ghost" aria-label="关闭" @click="editOpen = false">✕</button></div>
          <div class="ct-dialog-body">
            <label class="ct-field"><span>组队标题<em>{{ editing.title.length }}/{{ POST_LIMITS.title }}</em></span><input v-model="editing.title" class="ct-input" :maxlength="POST_LIMITS.title" required /></label>
            <label class="ct-field"><span>面向年级</span><input v-model="editing.grade" class="ct-input" :maxlength="POST_LIMITS.grade" /></label>
            <label class="ct-field"><span>队伍简介<em>{{ editing.summary.length }}/{{ POST_LIMITS.summary }}</em></span><textarea v-model="editing.summary" class="ct-input" :maxlength="POST_LIMITS.summary" required /></label>
            <label class="ct-field"><span>缺口角色<em>{{ editing.rolesNeeded.length }}/{{ POST_LIMITS.roles }}</em></span><input v-model="editing.rolesNeeded" class="ct-input" :maxlength="POST_LIMITS.roles" placeholder="用逗号分隔" /></label>
            <label class="ct-field"><span>联系方式</span><input v-model="editing.contact" class="ct-input" :maxlength="POST_LIMITS.contact" /></label>
            <p class="ct-count">编辑不会改动已绑定的报名问卷；管理员修改其他人的组队帖时，发起人会收到站内消息。</p>
          </div>
          <div class="ct-dialog-foot"><button type="button" class="ct-button" @click="editOpen = false">取消</button><button type="submit" class="ct-button is-primary" :disabled="busy">{{ busy ? '保存中…' : '保存修改' }}</button></div>
        </form>
      </dialog>

      <dialog ref="formEditorDialog" class="ct-editor-dialog" aria-label="编辑报名问卷" @close="closeFormEditor">
        <div class="ct-editor-window">
          <FormEditView v-if="formEditorOpen" :form-id="editingFormId" embedded @close="closeFormEditor" @published="onFormPublished" />
        </div>
      </dialog>
    </template>
  </section>
</template>
