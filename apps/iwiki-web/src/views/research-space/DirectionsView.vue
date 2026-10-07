<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import ResearchState from '@/components/research-space/ResearchState.vue';
import KnowledgeLink from '@/components/research-space/KnowledgeLink.vue';
import { researchSpaceApi } from '@/services/research-space-api';
import type { ProfessorCardDto, ResearchDirectionDto } from '@/types/research-space';

const featured = ref<ResearchDirectionDto[]>([]);
const router = useRouter();
const other = ref<ResearchDirectionDto[]>([]);
const selected = ref<ResearchDirectionDto | null>(null);
const professors = ref<ProfessorCardDto[]>([]);
const loading = ref(true);
const professorsLoading = ref(false);
const error = ref('');
const professorsError = ref('');
const requestVersion = ref(0);

function directionSummary(direction: ResearchDirectionDto) {
  return direction.summary || direction.definition || direction.plainDescription || '方向资料正在整理';
}

const hasDirections = computed(() => featured.value.length + other.value.length > 0);

async function allDirections(isFeatured: boolean) {
  const first = await researchSpaceApi.getDirections({ featured: isFeatured, enabled: true, page: 1, pageSize: 100 });
  const items = [...first.items];
  for (let page = 2; page <= first.totalPages; page += 1) {
    const result = await researchSpaceApi.getDirections({ featured: isFeatured, enabled: true, page, pageSize: 100 });
    items.push(...result.items);
  }
  return items;
}

async function loadDirections() {
  loading.value = true;
  error.value = '';
  try {
    const [featuredItems, otherItems] = await Promise.all([allDirections(true), allDirections(false)]);
    featured.value = featuredItems;
    other.value = otherItems;
    if (selected.value && ![...featuredItems, ...otherItems].some((item) => item.id === selected.value?.id)) {
      selected.value = null;
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '研究方向暂时无法加载。';
  } finally {
    loading.value = false;
  }
}

function selectDirection(direction: ResearchDirectionDto) {
  const href = direction.knowledgeRef?.target?.href;
  if (direction.knowledgeRef?.clickable && href) {
    void router.push(href);
    return;
  }
  selected.value = selected.value?.id === direction.id ? null : direction;
}

async function loadProfessors(direction: ResearchDirectionDto) {
  const version = ++requestVersion.value;
  professors.value = [];
  professorsError.value = '';
  professorsLoading.value = true;
  try {
    const first = await researchSpaceApi.getDirectionProfessors(direction.id, { page: 1, pageSize: 100 });
    const items = [...first.items];
    for (let page = 2; page <= first.totalPages; page += 1) {
      const result = await researchSpaceApi.getDirectionProfessors(direction.id, { page, pageSize: 100 });
      items.push(...result.items);
    }
    if (version === requestVersion.value) professors.value = items;
  } catch (cause) {
    if (version === requestVersion.value) {
      professorsError.value = cause instanceof Error ? cause.message : '导师列表暂时无法加载。';
    }
  } finally {
    if (version === requestVersion.value) professorsLoading.value = false;
  }
}

watch(selected, (direction) => {
  if (direction) void loadProfessors(direction);
  else {
    requestVersion.value += 1;
    professorsLoading.value = false;
    professors.value = [];
  }
});

function retryProfessors() {
  if (selected.value) void loadProfessors(selected.value);
}

function retry() {
  void loadDirections();
}

onMounted(loadDirections);
</script>

<template>
  <main class="research-page">
    <header class="research-page__header">
      <h1>研究方向</h1>
      <p>从感兴趣的问题出发，了解本科阶段可以做什么，再看看哪些导师在做相关研究。</p>
    </header>

    <ResearchState v-if="loading" kind="loading" title="正在加载研究方向" />
    <ResearchState v-else-if="error" kind="error" title="研究方向暂时无法加载" :description="error" @retry="retry" />
    <ResearchState v-else-if="!hasDirections" kind="empty" title="暂无公开研究方向" description="方向资料准备完成后会在这里展示。" />

    <template v-else>
      <section v-if="featured.length" class="direction-section" aria-labelledby="featured-title">
        <div class="section-heading">
          <div>
            <h2 id="featured-title">热门方向</h2>
            <p>先从这些常见方向开始了解</p>
          </div>
          <span class="section-count">{{ featured.length }} 个方向</span>
        </div>
        <div class="direction-grid">
          <article v-for="direction in featured" :key="direction.id" class="direction-card" :class="{ 'is-selected': selected?.id === direction.id }">
            <button class="direction-card__toggle" :aria-expanded="selected?.id === direction.id" @click="selectDirection(direction)">
              <span class="direction-card__title-row">
                <span class="direction-card__title">{{ direction.name }}</span>
                <span class="direction-card__arrow" aria-hidden="true">{{ direction.knowledgeRef?.clickable ? '→' : (selected?.id === direction.id ? '−' : '+') }}</span>
              </span>
              <span class="direction-card__description">{{ directionSummary(direction) }}</span>
              <span class="direction-card__meta">{{ direction.professorCount }} 位导师</span>
            </button>
            <div v-if="selected?.id === direction.id" class="direction-detail">
              <p v-if="direction.undergraduateWork"><strong>本科生通常做什么</strong>{{ direction.undergraduateWork }}</p>
              <p v-if="direction.prerequisites"><strong>建议前置知识</strong>{{ direction.prerequisites }}</p>
              <div v-if="direction.knowledgeRef" class="direction-knowledge">
                <span>方向资料</span>
                <KnowledgeLink :target="direction.knowledgeRef" />
              </div>
              <div class="professor-list">
                <h3>相关导师 <span>{{ direction.professorCount }}</span></h3>
                <ResearchState v-if="professorsLoading" kind="loading" title="正在加载导师" />
                <ResearchState v-else-if="professorsError" kind="error" title="导师列表暂时无法加载" :description="professorsError" @retry="retryProfessors" />
                <ResearchState v-else-if="!professors.length" kind="empty" title="暂无关联导师" description="该方向暂时没有公开的导师资料。" />
                <ul v-else>
                  <li v-for="professor in professors" :key="professor.id" class="professor-row">
                    <img v-if="professor.avatarUrl" class="professor-avatar" :src="professor.avatarUrl" alt="" loading="lazy" />
                    <span v-else class="professor-avatar professor-avatar--empty" aria-hidden="true">{{ professor.name.slice(0, 1) }}</span>
                    <div class="professor-info">
                      <RouterLink v-if="professor.document.clickable && professor.document.href" class="professor-name" :to="professor.document.href">{{ professor.name }}</RouterLink>
                      <span v-else class="professor-name professor-name--unbound">{{ professor.name }}</span>
                      <span class="professor-title">{{ professor.title || '导师' }}</span>
                    </div>
                    <span v-if="professor.hasActiveOpportunity" class="opportunity-badge">有招募</span>
                    <span v-else class="professor-no-opportunity">暂无招募</span>
                  </li>
                </ul>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section v-if="other.length" class="direction-section" aria-labelledby="other-title">
        <div class="section-heading">
          <div>
            <h2 id="other-title">更多方向</h2>
            <p>持续补充的新方向也会自动出现在这里</p>
          </div>
          <span class="section-count">{{ other.length }} 个方向</span>
        </div>
        <div class="direction-grid">
          <article v-for="direction in other" :key="direction.id" class="direction-card" :class="{ 'is-selected': selected?.id === direction.id }">
            <button class="direction-card__toggle" :aria-expanded="selected?.id === direction.id" @click="selectDirection(direction)">
              <span class="direction-card__title-row">
                <span class="direction-card__title">{{ direction.name }}</span>
                <span class="direction-card__arrow" aria-hidden="true">{{ direction.knowledgeRef?.clickable ? '→' : (selected?.id === direction.id ? '−' : '+') }}</span>
              </span>
              <span class="direction-card__description">{{ directionSummary(direction) }}</span>
              <span class="direction-card__meta">{{ direction.professorCount }} 位导师</span>
            </button>
            <div v-if="selected?.id === direction.id" class="direction-detail">
              <p v-if="direction.undergraduateWork"><strong>本科生通常做什么</strong>{{ direction.undergraduateWork }}</p>
              <p v-if="direction.prerequisites"><strong>建议前置知识</strong>{{ direction.prerequisites }}</p>
              <div v-if="direction.knowledgeRef" class="direction-knowledge">
                <span>方向资料</span>
                <KnowledgeLink :target="direction.knowledgeRef" />
              </div>
              <div class="professor-list">
                <h3>相关导师 <span>{{ direction.professorCount }}</span></h3>
                <ResearchState v-if="professorsLoading" kind="loading" title="正在加载导师" />
                <ResearchState v-else-if="professorsError" kind="error" title="导师列表暂时无法加载" :description="professorsError" @retry="retryProfessors" />
                <ResearchState v-else-if="!professors.length" kind="empty" title="暂无关联导师" description="该方向暂时没有公开的导师资料。" />
                <ul v-else>
                  <li v-for="professor in professors" :key="professor.id" class="professor-row">
                    <img v-if="professor.avatarUrl" class="professor-avatar" :src="professor.avatarUrl" alt="" loading="lazy" />
                    <span v-else class="professor-avatar professor-avatar--empty" aria-hidden="true">{{ professor.name.slice(0, 1) }}</span>
                    <div class="professor-info">
                      <RouterLink v-if="professor.document.clickable && professor.document.href" class="professor-name" :to="professor.document.href">{{ professor.name }}</RouterLink>
                      <span v-else class="professor-name professor-name--unbound">{{ professor.name }}</span>
                      <span class="professor-title">{{ professor.title || '导师' }}</span>
                    </div>
                    <span v-if="professor.hasActiveOpportunity" class="opportunity-badge">有招募</span>
                    <span v-else class="professor-no-opportunity">暂无招募</span>
                  </li>
                </ul>
              </div>
            </div>
          </article>
        </div>
      </section>
    </template>
  </main>
</template>

<style scoped>
.research-page { width: min(100%, 76rem); margin: 0 auto; padding-bottom: 2rem; }
.research-page__header { margin: 0 0 1.5rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p, .section-heading p { margin: .45rem 0 0; color: var(--iwiki-fg-secondary); line-height: 1.6; }
.direction-section + .direction-section { margin-top: 2rem; }
.section-heading { display: flex; align-items: end; justify-content: space-between; margin-bottom: .85rem; gap: 1rem; }
.section-heading h2 { margin: 0; color: var(--iwiki-fg); font-size: 1.1rem; }
.section-heading p { font-size: .9rem; }
.section-count { color: var(--iwiki-fg-secondary); font-size: .85rem; white-space: nowrap; }
.direction-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 1rem; align-items: start; }
.direction-card { min-width: 0; overflow: hidden; border: 1px solid var(--iwiki-border); border-radius: .8rem; background: var(--iwiki-bg-elevated, #fff); box-shadow: 0 2px 8px rgb(15 23 42 / 4%); transition: border-color .15s, box-shadow .15s; }
.direction-card:hover, .direction-card.is-selected { border-color: var(--iwiki-primary, #3976d2); box-shadow: 0 5px 18px rgb(15 23 42 / 8%); }
.direction-card__toggle { display: flex; width: 100%; flex-direction: column; gap: .7rem; padding: 1.1rem 1.15rem .8rem; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.direction-card__title-row { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: .75rem; }
.direction-card__title { color: var(--iwiki-fg); font-size: 1.05rem; font-weight: 700; line-height: 1.4; }
.direction-card__arrow { display: grid; width: 1.8rem; height: 1.8rem; flex: 0 0 auto; place-items: center; border-radius: 50%; background: var(--iwiki-primary-soft, #eef5ff); color: var(--iwiki-primary, #3976d2); font-size: 1.2rem; }
.direction-card__description { min-height: 3.2em; color: var(--iwiki-fg-secondary); font-size: .92rem; line-height: 1.6; }
.direction-card__meta { color: var(--iwiki-primary, #3976d2); font-size: .84rem; font-weight: 600; }
.keyword-list { display: flex; flex-wrap: wrap; gap: .4rem; padding: 0 1.15rem 1rem; }
.direction-detail { padding: .9rem 1.15rem 1.15rem; border-top: 1px solid var(--iwiki-border); background: var(--iwiki-bg-subtle, #f8fafc); }
.direction-detail > p { margin: 0 0 .8rem; color: var(--iwiki-fg-secondary); line-height: 1.6; white-space: pre-line; }
.direction-detail > p strong { display: block; margin-bottom: .2rem; color: var(--iwiki-fg); font-size: .88rem; }
.direction-knowledge { display: flex; align-items: center; gap: .55rem; margin: .25rem 0 .9rem; color: var(--iwiki-fg-secondary); font-size: .88rem; }
.professor-list h3 { margin: 0 0 .5rem; color: var(--iwiki-fg); font-size: .95rem; }
.professor-list h3 span { color: var(--iwiki-fg-secondary); font-weight: 400; }
.professor-list ul { display: grid; gap: .45rem; margin: 0; padding: 0; list-style: none; }
.professor-row { display: flex; min-height: 3.25rem; align-items: center; gap: .65rem; padding: .45rem .55rem; border: 1px solid var(--iwiki-border); border-radius: .55rem; background: var(--iwiki-bg-elevated, #fff); }
.professor-avatar { width: 2.25rem; height: 2.25rem; flex: 0 0 auto; border-radius: 50%; object-fit: cover; }
.professor-avatar--empty { display: grid; place-items: center; background: var(--iwiki-primary-soft, #eef5ff); color: var(--iwiki-primary, #3976d2); font-weight: 700; }
.professor-info { display: grid; min-width: 0; gap: .1rem; }
.professor-name { overflow: hidden; color: var(--iwiki-primary, #3976d2); font-weight: 650; text-decoration: none; text-overflow: ellipsis; white-space: nowrap; }
.professor-name:hover { text-decoration: underline; }
.professor-name--unbound { color: var(--iwiki-fg); }
.professor-title { color: var(--iwiki-fg-secondary); font-size: .8rem; }
.opportunity-badge { margin-left: auto; padding: .22rem .5rem; border-radius: 999px; background: #eaf7ef; color: #277445; font-size: .75rem; white-space: nowrap; }
.professor-no-opportunity { margin-left: auto; color: var(--iwiki-fg-secondary); font-size: .75rem; white-space: nowrap; }
:deep(.direction-detail .research-state) { min-height: auto; padding: .75rem .25rem; border: 0; border-radius: 0; background: transparent; }
@media (max-width: 600px) {
  .research-page { padding-bottom: 1.25rem; }
  .research-page__header { margin-bottom: 1.1rem; }
  .section-heading { align-items: start; }
  .direction-grid { grid-template-columns: minmax(0, 1fr); gap: .75rem; }
  .direction-card__toggle { min-height: 44px; padding: 1rem; }
  .keyword-list { padding-right: 1rem; padding-left: 1rem; }
  .direction-detail { padding: .85rem 1rem 1rem; }
  .professor-row { min-height: 44px; }
}
.research-page{width:min(100%,1020px);color:#25334b}.research-page__header h1{color:#25334b;font-size:24px;letter-spacing:-.4px}.research-page__header p,.section-heading p{color:#718198;font-size:13px}.section-heading h2{color:#2f4f79;font-size:15px}.section-count{color:#5f82b3;font-size:10px;font-weight:650}
.direction-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:stretch}.direction-card{position:relative;display:flex;min-height:196px;flex-direction:column;border-color:#cbd9ec;border-radius:9px;background:linear-gradient(180deg,#fff 0%,#fbfdff 100%);box-shadow:0 5px 18px rgba(50,82,126,.085);transition:transform .18s,border-color .18s,box-shadow .18s}.direction-card::before{position:absolute;top:-1px;right:18px;left:18px;height:3px;border-radius:0 0 4px 4px;background:#5f8fda;content:'';opacity:.82}.direction-card:hover,.direction-card.is-selected{transform:translateY(-2px);border-color:#769ed5;box-shadow:0 12px 28px rgba(44,91,157,.17)}.direction-card__toggle{position:relative;flex:1;gap:11px;min-height:174px;padding:18px 18px 14px}.direction-card__title{color:#2563d9;font-size:15px;font-weight:720}.direction-card:hover .direction-card__title,.direction-card.is-selected .direction-card__title{color:#174ea6}.direction-card__arrow{width:30px;height:30px;border:1px solid #aec7eb;background:#e6f0ff;color:#3567b7;font-size:16px;box-shadow:inset 0 1px #fff;transition:background .18s,color .18s,transform .18s,border-color .18s}.direction-card:hover .direction-card__arrow,.direction-card.is-selected .direction-card__arrow{transform:translateX(2px);border-color:#3567d5;background:#3567d5;color:#fff}.direction-card__description{display:-webkit-box;overflow:hidden;min-height:66px;color:#58708f;font-size:12px;line-height:1.75;-webkit-box-orient:vertical;-webkit-line-clamp:4}.direction-card__meta{margin-top:auto;color:#2f65b3;font-size:10px;font-weight:700}.keyword-list{gap:5px;padding:0 18px 16px}.direction-detail{border-top-color:#d7e3f4;background:#f3f8ff}
@media(max-width:900px){.direction-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.direction-grid{grid-template-columns:1fr}.direction-card__toggle{min-height:0}}
</style>
