<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { partyApi } from './api';
import { usePartySession } from './store';
import PartyIcon from './PartyIcon.vue';
import ModuleReturnBar from '@/components/ModuleReturnBar.vue';
import type { PartyTestRolesState } from './types';
import AiChatPanel from '@/components/AiChatPanel.vue';
import '@/styles/course-topic.css';
import '@/styles/topic-navigation.css';
import './party.css';

const session = usePartySession();
const route = useRoute();
const main = ref<HTMLElement>();
const rail = ref<HTMLElement>();
const railOverflows = ref(false);
const aiPanel = ref<InstanceType<typeof AiChatPanel>>();
const active = computed(() => String(route.name || ''));
const identityName = ref('');
const identityConfirmed = ref(false);
const identityBusy = ref(false);
const identityError = ref('');
async function saveIdentity() {
  if (identityBusy.value) return;
  identityError.value = '';
  if (!identityConfirmed.value) { identityError.value = '请确认填写的是本人真实姓名。'; return; }
  identityBusy.value = true;
  try { await partyApi.saveRealName(identityName.value.trim()); await session.loadSession(); }
  catch (cause) { identityError.value = cause instanceof Error ? cause.message : '实名保存失败，请重试。'; }
  finally { identityBusy.value = false; }
}

interface NavLink { name: string; label: string; icon: string }

/** 按角色出导航：老师无个人足迹；访客只有申请入口（PRD 权限分层）。 */
const links = computed<NavLink[]>(() => {
  const all: NavLink[] = [{ name: 'party-organization', label: '党团组织', icon: 'people' }];
  if (session.state.role === 'teacher') all.push({ name: 'party-summary', label: '培养汇总', icon: 'summary' });
  if (session.isActiveMember.value) {
    // 活动图谱入口已移除（2026-11 测试反馈：党团组织页的活动概览已覆盖）；活动增删改也并入了该页。
    if (session.state.role !== 'teacher') {
      all.push({ name: 'party-me', label: '我的足迹', icon: 'trail' });
    }
  }
  if (session.state.localMeetingPhotos) all.push(
    { name: 'party-meeting-photos', label: '会议照片', icon: 'file' },
    { name: 'party-signature-photos', label: '签字照片', icon: 'file' },
    { name: 'party-personal-recommendations', label: '个人推优表', icon: 'file' },
  );
  if (session.isReviewer.value) all.push({ name: 'party-review', label: '审批中心', icon: 'check' });
  all.push({ name: 'party-messages', label: '消息', icon: 'mail' });
  if (session.state.role === 'guest') all.push({ name: 'party-apply', label: '申请加入', icon: 'flag' });
  return all;
});

/** “我的足迹”需要自己的 userId，其余按名称跳转。 */
const linkTo = (link: NavLink) => (link.name === 'party-me'
  ? { name: 'party-member', params: { userId: session.state.user.id } }
  : { name: link.name });

const activeFor = (link: NavLink) => {
  if (active.value === link.name) return true;
  if (link.name === 'party-organization' && active.value === 'party-home') return true;
  if (link.name === 'party-me' && ['party-member', 'party-apply'].includes(active.value)) return true;
  return false;
};

// ---- 测试身份切换（仅测试账号显示）：切换是服务端真实角色行变更，界面与真实角色完全一致。 ----
const router = useRouter();
const testMenuOpen = ref(false);
const testState = ref<PartyTestRolesState>();
const testBusy = ref('');
const testError = ref('');
const testOptions = computed(() => {
  const classes = testState.value?.classes ?? [];
  return [
    { key: 'teacher', label: '指导老师（全部班级）', group: '全局身份' },
    ...classes.flatMap(item => [
      { key: `secretary:${item.id}`, label: `${item.grade}${item.name} · 团支书`, group: `${item.grade}${item.name}` },
      { key: `member:${item.id}`, label: `${item.grade}${item.name} · 成员`, group: `${item.grade}${item.name}` },
    ]),
    { key: 'clear', label: '恢复真实身份', group: '原有身份' },
  ];
});
const testActiveKey = computed(() => {
  const current = testState.value?.current ?? 'clear';
  if (current !== 'clear') return current;
  if (session.state.role === 'teacher') return 'teacher';
  const membership = session.state.membership;
  return membership ? `${membership.memberType}:${membership.classId}` : 'clear';
});
async function toggleTestMenu() {
  testMenuOpen.value = !testMenuOpen.value;
  if (!testMenuOpen.value) return;
  testError.value = '';
  try {
    testState.value = await partyApi.testRoles();
  } catch (cause) {
    testError.value = cause instanceof Error ? cause.message : '身份列表载入失败，请重试。';
  }
}
async function pickTestRole(key: string) {
  if (testBusy.value) return;
  testBusy.value = key;
  testError.value = '';
  try {
    testState.value = await partyApi.switchTestRole(key);
    await session.loadSession();
    testMenuOpen.value = false;
    // 组织页对所有角色（老师/团支书/成员/访客）都有对应视图，切换后统一回到这里。
    void router.push({ name: 'party-organization' });
  } catch (cause) {
    testError.value = cause instanceof Error ? cause.message : '切换失败，请重试。';
  } finally {
    testBusy.value = '';
  }
}

function revealActiveLink() {
  const nav = rail.value;
  if (!nav) return;
  railOverflows.value = nav.scrollWidth > nav.clientWidth + 1;
  if (!railOverflows.value) return;
  const link = nav.querySelector('[aria-current="page"]');
  if (!link) return;
  const viewport = nav.getBoundingClientRect();
  const current = link.getBoundingClientRect();
  if (current.left < viewport.left) nav.scrollLeft += current.left - viewport.left;
  if (current.right > viewport.right) nav.scrollLeft += current.right - viewport.right;
}

watch([rail, active, links], revealActiveLink, { flush: 'post' });
watch(rail, (nav, _, onCleanup) => {
  if (!nav || typeof ResizeObserver === 'undefined') return;
  const resize = new ResizeObserver(revealActiveLink);
  resize.observe(nav);
  onCleanup(() => resize.disconnect());
}, { flush: 'post' });

// 路由切换后刷新未读角标与申请状态（轻量 session 调用）。
watch(() => route.path, async () => {
  await nextTick();
  main.value?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (session.state.loaded) void session.refreshCounters();
});

onMounted(() => {
  void session.loadSession();
});
</script>

<template>
  <div class="pa-app">
    <a class="pa-skip" href="#pa-main">跳到主要内容</a>
    <header class="pa-header">
      <span class="pa-module-title">党务板块</span>
      <div class="pa-session">
        <button type="button" class="pa-button is-small pa-mobile-ai" @click="aiPanel?.open()">AI 助手</button>
        <span class="pa-semester"><i/>{{ new Date().getFullYear() }} 学年</span>
        <template v-if="session.state.testAccount">
          <button class="pa-test-trigger" :aria-expanded="testMenuOpen" aria-haspopup="menu" @click="toggleTestMenu" @keydown.escape="testMenuOpen = false">
            <span class="pa-avatar pa-avatar--small">{{ session.state.user.name.slice(-2, -1) || '党' }}</span>
            <span class="pa-identity"><strong>{{ session.state.user.name }}</strong><small>{{ session.roleLabel.value }}</small></span>
            <span aria-hidden="true">▾</span>
          </button>
          <div v-if="testMenuOpen" class="pa-test-layer" @click.self="testMenuOpen = false" @keydown.escape="testMenuOpen = false">
            <div class="pa-test-menu" role="menu" aria-label="测试身份切换">
              <p class="pa-test-heading">测试身份切换</p>
              <p v-if="testError" class="pa-test-note is-error" role="alert">{{ testError }}</p>
              <p v-else-if="!testState" class="pa-test-note" role="status">正在载入身份列表…</p>
              <template v-for="(option, index) in testOptions" :key="option.key">
                <p v-if="index === 0 || option.group !== testOptions[index - 1]?.group" class="pa-test-heading pa-test-group">{{ option.group }}</p>
                <button role="menuitemradio" :aria-checked="option.key === testActiveKey" class="pa-test-option" :class="{ 'is-active': option.key === testActiveKey }" :disabled="Boolean(testBusy)" @click="pickTestRole(option.key)">
                  <span aria-hidden="true">{{ option.key === testActiveKey ? '✓' : '' }}</span>{{ option.label }}
                </button>
              </template>
            </div>
          </div>
        </template>
        <template v-else>
          <span class="pa-avatar pa-avatar--small">{{ session.state.user.name.slice(-2, -1) || '党' }}</span>
          <span class="pa-identity"><strong>{{ session.state.user.name }}</strong><small>{{ session.roleLabel.value }}</small></span>
        </template>
      </div>
    </header>
    <ModuleReturnBar />
    <div class="pa-shell">
      <aside v-if="!session.state.requiresRealName" class="pa-sidebar" aria-label="党务板块">
        <div class="topic-navigation__heading">
          <span class="topic-navigation__icon"><PartyIcon name="flag" :size="18" /></span>
          <div><strong>党务板块</strong><small>党团事务 · 班级活动</small></div>
        </div>
        <nav ref="rail" class="pa-rail" aria-label="党务导航" :aria-describedby="railOverflows ? 'pa-rail-hint' : undefined">
          <RouterLink v-for="link in links" :key="link.name" :to="linkTo(link)" :class="{ 'is-active': activeFor(link) }" :aria-current="activeFor(link) ? 'page' : undefined">
            <PartyIcon :name="link.icon" :size="17"/><span>{{ link.label }}</span>
            <span v-if="link.name === 'party-messages' && session.state.unreadMessages > 0" class="pa-badge">{{ session.state.unreadMessages > 99 ? '99+' : session.state.unreadMessages }}</span>
          </RouterLink>
        </nav>
        <p v-if="railOverflows" id="pa-rail-hint" class="pa-rail-hint">左右滑动查看更多</p>
      </aside>
      <main id="pa-main" ref="main" tabindex="-1" class="pa-main">
        <div v-if="session.state.loading && !session.state.loaded" class="pa-empty" role="status"><h2>正在载入党务板块…</h2><p>正在确认你的组织身份与权限。</p></div>
        <p v-else-if="session.state.error && !session.state.loaded" class="pa-error" role="alert">{{ session.state.error }} <button class="pa-button is-soft" @click="session.loadSession()">重试</button></p>
        <form v-else-if="session.state.loaded && session.state.requiresRealName" class="pa-card pa-realname" @submit.prevent="saveIdentity">
          <h1 class="pa-heading">完善实名信息</h1>
          <p class="pa-lead">党团模块使用本人真实姓名。完成实名后才能查看和办理党团事务。</p>
          <label class="pa-field">真实姓名<input v-model="identityName" class="pa-input" name="realName" autocomplete="name" minlength="2" maxlength="40" required placeholder="请输入与学籍或工作身份一致的真实姓名"></label>
          <label class="pa-realname-confirm"><input v-model="identityConfirmed" type="checkbox" required>我确认填写的是本人真实姓名</label>
          <p v-if="identityError" class="pa-error" role="alert">{{ identityError }}</p>
          <button class="pa-button is-primary" type="submit" :disabled="identityBusy">{{ identityBusy ? '保存中…' : '确认实名并进入' }}</button>
        </form>
        <RouterView v-else-if="session.state.loaded" v-slot="{ Component }">
          <Transition name="pa-page" mode="out-in"><component :is="Component" :key="route.path" /></Transition>
        </RouterView>
      </main>
    </div>
    <AiChatPanel ref="aiPanel" placement="float" />
  </div>
</template>

<style scoped>
.pa-realname{max-width:560px;margin:24px auto}.pa-realname .pa-field{margin:24px 0 16px}.pa-realname-confirm{display:flex;gap:8px;align-items:center;margin-bottom:24px;font-size:13px}
.pa-rail-hint { margin: 5px 0 0; color: var(--pa-muted); font-size: 12px; }
.pa-mobile-ai.pa-button { display: none; }
@media (max-width: 800px), (hover: none) and (pointer: coarse) {
  .pa-mobile-ai.pa-button { display: inline-flex; min-block-size: 44px; }
  .pa-app :deep(.ai-float-trigger) { display: none; }
}
</style>
