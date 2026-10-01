<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api, type CodeWikiQuotaApprover, type CodeWikiQuotaRequest } from '@/services/api';

const props = defineProps<{
  modelValue: boolean;
  currentQuota: number | null;
  used: number;
}>();

const emit = defineEmits<{
  'update:modelValue': [v: boolean];
  submitted: [req: CodeWikiQuotaRequest];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});

const requestedQuota = ref('');
const message = ref('');
const submitting = ref(false);
const error = ref('');
const approvers = ref<CodeWikiQuotaApprover[]>([]);
const approversLoading = ref(false);
const selectedApproverIds = ref<string[]>([]);

const minQuota = computed(() => (props.currentQuota ?? 0) + 1);

async function loadApprovers() {
  approversLoading.value = true;
  try {
    const res = await api.listCodeWikiQuotaApprovers();
    approvers.value = res.approvers;
    selectedApproverIds.value = res.approvers.filter((a) => a.hasEmail).map((a) => a.id);
  } catch {
    approvers.value = [];
    selectedApproverIds.value = [];
  } finally {
    approversLoading.value = false;
  }
}

watch(
  () => props.modelValue,
  (v) => {
    if (!v) return;
    error.value = '';
    message.value = '';
    requestedQuota.value = String(Math.max(minQuota.value, (props.currentQuota ?? 10) + 5));
    void loadApprovers();
  }
);

function toggleApprover(id: string) {
  const idx = selectedApproverIds.value.indexOf(id);
  if (idx >= 0) selectedApproverIds.value.splice(idx, 1);
  else selectedApproverIds.value.push(id);
}

async function submit() {
  const n = Number(requestedQuota.value);
  if (!Number.isFinite(n) || n < minQuota.value) {
    error.value = `申请上限须至少为 ${minQuota.value}`;
    return;
  }
  if (!selectedApproverIds.value.length) {
    error.value = '请至少选择一位有邮箱的管理员';
    return;
  }
  submitting.value = true;
  error.value = '';
  try {
    const res = await api.createCodeWikiQuotaRequest(Math.floor(n), message.value.trim());
    try {
      await api.remindCodeWikiQuotaRequest(res.request.id, [...selectedApproverIds.value]);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '申请已提交，但邮件发送失败，可稍后在「我的申请」中重发';
      emit('submitted', res.request);
      return;
    }
    emit('submitted', res.request);
    open.value = false;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '申请失败';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <SlModal v-model="open" title="申请提高 CodeWiki 配额" width="460px">
    <p class="cw-quota-req__text">
      当前已用 <strong>{{ used }}</strong>
      <template v-if="currentQuota != null"> / 上限 <strong>{{ currentQuota }}</strong></template>
      。选择管理员发送邮件审批：
    </p>

    <SlInput
      v-model="requestedQuota"
      label="申请上限数目"
      type="number"
      :hint="`须高于当前上限（至少 ${minQuota}）`"
    />

    <label class="cw-quota-req__label">留言（可选）</label>
    <textarea
      v-model="message"
      class="cw-quota-req__textarea"
      rows="3"
      maxlength="500"
      placeholder="说明需要更多仓库 Wiki 的原因"
    />

    <p v-if="approversLoading" class="cw-quota-req__hint">加载管理员…</p>
    <ul v-else-if="approvers.length" class="cw-quota-req__approvers">
      <li v-for="a in approvers" :key="a.id" class="cw-quota-req__approver">
        <label
          class="cw-quota-req__approver-label"
          :class="{ 'cw-quota-req__approver-label--disabled': !a.hasEmail }"
        >
          <input
            type="checkbox"
            :checked="selectedApproverIds.includes(a.id)"
            :disabled="!a.hasEmail"
            @change="toggleApprover(a.id)"
          />
          <span class="cw-quota-req__approver-name">{{ a.name }}</span>
          <span class="cw-quota-req__approver-role">管理员</span>
          <span v-if="!a.hasEmail" class="cw-quota-req__no-email">未绑定邮箱</span>
        </label>
      </li>
    </ul>
    <p v-else class="cw-quota-req__hint">暂无可用的平台管理员</p>

    <p v-if="error" class="cw-quota-req__error">{{ error }}</p>

    <div class="cw-quota-req__actions">
      <SlButton variant="secondary" size="sm" :disabled="submitting" @click="open = false">
        取消
      </SlButton>
      <SlButton size="sm" :disabled="submitting" @click="submit">
        {{ submitting ? '提交中…' : '提交并发送邮件' }}
      </SlButton>
    </div>
  </SlModal>
</template>

<style scoped>
.cw-quota-req__text {
  margin: 0 0 1rem;
  font-size: 0.875rem;
  color: var(--iwiki-muted-fg);
  line-height: 1.6;
}
.cw-quota-req__label {
  display: block;
  margin: 0.875rem 0 0.375rem;
  font-size: 0.8125rem;
  font-weight: 500;
}
.cw-quota-req__textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  font: inherit;
  font-size: 0.875rem;
  resize: vertical;
  background: var(--iwiki-surface, #fff);
  color: inherit;
}
.cw-quota-req__hint {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.cw-quota-req__approvers {
  list-style: none;
  margin: 0.75rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.cw-quota-req__approver-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.875rem;
  cursor: pointer;
}
.cw-quota-req__approver-label--disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.cw-quota-req__approver-name {
  font-weight: 600;
}
.cw-quota-req__approver-role,
.cw-quota-req__no-email {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.cw-quota-req__error {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: #dc2626;
}
.cw-quota-req__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1.25rem;
}
</style>
