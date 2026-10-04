<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { ResearchApiError, researchSpaceApi } from '@/services/research-space-api';
import { useAuthStore } from '@/stores/auth';
import { useWikiStore } from '@/stores/wiki';
import type { ProfessorCardDto, ResearchDirectionDto } from '@/types/research-space';

const router = useRouter();
const auth = useAuthStore();
const wiki = useWikiStore();
const searchInput = ref('');
const query = ref('');
const selectedDirection = ref('');
const onlyOpportunities = ref(false);
const professors = ref<ProfessorCardDto[]>([]);
const directions = ref<ResearchDirectionDto[]>([]);
const loading = ref(true);
const directionsLoading = ref(true);
const loadError = ref<unknown>(null);
const isForbidden = computed(() => loadError.value instanceof ResearchApiError && loadError.value.status === 403);
const isAdmin = ref(false);
const adminReady = ref(false);
const creatingId = ref('');
const createError = ref('');
const copiedId = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let copyTimer: ReturnType<typeof setTimeout> | undefined;

watch(searchInput, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { query.value = value.trim(); }, 280);
});

async function loadProfessors() {
  loading.value = true;
  loadError.value = null;
  try {
    const result = await researchSpaceApi.getProfessors({
      q: query.value || undefined,
      directionId: selectedDirection.value || undefined,
      hasActiveOpportunity: onlyOpportunities.value || undefined,
      page: 1,
      pageSize: 100,
      sort: 'name',
    });
    professors.value = result.items;
  } catch (error) {
    loadError.value = error;
  } finally {
    loading.value = false;
  }
}

async function loadDirections() {
  directionsLoading.value = true;
  try {
    const result = await researchSpaceApi.getDirections({ enabled: true, page: 1, pageSize: 100 });
    directions.value = result.items;
  } catch {
    // The professor list remains usable if direction suggestions are unavailable.
    directions.value = [];
  } finally {
    directionsLoading.value = false;
  }
}

async function discoverAdmin() {
  try {
    const { admins } = await researchSpaceApi.getResearchAdmins();
    isAdmin.value = Boolean(wiki.isPlatformAdmin || admins.some((item) => item.userId === auth.user?.id));
  } catch {
    isAdmin.value = false;
  } finally {
    adminReady.value = true;
  }
}

watch([query, selectedDirection, onlyOpportunities], () => { void loadProfessors(); });

onMounted(() => {
  void loadProfessors();
  void loadDirections();
  void discoverAdmin();
});
onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer);
  if (copyTimer) clearTimeout(copyTimer);
});

function openDocument(professor: ProfessorCardDto) {
  const target = professor.document;
  if (target.clickable && target.href) void router.push(target.href);
}

function onCardKeydown(event: KeyboardEvent, professor: ProfessorCardDto) {
  if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  openDocument(professor);
}

function documentMessage(professor: ProfessorCardDto) {
  switch (professor.document.state) {
    case 'missing': return '导师资料暂未完善';
    case 'soft_deleted': return '导师资料文档已移至回收站';
    case 'forbidden': return '当前账号暂不可访问导师资料';
    case 'unavailable': return '导师资料暂时不可用';
    default: return '导师资料暂未完善';
  }
}

async function createDocument(event: Event, professor: ProfessorCardDto) {
  event.stopPropagation();
  if (!isAdmin.value || creatingId.value) return;
  createError.value = '';
  creatingId.value = professor.id;
  try {
    await researchSpaceApi.createProfessorDocument(professor.id);
    const target = await researchSpaceApi.getProfessorDocument(professor.id);
    if (target.clickable && target.href) await router.push(target.href);
    else await loadProfessors();
  } catch (error) {
    createError.value = error instanceof Error ? error.message : '创建导师文档失败，请稍后重试。';
  } finally {
    creatingId.value = '';
  }
}

async function copyContact(event: Event, professor: ProfessorCardDto) {
  event.stopPropagation();
  if (!professor.contactSummary || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(professor.contactSummary);
    copiedId.value = professor.id;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copiedId.value = ''; }, 1800);
  } catch {
    copiedId.value = '';
  }
}
</script>

<template>
  <div class="research-page professors-page">
    <header class="research-page__header">
      <h1>导师库</h1>
      <p>浏览导师资料、研究方向与公开课题信息。</p>
    </header>

    <div class="professors-toolbar">
      <label class="professors-search">
        <span class="professors-search__icon" aria-hidden="true">⌕</span>
        <span class="sr-only">搜索导师姓名、研究方向或课题关键词</span>
        <input v-model="searchInput" type="search" placeholder="搜索导师姓名 / 研究方向 / 课题关键词..." />
      </label>
      <label class="opportunity-filter">
        <input v-model="onlyOpportunities" type="checkbox" />
        <span>仅看有在研课题/招新</span>
      </label>
    </div>

    <nav class="direction-filters" aria-label="按研究方向筛选">
      <button type="button" :class="{ 'is-active': selectedDirection === '' }" :aria-pressed="selectedDirection === ''" @click="selectedDirection = ''">全部</button>
      <button
        v-for="direction in directions"
        :key="direction.id"
        type="button"
        :class="{ 'is-active': selectedDirection === direction.id }"
        :aria-pressed="selectedDirection === direction.id"
        @click="selectedDirection = direction.id"
      >{{ direction.name }}</button>
      <span v-if="directionsLoading" class="direction-filters__hint">正在加载方向…</span>
    </nav>

    <ResearchState v-if="loading" kind="loading" title="正在加载导师信息…" />
    <ResearchState
      v-else-if="loadError"
      :kind="isForbidden ? 'forbidden' : 'error'"
      :title="isForbidden ? '暂无访问权限' : '导师信息暂时无法加载'"
      description="请稍后重试；如果问题持续，请联系科研空间管理员。"
      @retry="loadProfessors"
    />
    <ResearchState
      v-else-if="professors.length === 0"
      kind="empty"
      :title="query || selectedDirection || onlyOpportunities ? '没有符合条件的导师' : '导师信息正在整理中'"
      :description="query || selectedDirection || onlyOpportunities ? '试试调整搜索词或筛选条件。' : '导师资料准备完成后会在这里展示。'"
    />

    <section v-else class="professor-grid" aria-label="导师列表">
      <article
        v-for="professor in professors"
        :key="professor.id"
        class="professor-card"
        :class="{ 'professor-card--clickable': professor.document.clickable && professor.document.href }"
        :role="professor.document.clickable && professor.document.href ? 'link' : undefined"
        :tabindex="professor.document.clickable && professor.document.href ? 0 : undefined"
        @click="openDocument(professor)"
        @keydown="onCardKeydown($event, professor)"
      >
        <div class="professor-card__top">
          <img v-if="professor.avatarUrl" class="professor-card__avatar" :src="professor.avatarUrl" :alt="`${professor.name}头像`" loading="lazy" />
          <div v-else class="professor-card__avatar professor-card__avatar--fallback" aria-hidden="true">{{ professor.name.slice(0, 1) }}</div>
          <div class="professor-card__identity">
            <button
              v-if="professor.document.clickable && professor.document.href"
              class="professor-card__name professor-card__name--link"
              type="button"
              @click.stop="openDocument(professor)"
            >{{ professor.name }}</button>
            <span v-else class="professor-card__name">{{ professor.name }}</span>
            <span class="professor-card__title">{{ professor.title }}<template v-if="professor.organization"> · {{ professor.organization }}</template></span>
          </div>
          <span v-if="professor.hasActiveOpportunity" class="opportunity-badge">在研 / 招新</span>
        </div>

        <p v-if="professor.directions.length" class="professor-card__directions">
          <span class="professor-card__label">研究方向</span>
          <span v-for="direction in professor.directions" :key="direction.id" class="direction-tag">{{ direction.name }}</span>
        </p>

        <a
          v-if="professor.opportunity"
          class="professor-card__opportunity"
          :href="professor.opportunity.href"
          @click.stop
        >
          <span class="professor-card__label">{{ professor.opportunity.kind === 'recruitment' ? '招募' : '在研课题' }}</span>
          <strong>{{ professor.opportunity.title }}</strong>
          <span v-if="professor.opportunity.summary">{{ professor.opportunity.summary }}</span>
        </a>
        <p v-else-if="professor.profileSummary" class="professor-card__summary">{{ professor.profileSummary }}</p>

        <div class="professor-card__footer">
          <span v-if="professor.contactSummary" class="professor-card__contact"><span class="professor-card__label">联络</span>{{ professor.contactSummary }}</span>
          <span v-else class="professor-card__contact professor-card__contact--muted">资料详情见导师文档</span>
          <button v-if="professor.contactSummary" class="text-action" type="button" @click.stop="copyContact($event, professor)">{{ copiedId === professor.id ? '已复制' : '复制联络' }}</button>
        </div>

        <div v-if="!professor.document.clickable" class="document-fallback" @click.stop>
          <span>{{ documentMessage(professor) }}</span>
          <button
            v-if="isAdmin && professor.document.state === 'missing'"
            type="button"
            class="document-fallback__action"
            :disabled="creatingId === professor.id"
            @click="createDocument($event, professor)"
          >{{ creatingId === professor.id ? '正在创建…' : '创建导师资料文档' }}</button>
        </div>

        <a
          v-if="professor.homepageUrl"
          class="professor-card__homepage"
          :href="professor.homepageUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click.stop
        >访问个人主页 ↗</a>
      </article>
    </section>
    <p v-if="createError" class="admin-note" role="alert">{{ createError }}</p>
    <p v-if="adminReady && isAdmin && professors.some((professor) => professor.document.state === 'soft_deleted')" class="admin-note">
      有导师文档位于回收站。请先在 iwiki 回收站恢复原文档，再重新加载导师库。
    </p>
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; }
.research-page__header { margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
.professors-toolbar { display: flex; align-items: center; gap: 1rem; }
.professors-search { display: flex; min-width: 0; min-height: 3rem; flex: 1; align-items: center; gap: 0.65rem; padding: 0 0.9rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); }
.professors-search:focus-within { border-color: var(--iwiki-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--iwiki-primary) 12%, transparent); }
.professors-search__icon { color: var(--iwiki-fg-secondary); font-size: 1.4rem; line-height: 1; }
.professors-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--iwiki-fg); font: inherit; }
.opportunity-filter { display: flex; min-height: 2.75rem; align-items: center; gap: 0.55rem; color: var(--iwiki-fg); font-size: 0.9rem; white-space: nowrap; cursor: pointer; }
.opportunity-filter input { width: 1rem; height: 1rem; accent-color: var(--iwiki-primary); }
.direction-filters { display: flex; gap: 0.5rem; overflow-x: auto; margin: 1rem 0 1.15rem; padding: 0.1rem 0 0.35rem; scrollbar-width: none; }
.direction-filters::-webkit-scrollbar { display: none; }
.direction-filters button { flex: 0 0 auto; min-height: 2.35rem; padding: 0.45rem 0.85rem; border: 1px solid var(--iwiki-border); border-radius: 999px; background: var(--iwiki-card); color: var(--iwiki-fg-secondary); font: inherit; font-size: 0.875rem; cursor: pointer; }
.direction-filters button:hover { border-color: var(--iwiki-primary); color: var(--iwiki-primary); }
.direction-filters button.is-active { border-color: var(--iwiki-primary); background: var(--iwiki-primary); color: #fff; }
.direction-filters__hint { align-self: center; padding-inline: 0.35rem; color: var(--iwiki-fg-secondary); font-size: 0.8rem; white-space: nowrap; }
.professor-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; }
.professor-card { display: flex; min-width: 0; flex-direction: column; gap: 1rem; padding: 1.1rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); box-shadow: 0 2px 10px rgb(15 23 42 / 4%); color: var(--iwiki-fg); transition: border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease; }
.professor-card--clickable { cursor: pointer; }
.professor-card--clickable:hover, .professor-card--clickable:focus-visible { transform: translateY(-1px); border-color: color-mix(in srgb, var(--iwiki-primary) 55%, var(--iwiki-border)); box-shadow: 0 8px 20px rgb(15 23 42 / 9%); outline: none; }
.professor-card__top { display: flex; min-width: 0; align-items: center; gap: 0.75rem; }
.professor-card__avatar { width: 3.25rem; height: 3.25rem; flex: 0 0 auto; border-radius: 50%; object-fit: cover; }
.professor-card__avatar--fallback { display: grid; place-items: center; background: color-mix(in srgb, var(--iwiki-primary) 12%, var(--iwiki-card)); color: var(--iwiki-primary); font-size: 1.25rem; font-weight: 700; }
.professor-card__identity { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 0.22rem; }
.professor-card__name { align-self: flex-start; padding: 0; border: 0; background: transparent; color: var(--iwiki-fg); font: inherit; font-size: 1.05rem; font-weight: 700; text-align: left; }
.professor-card__name--link { cursor: pointer; }
.professor-card__name--link:hover { color: var(--iwiki-primary); text-decoration: underline; }
.professor-card__title { overflow: hidden; color: var(--iwiki-fg-secondary); font-size: 0.83rem; text-overflow: ellipsis; white-space: nowrap; }
.opportunity-badge { flex: 0 0 auto; padding: 0.25rem 0.55rem; border-radius: 999px; background: #eaf7ef; color: #237447; font-size: 0.73rem; font-weight: 650; }
.professor-card__directions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin: 0; }
.professor-card__label { margin-right: 0.35rem; color: var(--iwiki-fg-secondary); font-size: 0.78rem; }
.direction-tag { padding: 0.25rem 0.5rem; border-radius: 999px; background: color-mix(in srgb, var(--iwiki-primary) 9%, var(--iwiki-card)); color: var(--iwiki-primary); font-size: 0.75rem; }
.professor-card__opportunity { display: flex; min-height: 4rem; flex-direction: column; gap: 0.25rem; padding: 0.65rem 0.75rem; border-left: 3px solid var(--iwiki-primary); border-radius: 0 var(--iwiki-radius) var(--iwiki-radius) 0; background: color-mix(in srgb, var(--iwiki-primary) 5%, var(--iwiki-card)); color: var(--iwiki-fg); text-decoration: none; }
.professor-card__opportunity strong { font-size: 0.88rem; }
.professor-card__opportunity > span:last-child { display: -webkit-box; overflow: hidden; color: var(--iwiki-fg-secondary); font-size: 0.8rem; line-height: 1.4; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.professor-card__summary { display: -webkit-box; overflow: hidden; margin: 0; color: var(--iwiki-fg-secondary); font-size: 0.87rem; line-height: 1.5; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.professor-card__footer { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 0.5rem; margin-top: auto; padding-top: 0.75rem; border-top: 1px solid var(--iwiki-border); }
.professor-card__contact { overflow: hidden; color: var(--iwiki-fg); font-size: 0.82rem; text-overflow: ellipsis; white-space: nowrap; }
.professor-card__contact--muted { color: var(--iwiki-fg-secondary); }
.text-action, .professor-card__homepage { flex: 0 0 auto; border: 0; background: transparent; color: var(--iwiki-primary); font: inherit; font-size: 0.8rem; text-decoration: none; cursor: pointer; }
.text-action:hover, .professor-card__homepage:hover { text-decoration: underline; }
.document-fallback { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem 0.75rem; padding: 0.65rem 0.75rem; border-radius: var(--iwiki-radius); background: #fff8e8; color: #765414; font-size: 0.8rem; }
.document-fallback__action { padding: 0; border: 0; background: transparent; color: var(--iwiki-primary); font: inherit; font-weight: 650; text-decoration: underline; cursor: pointer; }
.document-fallback__action:disabled { opacity: 0.6; cursor: wait; }
.admin-note { margin: 1rem 0 0; color: var(--iwiki-fg-secondary); font-size: 0.85rem; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; clip-path: inset(50%); }
@media (max-width: 1050px) { .professor-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 720px) {
  .professors-toolbar { position: sticky; z-index: 2; top: 0; flex-direction: column; align-items: stretch; gap: 0.25rem; padding-top: 0.3rem; background: var(--iwiki-bg, var(--iwiki-card)); }
  .professors-search { min-height: 2.9rem; }
  .opportunity-filter { min-height: 2.4rem; }
  .direction-filters { margin-top: 0.55rem; }
  .professor-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) { .professor-card { transition: none; } }
</style>
