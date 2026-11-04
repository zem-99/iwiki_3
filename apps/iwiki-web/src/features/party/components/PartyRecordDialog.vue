<script setup lang="ts">
/**
 * 党团事务记录编辑器（时间节点/学时活动/志愿活动）。
 * 新建：先创建记录，成功后逐个上传暂存的附件；编辑：直接 PUT，再补传附件。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { PartyApiError, formatBytes, partyApi } from '../api';
import { usePartySession } from '../store';
import { MILESTONE_TYPES, RECORD_TYPE_LABEL } from '../types';
import type { PartyRecord, PartyRecordFile, RecordType } from '../types';
import PartyIcon from '../PartyIcon.vue';

const props = defineProps<{
  /** null = 新建；否则编辑该记录。 */
  record: PartyRecord | null;
  open: boolean;
  /** 新建记录挂到哪个用户（通常是自己；老师/团支书代录时为目标成员）。 */
  ownerUserId: string;
}>();
const emit = defineEmits<{ close: []; saved: [record: PartyRecord] }>();

const session = usePartySession();
const dialog = ref<HTMLDialogElement>();
const form = reactive({
  recordType: 'milestone' as RecordType,
  occurredAt: new Date().toISOString().slice(0, 10),
  milestoneType: '',
  title: '',
  location: '',
  content: '',
  hours: '' as string | number,
  orgName: '',
  witness: '',
  files: [] as File[],
});
const busy = ref(false);
const uploading = ref(false);
const error = ref('');
const files = ref<PartyRecordFile[]>([]);
const filesError = ref('');

const isCreate = computed(() => !props.record);
const /** 本人待审可补传；管理员随时可传（服务端同样校验）。 */
  uploadAllowed = computed(() => {
    const record = props.record;
    if (!record) return true;
    if (record.userId === session.state.user.id) return record.status === 'pending';
    return record.canManage;
  });

watch(() => props.open, open => {
  const element = dialog.value;
  if (!element) return;
  if (open && !element.open) {
    element.showModal();
    resetForm();
    if (props.record) void loadFiles();
    else files.value = [];
  } else if (!open && element.open) element.close();
}, { flush: 'post' });
watch(() => props.record, () => { if (dialog.value?.open) void loadFiles(); });
onBeforeUnmount(() => { dialog.value?.close(); });

function resetForm() {
  error.value = '';
  const record = props.record;
  form.recordType = record?.recordType ?? 'milestone';
  form.occurredAt = (record?.occurredAt ?? new Date().toISOString()).slice(0, 10);
  form.milestoneType = record?.milestoneType ?? '';
  form.title = record?.title ?? '';
  form.location = record?.location ?? '';
  form.content = record?.content ?? '';
  form.hours = record?.hours ?? '';
  form.orgName = record?.orgName ?? '';
  form.witness = record?.witness ?? '';
  form.files = [];
}

async function loadFiles() {
  const record = props.record;
  if (!record || !record.canManage) return;
  filesError.value = '';
  try {
    files.value = await partyApi.recordFiles(record.id);
  } catch (cause) {
    filesError.value = cause instanceof Error ? cause.message : '附件列表载入失败';
  }
}

function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files) form.files.push(...Array.from(input.files));
  input.value = '';
}

async function uploadTo(recordId: string, list: File[]) {
  for (const file of list) {
    uploading.value = true;
    try {
      await partyApi.uploadFile(recordId, file);
    } finally {
      uploading.value = false;
    }
  }
}

function validate(): string {
  if (!form.occurredAt) return '请选择发生日期。';
  if (form.recordType === 'milestone' && !form.milestoneType) return '请选择时间节点类型。';
  if (form.recordType !== 'milestone' && !form.title.trim()) return '请填写活动名称。';
  const hoursValue = Number(form.hours);
  if (form.recordType !== 'milestone') {
    if (form.hours === '' || Number.isNaN(hoursValue) || hoursValue <= 0) return '请填写大于 0 的学时/时长。';
    if (hoursValue > 1000) return '学时/时长不能超过 1000。';
  }
  if (form.recordType === 'volunteer' && !form.orgName.trim()) return '请填写志愿组织名称。';
  return '';
}

async function submit() {
  if (busy.value) return;
  error.value = validate();
  if (error.value) return;
  busy.value = true;
  try {
    const body = {
      recordType: form.recordType,
      occurredAt: form.occurredAt,
      milestoneType: form.recordType === 'milestone' ? form.milestoneType : null,
      title: form.recordType === 'milestone' ? '' : form.title.trim(),
      location: form.recordType === 'study' ? form.location.trim() : '',
      content: form.content.trim(),
      hours: form.recordType === 'milestone' ? null : Number(form.hours),
      orgName: form.recordType === 'volunteer' ? form.orgName.trim() : '',
      witness: form.recordType === 'milestone' ? '' : form.witness.trim(),
    };
    const saved = isCreate.value
      ? await partyApi.createRecord(body)
      : await partyApi.updateRecord(props.record!.id, { ...body, expectedVersion: props.record!.version });
    if (form.files.length) await uploadTo(saved.id, form.files);
    element_close();
    emit('saved', saved);
  } catch (cause) {
    error.value = cause instanceof PartyApiError ? cause.message : '保存失败，请重试。';
  } finally {
    busy.value = false;
  }
}

function element_close() {
  dialog.value?.close();
  emit('close');
}
</script>

<template>
  <dialog ref="dialog" @close="emit('close')">
    <div class="pa-dialog-head">
      <h2>{{ isCreate ? '新增党团事务记录' : `编辑${RECORD_TYPE_LABEL[record!.recordType]}` }}</h2>
      <button class="pa-button is-small" aria-label="关闭" @click="element_close"><PartyIcon name="close" :size="15"/></button>
    </div>
    <form class="pa-dialog-body" @submit.prevent="submit">
      <label v-if="isCreate" class="pa-field">
        记录类型
        <select v-model="form.recordType" class="pa-input">
          <option value="milestone">时间节点（申请书/谈话/积极分子/发展对象/预备党员）</option>
          <option value="study">学时活动（理论学习、实践等）</option>
          <option value="volunteer">志愿活动</option>
        </select>
      </label>
      <label class="pa-field">发生日期<input v-model="form.occurredAt" type="date" class="pa-input" required></label>
      <label v-if="form.recordType === 'milestone'" class="pa-field">
        节点类型
        <select v-model="form.milestoneType" class="pa-input">
          <option value="" disabled>选择节点</option>
          <option v-for="item in MILESTONE_TYPES" :key="item" :value="item">{{ item }}</option>
        </select>
      </label>
      <label v-if="form.recordType !== 'milestone'" class="pa-field">
        {{ form.recordType === 'study' ? '活动名称' : '志愿活动名称' }}
        <input v-model="form.title" class="pa-input" maxlength="100" placeholder="不超过 100 字">
      </label>
      <label v-if="form.recordType === 'study'" class="pa-field">地点<input v-model="form.location" class="pa-input" maxlength="100"></label>
      <label v-if="form.recordType === 'volunteer'" class="pa-field">组织单位<input v-model="form.orgName" class="pa-input" maxlength="100" placeholder="组织本次志愿活动的单位"></label>
      <label v-if="form.recordType !== 'milestone'" class="pa-field">{{ form.recordType === 'study' ? '学时' : '志愿时长（小时）' }}<input v-model="form.hours" type="number" min="0.1" max="1000" step="0.1" class="pa-input"></label>
      <label v-if="form.recordType !== 'milestone'" class="pa-field">证明人<input v-model="form.witness" class="pa-input" maxlength="100"></label>
      <label class="pa-field">补充说明<textarea v-model="form.content" class="pa-input" maxlength="2000" placeholder="选填，不超过 2000 字"></textarea></label>

      <div class="pa-field">
        证明材料（PDF / Word / JPG / PNG，单件 ≤ 20 MB）
        <label class="pa-upload" :class="{ 'is-disabled': !uploadAllowed }">
          <input type="file" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" :disabled="!uploadAllowed" @change="pickFiles">
          <span v-if="uploadAllowed">选择文件，保存时一并上传</span>
          <span v-else>{{ record && record.userId === session.state.user.id ? '记录审核通过后本人不能补传，请联系团支书/老师' : '仅记录管理人可维护附件' }}</span>
        </label>
        <ul v-if="form.files.length" class="pa-file-list">
          <li v-for="(file, index) in form.files" :key="`${file.name}-${index}`">
            <PartyIcon name="file" :size="14"/><span>{{ file.name }}</span><small>{{ formatBytes(file.size) }}</small>
            <button type="button" class="pa-button is-small" @click="form.files.splice(index, 1)">移除</button>
          </li>
        </ul>
        <ul v-else-if="files.length" class="pa-file-list">
          <li v-for="file in files" :key="file.id">
            <PartyIcon name="file" :size="14"/><span>{{ file.name }}</span><small>{{ formatBytes(file.sizeBytes) }}</small>
          </li>
        </ul>
        <p v-if="filesError" class="pa-error">{{ filesError }}</p>
      </div>

      <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
    </form>
    <div class="pa-dialog-foot">
      <button type="button" class="pa-button" @click="element_close">取消</button>
      <button type="button" class="pa-button is-primary" :disabled="busy || uploading" @click="submit">
        {{ busy || uploading ? '正在保存…' : '保存' }}
      </button>
    </div>
  </dialog>
</template>

<style scoped>
form{display:grid;gap:14px}
.pa-upload{display:flex;flex-direction:column;gap:6px;border:1px dashed #d8bdb6;border-radius:8px;padding:12px;font-size:12px;color:var(--pa-muted);cursor:pointer;background:#fdf9f8}
.pa-upload.is-disabled{cursor:not-allowed;color:#b3a49e}
.pa-upload input{font-size:12px}
.pa-file-list{list-style:none;margin:4px 0 0;padding:0;display:grid;gap:6px;font-size:12px}
.pa-file-list li{display:flex;gap:8px;align-items:center;border:1px solid var(--pa-line);border-radius:7px;padding:7px 10px;background:#fff}
.pa-file-list li span{flex:1;min-width:0;overflow-wrap:anywhere}
.pa-file-list li small{color:var(--pa-muted);flex-shrink:0}
</style>
