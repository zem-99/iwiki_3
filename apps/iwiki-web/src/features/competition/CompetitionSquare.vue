<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { competitionApi } from './api';
import CompetitionIcon from './CompetitionIcon.vue';
import { formApi } from '@/services/form-api';
import FormEditView from '@/views/forms/FormEditView.vue';
import { useModalDialog } from './use-modal-dialog';
import { POST_LIMITS, POST_STATUS_LABEL, dateTime, type CompetitionPost, type PostDraft } from './types';

const route = useRoute();
const router = useRouter();
const loading = ref(true);
const error = ref('');
const notice = ref('');
const posts = ref<CompetitionPost[]>([]);
const query = ref('');
const tab = ref<'all' | 'open'>('all');

const dialogOpen = ref(false);
const postDialog = ref<HTMLDialogElement>();
const creating = ref(false);
const draft = reactive<PostDraft>({ title: '', grade: '', summary: '', rolesNeeded: '', contact: '', signupMode: 'contact' });

/** 问卷模式的草稿绑定流程：?publish=<postId> 从表单编辑器回流。 */
const bindOpen = ref(false);
const bindDialog = ref<HTMLDialogElement>();
const binding = ref<CompetitionPost>();
const bindLoading = ref(false);
const publishBusy = ref(false);
/** 报名问卷编辑器以弹窗形式浮在组队广场之上，关闭/发布后回到绑定面板。 */
const editorOpen = ref(false);
const editingFormId = ref('');
const editorDialog = ref<HTMLDialogElement>();
useModalDialog(dialogOpen, postDialog);
useModalDialog(bindOpen, bindDialog);
useModalDialog(editorOpen, editorDialog);

const canSubmit = computed(() => Boolean(draft.title.trim() && draft.summary.trim() && draft.rolesNeeded.trim() && (draft.signupMode !== 'contact' || draft.contact.trim())));
/** 只有已发布收集的问卷才能上架组队帖（后端同样校验）。 */
const bindFormReady = computed(() => binding.value?.formStatus === 'collecting');

async function load() {
  loading.value = true; error.value = '';
  try { posts.value = (await competitionApi.posts({ status: tab.value === 'open' ? 'open' : undefined, q: query.value.trim() || undefined })).items; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '组队广场载入失败'; }
  finally { loading.value = false; }
}

function switchTab(next: 'all' | 'open') {
  if (tab.value === next) return;
  tab.value = next;
  void load();
}

function openCreate() {
  Object.assign(draft, { title: '', grade: '', summary: '', rolesNeeded: '', contact: '', signupMode: 'contact' });
  error.value = ''; notice.value = '';
  dialogOpen.value = true;
}

async function submit() {
  if (!canSubmit.value || creating.value) return;
  creating.value = true; error.value = '';
  try {
    const post = await competitionApi.createPost({ ...draft, signupMode: draft.signupMode });
    dialogOpen.value = false;
    if (post.signupMode === 'contact') {
      notice.value = '组队帖已发布，同学可以直接通过联系方式申请加入。';
      await load();
      return;
    }
    // 问卷模式：创建报名问卷（带业务关联）后，用弹窗编辑器完成题目与发布；
    // 编辑器浮在组队广场之上，关闭或发布后回到绑定面板上架。
    const form = await formApi.create({
      title: `《${post.title}》报名问卷`,
      description: `组队帖「${post.title}」的报名申请问卷，由发起人维护。`,
      template: 'registration',
      businessType: 'competition-post',
      businessId: post.id,
    });
    binding.value = post;
    bindOpen.value = true;
    openEditor(form.id);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '发布失败，请稍后重试';
  } finally { creating.value = false; }
}

async function openBind(postId: string) {
  bindOpen.value = true; bindLoading.value = true; binding.value = undefined; error.value = '';
  try { binding.value = await competitionApi.post(postId); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '组队帖载入失败'; }
  finally { bindLoading.value = false; }
}

async function createBindForm() {
  const post = binding.value;
  if (!post) return;
  try {
    const form = await formApi.create({
      title: `《${post.title}》报名问卷`,
      description: `组队帖「${post.title}」的报名申请问卷，由发起人维护。`,
      template: 'registration',
      businessType: 'competition-post',
      businessId: post.id,
    });
    openEditor(form.id);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '创建问卷失败'; }
}

function editBindForm() {
  const post = binding.value;
  if (!post?.formId) return;
  openEditor(post.formId);
}

/** 问卷编辑器弹窗：浮在组队广场之上，保留背后的绑定面板。 */
function openEditor(formId: string) {
  editingFormId.value = formId;
  editorOpen.value = true;
}

async function closeEditor() {
  if (!editorOpen.value) return;
  editorOpen.value = false;
  const post = binding.value;
  if (post) await openBind(post.id);
}

async function onEditorPublished() {
  if (!editorOpen.value) return;
  editorOpen.value = false;
  const post = binding.value;
  notice.value = '报名问卷已发布，可以上架组队帖了。';
  if (post) await openBind(post.id);
}

function previewBindForm() {
  const post = binding.value;
  if (!post?.formShareToken) return;
  window.open(router.resolve({ name: 'form-fill', params: { token: post.formShareToken } }).href, '_blank', 'noopener');
}

async function publishBound() {
  const post = binding.value;
  if (!post || publishBusy.value || !bindFormReady.value) return;
  publishBusy.value = true; error.value = '';
  try {
    await competitionApi.publishPost(post.id, post.version);
    bindOpen.value = false;
    notice.value = '报名问卷已绑定，组队帖已在广场上架。';
    await router.replace({ name: 'competition-square' });
    await load();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '发布失败，请稍后重试'; }
  finally { publishBusy.value = false; }
}

function closeBind() {
  if (!bindOpen.value) return;
  bindOpen.value = false;
  if (route.query.publish) void router.replace({ name: 'competition-square' });
}

onMounted(async () => {
  await load();
  const publishId = typeof route.query.publish === 'string' ? route.query.publish : '';
  if (publishId) await openBind(publishId);
});
</script>

<template>
  <section aria-labelledby="ct-square-title">
    <header class="ct-section-head">
      <div>
        <span class="ct-eyebrow">Team Up</span>
        <h1 id="ct-square-title" class="ct-heading">组队广场</h1>
        <p class="ct-lead">任何同学都可以发布组队信息。发起人可绑定报名问卷，申请入队时将自动打开预设问卷。</p>
      </div>
      <button class="ct-button is-primary" @click="openCreate"><CompetitionIcon name="plus" :size="16" />发布组队帖</button>
    </header>

    <p v-if="notice" class="ct-toast" role="status">{{ notice }}</p>
    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <div class="ct-square-bar">
      <label class="ct-search">
        <CompetitionIcon name="search" :size="16" />
        <input v-model="query" class="ct-input" type="search" placeholder="搜索标题、简介、年级或缺口角色" @keyup.enter="load" />
      </label>
      <button class="ct-button" @click="load">搜索</button>
      <div class="ct-sub" role="tablist" aria-label="组队帖筛选">
        <button class="ct-pill" :class="{ 'is-active': tab === 'all' }" role="tab" :aria-selected="tab === 'all'" @click="switchTab('all')">全部组队</button>
        <button class="ct-pill" :class="{ 'is-active': tab === 'open' }" role="tab" :aria-selected="tab === 'open'" @click="switchTab('open')">招募中</button>
      </div>
    </div>

    <p v-if="loading" class="ct-count">正在载入组队信息…</p>
    <div v-else-if="posts.length" class="ct-posts">
      <article v-for="post in posts" :key="post.id" class="ct-post" tabindex="0" role="link" @click="router.push({ name: 'competition-post', params: { id: post.id } })" @keyup.enter="router.push({ name: 'competition-post', params: { id: post.id } })">
        <div class="ct-post__top">
          <span class="ct-dot" :class="{ 'is-done': post.status === 'completed' }" />
          <span class="ct-post__state" :class="{ 'is-done': post.status === 'completed' }">{{ POST_STATUS_LABEL[post.status] }}</span>
          <span class="ct-tag">{{ post.signupMode === 'form' ? '问卷报名' : '直接联系' }}</span>
          <span v-if="post.grade" class="ct-tag is-grey">{{ post.grade }}</span>
        </div>
        <h3>{{ post.title }}</h3>
        <p class="ct-post__summary">{{ post.summary }}</p>
        <div v-if="post.rolesNeeded.length" class="ct-comp__tags">
          <span v-for="role in post.rolesNeeded" :key="role" class="ct-tag">缺 {{ role }}</span>
        </div>
        <div class="ct-post__meta">
          <span>发起：{{ post.userName }}</span>
          <span>{{ dateTime(post.createdAt) }}</span>
          <span v-if="post.signupMode === 'form'">已申请 {{ post.applicationCount }} 人</span>
        </div>
        <div class="ct-post__actions">
          <button class="ct-button is-small is-soft" @click.stop="router.push({ name: 'competition-post', params: { id: post.id } })">查看详情<CompetitionIcon name="arrow" :size="13" /></button>
          <RouterLink v-if="post.canManage" class="ct-button is-small" :to="{ name: 'competition-signups', params: { postId: post.id } }" @click.stop>报名汇总</RouterLink>
        </div>
      </article>
    </div>
    <div v-else class="ct-empty">
      <h2>{{ query ? '没有匹配的组队信息' : '广场还没有组队帖' }}</h2>
      <p>{{ query ? '试试其他关键词，或切换到「全部组队」。' : '发布第一条组队信息，找到一起参赛的队友。' }}</p>
      <button class="ct-button is-primary" @click="openCreate"><CompetitionIcon name="plus" :size="15" />发布组队帖</button>
    </div>

    <!-- 发布组队帖弹窗（PRD 原型） -->
    <dialog ref="postDialog" aria-labelledby="ct-post-dialog" @close="dialogOpen = false">
      <form @submit.prevent="submit">
        <div class="ct-dialog-head"><h2 id="ct-post-dialog">发布组队帖</h2><button type="button" class="ct-button is-ghost" aria-label="关闭" @click="dialogOpen = false">✕</button></div>
        <div class="ct-dialog-body">
          <label class="ct-field"><span>组队标题<em>{{ draft.title.length }}/{{ POST_LIMITS.title }}</em></span><input v-model="draft.title" class="ct-input" :maxlength="POST_LIMITS.title" required placeholder="如：数学建模竞赛找两名队友" /></label>
          <label class="ct-field"><span>面向年级<em>{{ draft.grade.length }}/{{ POST_LIMITS.grade }}</em></span><input v-model="draft.grade" class="ct-input" :maxlength="POST_LIMITS.grade" placeholder="如：2024 级本科" /></label>
          <label class="ct-field"><span>队伍简介<em>{{ draft.summary.length }}/{{ POST_LIMITS.summary }}</em></span><textarea v-model="draft.summary" class="ct-input" :maxlength="POST_LIMITS.summary" required placeholder="介绍竞赛目标、已有成员与分工" /></label>
          <label class="ct-field"><span>缺口角色<em>{{ draft.rolesNeeded.length }}/{{ POST_LIMITS.roles }}</em></span><input v-model="draft.rolesNeeded" class="ct-input" :maxlength="POST_LIMITS.roles" required placeholder="用逗号分隔，如：建模、编程、论文写作" /></label>
          <label class="ct-field"><span>联系方式<em>{{ draft.contact.length }}/{{ POST_LIMITS.contact }}</em></span><input v-model="draft.contact" class="ct-input" :maxlength="POST_LIMITS.contact" placeholder="微信号 / 手机号 / 邮箱" /></label>
          <fieldset class="ct-field">
            <span>报名方式</span>
            <div class="ct-sub">
              <label class="ct-pill" :class="{ 'is-active': draft.signupMode === 'contact' }"><input v-model="draft.signupMode" type="radio" value="contact" />直接联系我</label>
              <label class="ct-pill" :class="{ 'is-active': draft.signupMode === 'form' }"><input v-model="draft.signupMode" type="radio" value="form" />绑定报名问卷</label>
            </div>
            <small class="ct-count">{{ draft.signupMode === 'form' ? '将先创建报名问卷，发布问卷后组队帖才会在广场上架；同学申请时会自动打开该问卷。' : '同学通过上方联系方式直接与你沟通。' }}</small>
          </fieldset>
          <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
        </div>
        <div class="ct-dialog-foot">
          <button type="button" class="ct-button" @click="dialogOpen = false">取消</button>
          <button type="submit" class="ct-button is-primary" :disabled="creating || !canSubmit">{{ creating ? '处理中…' : draft.signupMode === 'form' ? '下一步：创建问卷' : '发布组队帖' }}</button>
        </div>
      </form>
    </dialog>

    <!-- 问卷绑定回流面板 -->
    <dialog ref="bindDialog" aria-labelledby="ct-bind-dialog" @close="closeBind">
      <div class="ct-dialog-head"><h2 id="ct-bind-dialog">绑定报名问卷</h2><button type="button" class="ct-button is-ghost" aria-label="关闭" @click="closeBind">✕</button></div>
      <div class="ct-dialog-body">
        <p v-if="bindLoading" class="ct-count">正在载入组队帖…</p>
        <template v-else-if="binding">
          <div class="ct-post__top">
            <span class="ct-dot" />
            <span class="ct-post__state">草稿 · 未上架</span>
            <span class="ct-tag is-grey">{{ binding.grade || '不限年级' }}</span>
          </div>
          <h3 style="font-size:16px">{{ binding.title }}</h3>
          <p class="ct-count">组队帖在问卷绑定并发布后才会出现在组队广场。</p>
          <div v-if="binding.formId" class="ct-bound">
            <div class="ct-bound__text">
              <strong>{{ binding.formTitle || '报名问卷' }}</strong>
              <small>{{ bindFormReady ? '问卷已发布收集，可预览填写链接并上架组队帖' : '问卷尚未发布：请先在编辑器中发布问卷，再回到这里上架组队帖' }}</small>
            </div>
            <div class="ct-bound__actions">
              <button v-if="bindFormReady" class="ct-button is-small" @click="previewBindForm">预览</button>
              <button class="ct-button is-small" @click="editBindForm">{{ bindFormReady ? '编辑问卷' : '去发布问卷' }}</button>
            </div>
          </div>
          <div v-else class="ct-bound">
            <div class="ct-bound__text"><strong>还没有报名问卷</strong><small>使用报名登记模板创建，可自由增删题目。</small></div>
            <div class="ct-bound__actions"><button class="ct-button is-small is-soft" @click="createBindForm">创建报名问卷</button></div>
          </div>
          <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
        </template>
      </div>
      <div class="ct-dialog-foot">
        <button type="button" class="ct-button" @click="closeBind">稍后再处理</button>
        <button type="button" class="ct-button is-primary" :disabled="publishBusy || !bindFormReady" @click="publishBound">{{ publishBusy ? '发布中…' : bindFormReady ? '发布组队帖' : '请先发布问卷' }}</button>
      </div>
    </dialog>

    <!-- 报名问卷编辑器：浮窗（dialog top layer）盖在组队广场与绑定面板之上 -->
    <dialog ref="editorDialog" class="ct-editor-dialog" aria-label="编辑报名问卷" @close="closeEditor">
      <div class="ct-editor-window">
        <FormEditView v-if="editorOpen" :form-id="editingFormId" embedded @close="closeEditor" @published="onEditorPublished" />
      </div>
    </dialog>
  </section>
</template>
