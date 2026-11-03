<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { SlMarkdownView } from '@sse/ui';
import { HeritageApiError, heritageApi, formatDate, formatBytes, tagColor } from './api';
import { useHeritageSession } from './store';
import type { ArchiveDocDetail } from './types';
import './library-shared.css';
import { sourceTimeLabel } from './source-time';
import { academicYearOptions } from './academic-year';

const session = useHeritageSession();
const route = useRoute();
const fromLibrary = computed(() => route.query.from === 'library');
const libraryPath = computed(() => ({name:'bluehub-library',query:{
  org:typeof route.query.org === 'string' ? route.query.org : undefined,
  dept:typeof route.query.dept === 'string' ? route.query.dept : undefined,
  tag:typeof route.query.tag === 'string' ? route.query.tag : undefined,
  search:typeof route.query.search === 'string' ? route.query.search : undefined,
}}));

const doc = ref<ArchiveDocDetail>();
const loading = ref(true);
const error = ref('');
const errorStatus = ref(0);
const downloadError = ref('');
const downloading = ref(false);
const correcting = ref(false);
const savingTime = ref(false);
const timeError = ref('');
const timeMode = ref<'day'|'academic_year'|'source'>('day');
const correctedDate = ref('');
const correctedYear = ref(String(new Date().getFullYear()));
const yearOptions = computed(()=>academicYearOptions([doc.value?.sourceAcademicYear,Number(correctedYear.value)]));
function beginCorrection() {
  if(!doc.value) return;
  correctedDate.value=doc.value.sourceDate || '';
  correctedYear.value=String(doc.value.sourceAcademicYear ?? new Date().getFullYear());
  timeMode.value=doc.value.sourceDate?'day':doc.value.sourceAcademicYear!=null?'academic_year':'source';
  timeError.value='';correcting.value=true;
}
async function saveTime() {
  if(!doc.value || savingTime.value) return;
  savingTime.value=true;timeError.value='';const current=requestId;
  try {
    const updated=await heritageApi.correctArchiveDocumentTime(doc.value.id,{
      sourceDate:timeMode.value==='day'?correctedDate.value:null,
      sourceAcademicYear:timeMode.value==='academic_year'?Number(correctedYear.value):null,
      expectedVersion:doc.value.version!,
    });
    if(current===requestId){doc.value=updated;correcting.value=false;}
  } catch(cause) {if(current===requestId) timeError.value=cause instanceof Error?cause.message:'年代保存失败，请重试。';}
  finally {if(current===requestId) savingTime.value=false;}
}

let requestId = 0;

const FILE_KIND_LABEL: Record<ArchiveDocDetail['fileKind'], string> = {
  docx: 'Word 文档', doc: 'Word 旧版文档', pdf: 'PDF', txt: '文本', md: 'Markdown', other: '原文件',
};

async function load() {
  const current = ++requestId;
  const docId = String(route.params.docId || '');
  loading.value = true;
  error.value = '';
  errorStatus.value = 0;
  downloadError.value = '';
  downloading.value = false;
  correcting.value = false; savingTime.value = false; timeError.value = '';
  doc.value = undefined;
  if (!docId || !session.state.loaded) return;
  try {
    const result = await heritageApi.archiveDocument(docId);
    if (current === requestId) { doc.value = result; session.setCurrentOrganization(result.organizationId); }
  } catch (cause) {
    if (current === requestId) {
      errorStatus.value = cause instanceof HeritageApiError ? cause.status : 0;
      error.value = cause instanceof Error ? cause.message : '这份策划案暂时无法打开。';
    }
  } finally {
    if (current === requestId) loading.value = false;
  }
}
watch(() => [route.params.docId, session.state.loaded, session.state.user.id, session.state.isTeacher,
  session.state.isPlatformAdmin, session.state.memberships, session.state.linkedProfiles], load, { immediate: true });
onBeforeUnmount(() => { ++requestId; });

async function downloadOriginal() {
  if (!doc.value || downloading.value) return;
  downloading.value = true;
  downloadError.value = '';
  const current = requestId;
  try {
    const { blob, name } = await heritageApi.downloadArchiveDocOriginal(doc.value.id);
    if (current !== requestId || !doc.value) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name || doc.value.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (cause) {
    if (current === requestId) downloadError.value = cause instanceof Error ? cause.message : '原件下载失败，请重试。';
  } finally {
    if (current === requestId) downloading.value = false;
  }
}
</script>

<template>
  <div class="document-page">
    <template v-if="doc">
      <nav class="document-breadcrumb" aria-label="当前位置">
        <RouterLink v-if="fromLibrary" :to="libraryPath">传承书房</RouterLink>
        <RouterLink v-else :to="{ name: 'bluehub-atlas', params: { orgId: doc.organizationId } }">组织图谱</RouterLink><span aria-hidden="true">/</span>
        <span>策划案文稿</span>
      </nav>
      <header class="document-header">
        <div>
          <p class="bh-eyebrow">{{ session.organizationName(doc.organizationId) }}<template v-if="doc.departmentId"> · {{ session.departmentName(doc.departmentId) }}</template> · 策划案文稿</p>
          <h1>{{ doc.title }}</h1>
          <div class="document-byline">
            <span class="doc-origin">原文件：{{ doc.fileName }}</span>
            <span>{{ FILE_KIND_LABEL[doc.fileKind] }}</span>
            <span>{{ formatBytes(doc.sizeBytes) }}</span>
            <span>资料年代：{{ sourceTimeLabel(doc) }}</span>
            <span>收录于 {{ formatDate(doc.createdAt) }}</span>
          </div>
        </div>
        <div class="header-actions">
          <button v-if="doc.canCorrectTime" class="bh-button" type="button" @click="beginCorrection">补正资料年代</button>
          <button class="bh-button" type="button" :disabled="downloading" @click="downloadOriginal">
            {{ downloading ? '下载中…' : '下载原文件 ↓' }}
          </button>
        </div>
      </header>
      <form v-if="correcting && doc.canCorrectTime" class="source-time-form" @submit.prevent="saveTime">
        <h2>补正资料年代</h2><p>只调整资料的归属年代，保留原件和原文。</p>
        <label>时间精度<select v-model="timeMode" class="bh-input" aria-label="资料年代精度"><option value="day">明确日期</option><option value="academic_year">只知学年</option><option value="source">恢复来源线索</option></select></label>
        <label v-if="timeMode === 'day'">归属日期<input v-model="correctedDate" type="date" class="bh-input" aria-label="资料归属日期" required></label>
        <label v-if="timeMode === 'academic_year'">所属学年<select v-model="correctedYear" class="bh-input" aria-label="资料所属学年"><option v-for="year in yearOptions" :key="year" :value="String(year)">{{ year }}–{{ year + 1 }} 学年</option></select></label>
        <p v-if="timeError" class="bh-error" role="alert">{{ timeError }}</p>
        <div><button class="bh-button is-primary" :disabled="savingTime">{{ savingTime ? '保存中…' : '保存年代' }}</button><button class="bh-button" type="button" :disabled="savingTime" @click="correcting = false">取消</button></div>
      </form>
      <p v-if="downloadError" class="bh-error" role="alert">{{ downloadError }}</p>
      <div class="reading-layout">
        <main class="reading-main">
          <article class="paper-document" aria-label="策划案正文">
            <div class="paper-running-head"><span>传承库 · {{ session.organizationName(doc.organizationId) }}</span><span>策划案文稿 / {{ FILE_KIND_LABEL[doc.fileKind] }}</span></div>
            <div class="paper-title-rule" :style="{ background: tagColor(doc.organizationId) }"></div>
            <h2>{{ doc.title }}</h2>
            <p class="paper-author">整理自「{{ doc.fileName }}」</p>
            <div v-if="doc.note" class="paper-abstract"><span>整理说明</span><p>{{ doc.note }}</p></div>
            <div class="paper-body bh-markdown"><SlMarkdownView :content="doc.content" /></div>
            <section v-if="doc.citations.length" class="doc-citations" aria-label="出处">
              <h3>见於成员时间轴（{{ doc.citations.length }}）</h3>
              <RouterLink v-for="item in doc.citations" :key="item.entryId + item.locator"
                :to="{ name: 'bluehub-archive-person', params: { personId: item.personId } }">
                <strong>{{ item.personName }}</strong>
                <span>{{ item.title }}</span>
                <small>{{ item.date ? item.date : item.dateLabel }}<template v-if="item.locator"> · {{ item.locator }}</template></small>
                <b aria-hidden="true">↗</b>
              </RouterLink>
            </section>
          </article>
          <div class="reading-bottom">
            <RouterLink v-if="fromLibrary" :to="libraryPath">← 返回传承书房</RouterLink>
            <RouterLink v-else :to="{ name: 'bluehub-atlas', params: { orgId: doc.organizationId } }">← 返回组织图谱</RouterLink>
          </div>
        </main>
      </div>
    </template>
    <section v-else-if="loading" class="bh-empty missing-document" role="status"><h1>正在打开这份策划案…</h1></section>
    <section v-else class="bh-empty missing-document">
      <h1>{{ errorStatus === 403 ? '这份策划案暂不对你开放' : '这份策划案暂时无法打开' }}</h1>
      <p>{{ errorStatus === 403 ? '策划案文稿仅对本组织成员、指导教师与平台管理员开放。' : error || '文稿可能已被移除，或当前账号无权查看。' }}</p>
      <RouterLink class="bh-button is-primary" :to="{ name: 'bluehub-atlas' }">返回组织图谱</RouterLink>
    </section>
  </div>
</template>

<style scoped>
.document-breadcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:12px;font-size:11px;color:var(--bh-muted);margin-bottom:34px}
.document-breadcrumb a{color:var(--bh-muted);text-decoration:none}
.document-breadcrumb a:hover{color:var(--bh-blue)}
.document-breadcrumb>span:not(:last-child){color:#b3bfca}
.document-header{display:flex;justify-content:space-between;align-items:flex-start;gap:25px;margin-bottom:32px}
.document-header h1{font-family:'Songti SC','STSong',serif;font-size:33px;line-height:1.6;margin:12px 0 18px;font-weight:600;letter-spacing:1px;overflow-wrap:anywhere}
.document-byline{display:flex;align-items:center;gap:19px;font-size:10px;color:var(--bh-muted);flex-wrap:wrap}
.doc-origin{overflow-wrap:anywhere}
.header-actions{display:flex;gap:10px;flex-wrap:wrap;flex-shrink:0}.source-time-form{background:white;border:1px solid var(--bh-line);padding:22px;margin:20px 0;display:grid;gap:14px}.source-time-form h2{font-size:18px;margin:0}.source-time-form p{font-size:12px;color:var(--bh-muted);margin:0}.source-time-form label{display:grid;gap:8px;max-width:320px;font-size:12px}.source-time-form>div{display:flex;gap:12px;flex-wrap:wrap}
.reading-layout{display:grid;grid-template-columns:minmax(0,1fr);align-items:start}
.reading-main{min-width:0}
.paper-document{background:white;border:1px solid var(--bh-line);box-shadow:0 5px 18px #142b4004;padding:34px 55px 35px}
.paper-running-head{display:flex;justify-content:space-between;gap:12px;padding-bottom:18px;border-bottom:1px solid var(--bh-line);font-size:8px;letter-spacing:1px;color:#8395a6}
.paper-title-rule{width:32px;height:3px;margin-top:42px;margin-bottom:25px}
.paper-document>h2{font-family:'Songti SC','STSong',serif;font-size:29px;line-height:1.8;letter-spacing:1.5px;margin:0 0 15px;font-weight:600;overflow-wrap:anywhere}
.paper-author{font-size:10px;letter-spacing:1px;color:var(--bh-muted);overflow-wrap:anywhere}
.paper-abstract{margin:28px 0 0;padding:18px 22px;background:#f5f8fb;border-left:2px solid #bdd0e4}
.paper-abstract>span{font-size:10px;font-weight:600;color:var(--bh-blue)}
.paper-abstract p{font-size:12px;color:#5e7182;line-height:2;margin:10px 0 0}
.paper-body{font-size:15px;line-height:2.1;color:#344b5d;margin-top:22px}
.doc-citations{margin-top:32px;border-top:1px solid var(--bh-line);padding-top:22px}
.doc-citations h3{font-size:14px;margin:0 0 12px;color:var(--bh-ink)}
.doc-citations a{display:grid;grid-template-columns:auto 1fr auto auto;align-items:baseline;gap:12px;padding:11px 0;border-bottom:1px solid #edf2f6;text-decoration:none;color:var(--bh-ink);font-size:12px}
.doc-citations a:last-child{border-bottom:0}
.doc-citations strong{font-size:13px}
.doc-citations span{color:#506274;min-width:0;overflow-wrap:anywhere}
.doc-citations small{color:#92a1af;white-space:nowrap}
.doc-citations b{color:var(--bh-muted);font-weight:400}
.reading-bottom{display:flex;font-size:10px;margin:25px 0 40px;color:var(--bh-muted)}
.reading-bottom a{color:var(--bh-blue);text-decoration:none}
.missing-document{padding:100px 30px;max-width:700px;margin:auto}
.missing-document h1{font-family:'Songti SC',serif;font-size:32px;line-height:1.7}
.missing-document p{line-height:2}
.missing-document .bh-button{margin-top:15px}
.bh-markdown :deep(h1),.bh-markdown :deep(h2),.bh-markdown :deep(h3){line-height:1.6}
.bh-markdown :deep(p){white-space:pre-wrap;overflow-wrap:anywhere}
.bh-markdown :deep(img){max-width:100%}
button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:1100px){.paper-document{padding:30px 35px}.paper-document>h2{font-size:25px}.document-header h1{font-size:30px}}
@media(max-width:760px){.document-breadcrumb{font-size:10px;margin-bottom:26px;gap:9px}.document-header{align-items:start;flex-direction:column;gap:22px;margin-bottom:24px}.document-header h1{font-size:28px;line-height:1.7;margin-bottom:14px}.document-byline{gap:12px;font-size:9px}.header-actions{align-self:stretch}.paper-document{padding:23px 23px 26px}.paper-running-head{font-size:6px;gap:8px;letter-spacing:.5px}.paper-title-rule{margin-top:30px;margin-bottom:18px}.paper-document>h2{font-size:23px;line-height:1.8;letter-spacing:.5px}.paper-body{font-size:14px;line-height:2.1}.doc-citations a{grid-template-columns:auto 1fr;row-gap:4px}.doc-citations small{white-space:normal}.missing-document{padding:60px 15px}.missing-document h1{font-size:27px}}
</style>
