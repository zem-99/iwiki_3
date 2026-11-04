<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { competitionApi } from './api';
import CompetitionIcon from './CompetitionIcon.vue';
import { researchSpaceApi } from '@/services/research-space-api';
import { dateOnly, type ActivityItem, type CatalogCompetition, type CompetitionCatalog, type CompetitionItem } from './types';
import { useModalDialog } from './use-modal-dialog';

const tab = ref<'competitions' | 'activities' | 'catalog'>('competitions');
const loading = ref(true);
const error = ref('');
const notice = ref('');
const competitions = ref<CompetitionItem[]>([]);
const activities = ref<ActivityItem[]>([]);
const catalog = ref<CompetitionCatalog>();
const canPublish = ref(false);
const query = ref('');

// ---- 竞赛发布/编辑（PRD 权限③④：指定负责人可发布，编辑/撤销仅管理员和发布者可见） ----
const dialogOpen = ref(false);
const dialog = ref<HTMLDialogElement>();
useModalDialog(dialogOpen, dialog);
const editing = ref<CompetitionItem>();
const saving = ref(false);
const form = reactive({ name: '', category: '', summary: '', typicalSchedule: '', bonusInfo: '', details: '', officialUrl: '' });

async function load() {
  loading.value = true; error.value = '';
  try {
    const [comp, caps] = await Promise.all([
      competitionApi.competitions({ status: 'active', q: query.value.trim() || undefined }),
      researchSpaceApi.getCapabilities().catch(() => null),
    ]);
    competitions.value = comp.items;
    canPublish.value = Boolean(caps?.canPublishActivity);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '竞赛列表载入失败'; }
  finally { loading.value = false; }
}

async function loadActivities() {
  if (activities.value.length) return;
  try { activities.value = (await competitionApi.activities()).items; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '活动载入失败'; }
}

async function loadCatalog() {
  if (catalog.value) return;
  try { catalog.value = await competitionApi.catalog(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '竞赛目录载入失败'; }
}

function switchTab(next: typeof tab.value) {
  tab.value = next; error.value = '';
  if (next === 'activities') void loadActivities();
  if (next === 'catalog') void loadCatalog();
}

function openCreate() {
  editing.value = undefined;
  Object.assign(form, { name: '', category: '', summary: '', typicalSchedule: '', bonusInfo: '', details: '', officialUrl: '' });
  error.value = ''; dialogOpen.value = true;
}

function openEdit(item: CompetitionItem) {
  editing.value = item;
  Object.assign(form, {
    name: item.name, category: item.category, summary: item.summary, typicalSchedule: item.typicalSchedule,
    bonusInfo: item.bonusInfo, details: item.details, officialUrl: item.officialUrl ?? '',
  });
  error.value = ''; dialogOpen.value = true;
}

async function saveCompetition() {
  if (!form.name.trim() || saving.value) return;
  saving.value = true; error.value = '';
  const payload = {
    name: form.name.trim(), category: form.category.trim(), summary: form.summary.trim(),
    typicalSchedule: form.typicalSchedule.trim(), bonusInfo: form.bonusInfo.trim(), details: form.details.trim(),
    officialUrl: form.officialUrl.trim() || null,
  };
  try {
    if (editing.value) {
      await competitionApi.updateCompetition(editing.value.id, { ...payload, expectedVersion: editing.value.version });
      notice.value = '竞赛信息已更新';
    } else {
      await competitionApi.createCompetition(payload);
      notice.value = '竞赛已发布';
    }
    dialogOpen.value = false;
    await load();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '保存失败'; }
  finally { saving.value = false; }
}

async function withdraw(item: CompetitionItem) {
  if (!window.confirm(`撤销竞赛「${item.name}」后，广场将不再展示。确定撤销吗？`)) return;
  try {
    await competitionApi.updateCompetition(item.id, { status: 'inactive', expectedVersion: item.version });
    notice.value = '竞赛已撤销';
    await load();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '撤销失败'; }
}

const catalogTab = ref<'technology' | 'nonTechnology'>('technology');
const catalogItems = computed<CatalogCompetition[]>(() => catalog.value?.[catalogTab.value] ?? []);
/** 目录顶部备注按「科技类 / 非科技类」分组返回，只展示当前分组。 */
const notices = computed<string[]>(() => {
  const value = catalog.value?.notices;
  if (!value || Array.isArray(value)) return Array.isArray(value) ? value : [];
  const key = catalogTab.value === 'technology' ? '科技类' : '非科技类';
  return (value as Record<string, string[]>)[key] ?? [];
});

const activityTypeLabel: Record<ActivityItem['activityType'], string> = { competition: '竞赛', activity: '活动', lecture: '讲座', other: '其他' };

onMounted(load);
</script>

<template>
  <section aria-labelledby="ct-games-title">
    <header class="ct-section-head">
      <div>
        <span class="ct-eyebrow">Competitions</span>
        <h1 id="ct-games-title" class="ct-heading">竞赛活动</h1>
        <p class="ct-lead">浏览竞赛信息、活动通知与竞赛目录。指定负责人可发布竞赛与活动信息。</p>
      </div>
      <button v-if="canPublish && tab === 'competitions'" class="ct-button is-primary" @click="openCreate"><CompetitionIcon name="plus" :size="16" />发布竞赛</button>
    </header>
    <div class="ct-tabs" role="tablist" aria-label="竞赛活动分组">
      <button role="tab" :aria-selected="tab === 'competitions'" :class="{ 'is-active': tab === 'competitions' }" @click="switchTab('competitions')">竞赛列表</button>
      <button role="tab" :aria-selected="tab === 'activities'" :class="{ 'is-active': tab === 'activities' }" @click="switchTab('activities')">活动信息</button>
      <button role="tab" :aria-selected="tab === 'catalog'" :class="{ 'is-active': tab === 'catalog' }" @click="switchTab('catalog')">竞赛目录</button>
    </div>
    <p v-if="notice" class="ct-toast" role="status">{{ notice }}</p>
    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>

    <!-- 竞赛卡片 -->
    <template v-if="tab === 'competitions'">
      <div class="ct-square-bar">
        <label class="ct-search">
          <CompetitionIcon name="search" :size="16" />
          <input v-model="query" class="ct-input" type="search" placeholder="搜索竞赛名称、类别或简介" @keyup.enter="load" />
        </label>
        <button class="ct-button" @click="load">搜索</button>
      </div>
      <p v-if="loading" class="ct-count">正在载入竞赛…</p>
      <div v-else-if="competitions.length" class="ct-grid">
        <article v-for="item in competitions" :key="item.id" class="ct-comp">
          <div class="ct-comp__top">
            <span class="ct-tag">{{ item.category || '竞赛' }}</span>
            <span v-if="item.isFeatured" class="ct-tag is-green">推荐</span>
          </div>
          <h3>{{ item.name }}</h3>
          <p v-if="item.typicalSchedule" class="ct-comp__sub">{{ item.typicalSchedule }}</p>
          <p>{{ item.summary || item.details || '暂无简介' }}</p>
          <div class="ct-comp__meta">
            <span v-if="item.bonusInfo"><CompetitionIcon name="star" :size="13" />{{ item.bonusInfo }}</span>
          </div>
          <div class="ct-comp__actions">
            <a v-if="item.officialUrl" class="ct-button is-small is-soft" :href="item.officialUrl" target="_blank" rel="noopener noreferrer">查看竞赛文档<CompetitionIcon name="arrow" :size="13" /></a>
            <template v-if="item.canEdit">
              <button class="ct-button is-small" @click="openEdit(item)"><CompetitionIcon name="edit" :size="13" />编辑</button>
              <button class="ct-button is-small is-danger" @click="withdraw(item)">撤销</button>
            </template>
          </div>
        </article>
      </div>
      <div v-else class="ct-empty"><h2>暂无竞赛信息</h2><p>竞赛发布后会在广场展示，可先查看竞赛目录了解赛事。</p></div>
    </template>

    <!-- 活动信息 -->
    <template v-else-if="tab === 'activities'">
      <div v-if="activities.length" class="ct-posts">
        <article v-for="item in activities" :key="item.id" class="ct-post">
          <div class="ct-post__top"><span class="ct-tag">{{ activityTypeLabel[item.activityType] }}</span><span v-if="item.status === 'ended'" class="ct-tag is-grey">已结束</span></div>
          <h3>{{ item.title }}</h3>
          <p v-if="item.summary" class="ct-post__summary">{{ item.summary }}</p>
          <div class="ct-post__meta">
            <span v-if="item.sourceName">主办：{{ item.sourceName }}</span>
            <span v-if="item.startsAt">开始：{{ dateOnly(item.startsAt) }}</span>
            <span v-if="item.deadline">截止：{{ item.deadline }}</span>
          </div>
          <div v-if="item.tags?.length" class="ct-comp__tags"><span v-for="tag in item.tags" :key="tag" class="ct-tag">{{ tag }}</span></div>
          <div class="ct-post__actions">
            <RouterLink class="ct-button is-small is-soft" :to="item.documentUrl">查看活动文档<CompetitionIcon name="arrow" :size="13" /></RouterLink>
          </div>
        </article>
      </div>
      <div v-else class="ct-empty"><h2>暂无活动信息</h2><p>负责人发布的活动通知会展示在这里。</p></div>
    </template>

    <!-- 竞赛目录 -->
    <template v-else>
      <div class="ct-tabs" role="tablist" aria-label="目录分类">
        <button role="tab" :aria-selected="catalogTab === 'technology'" :class="{ 'is-active': catalogTab === 'technology' }" @click="catalogTab = 'technology'">科技类</button>
        <button role="tab" :aria-selected="catalogTab === 'nonTechnology'" :class="{ 'is-active': catalogTab === 'nonTechnology' }" @click="catalogTab = 'nonTechnology'">非科技类</button>
      </div>
      <ul v-if="notices.length" class="ct-card" style="margin-bottom:14px;display:grid;gap:6px;font-size:12.5px;color:#526079">
        <li v-for="(text, index) in notices" :key="index">{{ text }}</li>
      </ul>
      <div v-if="catalogItems.length" class="ct-grid">
        <article v-for="(item, index) in catalogItems" :key="`${item.competitionName}-${index}`" class="ct-comp">
          <div class="ct-comp__top"><span class="ct-tag">{{ item.classLevel || '竞赛' }}</span></div>
          <h3>{{ item.competitionName }}</h3>
          <p>{{ item.note || item.bonusLevel || '—' }}</p>
          <div class="ct-comp__meta">
            <span v-if="item.organizer">主办：{{ item.organizer }}</span>
            <span v-if="item.previousEventDate">上届：{{ item.previousEventDate }}</span>
          </div>
          <div v-if="item.awards?.length" class="ct-comp__tags">
            <span v-for="award in item.awards.slice(0, 4)" :key="award.award" class="ct-tag is-grey">{{ award.bonusLevel }} · {{ award.award }}</span>
          </div>
        </article>
      </div>
      <div v-else class="ct-empty"><h2>目录暂无数据</h2><p>竞赛目录由管理员维护。</p></div>
    </template>

    <!-- 竞赛发布/编辑弹窗 -->
    <dialog ref="dialog" aria-labelledby="ct-comp-dialog" @close="dialogOpen = false">
      <form @submit.prevent="saveCompetition">
        <div class="ct-dialog-head"><h2 id="ct-comp-dialog">{{ editing ? '编辑竞赛' : '发布竞赛' }}</h2><button type="button" class="ct-button is-ghost" aria-label="关闭" @click="dialogOpen = false">✕</button></div>
        <div class="ct-dialog-body">
          <label class="ct-field"><span>竞赛名称<em>{{ form.name.length }}/200</em></span><input v-model="form.name" class="ct-input" maxlength="200" required placeholder="如：全国大学生数学建模竞赛" /></label>
          <label class="ct-field"><span>类别</span><input v-model="form.category" class="ct-input" maxlength="100" placeholder="如：学科竞赛 / 创新创业" /></label>
          <label class="ct-field"><span>举办周期</span><input v-model="form.typicalSchedule" class="ct-input" maxlength="200" placeholder="如：每年 9 月" /></label>
          <label class="ct-field"><span>简介</span><textarea v-model="form.summary" class="ct-input" maxlength="500" placeholder="一句话介绍竞赛" /></label>
          <label class="ct-field"><span>加分 / 奖励说明</span><input v-model="form.bonusInfo" class="ct-input" maxlength="200" placeholder="如：国家级一等奖可认定创新学分" /></label>
          <label class="ct-field"><span>详细信息</span><textarea v-model="form.details" class="ct-input" maxlength="2000" placeholder="赛制、报名方式、时间安排等" /></label>
          <label class="ct-field"><span>官方链接</span><input v-model="form.officialUrl" class="ct-input" maxlength="500" type="url" placeholder="https://" /></label>
        </div>
        <div class="ct-dialog-foot"><button type="button" class="ct-button" @click="dialogOpen = false">取消</button><button type="submit" class="ct-button is-primary" :disabled="saving || !form.name.trim()">{{ saving ? '保存中…' : editing ? '保存修改' : '发布竞赛' }}</button></div>
      </form>
    </dialog>
  </section>
</template>
