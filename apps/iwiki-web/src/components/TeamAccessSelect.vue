<script setup lang="ts">
/**
 * 用户组授权选择器（文档级「批量可编辑 / 可查看」）。
 *
 * 语义是「以用户组为主体授权」，而不是把成员展开成用户 ID 快照：
 * 组成员动态生效 —— 之后新加入该组的成员自动获得这份权限，退出即失去。
 * 这与空间级的「用户组访问」保持同一套模型。
 */
import { computed, onBeforeUnmount, ref } from 'vue';
import { api, type WikiTeam } from '@/services/api';

export interface TeamGrant {
  teamId: string;
  name: string;
  role: 'viewer' | 'editor';
}

const props = withDefaults(
  defineProps<{
    modelValue: TeamGrant[];
    label?: string;
    /** 是否允许「可编辑」；关闭时只能授「可查看」 */
    allowEditor?: boolean;
  }>(),
  // 注意：Vue 会把未传的 boolean prop 转成 false，必须显式给默认值，
  // 否则「可编辑」按钮会整块不渲染
  { allowEditor: true }
);

const emit = defineEmits<{ 'update:modelValue': [v: TeamGrant[]] }>();

const open = ref(false);
const loading = ref(false);
const loaded = ref(false);
const keyword = ref('');
const teams = ref<WikiTeam[]>([]);
const rootEl = ref<HTMLElement | null>(null);

const candidates = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  const chosen = new Set(props.modelValue.map((g) => g.teamId));
  return teams.value
    .filter((t) => !chosen.has(t.id))
    .filter((t) => !q || t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q))
    .slice(0, 50);
});

async function togglePicker() {
  open.value = !open.value;
  if (!open.value || loaded.value) return;
  loading.value = true;
  try {
    const { teams: list } = await api.listTeams();
    teams.value = list;
    loaded.value = true;
  } catch {
    teams.value = [];
  } finally {
    loading.value = false;
  }
}

function addTeam(team: WikiTeam) {
  if (props.modelValue.some((g) => g.teamId === team.id)) return;
  emit('update:modelValue', [
    ...props.modelValue,
    { teamId: team.id, name: team.name, role: 'viewer' },
  ]);
  keyword.value = '';
}

function setRole(teamId: string, role: 'viewer' | 'editor') {
  emit(
    'update:modelValue',
    props.modelValue.map((g) => (g.teamId === teamId ? { ...g, role } : g))
  );
}

function removeTeam(teamId: string) {
  emit('update:modelValue', props.modelValue.filter((g) => g.teamId !== teamId));
}

function onClickOutside(e: MouseEvent) {
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) open.value = false;
}

document.addEventListener('click', onClickOutside);
onBeforeUnmount(() => document.removeEventListener('click', onClickOutside));
</script>

<template>
  <div ref="rootEl" class="team-grant">
    <div class="team-grant__head">
      <label v-if="label" class="team-grant__label">{{ label }}</label>
      <button type="button" class="team-grant__add" @click.stop="togglePicker">
        {{ open ? '收起' : '+ 添加用户组' }}
      </button>
    </div>

    <p v-if="!modelValue.length" class="team-grant__empty">
      未授权任何用户组。授权后，该组全部成员自动获得对应权限（含后续新入组成员）。
    </p>

    <ul v-else class="team-grant__list">
      <li v-for="g in modelValue" :key="g.teamId" class="team-grant__item">
        <span class="team-grant__name" :title="g.teamId">{{ g.name || g.teamId }}</span>
        <span class="team-grant__roles">
          <button
            type="button"
            class="team-grant__role"
            :class="{ 'team-grant__role--on': g.role === 'viewer' }"
            @click="setRole(g.teamId, 'viewer')"
          >
            可查看
          </button>
          <button
            v-if="allowEditor"
            type="button"
            class="team-grant__role"
            :class="{ 'team-grant__role--on': g.role === 'editor' }"
            @click="setRole(g.teamId, 'editor')"
          >
            可编辑
          </button>
        </span>
        <button
          type="button"
          class="team-grant__remove"
          :aria-label="`移除 ${g.name || g.teamId}`"
          @click="removeTeam(g.teamId)"
        >
          ×
        </button>
      </li>
    </ul>

    <div v-if="open" class="team-grant__dropdown">
      <input v-model="keyword" class="team-grant__search" placeholder="搜索用户组…" />
      <p v-if="loading" class="team-grant__hint">加载中…</p>
      <p v-else-if="!candidates.length" class="team-grant__hint">
        {{ teams.length ? '没有可添加的用户组' : '没有可授权的用户组（需先加入用户组）' }}
      </p>
      <button
        v-for="t in candidates"
        :key="t.id"
        type="button"
        class="team-grant__option"
        @click="addTeam(t)"
      >
        <span class="team-grant__option-name">{{ t.name }}</span>
        <span class="team-grant__option-meta">{{ t.memberCount }} 人</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.team-grant {
  position: relative;
}
.team-grant__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}
.team-grant__label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--iwiki-fg-secondary, inherit);
}
.team-grant__add {
  border: none;
  background: none;
  padding: 0;
  font-family: inherit;
  font-size: 0.75rem;
  color: var(--iwiki-primary, #2563eb);
  cursor: pointer;
}
.team-grant__add:hover {
  text-decoration: underline;
}
.team-grant__empty {
  margin: 0.375rem 0 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--iwiki-muted-fg, #6b7280);
}
.team-grant__list {
  list-style: none;
  margin: 0.375rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.team-grant__item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: var(--iwiki-radius, 8px);
  background: var(--iwiki-bg, #fff);
}
.team-grant__name {
  flex: 1;
  min-width: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg, #111827);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.team-grant__roles {
  display: inline-flex;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  overflow: hidden;
  flex-shrink: 0;
}
.team-grant__role {
  border: none;
  background: none;
  padding: 0.1875rem 0.5rem;
  font-family: inherit;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #6b7280);
  cursor: pointer;
}
.team-grant__role--on {
  background: var(--iwiki-primary-soft, #eff6ff);
  color: var(--iwiki-primary, #2563eb);
  font-weight: 500;
}
.team-grant__remove {
  border: none;
  background: none;
  padding: 0 0.125rem;
  font-size: 0.875rem;
  line-height: 1;
  color: var(--iwiki-muted-fg, #6b7280);
  cursor: pointer;
  flex-shrink: 0;
}
/* 触屏：× 只有 16px 见方，扩出可命中的触区 */
@media (hover: none) and (pointer: coarse) {
  .team-grant__remove {
    width: 2rem;
    height: 2rem;
    padding: 0;
    font-size: 1rem;
  }
}
.team-grant__remove:hover {
  color: var(--iwiki-fg, #111827);
}
/* 放在文档流内（而非绝对定位浮层）：弹窗正文可滚动后，浮层会被裁切，
   「展开后看不到内容」正是这个原因。改为内联展开，内容始终可见。 */
.team-grant__dropdown {
  margin-top: 0.375rem;
  max-height: 14rem;
  overflow-y: auto;
  background: var(--iwiki-bg, #fff);
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: var(--iwiki-radius, 8px);
  box-shadow: var(--iwiki-shadow-sm, 0 4px 12px rgba(0, 0, 0, 0.08));
  padding: 0.25rem;
}
.team-grant__search {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  outline: none;
  padding: 0.375rem 0.5rem;
  font-family: inherit;
  font-size: 0.8125rem;
  background: transparent;
  color: var(--iwiki-fg, inherit);
}
.team-grant__hint {
  margin: 0;
  padding: 0.5rem 0.625rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.team-grant__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  width: 100%;
  padding: 0.5rem 0.625rem;
  border: none;
  background: none;
  font-family: inherit;
  text-align: left;
  border-radius: calc(var(--iwiki-radius, 8px) - 2px);
  cursor: pointer;
}
.team-grant__option:hover {
  background: var(--iwiki-muted, #f3f4f6);
}
.team-grant__option-name {
  font-size: 0.8125rem;
  color: var(--iwiki-fg, #111827);
}
.team-grant__option-meta {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #9ca3af);
}
</style>
