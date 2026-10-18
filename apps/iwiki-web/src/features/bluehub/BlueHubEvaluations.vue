<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { heritageApi, formatDate } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import type { EvaluationView } from './types';

const session = useHeritageSession();

const evaluations = ref<EvaluationView[]>([]);
const loading = ref(true);
const error = ref('');
const orgFilter = ref('');

async function load() {
  loading.value = true;
  error.value = '';
  try {
    if (!session.state.loaded) await session.loadSession();
    evaluations.value = await heritageApi.listEvaluations(
      orgFilter.value ? { organizationId: orgFilter.value } : {},
    );
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '评测记录载入失败，请稍后重试。';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const departmentLabel = (evaluation: EvaluationView) =>
  evaluation.departmentId ? session.departmentName(evaluation.departmentId) || '' : '组织级';

const grouped = computed(() => {
  const map = new Map<string, EvaluationView[]>();
  for (const item of evaluations.value) {
    const list = map.get(item.organizationId) ?? [];
    list.push(item);
    map.set(item.organizationId, list);
  }
  return [...map.entries()].map(([organizationId, list]) => ({
    organizationId,
    name: session.organizationName(organizationId),
    list: [...list].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd)),
  }));
});
</script>

<template>
  <div class="evals-page">
    <header class="library-heading">
      <div>
        <p class="bh-eyebrow">Teacher Evaluations</p>
        <h1 class="bh-heading">评测记录</h1>
        <p class="bh-lead">你给出的每条评价都精确绑定一条任职与考核期间；个人足迹页可对同一期间再次保存进行更新。</p>
      </div>
      <!-- 导出实现后续补充：先占位，不做任何请求。 -->
      <div class="evals-tools">
        <label class="evals-filter">
          <span class="bh-sr-only">按组织筛选</span>
          <select v-model="orgFilter" class="bh-input" @change="load">
            <option value="">全部组织</option>
            <option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
          </select>
        </label>
        <button class="bh-button" type="button" title="导出功能即将上线">一键导出表格</button>
      </div>
    </header>

    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入评测记录…</h2></div>
    <p v-else-if="error" class="bh-error" role="alert">{{ error }} <button class="bh-button is-soft" @click="load">重试</button></p>
    <div v-else-if="!evaluations.length" class="bh-empty">
      <h2>还没有评价记录</h2>
      <p>到成员的个人足迹页打开「教师评价」，为一条任职给出 优秀 / 称职 / 不称职 的结论。</p>
    </div>
    <template v-else>
      <section v-for="group in grouped" :key="group.organizationId" class="evals-group">
        <h2>{{ group.name }}<span>{{ group.list.length }} 条</span></h2>
        <article v-for="item in group.list" :key="item.id" class="evals-entry">
          <strong class="evals-rating" :data-rating="item.rating">{{ item.rating }}</strong>
          <div class="evals-body">
            <header>
              <RouterLink :to="{ name: 'bluehub-person', params: { userId: item.userId }, query: { org: item.organizationId } }">{{ item.memberName }} ↗</RouterLink>
              <span>{{ ROLE_LABEL[item.role] }}{{ departmentLabel(item) ? ` · ${departmentLabel(item)}` : '' }}</span>
              <time>{{ item.periodStart }} ~ {{ item.periodEnd }}</time>
            </header>
            <p>{{ item.comment }}</p>
            <small>更新于 {{ formatDate(item.updatedAt) }}</small>
          </div>
        </article>
      </section>
    </template>
  </div>
</template>

<style scoped>
.evals-tools{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.evals-filter select{min-width:180px}
.evals-group{margin-bottom:34px}
.evals-group h2{font-size:20px;margin-bottom:14px}
.evals-group h2 span{font-size:11px;color:var(--bh-muted);font-weight:400;margin-left:12px}
.evals-entry{display:flex;gap:18px;padding:18px 0;border-top:1px solid var(--bh-line)}
.evals-rating{flex-shrink:0;width:68px;height:34px;display:grid;place-items:center;border-radius:8px;font-size:13px;background:#eef4fb;color:var(--bh-blue)}
.evals-rating[data-rating='优秀']{background:#e8f4ee;color:#1c6951}
.evals-rating[data-rating='不称职']{background:#fff0ed;color:#9e3a30}
.evals-body{min-width:0;flex:1}
.evals-body header{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;font-size:13px;margin-bottom:8px}
.evals-body header a{font-weight:600;color:var(--bh-ink)}
.evals-body header span{font-size:11px;color:var(--bh-muted)}
.evals-body time{font-size:11px;color:#92a1af;margin-left:auto}
.evals-body p{font-size:12px;line-height:1.9;color:#506274;margin:0 0 8px;white-space:pre-wrap}
.evals-body small{font-size:10px;color:#92a1af}
@media(max-width:640px){.evals-body time{margin-left:0}}
</style>
