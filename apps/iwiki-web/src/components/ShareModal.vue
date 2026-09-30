<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useWikiStore } from '@/stores/wiki';
import { useFavoriteStore } from '@/stores/wiki/useFavoriteStore';
import { isPersonalSpace } from '@/composables/wiki/permission';
import UserMultiSelect from '@/components/UserMultiSelect.vue';
import { api } from '@/services/api';
import type { PageVisibility } from '@/stores/wiki';

const props = defineProps<{ open: boolean; pageId: string }>();
const emit = defineEmits<{ 'update:open': [v: boolean]; changed: [] }>();

const wiki = useWikiStore();
const favoriteStore = useFavoriteStore();

const page = computed(() => wiki.getPage(props.pageId));
const link = computed(() =>
  page.value ? `${location.origin}/space/${page.value.spaceId}/page/${page.value.id}` : ''
);

/** 个人空间（个人私密文稿）文档：没有「空间成员」概念，只有私密 / 拿到链接可看两档 */
const isPersonal = computed(() => {
  const p = page.value;
  if (!p) return false;
  const space = wiki.getSpace(p.spaceId);
  return Boolean(space && isPersonalSpace(space));
});

/** 权限四档（对标腾讯文档） */
type PermTier = 'private' | 'public-view' | 'public-edit' | 'restricted';
const PERM_OPTIONS: { key: PermTier; label: string; hint: string }[] = [
  { key: 'private', label: '私密', hint: '仅指定的人可见' },
  { key: 'public-view', label: '所有人可查看', hint: '能进入该空间的人可查看' },
  { key: 'public-edit', label: '所有人可编辑', hint: '能进入该空间的人可编辑' },
  { key: 'restricted', label: '指定人可编辑', hint: '仅指定成员可编辑' },
];
const PERM_OPTIONS_PERSONAL: { key: PermTier; label: string; hint: string }[] = [
  { key: 'private', label: '私密', hint: '仅「可查看成员」里的人可见' },
  { key: 'public-view', label: '拿到链接的人可查看', hint: '登录后打开链接即可查看' },
];
const permOptions = computed(() => (isPersonal.value ? PERM_OPTIONS_PERSONAL : PERM_OPTIONS));

const tier = ref<PermTier>('private');
const saving = ref(false);
const copied = ref(false);
const showMembers = ref(false);
const editors = ref<{ id: string; name: string }[]>([]);

function currentTier(): PermTier {
  const p = page.value;
  if (!p) return 'private';
  if (p.visibility === 'public') {
    if (isPersonal.value) return 'public-view';
    return p.allowAllEdit ? 'public-edit' : 'public-view';
  }
  // 个人文档没有「可编辑档」：restricted 与 private 都只表达「白名单里的人可见」
  if (p.visibility === 'restricted') return isPersonal.value ? 'private' : 'restricted';
  return 'private';
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    tier.value = currentTier();
    editors.value = [...(page.value?.editors ?? [])].filter((u) => u.id !== page.value?.editorId);
  },
  { immediate: true }
);

onMounted(async () => {
  if (props.open) await refreshEditors();
});

async function refreshEditors() {
  try {
    const data = await api.getPageMembers(props.pageId);
    editors.value = data.editors.filter((u) => u.id !== data.owner.id);
  } catch {
    /* ignore */
  }
}

async function applyTier(key: PermTier) {
  if (saving.value) return;
  const p = page.value;
  if (!p) return;
  saving.value = true;
  try {
    const vis: PageVisibility = key === 'private' ? 'private' : key === 'restricted' ? 'restricted' : 'public';
    const allowAllEdit = key === 'public-edit';
    const updated = await wiki.updatePageVisibility(p.id, vis as 'public' | 'private' | 'restricted', allowAllEdit);
    if (updated) wiki.upsertPage(updated);
    emit('changed');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '切换权限失败');
  } finally {
    saving.value = false;
  }
}

async function saveMembers() {
  if (!page.value) return;
  saving.value = true;
  try {
    await api.setPageMembers(page.value.id, [page.value.editorId, ...editors.value.map((u) => u.id)]);
    await refreshEditors();
    emit('changed');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存成员失败');
  } finally {
    saving.value = false;
  }
}

async function onCopy() {
  try {
    await navigator.clipboard.writeText(link.value);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = link.value;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  copied.value = true;
  setTimeout(() => (copied.value = false), 2000);
}

const canEdit = computed(() => (page.value ? wiki.canEditPage(page.value) : false));

/** 阅读端安全选项：存进 pageConfig */
const watermarkOn = ref(false);
const disableCopyOn = ref(false);
watch(
  () => page.value?.pageConfig,
  (cfg) => {
    watermarkOn.value = Boolean(cfg?.watermark);
    disableCopyOn.value = Boolean(cfg?.disableCopy);
  },
  { immediate: true, deep: true }
);

async function saveSafetyOptions() {
  const p = page.value;
  if (!p || !canEdit.value) return;
  const next = { ...(p.pageConfig ?? {}), watermark: watermarkOn.value, disableCopy: disableCopyOn.value };
  try {
    const updated = await wiki.updatePageMeta(p.id, { pageConfig: next });
    if (updated) wiki.upsertPage(updated);
    emit('changed');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '保存安全选项失败');
  }
}

function close() {
  emit('update:open', false);
}
</script>

<template>
  <SlModal :model-value="open" :title="'分享「' + (page?.title ?? '') + '」'" width="460px" @update:model-value="(v: boolean) => emit('update:open', v)">
    <div class="share-modal">
      <div class="share-modal__link">
        <input
          :value="link"
          class="share-modal__link-input"
          readonly
          aria-label="文档链接"
          @focus="($event.target as HTMLInputElement).select()"
        />
        <button type="button" class="share-modal__copy" :class="{ 'share-modal__copy--done': copied }" @click="onCopy">
          {{ copied ? '已复制' : '复制' }}
        </button>
      </div>

      <p class="share-modal__label">谁能访问</p>
      <div class="share-modal__tiers">
        <label
          v-for="opt in permOptions"
          :key="opt.key"
          class="share-modal__tier"
          :class="{ 'share-modal__tier--on': tier === opt.key }"
        >
          <input type="radio" name="share-tier" :checked="tier === opt.key" :disabled="!canEdit || saving" @change="applyTier(opt.key)" />
          <span class="share-modal__tier-text">
            <span class="share-modal__tier-label">{{ opt.label }}</span>
            <span class="share-modal__tier-hint">{{ opt.hint }}</span>
          </span>
        </label>
      </div>

      <p v-if="isPersonal && canEdit" class="share-modal__hint">
        个人空间的文档默认只有自己可见：把对方加进「权限」弹窗的「可查看成员」即可让对方查看，或选「拿到链接的人可查看」后把链接发出去。
      </p>

      <template v-if="tier === 'restricted' && canEdit && !isPersonal">
        <div v-if="!showMembers" class="share-modal__members-toggle">
          <button type="button" class="share-modal__linkbtn" @click="showMembers = true">设置可编辑成员…</button>
        </div>
        <div v-else class="share-modal__members">
          <UserMultiSelect v-model="editors" :locked-ids="page ? [page.editorId] : []" placeholder="搜索用户名添加…" />
          <div class="share-modal__members-actions">
            <SlButton size="sm" variant="secondary" @click="showMembers = false">收起</SlButton>
            <SlButton size="sm" :loading="saving" @click="saveMembers">保存成员</SlButton>
          </div>
        </div>
      </template>

      <p v-if="!canEdit" class="share-modal__hint">你没有编辑权限，只能查看当前分享设置。</p>

      <template v-if="canEdit">
        <div class="share-modal__divider" />
        <p class="share-modal__label">阅读安全</p>
        <label class="share-modal__switch">
          <input v-model="watermarkOn" type="checkbox" />
          <span>显示阅读水印（观看者姓名铺满正文）</span>
        </label>
        <label class="share-modal__switch">
          <input v-model="disableCopyOn" type="checkbox" />
          <span>禁止查看者复制 / 导出</span>
        </label>
        <div class="share-modal__safety-actions">
          <SlButton size="sm" :loading="saving" @click="saveSafetyOptions">保存安全选项</SlButton>
        </div>
      </template>
    </div>
    <template #footer>
      <SlButton size="sm" variant="secondary" @click="close">关闭</SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.share-modal__link {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 1rem;
}
.share-modal__link-input {
  flex: 1;
  min-width: 0;
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-bg, #fff);
  font: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg, #111827);
}
.share-modal__copy {
  flex: none;
  padding: 0 0.75rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-muted, #f3f4f6);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.share-modal__copy--done { color: var(--iwiki-primary, #2563eb); border-color: #93c5fd; }
.share-modal__label {
  margin: 0 0 0.4rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--iwiki-muted-fg, #6b7280);
}
.share-modal__tiers { display: flex; flex-direction: column; gap: 0.25rem; }
.share-modal__tier {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 0.5rem;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;
}
.share-modal__tier:hover { background: var(--iwiki-muted, #f3f4f6); }
.share-modal__tier--on {
  border-color: color-mix(in srgb, var(--iwiki-primary, #2563eb) 45%, transparent);
  background: var(--iwiki-primary-soft, #eef2ff);
}
.share-modal__tier input { accent-color: var(--iwiki-primary, #2563eb); }
.share-modal__tier-text { display: flex; flex-direction: column; }
.share-modal__tier-label { font-size: 0.8125rem; }
.share-modal__tier-hint { font-size: 0.6875rem; color: var(--iwiki-muted-fg, #6b7280); }
.share-modal__members-toggle { margin-top: 0.5rem; }
.share-modal__linkbtn {
  border: none;
  background: none;
  padding: 0;
  color: var(--iwiki-primary, #2563eb);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
.share-modal__members { margin-top: 0.5rem; }
.share-modal__members-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 0.5rem;
}
.share-modal__hint { margin: 0.75rem 0 0; font-size: 0.75rem; color: var(--iwiki-muted-fg, #6b7280); }
.share-modal__divider { margin: 0.75rem 0; border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb); }
.share-modal__switch {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0;
  font-size: 0.8125rem;
  cursor: pointer;
}
.share-modal__switch input { accent-color: var(--iwiki-primary, #2563eb); }
.share-modal__safety-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 0.5rem;
}
</style>
