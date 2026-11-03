<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { heritageApi } from './api';
import type { Activity, Department, Organization } from './types';

const props = defineProps<{
  organization: Organization;
  departments: Department[];
  allowOrganization: boolean;
}>();
const emit = defineEmits<{ close: []; created: [activity: Activity] }>();
const dialogEl = ref<HTMLDialogElement>();
const form = reactive({
  title: '', date: '', content: '',
  departmentId: props.allowOrganization ? '' : props.departments[0]?.id ?? '',
  busy: false, error: '',
});
const validScope = computed(() => form.departmentId
  ? props.departments.some(department => department.id === form.departmentId)
  : props.allowOrganization);

function close() {
  if (!form.busy) emit('close');
}
async function submit() {
  if (form.busy) return;
  form.error = '';
  if (!form.title.trim() || !form.date) {
    form.error = '请填写活动名称和日期。';
    return;
  }
  if (!validScope.value) {
    form.error = '请选择你负责的组织或部门。';
    return;
  }
  form.busy = true;
  try {
    const activity = await heritageApi.createActivity({
      organizationId: props.organization.id,
      departmentId: form.departmentId || null,
      title: form.title.trim(), date: form.date, content: form.content,
    });
    emit('created', activity);
  } catch (cause) {
    form.error = cause instanceof Error ? cause.message : '创建失败，请重试。';
  } finally {
    form.busy = false;
  }
}
onMounted(() => dialogEl.value?.showModal());
onBeforeUnmount(() => dialogEl.value?.close());
</script>

<template>
  <dialog ref="dialogEl" class="activity-create-dialog" aria-modal="true" aria-labelledby="create-activity-heading" @cancel.prevent="close">
    <form class="activity-create-form" @submit.prevent="submit">
      <header>
        <h2 id="create-activity-heading">新建活动</h2>
        <p>{{ organization.name }}</p>
      </header>
      <label class="bh-field">活动名称
        <input v-model="form.title" class="bh-input" aria-label="活动名称" required maxlength="200" placeholder="例如：秋季招新宣讲" autofocus :disabled="form.busy">
      </label>
      <div class="activity-create-row">
        <label class="bh-field">活动日期
          <input v-model="form.date" type="date" class="bh-input" aria-label="活动日期" required :disabled="form.busy">
        </label>
        <label class="bh-field">所属范围
          <select v-model="form.departmentId" class="bh-input" aria-label="所属范围" :disabled="form.busy">
            <option v-if="allowOrganization" value="">{{ organization.name }}</option>
            <option v-for="department in departments" :key="department.id" :value="department.id">{{ department.name }}</option>
          </select>
        </label>
      </div>
      <label class="bh-field">活动介绍（选填）
        <textarea v-model="form.content" class="bh-input" rows="5" maxlength="100000" placeholder="介绍活动的安排、目标或分工。" :disabled="form.busy"></textarea>
      </label>
      <p v-if="form.error" class="bh-error" role="alert">{{ form.error }}</p>
      <footer>
        <button type="button" class="bh-button" :disabled="form.busy" @click="close">取消</button>
        <button type="submit" class="bh-button is-primary" :disabled="form.busy || !validScope">{{ form.busy ? '创建中…' : '创建活动' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.activity-create-dialog{position:fixed;inset:0;margin:auto;width:min(560px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);overflow-y:auto;padding:24px;box-sizing:border-box}
.activity-create-form{display:grid;gap:18px;min-width:0}
.activity-create-form h2{font-size:21px;margin:0}
.activity-create-form header p{margin:5px 0 0;color:var(--bh-muted);font-size:13px}
.activity-create-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.activity-create-form .bh-field{min-width:0}
.activity-create-form footer{display:flex;justify-content:flex-end;gap:10px}
:global(body:has(.activity-create-dialog[open])){overflow:hidden}
@media(max-width:480px){.activity-create-dialog{padding:20px}.activity-create-row{grid-template-columns:minmax(0,1fr)}}
</style>
