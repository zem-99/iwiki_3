<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import SlModal from '@sse/ui/components/SlModal.vue';
import SlButton from '@sse/ui/components/SlButton.vue';
import { useWikiStore } from '@/stores/wiki';
import { useDocumentMove, wouldCreatePageCycle } from '@/composables/wiki/useDocumentMove';

const wiki = useWikiStore(), router = useRouter();
const { movingPageId, closeDocumentMove } = useDocumentMove();
const page = computed(() => wiki.getPage(movingPageId.value));
const targetSpaceId = ref(''), parentId = ref<string | null>(null);
const error = ref(''), loading = ref(false), saving = ref(false);
let generation = 0;
const spaces = computed(() => wiki.spaces.filter(space => wiki.canViewSpace(space) && wiki.canCreatePageInSpace(space)));
const parents = computed(() => wiki.getPagesBySpace(targetSpaceId.value).filter(item =>
  (item.parentId ?? null) === parentId.value && (!item.pageType || ['doc','md'].includes(item.pageType)) &&
  wiki.canEditPage(item) && !wouldCreatePageCycle(movingPageId.value, item.id, id => wiki.getPage(id))));
const changed = computed(() => page.value && (page.value.spaceId !== targetSpaceId.value || (page.value.parentId ?? null) !== parentId.value));
async function load(more = false) {
  const current = ++generation;
  error.value = ''; loading.value = true;
  try {
    if (more) await wiki.loadMoreSpaceCatalog(targetSpaceId.value, parentId.value);
    else await wiki.ensureCatalog(targetSpaceId.value, parentId.value);
  } catch (e) { if (current === generation) error.value = e instanceof Error ? e.message : '目录加载失败'; }
  finally { if (current === generation) loading.value = false; }
}
watch(movingPageId, id => {
  generation++; error.value = ''; parentId.value = null;
  targetSpaceId.value = wiki.getPage(id)?.spaceId ?? '';
  if (id && targetSpaceId.value) void load();
});
function changeSpace() { parentId.value = null; void load(); }
function enterParent(id: string | null) { parentId.value = id; void load(); }
function close() { if (!saving.value) { generation++; closeDocumentMove(); } }
async function submit() {
  const source = page.value, target = wiki.getSpace(targetSpaceId.value);
  if (saving.value || loading.value || !source || !changed.value) return;
  if (!wiki.canEditPage(source) || !target || !wiki.canCreatePageInSpace(target)) { error.value = '没有移动到此位置的权限'; return; }
  if (wouldCreatePageCycle(source.id, parentId.value, id => wiki.getPage(id))) { error.value = '不能移动到自身或自己的子文档下'; return; }
  if (parentId.value) {
    const parent = wiki.getPage(parentId.value);
    if (!parent || parent.spaceId !== target.id || !wiki.canEditPage(parent) || (parent.pageType && !['doc','md'].includes(parent.pageType))) { error.value = '目标文档无法接收子文档'; return; }
  }
  const destination = { targetSpaceId: target.id, targetParentPageId: parentId.value };
  const oldSpace = source.spaceId, oldParent = source.parentId ?? null;
  saving.value = true; error.value = '';
  let moved = false;
  try {
    await wiki.movePage(source.id, destination);
    moved = true;
    if (router.currentRoute.value.params.pageId === source.id && oldSpace !== target.id) await router.replace({ name: 'page', params: { spaceId: target.id, pageId: source.id } });
    await Promise.all([wiki.ensureCatalog(oldSpace, oldParent, { force: true }), wiki.ensureCatalog(target.id, destination.targetParentPageId, { force: true })]);
    closeDocumentMove();
  } catch (e) { error.value = moved ? '文档已移动，目录刷新失败，请刷新页面查看。' : e instanceof Error ? e.message : '移动失败，请重试'; }
  finally { saving.value = false; }
}
</script>

<template>
  <SlModal :model-value="Boolean(movingPageId)" title="移动文档" width="520px" @update:model-value="!$event && close()">
    <div class="doc-move">
      <p>将「{{ page?.title || '未命名文档' }}」及其子文档移动到：</p>
      <label>目标空间<select v-model="targetSpaceId" :disabled="saving" @change="changeSpace"><option v-for="space in spaces" :key="space.id" :value="space.id">{{ space.name }}</option></select></label>
      <p class="doc-move__location">当前位置：{{ parentId ? wiki.getPage(parentId)?.title : '空间根目录' }}</p>
      <button v-if="parentId" type="button" :disabled="saving || loading" @click="enterParent(wiki.getPage(parentId)?.parentId ?? null)">← 上一级</button>
      <p v-if="loading" role="status">正在加载目录…</p>
      <p v-if="error" class="doc-move__error" role="alert">{{ error }}</p>
      <div class="doc-move__parents"><button v-for="item in parents" :key="item.id" type="button" :disabled="saving || loading" @click="enterParent(item.id)">{{ item.title || '未命名文档' }} <span>进入 ›</span></button></div>
      <button v-if="wiki.catalogHasMoreEntries(targetSpaceId, parentId)" type="button" :disabled="loading || saving" @click="load(true)">加载更多目录</button>
      <p class="doc-move__hint">进入某篇文档后，点“移动到这里”即可放入其下；留在根目录则移到空间最外层。</p>
    </div>
    <template #footer><SlButton variant="secondary" :disabled="saving" @click="close">取消</SlButton><SlButton :disabled="!changed || loading || !targetSpaceId" :loading="saving" @click="submit">移动到这里</SlButton></template>
  </SlModal>
</template>

<style scoped>
.doc-move{display:flex;flex-direction:column;gap:12px}.doc-move p{margin:0;line-height:1.6}.doc-move label{display:flex;flex-direction:column;gap:8px}.doc-move select,.doc-move button{min-height:44px;font:inherit;border:1px solid #dbe2ea;border-radius:8px;padding:8px 12px;background:#fff;text-align:left;max-width:100%;box-sizing:border-box}.doc-move__parents{display:flex;flex-direction:column;gap:6px}.doc-move__parents button{display:flex;justify-content:space-between;gap:12px;overflow-wrap:anywhere}.doc-move__parents span{flex:none;color:#64748b}.doc-move__hint{font-size:13px;color:#64748b}.doc-move__error{color:#b42318}
</style>
