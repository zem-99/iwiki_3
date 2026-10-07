<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { ResearchApiError, researchSpaceApi } from '@/services/research-space-api';
import type { ProfessorBindingUserDto, ProfessorCardDto, ProfessorDto, ResearchDirectionDto } from '@/types/research-space';

const router = useRouter();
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
const canManageProfessors = ref(false);
const adminReady = ref(false);
const creatingId = ref('');
const createError = ref('');
const copiedId = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let copyTimer: ReturnType<typeof setTimeout> | undefined;

// ---- Professor management panel (research_admin / professor_manager) ----
type AdminForm = {
  name: string;
  title: string;
  organization: string;
  avatarUrl: string;
  profileSummary: string;
  homepageUrl: string;
  contactSummary: string;
  status: 'active' | 'inactive';
  sortOrder: number;
  userId: string;
  documentId: string;
  primaryDirectionId: string;
  selectedDirectionIds: string[];
};
const showAdmin = ref(false);
const adminLoading = ref(false);
const adminError = ref('');
const adminNotice = ref('');
const adminProfessors = ref<ProfessorDto[]>([]);
const adminDirections = ref<ResearchDirectionDto[]>([]);
const bindingUsers = ref<ProfessorBindingUserDto[]>([]);
const editingId = ref('');
const editingVersion = ref(0);
const savingProfessor = ref(false);
const docBusyId = ref('');
const initBusyId = ref('');
const manualMarkdown = ref('');
const emptyAdminForm: AdminForm = {
  name: '', title: '', organization: '', avatarUrl: '', profileSummary: '', homepageUrl: '',
  contactSummary: '', status: 'active', sortOrder: 0, userId: '', documentId: '', primaryDirectionId: '', selectedDirectionIds: [],
};
const adminForm = ref<AdminForm>({ ...emptyAdminForm });
let userSearchTimer: ReturnType<typeof setTimeout> | undefined;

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
    const capabilities = await researchSpaceApi.getCapabilities();
    isAdmin.value = capabilities.isResearchAdmin;
    canManageProfessors.value = capabilities.canManageProfessors;
  } catch {
    isAdmin.value = false;
    canManageProfessors.value = false;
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
  if (userSearchTimer) clearTimeout(userSearchTimer);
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

// ---- Admin panel actions ----
async function loadAdminList() {
  adminLoading.value = true;
  adminError.value = '';
  try {
    const [professorResult, directionResult, userResult] = await Promise.all([
      researchSpaceApi.getProfessors({ page: 1, pageSize: 200, sort: 'name', includeInactive: true }),
      researchSpaceApi.getDirections({ enabled: true, page: 1, pageSize: 200 }),
      researchSpaceApi.searchProfessorBindingUsers(''),
    ]);
    adminProfessors.value = professorResult.items;
    adminDirections.value = directionResult.items;
    bindingUsers.value = userResult;
  } catch (error) {
    adminError.value = error instanceof Error ? error.message : '导师管理数据加载失败。';
  } finally {
    adminLoading.value = false;
  }
}

async function toggleAdminPanel() {
  showAdmin.value = !showAdmin.value;
  adminNotice.value = '';
  adminError.value = '';
  if (showAdmin.value) await loadAdminList();
}

function openCreateForm() {
  editingId.value = '';
  editingVersion.value = 0;
  manualMarkdown.value = '';
  adminForm.value = { ...emptyAdminForm };
}

async function openEditForm(professor: Pick<ProfessorDto, 'id'>) {
  adminError.value = '';
  adminNotice.value = '';
  manualMarkdown.value = '';
  try {
    const detail = await researchSpaceApi.getProfessor(professor.id);
    editingId.value = detail.id;
    editingVersion.value = detail.version;
    adminForm.value = {
      name: detail.name,
      title: detail.title,
      organization: detail.organization,
      avatarUrl: detail.avatarUrl ?? '',
      profileSummary: detail.profileSummary,
      homepageUrl: detail.homepageUrl ?? '',
      contactSummary: detail.contactSummary,
      status: detail.status,
      sortOrder: detail.sortOrder,
      userId: detail.userId ?? '',
      documentId: detail.document.pageId ?? '',
      primaryDirectionId: detail.directions.find((item) => item.isPrimary)?.id ?? '',
      selectedDirectionIds: detail.directions.map((item) => item.id),
    };
  } catch (error) {
    adminError.value = error instanceof Error ? error.message : '导师详情加载失败。';
  }
}

async function openProfessorEditorFromCard(event: Event, professor: ProfessorCardDto) {
  event.stopPropagation();
  if (!canManageProfessors.value) return;
  showAdmin.value = true;
  await Promise.all([loadAdminList(), openEditForm(professor)]);
}

function openWebsiteDocumentGeneration() {
  adminError.value = '';
  adminNotice.value = '';
  if (!editingId.value) {
    adminError.value = '请先保存导师基本信息，再从官网生成万能文档。';
    return;
  }
  const homepage = adminForm.value.homepageUrl.trim();
  try {
    const url = new URL(homepage);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('unsupported protocol');
  } catch {
    adminError.value = '请先填写有效的官网链接（http:// 或 https://）。';
    return;
  }
  adminNotice.value = '官网链接已就绪。官网读取、内容提取与标准万能文档生成将在下一步能力接入后执行；当前不会修改现有万能文档。';
}

function searchBindingUsers(value: string) {
  adminForm.value.userId = value;
  if (userSearchTimer) clearTimeout(userSearchTimer);
  userSearchTimer = setTimeout(() => {
    void researchSpaceApi.searchProfessorBindingUsers(value.trim())
      .then((users) => { bindingUsers.value = users; })
      .catch((error) => {
        adminError.value = error instanceof Error ? error.message : '用户搜索失败。';
      });
  }, 250);
}

async function saveProfessor() {
  if (savingProfessor.value || !adminForm.value.name.trim()) return;
  savingProfessor.value = true;
  adminError.value = '';
  adminNotice.value = '';
  const form = adminForm.value;
  try {
    let professorId = editingId.value;
    if (professorId) {
      await researchSpaceApi.updateProfessor(professorId, {
        name: form.name,
        title: form.title,
        organization: form.organization,
        avatarUrl: form.avatarUrl || null,
        profileSummary: form.profileSummary,
        homepageUrl: form.homepageUrl || null,
        contactSummary: form.contactSummary,
        status: form.status,
        sortOrder: form.sortOrder,
        expectedVersion: editingVersion.value || undefined,
      });
      await researchSpaceApi.setProfessorUserBinding(professorId, { userId: form.userId.trim() || null });
    } else {
      const created = await researchSpaceApi.createProfessor({
        name: form.name,
        title: form.title,
        organization: form.organization,
        avatarUrl: form.avatarUrl || null,
        profileSummary: form.profileSummary,
        homepageUrl: form.homepageUrl || null,
        contactSummary: form.contactSummary,
        status: form.status,
        sortOrder: form.sortOrder,
        ...(form.userId.trim() ? { userId: form.userId.trim() } : {}),
      });
      professorId = created.id;
    }
    if (form.documentId.trim()) {
      await researchSpaceApi.bindProfessorDocument(professorId, form.documentId.trim());
    }
    // Direction associations and the user binding use the current authoritative
    // version server-side; sending expectedVersion here would race with the
    // version bumps from the updates above.
    await researchSpaceApi.replaceProfessorDirections(professorId, {
      directions: form.selectedDirectionIds.map((directionId, index) => ({
        directionId,
        isPrimary: directionId === form.primaryDirectionId,
        sortOrder: index,
      })),
    });
    adminNotice.value = `导师“${form.name}”已保存。`;
    await loadAdminList();
    await loadProfessors();
  } catch (error) {
    adminError.value = error instanceof Error ? error.message : '导师保存失败，请稍后重试。';
  } finally {
    savingProfessor.value = false;
  }
}

async function setProfessorStatus(professor: ProfessorDto, status: 'active' | 'inactive') {
  if (status === 'inactive' && !window.confirm(`确认撤销“${professor.name}”吗？撤销后将不再在公开导师库展示。`)) return;
  adminError.value = '';
  adminNotice.value = '';
  try {
    await researchSpaceApi.updateProfessor(professor.id, { status, expectedVersion: professor.version });
    adminNotice.value = status === 'inactive' ? `导师“${professor.name}”已撤销。` : `导师“${professor.name}”已恢复展示。`;
    if (editingId.value === professor.id) openCreateForm();
    await loadAdminList();
    await loadProfessors();
  } catch (error) {
    adminError.value = error instanceof Error ? error.message : '导师状态更新失败，请稍后重试。';
  }
}

async function revokeProfessorFromCard(event: Event, professor: ProfessorCardDto) {
  event.stopPropagation();
  if (!canManageProfessors.value) return;
  try {
    const detail = await researchSpaceApi.getProfessor(professor.id);
    await setProfessorStatus(detail, 'inactive');
  } catch (error) {
    createError.value = error instanceof Error ? error.message : '导师撤销失败，请稍后重试。';
  }
}

async function ensureProfessorDocument(professor: ProfessorDto) {
  if (docBusyId.value) return;
  docBusyId.value = professor.id;
  adminError.value = '';
  adminNotice.value = '';
  try {
    await researchSpaceApi.createProfessorDocument(professor.id);
    adminNotice.value = `已为“${professor.name}”创建 / 绑定万能文档。`;
    await loadAdminList();
    await loadProfessors();
  } catch (error) {
    adminError.value = error instanceof Error ? error.message : '创建导师文档失败。';
  } finally {
    docBusyId.value = '';
  }
}

async function initializeManualBody(professor: ProfessorDto) {
  if (initBusyId.value || !manualMarkdown.value.trim()) return;
  initBusyId.value = professor.id;
  adminError.value = '';
  adminNotice.value = '';
  try {
    const result = await researchSpaceApi.initializeProfessorManualBody(professor.id, manualMarkdown.value);
    adminNotice.value = `“${professor.name}”人工正文已初始化（版本 ${result.newRevNo}）。`;
  } catch (error) {
    adminError.value = error instanceof Error ? error.message : '人工正文初始化失败。';
  } finally {
    initBusyId.value = '';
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

    <div v-if="adminReady && canManageProfessors" class="professor-admin">
      <button type="button" class="professor-admin__toggle" :aria-expanded="showAdmin" @click="toggleAdminPanel">
        {{ showAdmin ? '收起导师管理' : '导师管理' }}
      </button>

      <section v-if="showAdmin" class="professor-admin__panel" aria-label="导师管理">
        <p v-if="adminNotice" class="professor-admin__note professor-admin__note--ok" role="status">{{ adminNotice }}</p>
        <p v-if="adminError" class="professor-admin__note professor-admin__note--error" role="alert">{{ adminError }}</p>

        <form class="professor-admin__form" @submit.prevent="saveProfessor">
          <h2>{{ editingId ? '编辑导师' : '新增导师' }}</h2>
          <div class="professor-admin__grid">
            <label><span>姓名 *</span><input v-model="adminForm.name" type="text" required maxlength="100" /></label>
            <label><span>职称</span><input v-model="adminForm.title" type="text" maxlength="100" placeholder="教授 / 副教授" /></label>
            <label><span>单位</span><input v-model="adminForm.organization" type="text" maxlength="200" /></label>
            <label><span>头像 URL（http/https）</span><input v-model="adminForm.avatarUrl" type="url" maxlength="2000" placeholder="https://..." /></label>
            <label><span>个人主页</span><input v-model="adminForm.homepageUrl" type="url" maxlength="2000" placeholder="https://..." /></label>
            <label><span>联系方式摘要</span><input v-model="adminForm.contactSummary" type="text" maxlength="1000" placeholder="邮箱：name@example.edu" /></label>
            <label><span>排序权重</span><input v-model.number="adminForm.sortOrder" type="number" step="1" /></label>
            <label><span>状态</span>
              <select v-model="adminForm.status">
                <option value="active">active（在库展示）</option>
                <option value="inactive">inactive（下架）</option>
              </select>
            </label>
            <label class="professor-admin__wide"><span>简介摘要</span><textarea v-model="adminForm.profileSummary" rows="2" maxlength="2000"></textarea></label>
            <label class="professor-admin__wide"><span>绑定 iWiki 用户（搜索姓名 / 邮箱 / ID；清空后保存可解绑）</span>
              <input
                :value="adminForm.userId"
                type="text"
                list="professor-binding-users"
                maxlength="200"
                placeholder="输入姓名、邮箱或用户 ID 搜索"
                @input="searchBindingUsers(($event.target as HTMLInputElement).value)"
              />
              <datalist id="professor-binding-users">
                <option
                  v-for="user in bindingUsers"
                  :key="user.id"
                  :value="user.id"
                  :label="`${user.name}${user.email ? ` · ${user.email}` : ''}${user.boundProfessor ? ` · 已绑定 ${user.boundProfessor.name}` : ''}`"
                />
              </datalist>
            </label>
            <label class="professor-admin__wide"><span>绑定现有万能文档 ID（可选；留空后可用下方按钮创建）</span><input v-model="adminForm.documentId" type="text" maxlength="200" placeholder="现有 universal page ID" /></label>
            <section class="professor-admin__website-generator professor-admin__wide" aria-label="从官网生成万能文档">
              <div><strong>从官网生成万能文档</strong><p>粘贴个人官网链接即可使用未来的自动生成流程。当前为入口预留，不会读取网页或修改现有文档。</p></div>
              <button class="secondary-button" type="button" @click="openWebsiteDocumentGeneration">使用官网链接生成 →</button>
            </section>
          </div>
          <fieldset v-if="adminDirections.length" class="professor-admin__directions">
            <legend>研究方向关联（勾选关联；单选主要方向）</legend>
            <div v-for="direction in adminDirections" :key="direction.id" class="professor-admin__direction-row">
              <label class="professor-admin__direction-check">
                <input
                  type="checkbox"
                  :value="direction.id"
                  :checked="adminForm.selectedDirectionIds.includes(direction.id)"
                  @change="adminForm.selectedDirectionIds = ($event.target as HTMLInputElement).checked
                    ? [...adminForm.selectedDirectionIds, direction.id]
                    : adminForm.selectedDirectionIds.filter((id) => id !== direction.id)"
                />
                {{ direction.name }}
              </label>
              <label class="professor-admin__direction-primary">
                <input
                  type="radio"
                  name="primary-direction"
                  :value="direction.id"
                  :disabled="!adminForm.selectedDirectionIds.includes(direction.id)"
                  :checked="adminForm.primaryDirectionId === direction.id"
                  @change="adminForm.primaryDirectionId = direction.id"
                />
                主要
              </label>
            </div>
          </fieldset>
          <div class="professor-admin__actions">
            <button class="primary-button" type="submit" :disabled="savingProfessor || !adminForm.name.trim()">
              {{ savingProfessor ? '正在保存…' : (editingId ? '保存修改' : '新增导师') }}
            </button>
            <button v-if="editingId" class="quiet-button" type="button" @click="openCreateForm">取消编辑</button>
          </div>
        </form>

        <ResearchState v-if="adminLoading" kind="loading" title="正在加载导师列表…" />
        <ul v-else class="professor-admin__list">
          <li v-for="professor in adminProfessors" :key="professor.id" class="professor-admin__row" :class="{ 'professor-admin__row--inactive': professor.status !== 'active' }">
            <div class="professor-admin__row-info">
              <strong>{{ professor.name }}</strong>
              <span>{{ professor.title || '未填职称' }}<template v-if="professor.organization"> · {{ professor.organization }}</template></span>
              <span class="professor-admin__row-meta">
                {{ professor.status }} · 方向 {{ professor.directions.length }} 个<template v-if="professor.userId"> · 已绑定用户</template>
                <template v-else> · 未绑定用户</template> · 文档：{{ professor.document.state }}
              </span>
            </div>
            <div class="professor-admin__row-actions">
              <button type="button" class="text-action" @click="openEditForm(professor)">编辑</button>
              <button type="button" class="text-action" :class="{ 'text-action--danger': professor.status === 'active' }" @click="setProfessorStatus(professor, professor.status === 'active' ? 'inactive' : 'active')">
                {{ professor.status === 'active' ? '撤销' : '恢复展示' }}
              </button>
              <button type="button" class="text-action" :disabled="docBusyId === professor.id" @click="ensureProfessorDocument(professor)">
                {{ docBusyId === professor.id ? '处理中…' : (professor.document.state === 'missing' ? '创建万能文档' : '确认万能文档') }}
              </button>
            </div>
          </li>
        </ul>

        <details v-if="isAdmin" class="professor-admin__manual">
          <summary>人工正文初始化（仅限空白导师文档，initialize-only）</summary>
          <p class="professor-admin__hint">选择上面某位导师后，粘贴其 Markdown 人工正文并初始化。已有人工正文的文档会被拒绝，C14 受管区域（在研课题与本科生招募 / 项目与竞赛动态）不会被写入。</p>
          <textarea v-model="manualMarkdown" rows="8" placeholder="# 导师姓名&#10;&#10;## 基本信息&#10;..."></textarea>
          <div class="professor-admin__row-actions">
            <button
              v-for="professor in adminProfessors"
              :key="professor.id"
              type="button"
              class="text-action"
              :disabled="initBusyId === professor.id || !manualMarkdown.trim()"
              @click="initializeManualBody(professor)"
            >初始化「{{ professor.name }}」</button>
          </div>
        </details>
      </section>
    </div>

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

        <div v-if="adminReady && canManageProfessors" class="professor-card__manage" @click.stop>
          <button type="button" @click="openProfessorEditorFromCard($event, professor)">编辑导师</button>
          <button type="button" class="professor-card__withdraw" @click="revokeProfessorFromCard($event, professor)">撤销导师</button>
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
.professor-card__manage { display: flex; flex-wrap: wrap; gap: .35rem; order: 41; margin-top: .55rem; }.professor-card__manage button { min-height: 1.8rem; padding: .15rem .46rem; border: 1px solid #bfd1eb; border-radius: .35rem; background: #f7faff; color: #3567b7; font: inherit; font-size: .7rem; line-height: 1.2; cursor: pointer; }.professor-card__manage button:hover { border-color: #749bd2; background: #edf4ff; }.professor-card__manage .professor-card__withdraw { border-color: #e5c4c4; background: #fffafb; color: #a24747; }
.professor-card__contact { overflow: hidden; color: var(--iwiki-fg); font-size: 0.82rem; text-overflow: ellipsis; white-space: nowrap; }
.professor-card__contact--muted { color: var(--iwiki-fg-secondary); }
.text-action, .professor-card__homepage { flex: 0 0 auto; border: 0; background: transparent; color: var(--iwiki-primary); font: inherit; font-size: 0.8rem; text-decoration: none; cursor: pointer; }.professor-card__homepage { order: 40; }
.text-action:hover, .professor-card__homepage:hover { text-decoration: underline; }
.document-fallback { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem 0.75rem; padding: 0.65rem 0.75rem; border-radius: var(--iwiki-radius); background: #fff8e8; color: #765414; font-size: 0.8rem; }
.document-fallback__action { padding: 0; border: 0; background: transparent; color: var(--iwiki-primary); font: inherit; font-weight: 650; text-decoration: underline; cursor: pointer; }
.document-fallback__action:disabled { opacity: 0.6; cursor: wait; }
.admin-note { margin: 1rem 0 0; color: var(--iwiki-fg-secondary); font-size: 0.85rem; }
.professor-admin { margin: 0.75rem 0 0.25rem; }
.professor-admin__toggle { min-height: 2.6rem; padding: 0.4rem 0.95rem; border: 1px solid var(--iwiki-primary); border-radius: 999px; background: var(--iwiki-card); color: var(--iwiki-primary); font: inherit; font-size: 0.85rem; font-weight: 600; cursor: pointer; }
.professor-admin__toggle:hover { background: var(--iwiki-primary-soft); }
.professor-admin__panel { display: grid; gap: 1rem; margin-top: 0.85rem; padding: 1.1rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); }
.professor-admin__panel h2 { margin: 0; color: var(--iwiki-fg); font-size: 1.05rem; }
.professor-admin__note { margin: 0; font-size: 0.85rem; }
.professor-admin__note--ok { color: #237447; }
.professor-admin__note--error { color: #b42318; }
.professor-admin__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: 0.7rem 1rem; margin-top: 0.75rem; }
.professor-admin__grid label { display: grid; gap: 0.25rem; color: var(--iwiki-fg-secondary); font-size: 0.8rem; }
.professor-admin__grid input, .professor-admin__grid select, .professor-admin__grid textarea, .professor-admin__manual textarea {
  min-height: 2.4rem; padding: 0.4rem 0.6rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-bg, var(--iwiki-card)); color: var(--iwiki-fg); font: inherit; font-size: 0.87rem;
}
.professor-admin__grid textarea, .professor-admin__manual textarea { min-height: 4.4rem; resize: vertical; }
.professor-admin__wide { grid-column: 1 / -1; }
.professor-admin__website-generator { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .8rem .9rem; border: 1px dashed #9bb9df; border-radius: var(--iwiki-radius); background: #f7faff; }
.professor-admin__website-generator strong { color: #285dab; font-size: .88rem; }
.professor-admin__website-generator p { margin: .28rem 0 0; color: var(--iwiki-fg-secondary); font-size: .78rem; line-height: 1.5; }
.professor-admin__website-generator .secondary-button { flex: 0 0 auto; min-height: 2.15rem; padding: .35rem .65rem; font-size: .78rem; }
.professor-admin__directions { margin: 0.85rem 0 0; padding: 0.75rem 0.9rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); }
.professor-admin__directions legend { padding: 0 0.35rem; color: var(--iwiki-fg-secondary); font-size: 0.8rem; }
.professor-admin__direction-row { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.2rem 0; }
.professor-admin__direction-check { display: flex; align-items: center; gap: 0.45rem; color: var(--iwiki-fg); font-size: 0.87rem; }
.professor-admin__direction-primary { display: flex; align-items: center; gap: 0.3rem; color: var(--iwiki-fg-secondary); font-size: 0.8rem; }
.professor-admin__actions { display: flex; gap: 0.6rem; margin-top: 0.9rem; }
.professor-admin__actions button, .professor-admin__row-actions button { min-height: 2.4rem; padding: 0.35rem 0.9rem; border-radius: var(--iwiki-radius); font: inherit; font-size: 0.85rem; cursor: pointer; }
.primary-button { border: 1px solid var(--iwiki-primary); background: var(--iwiki-primary); color: #fff; font-weight: 600; }
.primary-button:disabled { opacity: 0.6; cursor: wait; }
.quiet-button { border: 1px solid var(--iwiki-border); background: var(--iwiki-card); color: var(--iwiki-fg-secondary); }
.professor-admin__list { display: grid; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
.professor-admin__row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; padding: 0.65rem 0.75rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); }
.professor-admin__row--inactive { opacity: 0.65; }
.professor-admin__row-info { display: grid; min-width: 16rem; flex: 1; gap: 0.1rem; }
.professor-admin__row-info strong { color: var(--iwiki-fg); }
.professor-admin__row-info > span { color: var(--iwiki-fg-secondary); font-size: 0.83rem; }
.professor-admin__row-meta { font-size: 0.76rem !important; }
.professor-admin__row-actions { display: flex; flex-wrap: wrap; gap: 0.35rem; }
.professor-admin__row-actions .text-action { min-height: 1.85rem; padding: .16rem .48rem; font-size: .72rem; line-height: 1.2; }
.professor-admin__row-actions .text-action--danger { color: #ad4343; }
.professor-admin__manual { border: 1px dashed var(--iwiki-border); border-radius: var(--iwiki-radius); padding: 0.75rem 0.9rem; }
.professor-admin__manual summary { color: var(--iwiki-primary); font-size: 0.87rem; cursor: pointer; }
.professor-admin__manual textarea { width: 100%; margin-top: 0.6rem; font-family: var(--iwiki-font-mono, monospace); }
.professor-admin__hint { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); font-size: 0.8rem; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; clip-path: inset(50%); }
@media (max-width: 1050px) { .professor-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 720px) {
  .professors-toolbar { position: sticky; z-index: 2; top: var(--iwiki-header-h, 3.25rem); flex-direction: column; align-items: stretch; gap: 0.25rem; padding-top: 0.3rem; background: var(--iwiki-bg, var(--iwiki-card)); }
  .professors-search { min-height: 2.9rem; }
  .opportunity-filter { min-height: 2.4rem; }
  .direction-filters { margin-top: 0.55rem; }
  .professor-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) { .professor-card { transition: none; } }
/* PRD content surface: compact three-column library, shared with the VK document palette. */
.research-page{width:min(100%,1020px);color:#25334b}.research-page__header{margin-bottom:22px}.research-page__header h1{color:#25334b;font-size:24px;letter-spacing:-.4px}.research-page__header p{color:#8490a3;font-size:13px}
.professors-toolbar{padding:12px;border:1px solid #e8edf3;border-radius:9px;background:#f7f9fc}.professors-search{min-height:48px;border-color:#dfe6ef;border-radius:8px;box-shadow:0 2px 8px rgba(37,51,75,.025)}.professors-search input{font-size:13px}.opportunity-filter{padding:0 10px;color:#586a83;font-size:12px}
.direction-filters{margin:13px 0 18px;gap:7px}.direction-filters button{min-height:34px;padding:7px 12px;border-color:#e3e9f1;border-radius:7px;color:#718198;font-size:11px}.direction-filters button.is-active{border-color:#3567d5;background:#3567d5}
.professor-grid{gap:12px}.professor-card{gap:13px;padding:16px;border-color:#e4eaf3;border-radius:8px;box-shadow:0 3px 12px rgba(50,82,126,.045)}.professor-card--clickable:hover{transform:translateY(-2px);border-color:#9eb8df;box-shadow:0 10px 24px rgba(50,82,126,.12)}
.professor-card__top{align-items:flex-start;gap:12px}.professor-card__avatar{width:58px;height:68px;border-radius:8px}.professor-card__name{color:#324c70;font-size:16px}.professor-card__title{margin-top:2px;color:#8490a3;font-size:10px;line-height:1.5;white-space:normal}.opportunity-badge{background:#eaf7ef;color:#277445;font-size:9px}.professor-card__directions{gap:5px}.professor-card__label{font-size:9px}.direction-tag{padding:4px 7px;border-radius:4px;background:#eef4fd;color:#5275a8;font-size:9px}.professor-card__opportunity{min-height:56px;padding:9px 10px;border-left-color:#7e9fd0;border-radius:0 6px 6px 0;background:#f8faff}.professor-card__opportunity strong{color:#4b6282;font-size:11px}.professor-card__opportunity>span:last-child,.professor-card__summary{color:#718198;font-size:10px;line-height:1.65}.professor-card__footer{padding-top:11px;border-top-color:#edf1f6}.professor-card__contact,.text-action,.professor-card__homepage{font-size:10px}
@media(max-width:720px){.research-page{width:100%}.professors-toolbar{padding:9px}.professor-card__avatar{width:54px;height:64px}}
</style>
