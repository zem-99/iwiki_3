<script setup lang="ts">
/**
 * 简历编辑端：直接在一张 A4 纸上写。
 *
 * 纸面就是最终排版（与阅读端、导出的 PDF 用同一套 resume-sheet 样式），
 * 所有编辑控件都是「无边框输入框」，不悬停的时候看不出是输入框；
 * 换类型、上下移、删除这类操作只在鼠标悬停到对应位置时才浮出来，
 * 不再有顶部的标题栏，也不需要先看一遍表单再想象排版。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { api } from '@/services/api';
import {
  CONTACT_KINDS,
  emptyEntry,
  newId,
  parseResumeConfig,
  type ResumeConfig,
  type ResumeContactKind,
  type ResumeItemType,
} from '@/types/resume';
import ResumeContactIcon from '@/components/ResumeContactIcon.vue';
import { useResumePhotoFit } from '@/composables/useResumePhotoFit';
import '@/styles/resume-sheet.css';

const props = defineProps<{ modelValue?: Record<string, unknown> }>();
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, unknown>] }>();

const config = computed(() => parseResumeConfig(props.modelValue));

function update(patch: Partial<ResumeConfig>) {
  emit('update:modelValue', { ...config.value, ...patch });
}
function sections() {
  return config.value.sections.map((section) => ({ ...section }));
}
function patchSection(index: number, patch: Partial<ResumeConfig['sections'][number]>) {
  update({ sections: sections().map((section, i) => (i === index ? { ...section, ...patch } : section)) });
}
function addSection() {
  update({ sections: [...sections(), { id: newId('sec'), title: '新分区', items: [emptyEntry('item')] }] });
}
function removeSection(index: number) {
  if (config.value.sections.length <= 1) return;
  update({ sections: sections().filter((_, i) => i !== index) });
}
function moveSection(index: number, delta: number) {
  const list = sections();
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target], list[index]];
  update({ sections: list });
}

function patchItem(sectionIndex: number, itemIndex: number, patch: Record<string, string | undefined>) {
  const next = sections();
  next[sectionIndex].items = next[sectionIndex].items.map((item, i) => (i === itemIndex ? { ...item, ...patch } : item));
  update({ sections: next });
}
function addItem(sectionIndex: number, type: ResumeItemType) {
  const next = sections();
  next[sectionIndex].items = [...next[sectionIndex].items, emptyEntry(type)];
  update({ sections: next });
}
function removeItem(sectionIndex: number, itemIndex: number) {
  const next = sections();
  next[sectionIndex].items = next[sectionIndex].items.filter((_, i) => i !== itemIndex);
  update({ sections: next });
}
function moveItem(sectionIndex: number, itemIndex: number, delta: number) {
  const items = [...sections()[sectionIndex].items];
  const target = itemIndex + delta;
  if (target < 0 || target >= items.length) return;
  [items[itemIndex], items[target]] = [items[target], items[itemIndex]];
  patchSection(sectionIndex, { items });
}

/** 「条目」还能再写一段正文：没写过的条目不要显示空的「补充说明」占位 */
const expanded = ref<string[]>([]);
function showEntryText(entryId: string, text: string | undefined): boolean {
  return Boolean(text) || expanded.value.includes(entryId);
}
function toggleEntryText(sectionIndex: number, itemIndex: number) {
  const entry = config.value.sections[sectionIndex].items[itemIndex];
  if (showEntryText(entry.id, entry.text)) {
    expanded.value = expanded.value.filter((id) => id !== entry.id);
    if (entry.text) patchItem(sectionIndex, itemIndex, { text: '' });
    return;
  }
  expanded.value = [...expanded.value, entry.id];
}

function patchContact(index: number, patch: Record<string, string>) {
  update({ contacts: config.value.contacts.map((contact, i) => (i === index ? { ...contact, ...patch } : contact)) });
}
function addContact() {
  update({ contacts: [...config.value.contacts, { id: newId('c'), kind: 'link', text: '' }] });
}
function removeContact(index: number) {
  update({ contacts: config.value.contacts.filter((_, i) => i !== index) });
}

/** 多行文本随内容长高，纸上不会出现内部滚动条 */
const sheet = ref<HTMLElement | null>(null);
function grow(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
function autoGrow(event: Event) {
  grow(event.target as HTMLTextAreaElement);
}
/** 载入已有内容时也按内容撑开（否则多行内容会挤在一行里） */
function growAll() {
  sheet.value?.querySelectorAll<HTMLTextAreaElement>('textarea').forEach(grow);
}
onMounted(() => nextTick(growAll));
watch(() => props.modelValue, () => nextTick(growAll));

/* ---------- 照片：抬头右上角 ---------- */
/** 照片（含占位框）按抬头文字高度自适应，尺寸与阅读端、导出的 PDF 一致 */
const head = ref<HTMLElement | null>(null);
const { headStyle, onPhotoLoad, measure, resetAspect } = useResumePhotoFit(head);
watch(() => props.modelValue, () => nextTick(measure));

const photoInput = ref<HTMLInputElement | null>(null);
const photoUploading = ref(false);
const photoError = ref('');

function pickPhoto() {
  photoError.value = '';
  photoInput.value?.click();
}

async function onPhotoChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    photoError.value = '请选择图片文件';
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    photoError.value = '图片请不要超过 5MB';
    return;
  }
  photoUploading.value = true;
  try {
    const uploaded = await api.uploadImage(file);
    update({ profile: { ...config.value.profile, photoUrl: uploaded.url } });
  } catch (e) {
    photoError.value = e instanceof Error ? e.message : '上传失败';
  } finally {
    photoUploading.value = false;
  }
}

function clearPhoto() {
  update({ profile: { name: config.value.profile.name } });
  // 移除照片后占位框按 3:4 估，别沿用了上一张照片的比例
  nextTick(() => { resetAspect(); measure(); });
}

const ITEM_TYPES: { value: ResumeItemType; label: string }[] = [
  { value: 'item', label: '条目' },
  { value: 'desc', label: '要点' },
  { value: 'bullet', label: '自由' },
];
</script>

<template>
  <div class="resume-edit">
    <div class="resume-edit__scroll">
      <article ref="sheet" class="resume-sheet resume-edit__sheet">
        <!-- 抬头：姓名居中，照片贴右上角 -->
        <header
          ref="head"
          class="resume-sheet__head resume-edit__head"
          :class="{ 'resume-sheet__head--photo': Boolean(config.profile.photoUrl) }"
          :style="headStyle"
        >
          <div class="resume-edit__photo" :class="{ 'resume-edit__photo--empty': !config.profile.photoUrl }">
            <img v-if="config.profile.photoUrl" :src="config.profile.photoUrl" alt="简历照片" @load="onPhotoLoad" />
            <button v-else type="button" class="resume-edit__photo-add" @click="pickPhoto">
              {{ photoUploading ? '上传中…' : '＋ 照片' }}
            </button>
            <div v-if="config.profile.photoUrl" class="resume-edit__photo-tools">
              <button type="button" @click="pickPhoto">更换</button>
              <button type="button" @click="clearPhoto">移除</button>
            </div>
          </div>

          <input
            class="resume-sheet__name resume-edit__input resume-edit__input--name"
            :value="config.profile.name"
            placeholder="姓名"
            aria-label="姓名"
            @input="update({ profile: { ...config.profile, name: ($event.target as HTMLInputElement).value } })"
          />

          <p v-if="config.contacts.some((contact) => contact.text.trim())" class="resume-sheet__contacts">
            <span v-for="contact in config.contacts.filter((item) => item.text.trim())" :key="contact.id" class="resume-sheet__contact">
              <ResumeContactIcon :kind="contact.kind" />{{ contact.text }}
            </span>
          </p>
          <p v-else class="resume-edit__placeholder">在下方填写邮箱、电话等联系方式</p>

          <!-- 联系方式的编辑区：悬停抬头才出现，纸面保持干净 -->
          <ul class="resume-edit__contacts">
            <li v-for="(contact, index) in config.contacts" :key="contact.id">
              <select
                class="resume-edit__kind"
                :value="contact.kind"
                aria-label="联系方式类型"
                @change="patchContact(index, { kind: ($event.target as HTMLSelectElement).value as ResumeContactKind })"
              >
                <option v-for="item in CONTACT_KINDS" :key="item.kind" :value="item.kind">{{ item.label }}</option>
              </select>
              <input
                class="resume-edit__input"
                :value="contact.text"
                placeholder="显示文本，如 me@example.com"
                @input="patchContact(index, { text: ($event.target as HTMLInputElement).value })"
              />
              <input
                class="resume-edit__input"
                :value="contact.href ?? ''"
                placeholder="链接地址（可留空）"
                @input="patchContact(index, { href: ($event.target as HTMLInputElement).value })"
              />
              <button type="button" class="resume-edit__mini" title="删除" @click="removeContact(index)">×</button>
            </li>
          </ul>
          <button v-if="config.contacts.length < 8" type="button" class="resume-edit__ghost" @click="addContact">＋ 联系方式</button>
          <p v-if="photoError" class="resume-edit__error" role="alert">{{ photoError }}</p>
          <input ref="photoInput" type="file" accept="image/*" class="resume-edit__photo-input" @change="onPhotoChange" />
        </header>

        <div class="resume-sheet__body">
          <section v-for="(section, sectionIndex) in config.sections" :key="section.id" class="resume-sheet__section resume-edit__section">
            <div class="resume-sheet__section-title resume-edit__section-head">
              <input
                class="resume-edit__input resume-edit__input--section"
                :value="section.title"
                placeholder="分区标题，如 教育经历"
                aria-label="分区标题"
                @input="patchSection(sectionIndex, { title: ($event.target as HTMLInputElement).value })"
              />
              <span class="resume-edit__tools">
                <button type="button" class="resume-edit__mini" title="上移分区" :disabled="sectionIndex === 0" @click="moveSection(sectionIndex, -1)">↑</button>
                <button type="button" class="resume-edit__mini" title="下移分区" :disabled="sectionIndex === config.sections.length - 1" @click="moveSection(sectionIndex, 1)">↓</button>
                <button type="button" class="resume-edit__mini" title="删除分区" :disabled="config.sections.length <= 1" @click="removeSection(sectionIndex)">×</button>
              </span>
            </div>

            <div
              v-for="(entry, itemIndex) in section.items"
              :key="entry.id"
              class="resume-edit__entry"
            >
              <!-- 条目：机构/学位 与 专业/时间 两列 -->
              <template v-if="entry.type === 'item'">
                <p class="resume-sheet__line">
                  <input
                    class="resume-edit__input resume-edit__input--strong"
                    :value="entry.title"
                    placeholder="机构 / 项目名"
                    @input="patchItem(sectionIndex, itemIndex, { title: ($event.target as HTMLInputElement).value })"
                  />
                  <input
                    class="resume-edit__input resume-edit__input--right"
                    :value="entry.subtitle"
                    placeholder="学位 / 角色"
                    @input="patchItem(sectionIndex, itemIndex, { subtitle: ($event.target as HTMLInputElement).value })"
                  />
                </p>
                <p class="resume-sheet__line resume-sheet__line--sub">
                  <input
                    class="resume-edit__input"
                    :value="entry.detail"
                    placeholder="专业 / 方向"
                    @input="patchItem(sectionIndex, itemIndex, { detail: ($event.target as HTMLInputElement).value })"
                  />
                  <input
                    class="resume-edit__input resume-edit__input--right"
                    :value="entry.period"
                    placeholder="时间，如 2024.09 - 2027.07"
                    @input="patchItem(sectionIndex, itemIndex, { period: ($event.target as HTMLInputElement).value })"
                  />
                </p>
                <textarea
                  v-if="showEntryText(entry.id, entry.text)"
                  class="resume-sheet__text resume-edit__input resume-edit__textarea"
                  rows="1"
                  :value="entry.text"
                  placeholder="补充说明（可留空）"
                  @input="patchItem(sectionIndex, itemIndex, { text: ($event.target as HTMLTextAreaElement).value }); autoGrow($event)"
                />
              </template>

              <!-- 要点：标签加粗 + 内容 -->
              <p v-else-if="entry.type === 'desc'" class="resume-sheet__bullet">
                <input
                  class="resume-edit__input resume-edit__input--label"
                  :value="entry.title"
                  placeholder="标签"
                  @input="patchItem(sectionIndex, itemIndex, { title: ($event.target as HTMLInputElement).value })"
                />
                <span class="resume-edit__colon" aria-hidden="true">：</span>
                <textarea
                  class="resume-edit__input resume-edit__textarea"
                  rows="1"
                  :value="entry.text"
                  placeholder="内容"
                  @input="patchItem(sectionIndex, itemIndex, { text: ($event.target as HTMLTextAreaElement).value }); autoGrow($event)"
                />
              </p>

              <!-- 自由条目 -->
              <p v-else class="resume-sheet__bullet">
                <textarea
                  class="resume-edit__input resume-edit__textarea"
                  rows="1"
                  :value="entry.text"
                  placeholder="这一条的内容"
                  @input="patchItem(sectionIndex, itemIndex, { text: ($event.target as HTMLTextAreaElement).value }); autoGrow($event)"
                />
              </p>

              <!-- 条目操作：悬停浮出 -->
              <span class="resume-edit__tools resume-edit__tools--entry">
                <select
                  class="resume-edit__type"
                  :value="entry.type"
                  aria-label="条目类型"
                  @change="patchItem(sectionIndex, itemIndex, { type: ($event.target as HTMLSelectElement).value })"
                >
                  <option v-for="item in ITEM_TYPES" :key="item.value" :value="item.value">{{ item.label }}</option>
                </select>
                <button v-if="entry.type === 'item'" type="button" class="resume-edit__mini" title="补充说明" @click="toggleEntryText(sectionIndex, itemIndex)">
                  {{ showEntryText(entry.id, entry.text) ? '－正文' : '＋正文' }}
                </button>
                <button type="button" class="resume-edit__mini" title="上移" :disabled="itemIndex === 0" @click="moveItem(sectionIndex, itemIndex, -1)">↑</button>
                <button type="button" class="resume-edit__mini" title="下移" :disabled="itemIndex === section.items.length - 1" @click="moveItem(sectionIndex, itemIndex, 1)">↓</button>
                <button type="button" class="resume-edit__mini" title="删除" @click="removeItem(sectionIndex, itemIndex)">×</button>
              </span>
            </div>

            <div class="resume-edit__add-row">
              <button type="button" class="resume-edit__ghost" @click="addItem(sectionIndex, 'item')">＋ 条目</button>
              <button type="button" class="resume-edit__ghost" @click="addItem(sectionIndex, 'desc')">＋ 要点</button>
              <button type="button" class="resume-edit__ghost" @click="addItem(sectionIndex, 'bullet')">＋ 自由条目</button>
            </div>
          </section>

          <button type="button" class="resume-edit__ghost resume-edit__ghost--block" @click="addSection">＋ 新分区</button>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.resume-edit { height: 100%; min-height: 0; background: var(--iwiki-bg, #eef1f6); }
.resume-edit__scroll { height: 100%; overflow: auto; padding: 1.5rem 1rem 3rem; }
.resume-edit__sheet { box-shadow: 0 10px 30px rgb(15 23 42 / 10%); }

/* 输入框在纸上是「隐形」的：只有悬停/聚焦时才显出可编辑的边界 */
.resume-edit__input {
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: inherit;
  padding: 0 2px;
}
.resume-edit__input::placeholder { color: #b6bec9; }
.resume-edit__input:hover { border-color: #dfe4ec; }
.resume-edit__input:focus { outline: none; border-color: var(--iwiki-primary, #2563eb); background: #fff; }
.resume-edit__textarea { display: block; width: 100%; resize: none; overflow: hidden; }

.resume-edit__head .resume-edit__input--name {
  display: block; width: 100%; text-align: center; padding: 0 4px;
  /* .resume-edit__input 的 font: inherit 会继承到 UI 字号，姓名得按纸面来（26.7px 宋体加粗），
     否则编辑时看到的姓名比最终排版小一半 */
  font-size: 26.7px; font-weight: 700; line-height: 1.15;
}
.resume-edit__placeholder { margin: 0; color: #b6bec9; font-size: 11.5px; }

/* 照片 */
.resume-edit__photo {
  /* 尺寸跟阅读端的照片一致，由 useResumePhotoFit 算好（见 resume-sheet.css 的变量） */
  position: absolute; right: 0; top: 0;
  width: calc(var(--resume-photo-w, 78px) * var(--resume-photo-scale, 1));
  height: calc(var(--resume-photo-h, 104px) * var(--resume-photo-scale, 1));
}
.resume-edit__photo img { width: 100%; height: 100%; object-fit: cover; }
.resume-edit__photo--empty {
  display: grid; place-items: center;
  border: 1px dashed #cfd6e0; border-radius: 3px; background: #f8fafc;
}
.resume-edit__photo-add {
  border: 0; background: transparent; color: var(--iwiki-muted-fg, #6b7280);
  font: inherit; font-size: .75rem; cursor: pointer;
}
.resume-edit__photo-add:hover { color: var(--iwiki-primary, #2563eb); }
.resume-edit__photo-tools {
  position: absolute; left: 0; right: 0; bottom: 0;
  display: flex; gap: 2px; justify-content: center;
  padding: 3px; background: rgb(15 23 42 / 62%);
  opacity: 0; transition: opacity .12s;
}
.resume-edit__photo:hover .resume-edit__photo-tools { opacity: 1; }
/* 触屏没有 hover：照片工具常显，否则无法换/删照片 */
@media (hover: none) and (pointer: coarse) {
  .resume-edit__photo-tools { opacity: 1; }
}
.resume-edit__photo-tools button {
  padding: 1px 5px; border: 0; border-radius: 3px; background: rgb(255 255 255 / 88%);
  color: #111827; font: inherit; font-size: .68rem; cursor: pointer;
}
.resume-edit__photo-input { display: none; }

/* 联系方式：纸面只显示文字，编辑区悬停抬头才出现 */
.resume-edit__contacts {
  list-style: none; display: flex; flex-direction: column; gap: 2px;
  max-width: 30rem; margin: 0 auto; padding: 6px 0 0;
  opacity: 0; max-height: 0; overflow: hidden; transition: opacity .12s;
}
.resume-edit__head:hover .resume-edit__contacts,
.resume-edit__head:focus-within .resume-edit__contacts { opacity: 1; max-height: 22rem; }
.resume-edit__contacts li { display: flex; align-items: center; gap: 4px; font-family: var(--iwiki-font, system-ui, sans-serif); font-size: .74rem; }
.resume-edit__kind {
  flex: 0 0 5rem; padding: 1px 2px; border: 1px solid #dfe4ec; border-radius: 3px;
  background: #fff; color: inherit; font: inherit; font-size: .7rem;
}
.resume-edit__mini {
  min-width: 1.25rem; padding: 1px 4px; border: 1px solid transparent; border-radius: 3px;
  background: transparent; color: var(--iwiki-muted-fg, #6b7280); font: inherit; font-size: .7rem; cursor: pointer;
}
.resume-edit__mini:hover:not(:disabled) { border-color: #dfe4ec; background: #fff; color: var(--iwiki-primary, #2563eb); }
.resume-edit__mini:disabled { opacity: .3; cursor: not-allowed; }
.resume-edit__ghost {
  padding: 2px 8px; border: 1px dashed #cfd6e0; border-radius: 4px;
  background: transparent; color: var(--iwiki-muted-fg, #6b7280);
  font: inherit; font-family: var(--iwiki-font, system-ui, sans-serif); font-size: .7rem; cursor: pointer;
}
.resume-edit__ghost:hover { border-color: var(--iwiki-primary, #2563eb); color: var(--iwiki-primary, #2563eb); }
.resume-edit__ghost--block { display: block; width: 100%; margin-top: 4px; }
.resume-edit__add-row { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; opacity: 0; transition: opacity .12s; }
.resume-edit__section:hover .resume-edit__add-row,
.resume-edit__section:focus-within .resume-edit__add-row { opacity: 1; }
/* 触屏没有 hover：加行/加条目按钮常显 */
@media (hover: none) and (pointer: coarse) {
  .resume-edit__contacts,
  .resume-edit__add-row,
  .resume-edit__section-head .resume-edit__tools,
  .resume-edit__tools--entry { opacity: 1; }
  .resume-edit__contacts { max-height: 22rem; }
}
.resume-edit__error { margin: 6px 0 0; color: #b42318; font-size: .75rem; }

/* 分区标题与条目：纸面保持排版样式，操作按钮悬停浮出 */
.resume-edit__section-head { display: flex; align-items: center; gap: 6px; }
.resume-edit__input--section { flex: 1; min-width: 0; font-weight: 700; font-size: inherit; }
.resume-edit__entry { position: relative; }
.resume-edit__entry p { display: flex; align-items: baseline; gap: 6px; }
.resume-edit__entry p.resume-sheet__bullet { display: flex; align-items: flex-start; }
/* 弹性输入框要显式给 flex：input 默认约 20 字符宽，长内容会被悄悄截断 */
.resume-edit__entry p .resume-edit__input { flex: 1 1 auto; min-width: 0; }
.resume-edit__input--strong { font-weight: 700; }
.resume-edit__entry p .resume-edit__input--right { flex: 0 0 auto; width: 12rem; text-align: right; }
.resume-edit__entry p .resume-edit__input--label { flex: 0 0 auto; width: auto; max-width: 11rem; font-weight: 700; color: #0f172a; }
.resume-edit__colon { color: #0f172a; }
.resume-edit__entry .resume-edit__textarea { flex: 1; min-width: 0; }

.resume-edit__tools {
  display: inline-flex; align-items: center; gap: 2px;
  opacity: 0; transition: opacity .12s;
}
.resume-edit__section-head .resume-edit__tools { flex: 0 0 auto; }
.resume-edit__section-head:hover .resume-edit__tools,
.resume-edit__section-head:focus-within .resume-edit__tools { opacity: 1; }
.resume-edit__tools--entry {
  position: absolute; right: 0; top: -1.35rem; z-index: 2;
  padding: 1px 3px; border: 1px solid #e2e8f0; border-radius: 5px;
  background: #fff; box-shadow: 0 3px 10px rgb(15 23 42 / 10%);
}
.resume-edit__entry:hover .resume-edit__tools--entry,
.resume-edit__entry:focus-within .resume-edit__tools--entry { opacity: 1; }
.resume-edit__type {
  padding: 1px 2px; border: 1px solid #dfe4ec; border-radius: 3px;
  background: #fff; color: inherit; font: inherit; font-size: .7rem;
}

@media(hover:none) and (pointer:coarse){.resume-edit__photo-tools,.resume-edit__tools,.resume-edit__tools--entry,.resume-edit__add-row{opacity:1;visibility:visible}.resume-edit button{min-height:44px;min-width:44px}}

@media(hover:none) and (pointer:coarse){.resume-edit__contacts{opacity:1;max-height:none}.resume-edit__tools--entry{position:static;display:flex;flex-wrap:wrap;margin-bottom:8px;width:max-content;max-width:100%;box-shadow:none}.resume-edit__contacts li{flex-wrap:wrap}}
@media(max-width:640px){.resume-edit__entry p{flex-wrap:wrap}.resume-edit__entry p .resume-edit__input--right{flex:1 1 100%;width:auto;text-align:left}.resume-edit__contacts{max-width:100%}.resume-edit__section-head{flex-wrap:wrap}.resume-edit__tools{gap:4px}}

</style>
