<script setup lang="ts">
/**
 * 支持 @提及 的评论输入框：输入 @ 弹出成员选择，选中后输入框里就是干净的 `@显示名`。
 *
 * 对外的 v-model 始终是「可发信的存储形式」`@[显示名](user:<userId>)`：
 * - 内部把存储形式解码成 `@显示名` 再显示，避免用户看到一长串定位标记；
 * - 只有从下拉里选过的成员才会被还原成带 id 的标记（手打的 @名字 不会误发通知）。
 * 这样渲染、预览、提交三处拿到的仍是同一个可用形式，父组件无需关心编解码。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/services/api';
import { normalizeAvatarUrl } from '@/utils/avatar';
import {
  extractMentionPicks,
  mentionToDisplay,
  mentionToStored,
} from '@/utils/mention-token';

const props = defineProps<{
  modelValue?: string;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{ 'update:modelValue': [string] }>();

interface MentionCandidate {
  id: string;
  name: string;
  avatarUrl?: string;
}

const root = ref<HTMLElement | null>(null);
const candidates = ref<MentionCandidate[]>([]);
const open = ref(false);
const activeIndex = ref(0);
const searching = ref(false);
/** 触发区间：input[start, end) 这段文本会被选中的提及替换 */
const triggerRange = ref<{ start: number; end: number } | null>(null);
/** 本次编辑里选过的成员：显示名 → userId，提交时据此还原成带 id 的标记 */
const picks = ref(new Map<string, string>());

/** 输入框里展示的文本 */
const display = computed(() => mentionToDisplay(props.modelValue ?? ''));

/** 提交时用的存储形式 */
function toStored(value: string) {
  return mentionToStored(value, picks.value);
}

// 编辑已有评论时，内容里可能已经带着历史提及：先把它们的 id 登记下来，
// 这样用户改完字再提交，原来的提及仍然是「可发信」的。
watch(
  () => props.modelValue,
  (value) => {
    for (const pick of extractMentionPicks(value ?? '')) {
      picks.value.set(pick.name, pick.userId);
    }
  },
  { immediate: true }
);

let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchSeq = 0;

function textareaEl(): HTMLTextAreaElement | null {
  return root.value?.querySelector('textarea') ?? null;
}

/**
 * 从光标处往前判定是否正在输入提及：
 * `@` 必须位于行首或空白/开括号之后，且与光标之间只有合法的名字字符，
 * 这样邮箱地址（a@b.com）和正文里的普通 `@` 不会误触发。
 */
function detectTrigger(el: HTMLTextAreaElement): { start: number; end: number; query: string } | null {
  const caret = el.selectionStart ?? 0;
  const value = el.value ?? '';
  const at = value.lastIndexOf('@', caret - 1);
  if (at < 0) return null;
  const query = value.slice(at + 1, caret);
  if (query.length > 24 || /[\s@\n\[\]()（）]/.test(query)) return null;
  const prev = at > 0 ? value[at - 1] : '';
  if (prev && !/[\s(（[【]/.test(prev)) return null;
  return { start: at, end: caret, query };
}

function closePicker() {
  open.value = false;
  triggerRange.value = null;
  candidates.value = [];
}

/** 下方放不下菜单时向上翻（评论框常贴视口底部，固定下弹会整块落到屏幕外） */
const dropUp = ref(false);
function updateDropDirection() {
  const el = root.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  const need = 264; // 菜单 max-height 16rem + 间距
  dropUp.value = r.bottom + need > window.innerHeight && r.top > need;
}

async function runSearch(query: string) {
  const seq = ++searchSeq;
  searching.value = true;
  try {
    // 默认只搜同团队成员（评论 @ 更该指向认识的人）；团队内没有匹配时降级搜全平台。
    const team = await api.searchUsers(query, 'teams');
    if (seq !== searchSeq) return;
    if (team.users.length) {
      candidates.value = team.users;
      activeIndex.value = 0;
      return;
    }
    const all = await api.searchUsers(query, 'all');
    // 丢弃过期响应：快速连打时以最后一次为准
    if (seq !== searchSeq) return;
    candidates.value = all.users;
    activeIndex.value = 0;
  } catch {
    if (seq === searchSeq) candidates.value = [];
  } finally {
    if (seq === searchSeq) searching.value = false;
  }
}

function onInput(event: Event) {
  const el = event.target as HTMLTextAreaElement;
  // 输入框里是显示形式，父组件要的是存储形式：这里统一编码后再回写
  emit('update:modelValue', toStored(el.value ?? ''));
  const trigger = detectTrigger(el);
  if (!trigger) {
    closePicker();
    return;
  }
  triggerRange.value = { start: trigger.start, end: trigger.end };
  open.value = true;
  updateDropDirection();
  if (searchTimer) clearTimeout(searchTimer);
  const query = trigger.query;
  searchTimer = setTimeout(() => void runSearch(query), 160);
}

function pick(candidate: MentionCandidate) {
  const range = triggerRange.value;
  const el = textareaEl();
  if (!range || !el) return;
  const current = el.value ?? '';
  const inserted = `@${candidate.name} `;
  const nextDisplay = current.slice(0, range.start) + inserted + current.slice(range.end);
  // 先登记再编码，否则刚选中的这个名字还原不出 userId
  picks.value = new Map(picks.value).set(candidate.name, candidate.id);
  emit('update:modelValue', toStored(nextDisplay));
  closePicker();

  // v-model 回写后把光标移到插入内容之后，保证可以接着打字
  const caret = range.start + inserted.length;
  void nextTick(() => {
    const target = textareaEl();
    if (!target) return;
    target.focus();
    target.setSelectionRange(caret, caret);
  });
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closePicker();
    return;
  }
  if (!candidates.value.length) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % candidates.value.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value =
      (activeIndex.value - 1 + candidates.value.length) % candidates.value.length;
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    pick(candidates.value[activeIndex.value]);
  }
}

function onBlur() {
  // 延迟关闭：让选项上的 mousedown 先被处理
  setTimeout(closePicker, 120);
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <div
    ref="root"
    class="mention-field"
    @keydown="onKeydown"
    @input="onInput"
    @focusout="onBlur"
  >
    <SlTextarea
      :model-value="display"
      :placeholder="props.placeholder"
      :rows="props.rows"
      :disabled="props.disabled"
    />
    <div v-if="open" class="mention-field__menu iwiki-surface" :class="{ 'mention-field__menu--up': dropUp }">
      <p class="mention-field__title">
        {{ searching ? '搜索成员中…' : '选择要提及的成员' }}
      </p>
      <p v-if="!searching && !candidates.length" class="mention-field__empty">没有匹配的成员</p>
      <ul v-else class="mention-field__list">
        <li v-for="(user, index) in candidates" :key="user.id">
          <button
            type="button"
            class="mention-field__item"
            :class="{ 'is-active': index === activeIndex }"
            @mousedown.prevent="pick(user)"
            @mouseenter="activeIndex = index"
          >
            <SlAvatar :name="user.name" :src="normalizeAvatarUrl(user.avatarUrl)" size="sm" />
            <span class="mention-field__name">{{ user.name }}</span>
          </button>
        </li>
      </ul>
      <p class="mention-field__hint">选中即插入 @名字，发送后被提及的成员会收到邮件通知</p>
    </div>
  </div>
</template>

<style scoped>
.mention-field { position: relative; }
.mention-field__menu {
  position: absolute;
  z-index: 40;
  left: 0;
  right: 0;
  top: 100%;
  margin-top: 0.25rem;
  max-height: 16rem;
  overflow-y: auto;
  padding: 0.4rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.12);
}
.mention-field__title,
.mention-field__hint {
  margin: 0.3rem 0.4rem;
  font-size: 0.7rem;
  color: var(--iwiki-muted-fg);
}
.mention-field__empty { margin: 0.5rem 0.4rem; font-size: 0.78rem; color: var(--iwiki-muted-fg); }
.mention-field__list { list-style: none; margin: 0; padding: 0; }
.mention-field__item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.35rem 0.4rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.82rem;
  text-align: left;
  cursor: pointer;
}
.mention-field__item.is-active { background: var(--iwiki-primary-soft, #eef2ff); }
.mention-field__menu--up {
  top: auto;
  bottom: 100%;
  margin-top: 0;
  margin-bottom: 0.25rem;
}
@media (hover: none) and (pointer: coarse) {
  .mention-field__item { min-height: 2.25rem; }
}
.mention-field__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
