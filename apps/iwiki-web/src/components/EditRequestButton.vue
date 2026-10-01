<script setup lang="ts">
import { computed, ref } from 'vue';
import { useWikiStore, type PageApprover, type WikiPage } from '@/stores/wiki';

const props = defineProps<{ page: WikiPage }>();

const wiki = useWikiStore();

const showModal = ref(false);
const message = ref('');
const submitting = ref(false);
const error = ref('');
const remindState = ref<'idle' | 'sending' | 'sent'>('idle');
const remindError = ref('');

const showRemindModal = ref(false);
const approvers = ref<PageApprover[]>([]);
const approversLoading = ref(false);
const selectedApproverIds = ref<string[]>([]);

const pendingRequest = computed(() => wiki.getEditRequestForPage(props.page.id));

const roleLabel = (a: PageApprover) =>
  a.roles.includes('creator') ? '创建者' : a.roles.includes('admin') ? '管理员' : '';

async function loadApprovers() {
  approversLoading.value = true;
  try {
    const list = await wiki.loadPageApprovers(props.page.id);
    approvers.value = list;
    // 默认选中创建者（有邮箱时）
    const creator = list.find((a) => a.roles.includes('creator'));
    selectedApproverIds.value = creator ? [creator.id] : [];
  } catch {
    approvers.value = [];
    selectedApproverIds.value = [];
  } finally {
    approversLoading.value = false;
  }
}

function openApply() {
  error.value = '';
  message.value = '';
  showModal.value = true;
  void loadApprovers();
}

function toggleApprover(id: string) {
  const idx = selectedApproverIds.value.indexOf(id);
  if (idx >= 0) selectedApproverIds.value.splice(idx, 1);
  else selectedApproverIds.value.push(id);
}

async function submitRequest() {
  submitting.value = true;
  error.value = '';
  try {
    await wiki.requestAccess(props.page.id, {
      type: 'edit',
      message: message.value.trim(),
      approverIds: selectedApproverIds.value,
    });
    showModal.value = false;
    message.value = '';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '申请失败';
  } finally {
    submitting.value = false;
  }
}

async function openRemind() {
  if (!pendingRequest.value) return;
  remindError.value = '';
  showRemindModal.value = true;
  await loadApprovers();
}

async function sendRemind() {
  const req = pendingRequest.value;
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
</script>

<template>
  <div class="edit-req">
    <template v-if="pendingRequest">
      <span class="edit-req__pending">编辑申请审批中</span>
      <SlButton
        size="sm"
        variant="secondary"
        :disabled="remindState === 'sending'"
        @click="openRemind"
      >
        {{ remindState === 'sending' ? '发送中…' : remindState === 'sent' ? '已发送提醒' : '提醒审批人' }}
      </SlButton>
      <span v-if="remindError && !showRemindModal" class="edit-req__error">{{ remindError }}</span>
    </template>
    <SlButton v-else size="sm" variant="secondary" @click="openApply">
      申请编辑
    </SlButton>

    <SlModal v-model="showModal" title="申请编辑权限" width="440px">
      <p class="edit-req__modal-text">
        申请获得《<strong>{{ page.title }}</strong>》的编辑权限，选择要通知的审批人：
      </p>

      <p v-if="approversLoading" class="edit-req__hint">加载审批人…</p>
      <ul v-else-if="approvers.length" class="edit-req__approvers">
        <li v-for="a in approvers" :key="a.id" class="edit-req__approver">
          <label class="edit-req__approver-label">
            <input
              type="checkbox"
              :checked="selectedApproverIds.includes(a.id)"
              @change="toggleApprover(a.id)"
            />
            <span class="edit-req__approver-name">{{ a.name }}</span>
            <span v-if="roleLabel(a)" class="edit-req__approver-role">{{ roleLabel(a) }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="edit-req__hint">暂无可通知的审批人，提交后可在「我的申请」中跟进。</p>

      <SlTextarea
        v-model="message"
        label="留言（可选）"
        placeholder="说明申请原因，便于审批人处理"
        :rows="3"
      />
      <p class="edit-req__hint">
        勾选的审批人会收到站内提醒；不勾选也可提交，审批人可在「待我审批」中处理。
      </p>
      <SlAlert v-if="error" variant="error" class="edit-req__alert">{{ error }}</SlAlert>
      <template #footer>
        <SlButton variant="secondary" :disabled="submitting" @click="showModal = false">取消</SlButton>
        <SlButton :disabled="submitting" @click="submitRequest">
          {{ submitting ? '提交中…' : '提交申请' }}
        </SlButton>
      </template>
    </SlModal>

    <SlModal v-model="showRemindModal" title="选择审批人" width="420px">
      <p class="edit-req__modal-text">选择要提醒的审批人（通过站内通知送达）。</p>
      <p v-if="approversLoading" class="edit-req__hint">加载审批人…</p>
      <ul v-else-if="approvers.length" class="edit-req__approvers">
        <li v-for="a in approvers" :key="a.id" class="edit-req__approver">
          <label class="edit-req__approver-label">
            <input
              type="checkbox"
              :checked="selectedApproverIds.includes(a.id)"
              @change="toggleApprover(a.id)"
            />
            <span class="edit-req__approver-name">{{ a.name }}</span>
            <span v-if="roleLabel(a)" class="edit-req__approver-role">{{ roleLabel(a) }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="edit-req__hint">未找到可提醒的审批人。</p>
      <SlAlert v-if="remindError" variant="error" class="edit-req__alert">{{ remindError }}</SlAlert>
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
.edit-req {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.edit-req__pending {
  font-size: 0.75rem;
  color: #b45309;
  background: #fef3c7;
  padding: 0.25rem 0.625rem;
  border-radius: 999px;
  white-space: nowrap;
}
.edit-req__error {
  font-size: 0.75rem;
  color: #dc2626;
}
.edit-req__modal-text {
  margin: 0 0 0.75rem;
  font-size: 0.875rem;
  line-height: 1.6;
}
.edit-req__alert {
  margin-top: 0.75rem;
}
.edit-req__hint {
  margin: 0.5rem 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.edit-req__approvers {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
.edit-req__approver-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  border-radius: var(--iwiki-radius);
  cursor: pointer;
  font-size: 0.875rem;
}
.edit-req__approver-label:hover {
  background: var(--iwiki-muted);
}
.edit-req__approver-label--disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.edit-req__approver-name {
  color: var(--iwiki-fg);
}
.edit-req__approver-role {
  font-size: 0.6875rem;
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
}
.edit-req__approver-noemail {
  margin-left: auto;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
</style>
