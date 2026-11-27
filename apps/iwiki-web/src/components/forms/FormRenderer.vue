<script setup lang="ts">
import { ref } from 'vue';
import { formApi } from '@/services/form-api';
import type { AnswerValue, AttachmentAnswer, FormAnswers, FormQuestion } from '@/types/form';

const props = defineProps<{
  questions: FormQuestion[];
  modelValue: FormAnswers;
  disabled?: boolean;
  uploadToken?: string;
  responseId?: string;
  receiptToken?: string;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: FormAnswers] }>();
const uploading = ref('');
const uploadErrors = ref<Record<string, string>>({});

function value(question: FormQuestion): AnswerValue | undefined { return props.modelValue[question.id]; }
function update(question: FormQuestion, next: AnswerValue) {
  emit('update:modelValue', { ...props.modelValue, [question.id]: next });
}
function toggleOption(question: FormQuestion, option: string, checked: boolean) {
  const current = Array.isArray(value(question)) ? [...value(question) as string[]] : [];
  update(question, checked ? [...new Set([...current, option])] : current.filter((item) => item !== option));
}
function files(question: FormQuestion): AttachmentAnswer[] {
  const current = value(question);
  return Array.isArray(current) ? current as AttachmentAnswer[] : [];
}
async function upload(question: FormQuestion, event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = [...(input.files ?? [])];
  input.value = '';
  if (!selected.length || !props.uploadToken) return;
  uploadErrors.value[question.id] = '';
  if (files(question).length + selected.length > (question.maxFiles ?? 3)) {
    uploadErrors.value[question.id] = `最多上传 ${question.maxFiles ?? 3} 个文件`;
    return;
  }
  uploading.value = question.id;
  try {
    const uploaded: AttachmentAnswer[] = [];
    for (const file of selected) {
      if (file.size > (question.maxSizeMb ?? 10) * 1024 * 1024) throw new Error(`${file.name} 超过 ${question.maxSizeMb ?? 10}MB`);
      const context = props.responseId && props.receiptToken ? { responseId: props.responseId, receiptToken: props.receiptToken } : undefined;
      uploaded.push(await formApi.uploadPublic(props.uploadToken, question.id, file, context));
    }
    update(question, [...files(question), ...uploaded]);
  } catch (error) {
    uploadErrors.value[question.id] = error instanceof Error ? error.message : '附件上传失败';
  } finally { uploading.value = ''; }
}
function removeFile(question: FormQuestion, fileId: string) {
  update(question, files(question).filter((file) => file.id !== fileId));
}
function formatSize(size: number): string { return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`; }
</script>

<template>
  <div class="form-renderer">
    <section v-for="(question, index) in questions" :key="question.id" class="form-question">
      <div class="form-question__heading">
        <label :for="`question-${question.id}`">{{ index + 1 }}. {{ question.title }}<span v-if="question.required" class="form-required">*</span></label>
        <span class="form-question__type">{{ { single: '单选', multiple: '多选', text: '单行填空', textarea: '多行填空', number: '数字', date: '日期', rating: '评分', file: '文件上传' }[question.type] }}</span>
      </div>
      <p v-if="question.description" class="form-question__description">{{ question.description }}</p>

      <div v-if="question.type === 'single'" class="form-options">
        <label v-for="option in question.options" :key="option" class="form-option">
          <input type="radio" :name="question.id" :checked="value(question) === option" :disabled="disabled" @change="update(question, option)" />
          <span>{{ option }}</span>
        </label>
      </div>
      <div v-else-if="question.type === 'multiple'" class="form-options">
        <label v-for="option in question.options" :key="option" class="form-option">
          <input type="checkbox" :checked="Array.isArray(value(question)) && (value(question) as string[]).includes(option)" :disabled="disabled" @change="toggleOption(question, option, ($event.target as HTMLInputElement).checked)" />
          <span>{{ option }}</span>
        </label>
        <p v-if="question.minSelections || question.maxSelections !== question.options.length" class="form-hint">可选择 {{ question.minSelections ?? 0 }}–{{ question.maxSelections ?? question.options.length }} 项</p>
      </div>
      <input v-else-if="question.type === 'text'" :id="`question-${question.id}`" class="form-input" type="text" :maxlength="question.maxLength" :value="value(question) ?? ''" :disabled="disabled" :placeholder="`请输入，最多 ${question.maxLength ?? 200} 字`" @input="update(question, ($event.target as HTMLInputElement).value)" />
      <textarea v-else-if="question.type === 'textarea'" :id="`question-${question.id}`" class="form-input form-textarea" :maxlength="question.maxLength" :value="String(value(question) ?? '')" :disabled="disabled" :placeholder="`请输入，最多 ${question.maxLength ?? 2000} 字`" @input="update(question, ($event.target as HTMLTextAreaElement).value)" />
      <input v-else-if="question.type === 'number'" :id="`question-${question.id}`" class="form-input" type="number" :min="question.min" :max="question.max" :value="value(question) ?? ''" :disabled="disabled" @input="update(question, ($event.target as HTMLInputElement).value)" />
      <input v-else-if="question.type === 'date'" :id="`question-${question.id}`" class="form-input" type="date" :value="value(question) ?? ''" :disabled="disabled" @input="update(question, ($event.target as HTMLInputElement).value)" />
      <div v-else-if="question.type === 'rating'" class="form-rating" role="group" aria-label="评分">
        <button v-for="score in 5" :key="score" type="button" :class="{ 'form-rating__active': Number(value(question)) >= score }" :disabled="disabled" :aria-label="`${score} 分`" @click="update(question, score)">★</button>
        <span v-if="value(question)">{{ value(question) }} 分</span>
      </div>
      <div v-else-if="question.type === 'file'" class="form-files">
        <div v-for="file in files(question)" :key="file.id" class="form-file">
          <span>{{ file.name }} <small>{{ formatSize(file.size) }}</small></span>
          <button v-if="!disabled" type="button" aria-label="移除附件" @click="removeFile(question, file.id)">移除</button>
        </div>
        <label v-if="!disabled && files(question).length < (question.maxFiles ?? 3)" class="form-upload">
          {{ uploading === question.id ? '上传中…' : '选择文件' }}
          <input type="file" :multiple="(question.maxFiles ?? 3) > 1" :accept="question.allowedExtensions?.map((ext) => `.${ext}`).join(',')" :disabled="uploading === question.id" @change="upload(question, $event)" />
        </label>
        <p class="form-hint">支持 {{ question.allowedExtensions?.join(' / ') }}，单个不超过 {{ question.maxSizeMb ?? 10 }}MB，最多 {{ question.maxFiles ?? 3 }} 个</p>
        <p v-if="uploadErrors[question.id]" class="form-error">{{ uploadErrors[question.id] }}</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.form-renderer { display: grid; gap: 1rem; }
.form-question { padding: 1.15rem 1.25rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); }
.form-question__heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; }
.form-question__heading label { color: var(--iwiki-fg); font-weight: 600; line-height: 1.6; }
.form-question__type { flex: none; color: var(--iwiki-muted-fg); font-size: .72rem; }
.form-required { margin-left: .25rem; color: var(--iwiki-danger); }
.form-question__description { margin: .35rem 0 .8rem; color: var(--iwiki-fg-secondary); font-size: .8125rem; line-height: 1.6; white-space: pre-wrap; }
.form-options { display: grid; gap: .6rem; margin-top: .8rem; }
.form-option { display: flex; align-items: center; gap: .55rem; width: fit-content; cursor: pointer; line-height: 1.5; }
.form-option input { width: 1rem; height: 1rem; margin: 0; accent-color: var(--iwiki-primary); }
.form-input { width: 100%; margin-top: .8rem; padding: .65rem .75rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); outline: none; background: var(--iwiki-card); color: var(--iwiki-fg); font: inherit; }
.form-input:focus { border-color: var(--iwiki-primary); box-shadow: 0 0 0 3px var(--iwiki-ring); }
.form-textarea { min-height: 7rem; resize: vertical; }
.form-hint { margin: .45rem 0 0; color: var(--iwiki-muted-fg); font-size: .75rem; }
.form-rating { display: flex; align-items: center; gap: .25rem; margin-top: .8rem; }
.form-rating button { padding: .15rem; border: 0; background: transparent; color: var(--iwiki-border-strong); font-size: 1.75rem; cursor: pointer; }
.form-rating button.form-rating__active { color: #f5a623; }
.form-rating span { margin-left: .5rem; color: var(--iwiki-fg-secondary); }
.form-files { margin-top: .8rem; }
.form-file { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .55rem .7rem; margin-bottom: .4rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); }
.form-file small { color: var(--iwiki-muted-fg); }
.form-file button { border: 0; background: none; color: var(--iwiki-danger); cursor: pointer; }
.form-upload { display: inline-flex; padding: .45rem .8rem; border: 1px dashed var(--iwiki-primary); border-radius: var(--iwiki-radius); color: var(--iwiki-primary); cursor: pointer; }
.form-upload input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.form-error { color: var(--iwiki-danger); font-size: .8rem; }
@media (max-width: 640px) { .form-question { padding: 1rem; } .form-question__type { display: none; } }
</style>
