<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { HeritageApiError, heritageApi } from './api';
import { useHeritageSession } from './store';

const session = useHeritageSession();

const query = ref('');
const results = ref<Array<{ id: string; name: string }>>([]);
const searching = ref(false);
const searchError = ref('');
const notice = ref('');
const actionBusy = ref('');
const actionLog = ref<string[]>([]);

const grant = reactive({ organizationId: '' });

const isPlatformAdmin = computed(() => session.state.isPlatformAdmin);

async function search() {
  const keyword = query.value.trim();
  searchError.value = '';
  if (!keyword) {
    searchError.value = '请输入要查找的姓名或账号关键词。';
    return;
  }
  searching.value = true;
  results.value = [];
  try {
    results.value = await heritageApi.searchAccounts(keyword);
  } catch (cause) {
    searchError.value = cause instanceof Error ? cause.message : '查找失败，请重试。';
  } finally {
    searching.value = false;
  }
}

async function changeRole(user: { id: string; name: string }, role: 'teacher' | 'organization_leader', enabled: boolean) {
  if (actionBusy.value) return;
  if (user.id === session.state.user.id) {
    searchError.value = '不能修改自己的角色（禁止自授）。';
    return;
  }
  if (role === 'organization_leader' && !grant.organizationId) {
    searchError.value = '请先选择要授予的组织。';
    return;
  }
  actionBusy.value = `${user.id}:${role}`;
  notice.value = '';
  searchError.value = '';
  try {
    await heritageApi.grantRole({
      userId: user.id,
      role,
      organizationId: role === 'organization_leader' ? grant.organizationId : undefined,
      enabled,
    });
    const orgName = role === 'organization_leader' ? session.organizationName(grant.organizationId) : '';
    const action = `${enabled ? '授予' : '撤销'} ${user.name} ${role === 'teacher' ? '指导教师' : `「${orgName}」组织负责人`}，下次请求生效。`;
    actionLog.value = [action, ...actionLog.value].slice(0, 8);
    notice.value = action;
  } catch (cause) {
    searchError.value = cause instanceof HeritageApiError && cause.status === 409
      ? '该账号身份不满足条件（例如目标仍是学生账号），或已被其他管理员修改。'
      : cause instanceof Error ? cause.message : '操作失败，请重试。';
  } finally {
    actionBusy.value = '';
  }
}
</script>

<template>
  <div class="admin-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">Platform Administration</p>
        <h1 class="bh-heading">角色引导</h1>
        <p class="bh-lead">把真实的账号引导为指导教师或组织负责人。只对真实账号操作，禁止自授；撤销在对方下一次请求时生效。</p>
      </div>
    </header>

    <p v-if="!isPlatformAdmin" class="bh-error" role="alert">当前账号不是平台管理员，无法使用本页。</p>
    <template v-else>
      <section class="admin-search bh-card" aria-label="查找账号">
        <form class="admin-search-row" @submit.prevent="search">
          <input v-model="query" class="bh-input" type="search" aria-label="搜索账号姓名" placeholder="输入姓名或账号关键词，例如：林">
          <button type="submit" class="bh-button is-primary" :disabled="searching">{{ searching ? '查找中…' : '查找账号' }}</button>
        </form>
        <p v-if="searchError" class="bh-error" role="alert">{{ searchError }}</p>
        <p v-if="notice" class="bh-toast" role="status">{{ notice }}</p>

        <ul v-if="results.length" class="admin-results">
          <li v-for="user in results" :key="user.id">
            <div class="admin-user">
              <strong>{{ user.name }}</strong>
              <small v-if="user.id === session.state.user.id">（当前登录账号，禁止自授）</small>
            </div>
            <div class="admin-actions">
              <label class="admin-org">
                <span class="bh-sr-only">选择组织</span>
                <select v-if="user.id !== session.state.user.id" v-model="grant.organizationId" class="bh-input">
                  <option value="" disabled>选择组织</option>
                  <option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
                </select>
              </label>
              <button
                class="bh-button" :disabled="Boolean(actionBusy) || user.id === session.state.user.id"
                :title="user.id === session.state.user.id ? '禁止自授' : '授予或撤销指导教师'"
                @click="changeRole(user, 'teacher', true)"
              >设为教师</button>
              <button
                class="bh-button" :disabled="Boolean(actionBusy) || user.id === session.state.user.id || !grant.organizationId"
                :title="user.id === session.state.user.id ? '禁止自授' : '授予组织负责人'"
                @click="changeRole(user, 'organization_leader', true)"
              >设为组织负责人</button>
              <button
                class="bh-button is-danger" :disabled="Boolean(actionBusy) || user.id === session.state.user.id"
                @click="changeRole(user, 'teacher', false)"
              >撤销教师</button>
            </div>
          </li>
        </ul>
        <div v-else-if="!searching && !searchError" class="bh-empty admin-empty">
          <h2>查找一个真实账号开始引导</h2>
          <p>先找到账号，再授予教师或组织负责人角色；撤销组织负责人会保留其历史任职记录。</p>
        </div>
      </section>

      <section v-if="actionLog.length" class="admin-log" aria-label="最近操作">
        <h2>最近操作</h2>
        <ol>
          <li v-for="(entry, index) in actionLog" :key="`${index}-${entry}`">{{ entry }}</li>
        </ol>
        <p class="admin-note">角色授予没有列表查询接口：此处只展示本次会话内的操作记录。</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.admin-search-row{display:flex;gap:10px}
.admin-search-row .bh-input{max-width:420px}
.admin-results{list-style:none;margin:18px 0 0;padding:0;display:grid;gap:12px}
.admin-results li{display:flex;align-items:center;justify-content:space-between;gap:16px;border:1px solid var(--bh-line);border-radius:10px;padding:14px 16px;flex-wrap:wrap}
.admin-user{display:flex;align-items:baseline;gap:8px;font-size:14px}
.admin-user small{font-size:11px;color:var(--bh-muted)}
.admin-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.admin-actions .bh-button{min-height:38px;padding:8px 12px;font-size:12px}
.admin-org select{min-height:38px;padding:7px 10px;font-size:12px;max-width:170px}
.admin-empty{text-align:center}
.admin-log{margin-top:24px;border:1px solid var(--bh-line);background:#fff;border-radius:14px;padding:20px 24px}
.admin-log h2{font-size:16px;margin-bottom:12px}
.admin-log ol{margin:0;padding-left:20px;display:grid;gap:7px;font-size:12px;color:#506274}
.admin-note{font-size:11px;color:#92a1af;margin-top:12px}
.is-danger{color:#9e3a30;border-color:#e8c4bc}
@media(max-width:640px){.admin-search-row{flex-direction:column}.admin-search-row .bh-input{max-width:none}}
</style>
