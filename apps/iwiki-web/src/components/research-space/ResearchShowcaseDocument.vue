<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { researchSpaceApi } from '@/services/research-space-api';
import PaperCard from './PaperCard.vue';

const props = defineProps<{ pageId: string }>();
const emit = defineEmits<{
  availability: [available: boolean];
  status: [state: 'pending' | 'available' | 'unavailable'];
  context: [context: { kind: 'professor' | 'direction' | 'paper' | 'project' | 'activity'; activityType?: 'competition' | 'activity' } | null];
}>();
const document = ref<any>(null);

watch(() => props.pageId, async (pageId) => {
  document.value = null;
  emit('context', null);
  emit('status', 'pending');
  emit('availability', false);
  if (!pageId) {
    emit('status', 'unavailable');
    return;
  }
  try {
    document.value = await researchSpaceApi.getShowcasePage(pageId);
    emit('context', {
      kind: document.value.kind,
      ...(document.value.kind === 'activity' ? { activityType: document.value.activityType } : {}),
    });
    emit('availability', true);
    emit('status', 'available');
  } catch {
    document.value = null;
    emit('context', null);
    emit('availability', false);
    emit('status', 'unavailable');
  }
}, { immediate: true });

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

const activityTypeLabel = computed(() => document.value?.activityType === 'competition' ? '竞赛' : '活动');
const activityImagesFor = (slot: string) => list(document.value?.images).filter((image) => image?.src && image.slot === slot);
const trailingActivityImages = computed(() => list(document.value?.images).filter((image) => image?.src && !['hero', 'data', 'tasks', 'schedule', 'registration'].includes(image.slot)));
const projectTimelineItems = computed(() => list(document.value?.timeline));

const previewPapers = computed(() => list(document.value?.selectedPapers).slice(0, 3));
const remainingSelected = computed(() => list(document.value?.selectedPapers).slice(3));
const otherPapers = computed(() => list(document.value?.otherPapers));
const recruitmentSections = computed(() => list(document.value?.recruitmentSections));
const openProjects = computed(() => list(document.value?.openProjects));
const courses = computed(() => list(document.value?.courses));
const hasCourses = computed(() => courses.value.length > 0);
const worksSectionNumber = computed(() => hasCourses.value ? (openProjects.value.length ? '06' : '05') : (openProjects.value.length ? '05' : '04'));
const directionCards = computed(() => list(document.value?.directions));
const questionCards = computed(() => list(document.value?.questions));
const paperCards = computed(() => list(document.value?.papers));
const prerequisites = computed(() => list(document.value?.prerequisites));
const learningSteps = computed(() => list(document.value?.learning));
const professorCards = computed(() => list(document.value?.professors));
const relatedDirections = computed(() => list(document.value?.directions));
const relatedProfessors = computed(() => list(document.value?.professors));

async function copy(value: string) {
  if (value && navigator.clipboard) await navigator.clipboard.writeText(value);
}
</script>

<template>
  <div v-if="document" class="showcase-doc">
    <template v-if="document.kind === 'professor'">
      <section class="teacher-identity">
        <img v-if="document.avatarUrl" :src="document.avatarUrl" :alt="document.name" />
        <div class="teacher-identity__main">
          <div class="teacher-identity__label">导师文档　 SCHOOL OF SOFTWARE ENGINEERING</div>
          <div class="identity-line"><h2>{{ document.name }}</h2><strong>{{ document.title }}</strong></div>
          <p>{{ document.organization }}</p>
          <div class="teacher-identity__links">
            <span>{{ document.email || '联系方式暂未公开' }}</span>
            <button v-if="document.email" type="button" @click="copy(document.email)">复制邮箱</button>
            <a v-if="document.homepageUrl" :href="document.homepageUrl" target="_blank" rel="noopener noreferrer">导师官网 ↗</a>
          </div>
          <small>编　{{ document.sourceStatus }}</small>
        </div>
      </section>

      <section v-if="hasCourses" class="doc-section"><div class="section-title"><span>01</span><h2>任教课程</h2></div>
        <div class="course-links">
          <RouterLink v-for="course in courses.filter((item) => item.href)" :key="course.name" :to="course.href" class="course-link">{{ course.name }}</RouterLink>
          <span v-for="course in courses.filter((item) => !item.href)" :key="course.name" class="course-link course-link--pending" :title="`课程 Universal Document ID 待关联`">{{ course.name }}</span>
        </div>
      </section>

      <section class="doc-section"><div class="section-title"><span>{{ hasCourses ? '02' : '01' }}</span><h2>研究方向</h2></div>
        <div class="direction-entities">
          <RouterLink v-for="(direction,index) in directionCards" :key="direction.id" :to="direction.href || ''" :class="{ disabled: !direction.href }">
            <span class="direction-entities__index">{{ String(index + 1).padStart(2, '0') }}</span><strong>{{ direction.name }}</strong>
            <p>{{ direction.plain_description }}</p><small>{{ direction.href ? '⌘ 点击查看　→' : '查看方向资料' }}</small>
          </RouterLink>
        </div>
      </section>

      <section class="doc-section"><div class="section-title"><span>{{ hasCourses ? '03' : '02' }}</span><h2>个人简历</h2></div>
        <p class="profile-intro">{{ document.profileIntroduction || document.profileSummary }}</p>
        <div class="resume-summary"><h3>更多履历</h3><p>科研项目、学术兼职、教学、动态等信息先显示摘要，点击卡片查看官网全文。</p></div>
        <div class="resume-grid">
          <details v-for="section in document.resumeSections" :key="section.title"><summary><span class="resume-icon">▤</span><span class="resume-copy"><strong>{{ section.title }}</strong><em>{{ section.body.split('\n')[0] }}</em></span><span class="chevron">›</span></summary><p>{{ section.body }}</p></details>
        </div>
      </section>

      <section class="doc-section"><div class="section-title"><span>{{ hasCourses ? '04' : '03' }}</span><h2>招生与学生培养</h2></div>
        <div v-if="recruitmentSections.length" class="recruitment-grid"><article v-for="(section,index) in recruitmentSections" :key="section.title"><div class="profile-info-heading"><span>{{ String(index + 1).padStart(2, '0') }}</span><h3>{{ section.title }}</h3></div><p>{{ section.body }}</p></article></div>
        <p v-else class="empty-copy">公开资料中暂无可确认的招生或培养信息。</p>
      </section>

      <section v-if="openProjects.length" class="doc-section"><div class="section-title"><span>{{ hasCourses ? '05' : '04' }}</span><h2>开放项目</h2></div>
        <div class="relation-links"><RouterLink v-for="project in openProjects" :key="project.id" class="relation-entity relation-entity--direction" :to="project.href">{{ project.title }}</RouterLink></div>
      </section>

      <section class="doc-section"><div class="section-title"><span>{{ worksSectionNumber }}</span><h2>相关著作</h2></div>
        <p class="section-note">{{ document.selectionBasis }}</p>
        <div class="paper-list"><PaperCard v-for="paper in previewPapers" :key="paper.key" :paper="paper" /></div>
        <details v-if="remainingSelected.length" class="paper-fold"><summary>展开其余 {{ remainingSelected.length }} 篇精选导读</summary><div class="paper-list"><PaperCard v-for="paper in remainingSelected" :key="paper.key" :paper="paper" /></div></details>
        <details v-if="otherPapers.length" class="paper-fold"><summary>其他论著 · {{ otherPapers.length }} 项</summary><div class="title-paper-list"><article v-for="paper in otherPapers" :key="paper.key"><strong>{{ paper.chineseTitle }}</strong><span>{{ paper.originalTitle }}</span><small>{{ [paper.year,paper.venue].filter(Boolean).join(' · ') }}</small><a v-if="paper.sourceUrl" :href="paper.sourceUrl" target="_blank" rel="noopener noreferrer">官网著录 ↗</a></article></div></details>
      </section>
    </template>

    <template v-else-if="document.kind === 'direction'">
      <section class="direction-hero"><span>DIRECTION</span><h2>{{ document.name }}</h2><p>{{ document.subtitle }}</p></section>
      <section class="doc-section"><div class="section-title"><span>01</span><h2>认识这个方向</h2></div><p class="direction-definition">{{ document.definition }}</p><p class="direction-intro">{{ document.intro }}</p>
        <article v-if="document.example" class="example-card"><span>？　举个例子</span><h3>{{ document.example.title }}</h3><p>{{ document.example.text }}</p><div class="example-flow"><template v-for="(step,index) in document.example.steps" :key="step"><i v-if="index">→</i><b>{{ step }}</b></template></div><small>{{ document.example.caption }}</small></article></section>
      <section class="doc-section"><div class="section-title"><span>02</span><h2>这个方向有哪些研究问题</h2><small>{{ questionCards.length }} 个切入点</small></div><p class="section-note">研究问题不只是一个问句。每个切入点都从问题边界、关键难点、研究路径和验证证据四层展开，并连接一项具体工作帮助理解。</p><div class="question-list"><details v-for="(question,index) in questionCards" :key="question.title" :open="index === 0"><summary><span class="question-mark">{{ String(index + 1).padStart(2, '0') }}</span><span><strong>{{ question.title }}</strong><small>{{ question.term }} · 展开查看问题边界、方法与证据</small></span><i>›</i></summary><dl><div><dt>问题边界</dt><dd>{{ question.boundary }}</dd></div><div><dt>关键难点</dt><dd>{{ question.challenge }}</dd></div><div><dt>一种研究路径</dt><dd>{{ question.approach }}</dd></div><div><dt>怎样判断是否解决</dt><dd>{{ question.evidence }}</dd></div></dl><RouterLink v-if="question.paper?.href" class="question-paper" :to="question.paper.href">用《{{ question.paper.chineseTitle }}》作为具体案例 →</RouterLink></details></div></section>
      <section class="doc-section"><div class="section-title"><span>03</span><h2>看看代表工作</h2></div><div class="paper-list"><PaperCard v-for="paper in paperCards" :key="paper.key" :paper="paper" /></div></section>
      <section class="doc-section"><div class="section-title"><span>04</span><h2>从哪里开始学</h2></div><p class="section-note">先建立基本印象，再按想解决的问题补充知识。</p><div class="learning-grid"><article v-for="item in prerequisites" :key="item.name"><div><strong>{{ item.name }}</strong><span>{{ item.level }}</span></div><p>{{ item.why }}</p></article></div><div class="learning-steps"><article v-for="(item,index) in learningSteps" :key="item.name"><b>{{ index + 1 }}</b><div><h3>{{ item.name }}</h3><small>{{ item.type }}</small><p>{{ item.description }}</p></div></article></div></section>
      <section class="doc-section"><div class="section-title"><span>05</span><h2>学院里面谁在做</h2></div><div class="teacher-mini-grid"><RouterLink v-for="professor in professorCards" :key="professor.id" :to="professor.href || ''" :class="{ disabled: !professor.href }"><div class="teacher-card-top"><img v-if="professor.avatarUrl" :src="professor.avatarUrl" :alt="professor.name" /><div><strong>{{ professor.name }}</strong><span>{{ professor.title }} · 软件工程学院</span></div><b>→</b></div><p>{{ professor.summary }}</p><small>{{ professor.relation === 'explicit' ? '官网研究方向' : '相关成果 · 不等同于招生方向' }}</small></RouterLink></div></section>
    </template>

    <template v-else-if="document.kind === 'paper'">
      <section class="paper-hero"><span>PAPER · {{ document.venue }} · {{ document.year }}</span><h2>{{ document.chineseTitle }}</h2><p>{{ document.originalTitle }}</p></section>
      <section class="doc-section"><div class="section-title"><span>01</span><h2>摘要导读</h2></div><div v-if="document.digest" class="paper-document-guide"><span>摘要导读 · 未作全文评审</span><article><h3>解决什么问题</h3><p>{{ document.digest.problem }}</p></article><article><h3>作者怎么做</h3><p>{{ document.digest.approach }}</p></article><article><h3>结论与适用边界</h3><p>{{ document.digest.conclusion }}</p></article><small>整理依据：{{ document.basis }}</small></div><p v-if="document.selectionReason" class="paper-reason"><strong>选读理由：</strong>{{ document.selectionReason }}</p><details v-if="document.citation" class="paper-document-citation"><summary>官网完整著录 · 作者、年份、会议与标注</summary><p>{{ document.citation }}</p></details></section>
      <section class="doc-section"><div class="section-title"><span>02</span><h2>原始资料与附件</h2></div><div class="source-actions"><a v-if="document.sourceUrl" :href="document.sourceUrl" target="_blank" rel="noopener noreferrer">摘要原始来源 ↗</a><a v-if="document.codeUrl" :href="document.codeUrl" target="_blank" rel="noopener noreferrer">作者代码 ↗</a></div><p>{{ document.basis }}</p></section>
      <section class="doc-section"><div class="section-title"><span>03</span><h2>关联方向与老师</h2></div><div class="relation-links"><RouterLink v-for="direction in relatedDirections" :key="direction.id" class="relation-entity relation-entity--direction" :to="direction.href"><span aria-hidden="true">◇</span>{{ direction.name }}</RouterLink><RouterLink v-for="professor in relatedProfessors" :key="professor.id" class="relation-entity relation-entity--professor" :to="professor.href"><span aria-hidden="true">○</span>{{ professor.name }} · {{ professor.title }}</RouterLink></div></section>
    </template>

    <template v-else-if="document.kind === 'project'">
      <section class="direction-hero"><span>PROJECT · 导师项目 · {{ document.status === 'active' ? '进行中' : '已完成' }}</span><p>{{ document.summary }}</p></section>
      <section class="doc-section"><div class="section-title"><span>01</span><h2>项目概览</h2></div>
        <div class="project-meta">
          <div><strong>负责导师</strong><p>{{ document.professors?.map((p: any) => p.name).join('、') || document.professor?.name || '待补充' }}</p></div>
          <div><strong>项目周期</strong><p>{{ document.startsOn }} — {{ document.endsOn }}</p></div>
          <div><strong>项目状态</strong><p>{{ document.status === 'active' ? '进行中' : '历史 / 已结束' }}</p></div>
        </div>
        <div v-if="list(document.tags).length" class="relation-links"><span v-for="tag in document.tags" :key="tag" class="relation-entity relation-entity--direction"><span aria-hidden="true">◇</span>{{ tag }}</span></div>
      </section>
      <section class="doc-section"><div class="section-title"><span>02</span><h2>项目内容</h2></div>
        <div class="recruitment-grid"><article v-for="content in list(document.contents)" :key="content.title"><div class="profile-info-heading"><span>◆</span><h3>{{ content.title }}</h3></div><p>{{ content.description }}</p></article></div>
      </section>
      <section v-if="list(document.foundations).length" class="doc-section"><div class="section-title"><span>03</span><h2>已有基础</h2></div>
        <ul class="foundation-list"><li v-for="item in document.foundations" :key="item">{{ item }}</li></ul>
      </section>
      <section v-if="list(document.roles).length" class="doc-section"><div class="section-title"><span>04</span><h2>岗位设置</h2></div>
        <div class="relation-links"><span v-for="role in document.roles" :key="role.name" class="relation-entity"><span aria-hidden="true">✓</span>{{ role.name }} ×{{ role.count }}</span></div>
      </section>
      <section v-if="projectTimelineItems.length" class="doc-section"><div class="section-title"><span>05</span><h2>项目节奏</h2></div>
        <div class="learning-steps project-steps"><article v-for="(item, index) in projectTimelineItems" :key="item.date"><b>{{ index + 1 }}</b><div><h3>{{ item.date }}</h3><small>{{ item.title }}</small></div></article></div>
      </section>
      <section class="doc-section"><div class="section-title"><span>06</span><h2>联系方式</h2></div>
        <p class="profile-intro">{{ document.professor?.name }}<br />{{ document.professor?.email }}</p>
      </section>
    </template>

    <template v-else-if="document.kind === 'activity'">
      <section class="direction-hero activity-hero"><span>{{ activityTypeLabel.toUpperCase() }} · {{ document.sourceName }}<template v-if="document.statusLabel"> · {{ document.statusLabel }}</template></span><h2 v-if="document.englishTitle && document.englishTitle !== document.title">{{ document.englishTitle }}</h2><p v-if="document.subtitle">{{ document.subtitle }}</p><p v-if="document.summary">{{ document.summary }}</p></section>
      <figure v-for="image in activityImagesFor('hero')" :key="image.src" class="activity-figure activity-figure--hero"><img :src="image.src" :alt="image.caption" loading="eager" /><figcaption>{{ image.caption }}</figcaption></figure>
      <section class="doc-section"><div class="section-title"><span>01</span><h2>基本信息</h2></div>
        <div class="project-meta">
          <div><strong>来源</strong><p>{{ document.sourceName }}</p></div>
          <div v-if="document.organizer"><strong>主办</strong><p>{{ document.organizer }}</p></div>
          <div v-if="document.period"><strong>举办时间</strong><p>{{ document.period }}</p></div>
          <div v-if="document.deadline"><strong>关键截止</strong><p>{{ document.deadline }}</p></div>
        </div>
        <div v-if="list(document.facts).length" class="relation-links"><span v-for="fact in document.facts" :key="fact" class="relation-entity"><span aria-hidden="true">◆</span>{{ fact }}</span></div>
        <p v-if="list(document.audience).length" class="section-note">面向对象：{{ document.audience.join('；') }}</p>
      </section>
      <section v-if="list(document.data).length" class="doc-section"><div class="section-title"><span>02</span><h2>数据与资源</h2></div>
        <ul class="foundation-list"><li v-for="item in document.data" :key="item">{{ item }}</li></ul>
        <figure v-for="image in activityImagesFor('data')" :key="image.src" class="activity-figure"><img :src="image.src" :alt="image.caption" loading="lazy" /><figcaption>{{ image.caption }}</figcaption></figure>
        <div v-if="document.dataUrl" class="source-actions"><a :href="document.dataUrl" target="_blank" rel="noopener noreferrer">数据页面 ↗</a></div>
      </section>
      <section v-if="list(document.tracks).length" class="doc-section"><div class="section-title"><span>{{ document.data ? '03' : '02' }}</span><h2>{{ document.data ? '任务设置' : '赛道设置' }}</h2></div>
        <div class="recruitment-grid activity-tracks"><article v-for="track in document.tracks" :key="track.title"><div class="profile-info-heading"><span>◆</span><h3>{{ track.title }}</h3></div><p>{{ track.description }}</p><div v-if="list(track.requirements).length" class="relation-links"><span v-for="req in track.requirements" :key="req" class="relation-entity relation-entity--professor">{{ req }}</span></div></article></div>
        <figure v-for="image in activityImagesFor('tasks')" :key="image.src" class="activity-figure"><img :src="image.src" :alt="image.caption" loading="lazy" /><figcaption>{{ image.caption }}</figcaption></figure>
      </section>
      <section v-if="list(document.teams).length" class="doc-section"><div class="section-title"><span>04</span><h2>参赛形式</h2></div>
        <div class="recruitment-grid activity-tracks"><article v-for="team in document.teams" :key="team.title"><div class="profile-info-heading"><span>◇</span><h3>{{ team.title }}</h3></div><p>{{ team.description }}</p></article></div>
      </section>
      <section v-if="list(document.schedule).length" class="doc-section"><div class="section-title"><span>{{ document.data ? '05' : '03' }}</span><h2>赛程与时间节点</h2></div>
        <div class="learning-steps project-steps"><article v-for="(item, index) in document.schedule" :key="item.date"><b>{{ index + 1 }}</b><div><h3>{{ item.date }}</h3><small>{{ item.title }}</small><p>{{ item.description }}</p></div></article></div>
        <figure v-for="image in activityImagesFor('schedule')" :key="image.src" class="activity-figure"><img :src="image.src" :alt="image.caption" loading="lazy" /><figcaption>{{ image.caption }}</figcaption></figure>
      </section>
      <section v-if="list(document.awards).length" class="doc-section"><div class="section-title"><span>{{ document.data ? '06' : '04' }}</span><h2>奖项与支持</h2></div>
        <ul class="foundation-list"><li v-for="item in document.awards" :key="item">{{ item }}</li></ul>
      </section>
      <section v-if="list(document.registration).length" class="doc-section"><div class="section-title"><span>{{ document.data ? '07' : '05' }}</span><h2>报名要求</h2></div>
        <ul class="foundation-list"><li v-for="item in document.registration" :key="item">{{ item }}</li></ul>
        <figure v-for="image in activityImagesFor('registration')" :key="image.src" class="activity-figure activity-figure--qr"><img :src="image.src" :alt="image.caption" loading="lazy" /><figcaption>{{ image.caption }}</figcaption></figure>
      </section>
      <section v-if="list(document.contacts).length || list(document.tags).length" class="doc-section"><div class="section-title"><span>{{ document.data ? '08' : '06' }}</span><h2>联系方式</h2></div>
        <ul class="foundation-list"><li v-for="item in document.contacts" :key="item">{{ item }}</li></ul>
        <div v-if="list(document.tags).length" class="relation-links"><span v-for="tag in document.tags" :key="tag" class="relation-entity relation-entity--direction"><span aria-hidden="true">◇</span>{{ tag }}</span></div>
      </section>
      <section v-if="trailingActivityImages.length" class="doc-section"><div class="section-title"><span>附</span><h2>官方图示</h2></div>
        <figure v-for="image in trailingActivityImages" :key="image.src" class="activity-figure"><img :src="image.src" :alt="image.caption" loading="lazy" /><figcaption>{{ image.caption }}</figcaption></figure>
      </section>
      <section class="doc-section"><div class="section-title"><span>尾</span><h2>原始来源</h2></div>
        <div class="source-actions"><a v-if="document.officialUrl" :href="document.officialUrl" target="_blank" rel="noopener noreferrer">官方网站 ↗</a><a v-if="document.detailUrl" :href="document.detailUrl" target="_blank" rel="noopener noreferrer">来源原文 ↗</a></div>
      </section>
    </template>

    <template v-else>
      <p class="showcase-unknown">该类型（{{ document.kind }}）的结构化展示即将上线，当前先以普通文档视图阅读。</p>
    </template>
  </div>
</template>

<style scoped>
.showcase-doc{--blue:#3567d5;--text:#25334b;--muted:#8490a3;--border:#e8edf3;--soft:#f7f9fc;width:min(100%,1020px);margin:0 auto;color:var(--text);font-size:14px}.teacher-identity{display:grid;grid-template-columns:148px minmax(0,1fr);gap:1.6rem;align-items:center;padding:1.4rem;border:1px solid var(--border);border-radius:9px;background:#fff;box-shadow:0 4px 16px #25334b0a}.teacher-identity>img{width:148px;height:176px;border-radius:8px;object-fit:cover}.teacher-identity__label,.direction-hero>span,.paper-hero>span{color:var(--blue);font-size:10px;font-weight:800;letter-spacing:.12em}.teacher-identity h2,.direction-hero h2,.paper-hero h2{margin:.25rem 0;color:var(--text);font-size:38px;line-height:1.15}.teacher-identity p,.direction-hero p,.paper-hero p{margin:.35rem 0;color:#667085}.teacher-identity__links{display:flex;flex-wrap:wrap;gap:.55rem 1rem;margin:.8rem 0}.teacher-identity__links button,.teacher-identity__links a{border:0;background:none;padding:0;color:var(--blue);font:inherit;font-size:12px;text-decoration:none;cursor:pointer}.teacher-identity small{color:var(--muted)}.doc-section{margin-top:1.5rem;padding-top:.25rem}.section-title{display:flex;align-items:center;gap:.65rem;margin-bottom:.8rem;border-bottom:1px solid var(--border);padding-bottom:.55rem}.section-title>span{color:var(--blue);font-size:10px;font-weight:800}.section-title h2{margin:0;font-size:20px}.direction-entities{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.7rem}.direction-entities>a{display:flex;min-height:138px;flex-direction:column;padding:.9rem;border:1px solid var(--border);border-radius:8px;background:#fff;color:inherit;text-decoration:none}.direction-entities>a:hover{border-color:var(--blue);box-shadow:0 5px 16px #3567d512}.direction-entities__index{color:var(--blue);font-size:10px;font-weight:800}.direction-entities strong{margin:.3rem 0;font-size:14px}.direction-entities p{display:-webkit-box;overflow:hidden;margin:0;color:#667085;font-size:12px;line-height:1.5;-webkit-box-orient:vertical;-webkit-line-clamp:3}.direction-entities small{margin-top:auto;padding-top:.45rem;color:var(--blue)}.disabled{pointer-events:none}.profile-intro{margin:0;padding:1rem;border-left:3px solid var(--blue);background:var(--soft);font-size:14px;line-height:1.8;white-space:pre-line}.subheading{margin:1rem 0 .6rem;font-size:15px}.resume-grid,.recruitment-grid,.learning-grid,.paper-document-guide{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.7rem}.resume-grid details,.recruitment-grid article,.learning-grid article,.question-list details,.example-card{border:1px solid var(--border);border-radius:8px;background:#fff}.resume-grid summary,.question-list summary{display:flex;justify-content:space-between;gap:1rem;padding:.85rem;font-weight:700;cursor:pointer}.resume-grid summary span{color:var(--blue);font-size:11px}.resume-grid details p,.recruitment-grid article,.learning-grid article{margin:0;padding:.85rem;color:#667085;line-height:1.7;white-space:pre-line}.recruitment-grid h3{margin:0 0 .4rem;color:var(--text);font-size:14px}.empty-copy,.section-note{color:var(--muted)}.paper-list{display:grid;gap:.7rem}.paper-fold{margin-top:.75rem;border:1px solid var(--border);border-radius:8px;background:var(--soft)}.paper-fold>summary{padding:.85rem;color:var(--blue);font-weight:700;cursor:pointer}.paper-fold>.paper-list,.title-paper-list{padding:0 .75rem .75rem}.title-paper-list{display:grid;gap:.45rem}.title-paper-list article{display:grid;gap:.15rem;padding:.7rem;border-radius:7px;background:#fff}.title-paper-list span,.title-paper-list small{color:#667085}.title-paper-list a{color:var(--blue);font-size:11px;text-decoration:none}.direction-hero,.paper-hero{padding:1.2rem 1.35rem;border:1px solid var(--border);border-radius:9px;background:linear-gradient(135deg,#fff,#f7f9fc)}.direction-hero h2,.paper-hero h2{font-size:28px}.question-list{display:grid;gap:.6rem}.question-list dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.65rem;margin:0;padding:0 .85rem .85rem}.question-list dl div{padding:.65rem;background:var(--soft)}.question-list dt{font-weight:700}.question-list dd{margin:.2rem 0 0;color:#667085;line-height:1.6}.example-card{margin-top:.8rem;padding:1rem}.example-card h3{margin:0 0 .4rem}.example-card div{padding:.65rem;background:var(--soft);color:var(--blue);text-align:center}.learning-grid article{display:grid;gap:.25rem}.learning-grid span{color:var(--blue);font-size:11px}.teacher-mini-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.7rem}.teacher-mini-grid>a{display:flex;gap:.65rem;padding:.75rem;border:1px solid var(--border);border-radius:8px;background:#fff;color:inherit;text-decoration:none}.teacher-mini-grid img{width:48px;height:56px;border-radius:6px;object-fit:cover}.teacher-mini-grid div{display:grid}.teacher-mini-grid span,.teacher-mini-grid p{margin:0;color:var(--muted);font-size:11px}.paper-document-guide article{padding:.9rem;border:1px solid var(--border);border-radius:8px;background:#fff}.paper-document-guide article:last-child{grid-column:1/-1}.paper-document-guide h3{margin:0 0 .35rem;font-size:14px}.paper-document-guide p{margin:0;color:#667085;line-height:1.7}.citation{padding:.75rem;background:var(--soft);color:#667085}.source-actions,.relation-links{display:flex;flex-wrap:wrap;gap:.55rem}.source-actions a,.relation-links a{padding:.55rem .75rem;border:1px solid var(--border);border-radius:7px;color:var(--blue);text-decoration:none}
@media(max-width:760px){.teacher-identity{grid-template-columns:88px minmax(0,1fr);gap:1rem;padding:1rem}.teacher-identity>img{width:88px;height:112px}.teacher-identity h2{font-size:28px}.direction-entities{display:flex;overflow-x:auto;padding-bottom:.35rem;scroll-snap-type:x mandatory}.direction-entities>a{min-width:210px;scroll-snap-align:start}.resume-grid,.recruitment-grid,.learning-grid,.paper-document-guide,.question-list dl,.teacher-mini-grid{grid-template-columns:1fr}.paper-document-guide article:last-child{grid-column:auto}}

/* C16: direct port of the reference demo's teacher/direction document surface. */
.showcase-doc{max-width:1020px;color:#25334b;font-size:13px;line-height:1.8}
.teacher-identity{display:flex;gap:22px;align-items:center;padding:4px 0 24px;border:0;border-bottom:1px solid #e8edf3;border-radius:0;box-shadow:none}
.teacher-identity>img{width:92px;height:108px;border-radius:11px;object-fit:cover}
.teacher-identity__label{margin-bottom:9px;color:#91a1b8;font-size:9px;font-weight:500;letter-spacing:.1em}
.identity-line{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}.teacher-identity .identity-line h2{margin:0;color:#25334b;font-size:38px;line-height:1.1;letter-spacing:-1px}.identity-line>strong{color:#59708f;font-size:18px;font-weight:500}
.teacher-identity p{margin:5px 0;color:#76859a;font-size:12px}.teacher-identity__links{margin:7px 0 8px;gap:7px 14px}.teacher-identity__links>span,.teacher-identity__links button,.teacher-identity__links a{color:#7b91b1;font-size:11px}.teacher-identity small{color:#9caabd;font-size:9px}
.doc-section{margin:0;padding:34px 0 32px;border-bottom:1px solid #e8edf3}.section-title{align-items:baseline;gap:11px;margin:0 0 15px;padding:0;border:0}.section-title>span{color:#a7b6cd;font-size:11px;font-weight:500;letter-spacing:1px}.section-title h2{color:#2e3e56;font-size:21px;font-weight:680;line-height:1.6;letter-spacing:-.6px}.section-title>small{margin-left:auto;color:#a7b2c3;font-size:9px}.section-note{margin:0 0 20px;color:#8390a4;font-size:13px;line-height:2}
.direction-entities{grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:16px 0}.direction-entities>a{min-height:138px;padding:13px;border-color:#cbd9ec;background:linear-gradient(145deg,#f8fbff 0%,#edf4ff 100%);box-shadow:0 5px 16px rgba(50,82,126,.07);transition:transform .18s,border-color .18s,box-shadow .18s}.direction-entities>a:hover{transform:translateY(-2px);border-color:#779bd2;box-shadow:0 10px 24px rgba(50,82,126,.14)}.direction-entities__index{color:#6f8cb6;font-size:9px;letter-spacing:.12em}.direction-entities strong{margin:9px 0 6px;color:#2f4f79;font-size:13px;line-height:1.45}.direction-entities p{margin:0 0 10px;color:#647894;font-size:10px;line-height:1.55}.direction-entities small{display:flex;align-items:center;margin-top:auto;padding:0;color:#3567b7;font-size:10px;font-weight:600}
.profile-intro{padding:19px 20px;border-left:3px solid #91acd4;background:#f8faff;color:#718198;font-size:13px;line-height:2;white-space:pre-line}.resume-summary{margin:28px 0 13px}.resume-summary h3{margin:0;color:#3f587a;font-size:15px}.resume-summary p{margin:5px 0 0;color:#71839b;font-size:11px}
.resume-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.resume-grid details{border-color:#dce4ef;border-radius:8px;overflow:hidden}.resume-grid details summary{align-items:flex-start;justify-content:flex-start;gap:12px;padding:16px}.resume-icon{display:grid;width:34px;height:34px;place-items:center;border-radius:7px;background:#eaf1fb;color:#4b6f9f;flex:0 0 auto}.resume-copy{display:flex;min-width:0;flex:1;flex-direction:column}.resume-copy strong{color:#3e587b;font-size:14px}.resume-copy em{display:-webkit-box;overflow:hidden;margin-top:7px;color:#6d7f97;font-size:11px;font-style:normal;line-height:1.55;-webkit-box-orient:vertical;-webkit-line-clamp:2}.resume-grid .chevron{margin:4px 0 0 auto;color:#6c82a2;font-size:20px;transition:transform .18s}.resume-grid details[open] .chevron{transform:rotate(90deg)}.resume-grid details>p{margin:0;padding:13px 17px 17px;border-top:1px solid #edf1f6;background:#fbfcfe;color:#718198;font-size:12px;line-height:1.9;white-space:pre-line}
.recruitment-grid{gap:15px}.recruitment-grid article{padding:19px;border-color:#dce5f1;border-radius:9px}.profile-info-heading{display:flex;align-items:center;gap:10px;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid #e7edf5}.profile-info-heading span{color:#7691b8;font-size:10px}.profile-info-heading h3{margin:0;color:#3c587c;font-size:15px}.recruitment-grid article>p{margin:0;padding:0;color:#718198;font-size:12px;line-height:1.9;white-space:pre-line}
.direction-hero,.paper-hero{padding:5px 0 24px;border:0;border-bottom:1px solid #e8edf3;border-radius:0;background:#fff}.direction-hero>span,.paper-hero>span{color:#8496af;font-size:9px;font-weight:500}.direction-hero h2,.paper-hero h2{margin:7px 0;color:#25334b;font-size:38px;letter-spacing:-1px}.direction-hero p,.paper-hero p{max-width:760px;color:#718198;font-size:13px;line-height:1.9}
.direction-definition{margin:0 0 16px;color:#3d536f;font-size:16px;font-weight:550;line-height:1.95}.direction-intro{margin:0;color:#718198;font-size:13px;line-height:2}
.example-card{margin-top:22px;padding:20px 22px;border-color:#e8eef8;border-radius:8px;background:#f8faff}.example-card>span{color:#7795c4;font-size:10px}.example-card h3{margin:10px 0 8px;color:#526988;font-size:14px;font-weight:600}.example-card p{margin:0;color:#718198;font-size:12px;line-height:2}.example-flow{display:flex!important;align-items:center;justify-content:space-between;gap:9px;margin:19px 0 9px!important;padding:0!important;background:transparent!important}.example-flow b{flex:1;padding:10px 5px;border:1px solid #e4eaf5;border-radius:5px;background:#fff;color:#7088ad;font-size:11px;font-weight:400;text-align:center}.example-flow i{color:#b2c4e0;font-style:normal}.example-card>small{color:#a0afc3;font-size:9px}
.question-list{gap:10px}.question-list details{border-color:#e6ebf3;border-radius:7px;overflow:hidden}.question-list summary{align-items:center;justify-content:flex-start;gap:12px;padding:16px;color:#586e8e}.question-mark{display:flex;width:27px;height:27px;align-items:center;justify-content:center;border-radius:7px;background:#f0f4fb;color:#6c8ebf;font-size:11px;font-weight:650;flex:0 0 auto}.question-list summary>span:nth-child(2){display:flex;flex-direction:column}.question-list summary strong{color:#586e8e;font-size:14px;font-weight:550}.question-list summary small{margin-top:4px;color:#a3aec0;font-size:11px}.question-list summary>i{margin-left:auto;color:#a5b5cc;font-size:20px;font-style:normal;transition:transform .2s}.question-list details[open] summary>i{transform:rotate(90deg)}.question-list dl{gap:10px;margin:0;padding:0 17px 10px 55px}.question-list dl div{padding:12px 13px;border:1px solid #edf1f6;border-radius:6px;background:#fbfcfe}.question-list dt{color:#526987;font-size:11px}.question-list dd{color:#718198;font-size:11px;line-height:1.8}.question-paper{display:inline-flex;margin:0 17px 16px 55px;color:#3567b7;font-size:11px;text-decoration:none}
.learning-grid{grid-template-columns:1fr 1fr;gap:1px;margin-bottom:24px;border:1px solid #e9edf5;border-radius:7px;background:#e9edf5;overflow:hidden}.learning-grid article{padding:14px;background:#fff;border:0;border-radius:0}.learning-grid article>div{display:flex;align-items:center;justify-content:space-between;gap:8px}.learning-grid strong{color:#455e80;font-size:13px}.learning-grid span{padding:3px 5px;border-radius:3px;background:#f6f8fc;color:#9aa9bd;font-size:8px}.learning-grid article p{padding:0;color:#6b7d95;font-size:11px}.learning-steps{margin-left:9px;padding-left:27px;border-left:1px solid #e0e8f5}.learning-steps article{position:relative;display:flex;gap:13px;padding-bottom:23px}.learning-steps article>b{position:absolute;left:-37px;display:grid;width:19px;height:19px;place-items:center;border-radius:50%;background:#eef3fb;color:#6d8bb6;font-size:9px}.learning-steps h3{margin:0;color:#455e80;font-size:14px}.learning-steps small{color:#a9b4c5;font-size:11px}.learning-steps p{margin:5px 0 0;color:#718198;font-size:11px;line-height:1.8}
.teacher-mini-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.teacher-mini-grid>a{display:block;padding:16px;border-color:#e4eaf3;border-radius:7px}.teacher-card-top{display:flex;align-items:center;gap:11px}.teacher-card-top img{width:44px;height:44px;border-radius:50%;object-fit:cover}.teacher-card-top>div{display:flex;flex:1;flex-direction:column}.teacher-card-top strong{color:#566d8e;font-size:13px}.teacher-card-top span{color:#8d9ab0;font-size:11px}.teacher-card-top>b{color:#a7b7cf;font-weight:400}.teacher-mini-grid>a>p{display:-webkit-box;overflow:hidden;margin:12px 0 0;color:#718198;font-size:11px;line-height:1.7;-webkit-box-orient:vertical;-webkit-line-clamp:2}.teacher-mini-grid>a>small{display:block;margin-top:11px;color:#a8b4c6;font-size:11px}
.paper-fold{border-color:#e4eaf3;background:#fff}.paper-fold>summary{color:#57759f;font-size:12px}.title-paper-list article{border:1px solid #edf1f6}.paper-document-guide{display:block;padding:18px 20px;border-radius:7px;background:#f7f9fc}.paper-document-guide>span{display:block;margin-bottom:14px;color:#7795c4;font-size:10px}.paper-document-guide article{padding:0;border:0;background:transparent}.paper-document-guide article+article{margin-top:16px}.paper-document-guide h3{margin:0 0 5px;color:#516b8f;font-size:12px}.paper-document-guide p{margin:0;color:#718198;font-size:12px;line-height:1.9}.paper-document-guide>small{display:block;margin-top:15px;padding-top:12px;border-top:1px solid #e6ebf3;color:#8d9bad;font-size:10px}.paper-reason{padding:12px 15px;border-left:3px solid #91acd4;background:#fafcff;color:#718198}.paper-document-citation{margin-top:13px;border:1px solid #e6ebf3;border-radius:7px}.paper-document-citation summary{padding:12px 14px;color:#59708f;font-size:11px;cursor:pointer}.paper-document-citation p{margin:0;padding:0 14px 14px;color:#718198;font-size:11px;line-height:1.8}.source-actions a,.relation-links a{border-color:#d8e3f2;color:#3567b7}
.relation-links{gap:8px;margin-top:15px}.relation-links .relation-entity{display:inline-flex;min-height:28px;align-items:center;gap:6px;padding:5px 9px;border:1px solid #e7edf7;border-radius:4px;background:#eef4ff;color:#6686b9;font-size:11px;font-weight:600;line-height:1.4;box-shadow:none;transition:border-color .15s,background .15s,color .15s}.relation-links .relation-entity:hover{border-color:#b8cae3;background:#e5effe;color:#355f9d}.relation-entity>span{font-size:10px;line-height:1}.relation-entity--professor{background:#f7f9fc!important;color:#59708f!important}
.project-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:0 0 16px}.project-meta>div{padding:14px 16px;border:1px solid #e8edf3;border-radius:8px;background:#fff}.project-meta strong{display:block;color:#8496af;font-size:10px;font-weight:600}.project-meta p{margin:7px 0 0;color:#42566f;font-size:13px;line-height:1.7}
.foundation-list{margin:0;padding:6px 0 0 18px;color:#718198;font-size:13px;line-height:2.1}.foundation-list li+li{margin-top:4px}
.project-steps{margin-left:9px}.project-steps article{padding-bottom:18px}.project-steps article>div h3{margin:0;color:#455e80;font-size:14px}.project-steps article>div small{color:#a9b4c5;font-size:11px}.project-steps article>div p{margin:5px 0 0;color:#718198;font-size:12px;line-height:1.8}
.activity-hero{padding-bottom:20px}.activity-figure{margin:18px 0}.activity-figure img{display:block;width:auto;max-width:100%;max-height:760px;margin:0 auto;border:1px solid #e8edf3;border-radius:8px;object-fit:contain}.activity-figure figcaption{margin-top:7px;color:#8d9bad;font-size:11px;text-align:center}.activity-figure--hero{margin:18px 0 0}.activity-figure--hero img{width:100%;max-height:520px}.activity-figure--qr img{width:min(100%,320px)}
.activity-tracks article{display:flex;flex-direction:column}.activity-tracks article .relation-links{margin-top:auto;padding-top:12px}
@media(max-width:680px){.showcase-doc{font-size:12px}.teacher-identity{gap:15px}.teacher-identity>img{width:66px;height:78px}.teacher-identity .identity-line h2{font-size:29px}.identity-line>strong{font-size:15px}.doc-section{padding:28px 0 26px}.section-title h2{font-size:19px}.direction-entities{grid-template-columns:repeat(2,minmax(210px,1fr));overflow-x:auto}.resume-grid,.recruitment-grid,.learning-grid,.question-list dl,.teacher-mini-grid{grid-template-columns:1fr}.question-list dl{padding-left:45px}.question-paper{margin-left:45px}.direction-hero h2,.paper-hero h2{font-size:29px}.example-flow{gap:6px}.example-flow b{font-size:9px}.paper-document-guide{grid-template-columns:1fr}}
.course-links{display:flex;flex-wrap:wrap;gap:.55rem}.course-link{display:inline-flex;align-items:center;min-height:30px;padding:.38rem .7rem;border:1px solid #b9cbed;border-radius:6px;background:#f4f8ff;color:#2563d9;font-size:13px;font-weight:700;text-decoration:none}.course-link:hover{border-color:#6390dc;background:#eaf2ff;color:#174ea6}.course-link--pending{cursor:default}.course-link--pending::after{content:'课程文档待关联';margin-left:.45rem;color:#7791b7;font-size:10px;font-weight:500}
</style>
