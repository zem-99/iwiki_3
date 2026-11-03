<script setup lang="ts">
import { reactive, ref } from 'vue';
import { activityApi } from '@/services/activity-api';
import type { Activity } from '@/types/activity';

const props = defineProps<{ activity: Activity }>();
const emit = defineEmits<{ saved: [activity: Activity]; cancel: [] }>();
const toInput = (value: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const form = reactive({
  title: props.activity.title,
  seriesName: props.activity.seriesName,
  aliases: props.activity.aliases.join('，'),
  startsAt: toInput(props.activity.startsAt),
  endsAt: toInput(props.activity.endsAt),
  editionYear: props.activity.editionYear,
  typicalMonth: props.activity.typicalMonth,
  summary: props.activity.summary,
  national: props.activity.awards.national,
  provincial: props.activity.awards.provincial,
  school: props.activity.awards.school,
  awardsSummary: props.activity.awards.summary,
  links: props.activity.links.map((link) => `${link.label} | ${link.url}`).join('\n'),
});
const saving = ref(false);
const error = ref('');
async function save() {
  saving.value = true; error.value = '';
  try {
    const input = {
      title: form.title, seriesName: form.seriesName,
      aliases: form.aliases.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean),
      startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
      endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      editionYear: form.editionYear === null ? null : Number(form.editionYear),
      typicalMonth: form.typicalMonth === null ? null : Number(form.typicalMonth),
      summary: form.summary,
      awards: { national: Number(form.national), provincial: Number(form.provincial), school: Number(form.school), summary: form.awardsSummary },
      links: form.links.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
        const [label, ...rest] = line.split('|');
        return { label: label.trim(), url: rest.join('|').trim() };
      }),
    };
    emit('saved', await activityApi.update(props.activity.id, input));
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '保存失败'; }
  finally { saving.value = false; }
}
</script>

<template>
  <div class="edit-overlay">
    <form class="edit-form" @submit.prevent="save">
      <header><div><h2>编辑活动信息</h2><p>保存后将保留人工版本，重新解析不会覆盖。</p></div><button type="button" class="edit-form__close" @click="emit('cancel')">×</button></header>
      <div class="edit-form__grid">
        <label class="wide">活动标题<input v-model="form.title" required maxlength="300" /></label>
        <label>系列名称<input v-model="form.seriesName" required maxlength="300" /></label>
        <label>通常开启月份<input v-model="form.typicalMonth" type="number" min="1" max="12" placeholder="1–12" /></label>
        <label class="wide">别名（逗号分隔）<input v-model="form.aliases" placeholder="大创，国创" /></label>
        <label>开始时间<input v-model="form.startsAt" type="datetime-local" /></label>
        <label>截止时间<input v-model="form.endsAt" type="datetime-local" /></label>
        <label>届次年份<input v-model="form.editionYear" type="number" min="2000" max="2200" /></label>
        <label class="wide">通知正文<textarea v-model="form.summary" rows="8" /></label>
        <label>国家级获奖<input v-model="form.national" type="number" min="0" /></label>
        <label>省级获奖<input v-model="form.provincial" type="number" min="0" /></label>
        <label>校级获奖<input v-model="form.school" type="number" min="0" /></label>
        <label class="wide">获奖概要<input v-model="form.awardsSummary" /></label>
        <label class="wide">相关链接（每行“名称 | URL”）<textarea v-model="form.links" rows="3" placeholder="学院官网 | https://example.com" /></label>
      </div>
      <p v-if="error" class="edit-form__error">{{ error }}</p>
      <footer><button type="button" class="secondary" @click="emit('cancel')">取消</button><button type="submit" class="primary" :disabled="saving">{{ saving ? '保存中…' : '保存修改' }}</button></footer>
    </form>
  </div>
</template>

<style scoped>
.edit-overlay { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: 24px; background: rgb(15 23 42 / 42%); }
.edit-form { width: min(720px, 100%); max-height: calc(100vh - 48px); overflow-y: auto; padding: 24px; border-radius: 14px; background: #fff; box-shadow: 0 24px 80px rgb(15 23 42 / 24%); }
.edit-form header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; }
h2 { margin: 0; color: #111827; font-size: 20px; } header p { margin: 6px 0 0; color: #6b7280; font-size: 12px; }
.edit-form__close { border: 0; background: transparent; color: #6b7280; font-size: 25px; cursor: pointer; }
.edit-form__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; }
label { display: flex; flex-direction: column; gap: 6px; color: #4b5563; font-size: 12px; }
label.wide { grid-column: 1 / -1; }
input, textarea { width: 100%; box-sizing: border-box; padding: 9px 10px; border: 1px solid #d1d5db; border-radius: 7px; outline: 0; color: #1f2937; font: inherit; font-size: 13px; }
input:focus, textarea:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgb(37 99 235 / 8%); }
textarea { resize: vertical; line-height: 1.6; }
.edit-form__error { color: #dc2626; font-size: 13px; }
footer { display: flex; justify-content: flex-end; gap: 10px; margin-top: 22px; }
footer button { padding: 8px 17px; border-radius: 7px; cursor: pointer; }
.secondary { border: 1px solid #d1d5db; background: #fff; color: #4b5563; }.primary { border: 1px solid #2563eb; background: #2563eb; color: #fff; }.primary:disabled { opacity: .5; }
@media (max-width: 640px) { .edit-overlay { padding: 10px; }.edit-form { padding: 18px; }.edit-form__grid { grid-template-columns: 1fr; } label.wide { grid-column: auto; } }
</style>
