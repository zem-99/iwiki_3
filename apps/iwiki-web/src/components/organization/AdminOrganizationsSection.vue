<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type OrganizationSummary } from '@/services/api';

type OrgRow = OrganizationSummary & { memberCount?: number; spaceCount?: number };

const router = useRouter();
const organizations = ref<OrgRow[]>([]);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const creating = ref(false);
const form = ref({
  name: '',
  slug: '',
  description: '',
  themeColor: '#2f6fed',
  createRootSpace: true,
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    organizations.value = (await api.listOrganizations()).organizations;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载组织列表失败';
  } finally {
    loading.value = false;
  }
}

async function create() {
  const name = form.value.name.trim();
  if (!name || creating.value) return;
  creating.value = true;
  error.value = '';
  notice.value = '';
  try {
    const res = await api.createOrganization({
      name,
      slug: form.value.slug.trim() || undefined,
      description: form.value.description,
      themeColor: form.value.themeColor,
      createRootSpace: form.value.createRootSpace,
    });
    notice.value = res.rootSpaceCreated
      ? `组织「${res.organization.name}」已创建，并自动生成了根空间和首页文档。`
      : `组织「${res.organization.name}」已创建。`;
    form.value = { name: '', slug: '', description: '', themeColor: '#2f6fed', createRootSpace: true };
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建组织失败';
  } finally {
    creating.value = false;
  }
}

function openSettings(orgId: string) {
  void router.push({ name: 'org-settings', params: { orgId } });
}

onMounted(load);
</script>

<template>
  <div class="admin-orgs">
    <h2 class="admin-section__title">组织管理</h2>
    <p class="admin-section__desc">
      每个组织拥有独立的共享空间、团队、根页面和首页。已有用户全部属于默认组织 SSE，登录后按组织隔离内容。
    </p>

    <p v-if="error" class="admin-orgs__error">{{ error }}</p>
    <p v-if="notice" class="admin-orgs__notice">{{ notice }}</p>

    <section class="admin-orgs__create">
      <h3 class="admin-orgs__subtitle">新建组织</h3>
      <div class="admin-orgs__form">
        <label>
          <span>名称 *</span>
          <input v-model="form.name" type="text" maxlength="60" placeholder="例如：某某实验室" />
        </label>
        <label>
          <span>Slug（可选）</span>
          <input v-model="form.slug" type="text" maxlength="40" placeholder="lab" />
        </label>
        <label>
          <span>主题色</span>
          <input v-model="form.themeColor" type="color" />
        </label>
        <label class="admin-orgs__wide">
          <span>简介</span>
          <input v-model="form.description" type="text" maxlength="200" placeholder="展示在组织首页与选择页" />
        </label>
        <label class="admin-orgs__check">
          <input v-model="form.createRootSpace" type="checkbox" />
          <span>同时创建组织根空间与首页文档</span>
        </label>
        <button
          type="button"
          class="admin-orgs__btn admin-orgs__btn--primary"
          :disabled="creating || !form.name.trim()"
          @click="create"
        >
          {{ creating ? '创建中…' : '创建组织' }}
        </button>
      </div>
    </section>

    <p v-if="loading" class="iwiki-empty">加载中…</p>
    <ul v-else class="admin-orgs__list">
      <li v-for="org in organizations" :key="org.id" class="admin-orgs__item">
        <span class="admin-orgs__dot" :style="{ background: org.themeColor }" aria-hidden="true" />
        <div class="admin-orgs__item-main">
          <div class="admin-orgs__item-head">
            <strong>{{ org.name }}</strong>
            <span v-if="org.isDefault" class="admin-orgs__tag">默认</span>
            <span v-if="org.homeMode === 'page'" class="admin-orgs__tag admin-orgs__tag--muted">自定义首页</span>
          </div>
          <p class="admin-orgs__item-meta">
            {{ org.slug }} · 成员 {{ org.memberCount ?? '—' }} · 空间 {{ org.spaceCount ?? '—' }}
            <template v-if="org.description"> · {{ org.description }}</template>
          </p>
        </div>
        <button type="button" class="admin-orgs__btn" @click="openSettings(org.id)">管理</button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.admin-orgs { display: flex; flex-direction: column; gap: 0.875rem; }
.admin-orgs__subtitle { margin: 0; font-size: 0.875rem; font-weight: 650; }
.admin-orgs__create { border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius); padding: 0.875rem 1rem; display: flex; flex-direction: column; gap: 0.625rem; }
.admin-orgs__form { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.625rem; align-items: end; }
.admin-orgs__form label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.75rem; color: var(--iwiki-muted-fg); }
.admin-orgs__form input[type='text'] { font: inherit; font-size: 0.8125rem; padding: 0.375rem 0.5rem; border: 1px solid var(--iwiki-border-subtle); border-radius: 7px; background: var(--iwiki-surface); color: var(--iwiki-fg); width: 100%; }
.admin-orgs__form input[type='color'] { width: 2.75rem; height: 1.875rem; padding: 0; border: 1px solid var(--iwiki-border-subtle); border-radius: 6px; background: none; }
.admin-orgs__wide { grid-column: span 2; }
.admin-orgs__check { flex-direction: row !important; align-items: center; grid-column: span 2; color: var(--iwiki-fg); }
.admin-orgs__check input { width: auto; }
.admin-orgs__btn { font: inherit; font-size: 0.8125rem; padding: 0.4375rem 0.75rem; border-radius: 7px; border: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-surface); color: var(--iwiki-fg); cursor: pointer; }
.admin-orgs__btn:disabled { opacity: 0.55; cursor: progress; }
.admin-orgs__btn--primary { background: var(--iwiki-primary); border-color: var(--iwiki-primary); color: #fff; }
.admin-orgs__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.admin-orgs__item { display: flex; align-items: center; gap: 0.625rem; padding: 0.625rem 0.75rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius); }
.admin-orgs__dot { width: 0.625rem; height: 0.625rem; border-radius: 50%; flex-shrink: 0; }
.admin-orgs__item-main { flex: 1; min-width: 0; }
.admin-orgs__item-head { display: flex; align-items: center; gap: 0.375rem; }
.admin-orgs__item-head strong { font-size: 0.875rem; }
.admin-orgs__tag { font-size: 0.625rem; padding: 0.0625rem 0.3125rem; border-radius: 999px; background: var(--iwiki-primary); color: #fff; }
.admin-orgs__tag--muted { background: var(--iwiki-muted); color: var(--iwiki-muted-fg); }
.admin-orgs__item-meta { margin: 0.125rem 0 0; font-size: 0.6875rem; color: var(--iwiki-muted-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.admin-orgs__error { margin: 0; font-size: 0.8125rem; color: var(--iwiki-danger, #dc2626); }
.admin-orgs__notice { margin: 0; font-size: 0.8125rem; color: var(--iwiki-primary); }
@media (max-width: 700px) { .admin-orgs__wide, .admin-orgs__check { grid-column: span 1; } }
</style>