<script setup lang="ts">
export interface SidebarItem {
  key: string;
  label: string;
  icon?: string;
  badge?: string | number;
}

defineProps<{
  productName?: string;
  accentColor?: string;
  items: SidebarItem[];
  activeKey?: string;
  collapsed?: boolean;
}>();

defineEmits<{ select: [key: string] }>();
</script>

<template>
  <aside class="sl-sidebar" :class="{ 'sl-sidebar--collapsed': collapsed }">
    <div class="sl-sidebar__logo">
      <span class="sl-sidebar__dot" :style="{ background: accentColor || 'var(--sl-accent-wiki)' }" />
      <span v-if="!collapsed" class="sl-sidebar__name">{{ productName || 'SoftLab' }}</span>
    </div>
    <nav class="sl-sidebar__nav">
      <button
        v-for="item in items"
        :key="item.key"
        type="button"
        class="sl-sidebar__item"
        :class="{ 'sl-sidebar__item--active': activeKey === item.key }"
        :style="activeKey === item.key ? { '--active-accent': accentColor || 'var(--sl-accent-wiki)' } : {}"
        @click="$emit('select', item.key)"
      >
        <span v-if="item.icon" class="sl-sidebar__icon">{{ item.icon }}</span>
        <span v-if="!collapsed" class="sl-sidebar__label">{{ item.label }}</span>
        <span v-if="!collapsed && item.badge" class="sl-sidebar__badge">{{ item.badge }}</span>
      </button>
    </nav>
    <div v-if="$slots.footer" class="sl-sidebar__footer">
      <slot name="footer" />
    </div>
  </aside>
</template>

<style scoped>
.sl-sidebar {
  width: var(--sl-sidebar-width);
  background: var(--sl-bg-sidebar);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  transition: width 0.2s;
}
.sl-sidebar--collapsed { width: 64px; }
.sl-sidebar__logo {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px;
  color: #fff;
  font-weight: 600;
  font-size: 14px;
}
.sl-sidebar__dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.sl-sidebar__name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sl-sidebar__nav { flex: 1; padding: 0 8px; overflow-y: auto; }
.sl-sidebar__item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  margin-bottom: 2px;
  border: none;
  background: transparent;
  color: rgba(248,250,252,0.65);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  border-radius: var(--sl-radius-md);
  text-align: left;
  transition: background 0.15s, color 0.15s;
}
.sl-sidebar__item:hover { background: rgba(255,255,255,0.06); color: #fff; }
.sl-sidebar__item--active {
  background: rgba(255,255,255,0.08);
  color: #fff;
  box-shadow: inset 3px 0 0 var(--active-accent, var(--sl-accent-wiki));
}
.sl-sidebar__icon { font-size: 16px; width: 20px; text-align: center; flex-shrink: 0; }
.sl-sidebar__label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sl-sidebar__badge {
  background: var(--sl-error);
  color: #fff;
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 99px;
}
.sl-sidebar__footer { padding: 12px; border-top: 1px solid rgba(255,255,255,0.08); }
</style>
