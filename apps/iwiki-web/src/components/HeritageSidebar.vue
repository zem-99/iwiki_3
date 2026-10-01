<template>
  <aside class="heritage-sidebar">
    <div class="sidebar-title">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 016.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/></svg>
      传承库
    </div>

    <nav class="sidebar-nav">
      <div class="nav-group">
        <button class="nav-heading" :class="{ active: isActive('heritage-plans') }" @click="toggle('plans')">
          <svg class="chevron" :class="{ open: state.expanded.plans }" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
          <span>策划案</span>
        </button>
        <div v-if="state.expanded.plans" class="nav-children">
          <div class="sub-group">
            <div class="sub-label">按活动类型</div>
            <router-link
              v-for="t in ACTIVITY_TYPES"
              :key="'pt-'+t"
              :to="{ name: 'heritage-plans', query: { activity_type: t } }"
              class="nav-item"
              active-class="active"
              exact-active-class="active"
            >{{ t }}</router-link>
          </div>
          <div class="sub-group">
            <div class="sub-label">按主办部门</div>
            <router-link
              v-for="d in DEPARTMENTS"
              :key="'pd-'+d"
              :to="{ name: 'heritage-plans', query: { department: d } }"
              class="nav-item"
              active-class="active"
              exact-active-class="active"
            >{{ d }}</router-link>
          </div>
        </div>
      </div>

      <div class="nav-group">
        <button class="nav-heading" :class="{ active: isActive('heritage-methods') }" @click="toggle('methods')">
          <svg class="chevron" :class="{ open: state.expanded.methods }" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
          <span>工作方法</span>
        </button>
        <div v-if="state.expanded.methods" class="nav-children">
          <router-link
            v-for="t in methodTypes"
            :key="'mt-'+t.id"
            :to="{ name: 'heritage-methods', query: { type_id: t.id } }"
            class="nav-item"
            active-class="active"
            exact-active-class="active"
          >{{ t.name }}</router-link>
          <router-link
            :to="{ name: 'heritage-methods' }"
            class="nav-item new-type"
          >+ 新增类型</router-link>
        </div>
      </div>

      <router-link :to="{ name: 'heritage-notes' }" class="nav-heading-link" active-class="active">
        <span>注意事项</span>
      </router-link>

      <div class="nav-group">
        <button class="nav-heading" :class="{ active: isActive('heritage-media') }" @click="toggle('media')">
          <svg class="chevron" :class="{ open: state.expanded.media }" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
          <span>影像记录</span>
        </button>
        <div v-if="state.expanded.media" class="nav-children">
          <div class="sub-group">
            <div class="sub-label">按活动类型</div>
            <router-link
              v-for="t in ACTIVITY_TYPES"
              :key="'mt2-'+t"
              :to="{ name: 'heritage-media', query: { activity_type: t } }"
              class="nav-item"
              active-class="active"
              exact-active-class="active"
            >{{ t }}</router-link>
          </div>
          <div class="sub-group">
            <div class="sub-label">按主办部门</div>
            <router-link
              v-for="d in DEPARTMENTS"
              :key="'md-'+d"
              :to="{ name: 'heritage-media', query: { department: d } }"
              class="nav-item"
              active-class="active"
              exact-active-class="active"
            >{{ d }}</router-link>
          </div>
        </div>
      </div>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { apiRequest } from '@/services/api';
import { useHeritageSidebar } from '@/composables/useHeritage';

const route = useRoute();
const { state, toggle, ACTIVITY_TYPES, DEPARTMENTS } = useHeritageSidebar();

const methodTypes = ref<{ id: number; name: string }[]>([]);

const isActive = (name: string) => route.name === name;

const loadMethodTypes = async () => {
  try {
    const data = await apiRequest<{ id: number; name: string }[]>('/heritage/method-types');
    methodTypes.value = data;
  } catch { methodTypes.value = []; }
};

onMounted(loadMethodTypes);
</script>

<style scoped>
.heritage-sidebar {
  width: 240px;
  min-width: 240px;
  background: var(--v-bg-secondary, #f6f8fa);
  border-right: 1px solid var(--v-border-color, #e1e4e8);
  height: 100%;
  overflow-y: auto;
  padding: 16px 0;
}
.sidebar-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--v-text-primary, #1f2328);
  padding: 0 18px 14px;
  border-bottom: 1px solid var(--v-border-color, #e1e4e8);
  margin-bottom: 12px;
}
.sidebar-nav { display: flex; flex-direction: column; }
.nav-group { margin-bottom: 4px; }
.nav-heading, .nav-heading-link {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  text-align: left;
  padding: 7px 18px;
  font-size: 13px;
  font-weight: 500;
  color: var(--v-text-primary, #1f2328);
  background: transparent;
  border: none;
  cursor: pointer;
  text-decoration: none;
  box-sizing: border-box;
}
.nav-heading:hover, .nav-heading-link:hover { background: var(--v-hover-bg, rgba(0,0,0,0.04)); }
.nav-heading.active, .nav-heading-link.active { background: var(--v-primary-light, rgba(47,129,247,0.1)); color: var(--v-primary-color, #2f81f7); }
.nav-heading-link { margin-bottom: 4px; }
.chevron { transition: transform 0.15s; color: var(--v-text-secondary, #57606a); }
.chevron.open { transform: rotate(90deg); }

.nav-children { padding: 2px 0 6px; }
.sub-group { margin-bottom: 6px; }
.sub-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--v-text-secondary, #57606a);
  padding: 8px 18px 3px;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.nav-item {
  display: block;
  padding: 5px 18px 5px 34px;
  font-size: 13px;
  color: var(--v-text-primary, #1f2328);
  text-decoration: none;
  line-height: 1.6;
  border-left: 2px solid transparent;
}
.nav-item:hover { background: var(--v-hover-bg, rgba(0,0,0,0.04)); }
.nav-item.active {
  background: var(--v-primary-light, rgba(47,129,247,0.08));
  color: var(--v-primary-color, #2f81f7);
  border-left-color: var(--v-primary-color, #2f81f7);
}
.nav-item.new-type { color: var(--v-text-secondary, #57606a); font-style: italic; }
.nav-item.new-type:hover { color: var(--v-primary-color, #2f81f7); }
</style>