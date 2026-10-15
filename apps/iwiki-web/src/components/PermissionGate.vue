<script setup lang="ts">
import { appFullUrl } from '@/utils/app-path';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore, type AccessRequest, type PageApprover, type WikiPage } from '@/stores/wiki';

const props = defineProps<{ page: WikiPage }>();

const router = useRouter();
const wiki = useWikiStore();

const showConfirm = ref(false);
const submitting = ref(false);
const error = ref('');
const submitted = ref(false);
const message = ref('');
const lastRequest = ref<AccessRequest | null>(null);
const remindState = ref<'idle' | 'sending' | 'sent'>('idle');
const remindError = ref('');

const showRemindModal = ref(false);
const approvers = ref<PageApprover[]>([]);
const approversLoading = ref(false);
const selectedApproverIds = ref<string[]>([]);

const roleLabel = (a: PageApprover) =>
  a.roles.includes('creator') ? '创建者' : a.roles.includes('admin') ? '管理员' : '';

const space = computed(() => wiki.getSpace(props.page.spaceId));
const pending = computed(() => wiki.hasPendingRequest(props.page.id));
const existingRequest = computed(() => wiki.getAccessRequestForPage(props.page.id));
const currentRequest = computed(() => lastRequest.value ?? existingRequest.value ?? null);

const approvalFullUrl = computed(() => {
  const path = lastRequest.value?.approvalPath ?? existingRequest.value?.approvalPath;
  if (!path) return '';
  return appFullUrl(path);
});

function statusLabel(status: string) {
  return { pending: '待审批', approved: '已通过', rejected: '已拒绝' }[status] ?? status;
}

async function loadApprovers() {
  approversLoading.value = true;
  try {
    const list = await wiki.loadPageApprovers(props.page.id);
    approvers.value = list;
    const creator = list.find((a) => a.roles.includes('creator'));
    selectedApproverIds.value = creator ? [creator.id] : [];
  } catch {
    approvers.value = [];
    selectedApproverIds.value = [];
  } finally {
    approversLoading.value = false;
  }
}

function openConfirm() {
  error.value = '';
  message.value = '';
  showConfirm.value = true;
  void loadApprovers();
}

async function confirmRequest() {
  submitting.value = true;
  error.value = '';
  try {
    const req = await wiki.requestAccess(props.page.id, {
      type: 'view',
      message: message.value.trim(),
      approverIds: selectedApproverIds.value,
    });
    lastRequest.value = req;
    submitted.value = true;
    showConfirm.value = false;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '申请失败';
  } finally {
    submitting.value = false;
  }
}

async function openRemind() {
  if (!currentRequest.value) return;
  remindError.value = '';
  showRemindModal.value = true;
  await loadApprovers();
}

function toggleApprover(id: string) {
  const idx = selectedApproverIds.value.indexOf(id);
  if (idx >= 0) selectedApproverIds.value.splice(idx, 1);
  else selectedApproverIds.value.push(id);
}

async function sendRemind() {
  const req = currentRequest.value;
  if (!req || remindState.value === 'sending') return;
  if (!selectedApproverIds.value.length) {
    remindError.value = '请至少选择一位审批人';
    return;
  }
  remindState.value = 'sending';
  remindError.value = '';
  try {
    await wiki.remindAccessRequest(req.id, selectedApproverIds.value);
    remindState.value = 'sent';
    showRemindModal.value = false;
    setTimeout(() => {
      remindState.value = 'idle';
    }, 3000);
  } catch (e) {
    remindError.value = e instanceof Error ? e.message : '发送失败';
    remindState.value = 'idle';
  }
}

async function copyApprovalLink() {
  if (!approvalFullUrl.value) return;
  await navigator.clipboard.writeText(approvalFullUrl.value);
}

function goProfile() {
  router.push({ name: 'profile', query: { tab: 'requests' } });
}
</script>

<template>
  <div class="perm-gate">
    <article class="perm-gate__preview iwiki-surface">
      <header class="perm-gate__preview-head">
        <nav class="perm-gate__crumb" aria-label="面包屑">
          <span>{{ space?.name ?? '未知空间' }}</span>
        </nav>
        <h1 class="perm-gate__title">{{ page.title }}</h1>
        <div class="perm-gate__meta">
          <SlTag>{{ wiki.visibilityLabel(page.visibility) }}</SlTag>
          <span>负责人 {{ page.editor }}</span>
        </div>
      </header>

      <div class="perm-gate__blur" aria-hidden="true">
        <div class="perm-gate__blur-line" />
        <div class="perm-gate__blur-line perm-gate__blur-line--short" />
        <div class="perm-gate__blur-line" />
        <div class="perm-gate__blur-line perm-gate__blur-line--medium" />
      </div>

      <div class="perm-gate__overlay">
        <!-- margin:auto 居中：内容放得下时垂直居中，放不下（手机）时可滚动且顶端可达 -->
        <div class="perm-gate__overlay-body">
        <div class="perm-gate__icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
            <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>
        <h2 class="perm-gate__overlay-title">无权查看此文档</h2>
        <p class="perm-gate__desc">
          该文档为「{{ wiki.visibilityLabel(page.visibility) }}」，
          需经文档负责人 <strong>{{ page.editor }}</strong> 审批后方可阅读。
        </p>

        <template v-if="submitted || pending">
          <SlAlert variant="info" class="perm-gate__alert">
            已提交申请，等待 <strong>{{ lastRequest?.approverName ?? existingRequest?.approverName ?? page.editor }}</strong> 审批
          </SlAlert>
          <div v-if="approvalFullUrl" class="perm-gate__link-box">
            <p class="perm-gate__link-label">审批链接（发给审批人）</p>
            <code class="perm-gate__link">{{ approvalFullUrl }}</code>
            <div class="perm-gate__link-actions">
              <SlButton
                v-if="currentRequest"
                size="sm"
                :disabled="remindState === 'sending'"
                @click="openRemind"
              >
                {{ remindState === 'sending' ? '发送中…' : remindState === 'sent' ? '已发送提醒' : '提醒审批人' }}
              </SlButton>
              <SlButton size="sm" variant="secondary" @click="copyApprovalLink">复制链接</SlButton>
              <SlButton size="sm" variant="secondary" @click="goProfile">在我的查看进度</SlButton>
            </div>
            <p v-if="remindError" class="perm-gate__remind-error">{{ remindError }}</p>
          </div>
        </template>

        <SlButton v-else @click="openConfirm">申请查看权限</SlButton>
        </div>
      </div>
    </article>

    <SlModal v-model="showConfirm" title="申请查看权限" width="440px">
      <p class="perm-gate__modal-text">
        申请查看《<strong>{{ page.title }}</strong>》（{{ space?.name }} ·
        {{ wiki.visibilityLabel(page.visibility) }}），选择要通知的审批人：
      </p>

      <p v-if="approversLoading" class="perm-gate__remind-hint">加载审批人…</p>
      <ul v-else-if="approvers.length" class="perm-gate__approvers">
        <li v-for="a in approvers" :key="a.id">
          <label class="perm-gate__approver">
            <input
              type="checkbox"
              :checked="selectedApproverIds.includes(a.id)"
              @change="toggleApprover(a.id)"
            />
            <span class="perm-gate__approver-name">{{ a.name }}</span>
            <span v-if="roleLabel(a)" class="perm-gate__approver-role">{{ roleLabel(a) }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="perm-gate__remind-hint">暂无可通知的审批人，提交后可在「我的申请」中跟进。</p>

      <SlTextarea
        v-model="message"
        label="留言（可选）"
        placeholder="说明申请原因，便于审批人处理"
        :rows="3"
      />
      <SlAlert v-if="error" variant="error">{{ error }}</SlAlert>
      <template #footer>
        <SlButton variant="secondary" :disabled="submitting" @click="showConfirm = false">取消</SlButton>
        <SlButton :disabled="submitting" @click="confirmRequest">
          {{ submitting ? '提交中…' : '确认申请' }}
        </SlButton>
      </template>
    </SlModal>

    <SlModal v-model="showRemindModal" title="选择审批人" width="420px">
      <p class="perm-gate__modal-text">选择要提醒的审批人（通过站内通知送达）。</p>
      <p v-if="approversLoading" class="perm-gate__remind-hint">加载审批人…</p>
      <ul v-else-if="approvers.length" class="perm-gate__approvers">
        <li v-for="a in approvers" :key="a.id">
          <label class="perm-gate__approver">
            <input
              type="checkbox"
              :checked="selectedApproverIds.includes(a.id)"
              @change="toggleApprover(a.id)"
            />
            <span class="perm-gate__approver-name">{{ a.name }}</span>
            <span v-if="roleLabel(a)" class="perm-gate__approver-role">{{ roleLabel(a) }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="perm-gate__remind-hint">未找到可提醒的审批人。</p>
      <SlAlert v-if="remindError" variant="error">{{ remindError }}</SlAlert>
      <template #footer>
        <SlButton variant="secondary" @click="showRemindModal = false">取消</SlButton>
        <SlButton
          :disabled="remindState === 'sending' || !selectedApproverIds.length"
          @click="sendRemind"
        >
          {{ remindState === 'sending' ? '发送中…' : '发送提醒' }}
        </SlButton>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
.perm-gate {
  width: 100%;
  max-width: var(--iwiki-prose-width);
  padding: 0 0.125rem;
}
.perm-gate__preview {
  position: relative;
  overflow: hidden;
  min-height: 22rem;
}
.perm-gate__preview-head {
  padding: 1.5rem 1.5rem 1rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.perm-gate__crumb {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  margin-bottom: 0.75rem;
}
.perm-gate__title {
  font-size: 1.75rem;
  font-weight: 700;
  margin: 0 0 0.75rem;
  letter-spacing: -0.03em;
}
.perm-gate__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.625rem;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.perm-gate__blur {
  padding: 2rem 1.5rem;
  filter: blur(6px);
  opacity: 0.35;
  user-select: none;
  pointer-events: none;
}
.perm-gate__blur-line {
  height: 0.875rem;
  background: var(--iwiki-border);
  border-radius: 4px;
  margin-bottom: 0.75rem;
}
.perm-gate__blur-line--short { width: 60%; }
.perm-gate__blur-line--medium { width: 85%; }
.perm-gate__overlay {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 2rem 1.5rem;
  text-align: center;
  background: rgba(255, 255, 255, 0.82);
  backdrop-filter: blur(2px);
}
.perm-gate__overlay-body {
  margin: auto 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.perm-gate__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 3.5rem;
  height: 3.5rem;
  border-radius: 50%;
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  margin-bottom: 1rem;
}
.perm-gate__overlay-title {
  font-size: 1.125rem;
  font-weight: 600;
  margin: 0 0 0.5rem;
}
.perm-gate__desc {
  max-width: 24rem;
  color: var(--iwiki-muted-fg);
  font-size: 0.875rem;
  line-height: 1.65;
  margin: 0 0 1.25rem;
}
.perm-gate__alert {
  max-width: 24rem;
  margin-bottom: 1rem;
  text-align: left;
}
.perm-gate__link-box {
  max-width: 24rem;
  width: 100%;
  padding: 0.875rem 1rem;
  background: var(--iwiki-muted);
  border-radius: var(--iwiki-radius);
  text-align: left;
}
.perm-gate__link-label {
  margin: 0 0 0.375rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.perm-gate__link {
  display: block;
  font-size: 0.6875rem;
  word-break: break-all;
  color: var(--iwiki-fg-secondary);
  margin-bottom: 0.625rem;
}
.perm-gate__link-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.perm-gate__remind-error {
  margin: 0.5rem 0 0;
  font-size: 0.75rem;
  color: #dc2626;
}
.perm-gate__modal-text {
  margin: 0 0 0.75rem;
  font-size: 0.875rem;
  line-height: 1.6;
}
.perm-gate__modal-list {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  font-size: 0.875rem;
}
.perm-gate__modal-list li {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.perm-gate__modal-list span {
  color: var(--iwiki-muted-fg);
}
.perm-gate__remind-hint {
  margin: 0.5rem 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.perm-gate__approvers {
  list-style: none;
  margin: 0.5rem 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
.perm-gate__approver {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  border-radius: var(--iwiki-radius);
  cursor: pointer;
  font-size: 0.875rem;
}
.perm-gate__approver:hover {
  background: var(--iwiki-muted);
}
.perm-gate__approver--disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.perm-gate__approver-name {
  color: var(--iwiki-fg);
}
.perm-gate__approver-role {
  font-size: 0.6875rem;
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
}
.perm-gate__approver-noemail {
  margin-left: auto;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
</style>
