<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { SlMarkdownView } from '@sse/ui';
import { heritageApi, tagColor, formatDate, formatBytes } from './api';
import { useHeritageSession } from './store';
import type { WorkRecord } from './types';
import './library-shared.css';

const session = useHeritageSession();
const route = useRoute();

const record = ref<WorkRecord>();
const related = ref<WorkRecord[]>([]);
const loading = ref(true);
const error = ref('');
const downloadError = ref('');
const downloading = ref('');
let objectUrl = '';
let loadRevision = 0;

const preview = ref<Blob>();
const previewUrl = ref('');

/** 服务端恒以 application/octet-stream 返回附件；按文件头魔数识别常见图片，不信任 Content-Type。 */
async function sniffImageMime(blob: Blob): Promise<string> {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const ascii = (start: number, text: string) => text.split('').every((ch, i) => head[start + i] === ch.charCodeAt(0));
  if (head[0] === 0x89 && ascii(1, 'PNG')) return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 'GIF8')) return 'image/gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  return '';
}

function releasePreview() {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = '';
  previewUrl.value = '';
  preview.value = undefined;
}

async function load() {
  const revision = ++loadRevision;
  const recordId = String(route.params.recordId || '');
  const isCurrent = () => revision === loadRevision && String(route.params.recordId || '') === recordId;
  if (!recordId) return;
  loading.value = true;
  error.value = '';
  downloadError.value = '';
  releasePreview();
  record.value = undefined;
  related.value = [];
  try {
    const loaded = await heritageApi.getRecord(recordId);
    if (!isCurrent()) return;
    record.value = loaded;
    session.setCurrentOrganization(loaded.organizationId);
    const pool = await heritageApi.library({ organizationId: loaded.organizationId, limit: 12 }).catch(() => [] as WorkRecord[]);
    if (!isCurrent()) return;
    related.value = pool
      .filter(item => item.id !== loaded.id && (item.activityId === loaded.activityId || item.organizationId === loaded.organizationId))
      .slice(0, 5);
    if (loaded.files.length && loaded.files[0]) {
      const first = loaded.files[0];
      const lowered = first.name.toLowerCase();
      if (lowered.endsWith('.png') || lowered.endsWith('.jpg') || lowered.endsWith('.jpeg') || lowered.endsWith('.webp') || lowered.endsWith('.gif')) {
        const { blob } = await heritageApi.downloadFile(first.id);
        if (!isCurrent()) return;
        const mime = await sniffImageMime(blob);
        if (!isCurrent()) return;
        if (record.value?.id === loaded.id && mime) {
          preview.value = new Blob([blob], { type: mime });
          objectUrl = URL.createObjectURL(preview.value);
          previewUrl.value = objectUrl;
        } else {
          releasePreview();
        }
      }
    }
  } catch (cause) {
    if (isCurrent()) error.value = cause instanceof Error ? cause.message : '这份资料暂时无法打开。';
  } finally {
    if (isCurrent()) loading.value = false;
  }
}

watch(() => route.params.recordId, load, { immediate: true });
onBeforeUnmount(() => { loadRevision += 1; releasePreview(); });

async function download(file: { id: string; name: string }) {
  if (downloading.value) return;
  downloadError.value = '';
  downloading.value = file.id;
  try {
    const { blob, name } = await heritageApi.downloadFile(file.id);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name || file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (cause) {
    downloadError.value = cause instanceof Error ? cause.message : '附件下载失败，请重试。';
  } finally {
    downloading.value = '';
  }
}
</script>

<template>
  <div class="document-page">
    <template v-if="record">
      <nav class="document-breadcrumb" aria-label="当前位置">
        <RouterLink :to="{ name: 'bluehub-library' }">传承书房</RouterLink><span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'bluehub-library', query: { org: record.organizationId } }">{{ session.organizationName(record.organizationId) }}</RouterLink>
        <template v-if="record.departmentId"><span aria-hidden="true">/</span><RouterLink :to="{ name: 'bluehub-library', query: { org: record.organizationId, dept: record.departmentId } }">{{ session.departmentName(record.departmentId) }}</RouterLink></template>
        <span aria-hidden="true">/</span><span>阅读资料</span>
      </nav>
      <header class="document-header">
        <div>
          <p class="bh-eyebrow">{{ session.organizationName(record.organizationId) }}<template v-if="record.departmentId"> · {{ session.departmentName(record.departmentId) }}</template></p>
          <h1>{{ record.title }}</h1>
          <div class="document-byline">
            <RouterLink :to="{ name: 'bluehub-person', params: { userId: record.userId }, query: { org: record.organizationId } }"><span :style="{ background: tagColor(record.authorName) }">{{ record.authorName.slice(-2) }}</span>{{ record.authorName }}</RouterLink>
            <span>{{ formatDate(record.createdAt) }}</span>
            <span v-if="record.visibility !== 'public'" class="private-label">{{ record.visibility === 'private' ? '仅自己可见' : '仅组织内可见' }}</span>
          </div>
          <div v-if="record.tags.length" class="document-tags byline-tags"><span v-for="tag in record.tags" :key="tag" :style="{ background: `${tagColor(tag)}14`, color: tagColor(tag) }">{{ tag }}</span></div>
        </div>
        <div class="header-actions">
          <RouterLink class="bh-button" :to="{ name: 'bluehub-activity', params: { activityId: record.activityId } }">活动：{{ record.activityTitle }} ↗</RouterLink>
        </div>
      </header>
      <p v-if="downloadError" class="bh-error" role="alert">{{ downloadError }}</p>
      <div class="reading-layout">
        <main class="reading-main">
          <article class="paper-document" aria-label="资料正文">
            <div class="paper-running-head"><span>传承库 · {{ session.organizationName(record.organizationId) }}</span><span>{{ formatDate(record.createdAt) }} / 传承文稿</span></div>
            <div class="paper-title-rule" :style="{ background: tagColor(record.tags[0] ?? record.organizationId) }"></div>
            <h2>{{ record.title }}</h2>
            <p class="paper-author">{{ record.authorName }} <span>·</span> {{ formatDate(record.createdAt) }}</p>
            <div class="paper-abstract"><span>工作背景</span><p>这份记录来自活动「{{ record.activityTitle }}」。</p></div>
            <div class="paper-body bh-markdown"><SlMarkdownView :content="record.content || '（作者尚未填写正文。）'" /></div>
            <section v-if="record.reflection" class="paper-reflection" aria-label="复盘成果">
              <h3>{{ record.reflectionTitle || '复盘成果' }}</h3>
              <div class="bh-markdown"><SlMarkdownView :content="record.reflection" /></div>
            </section>
            <section v-if="record.files.length" class="paper-files" aria-label="附件">
              <h3>附件（{{ record.files.length }}）</h3>
              <button v-for="file in record.files" :key="file.id" class="file-row" :disabled="downloading === file.id" @click="download(file)">
                <span class="file-name">{{ file.name }}</span>
                <small>{{ formatBytes(file.sizeBytes) }} · {{ downloading === file.id ? '下载中…' : '认证下载' }}</small>
                <b aria-hidden="true">↓</b>
              </button>
            </section>
          </article>
          <div class="reading-bottom"><RouterLink :to="{ name: 'bluehub-library' }">← 返回传承书房</RouterLink></div>
        </main>
        <aside class="reading-aside">
          <section v-if="previewUrl" class="related-reading preview-box">
            <h3>首个附件预览</h3>
            <img :src="previewUrl" :alt="record.files[0]?.name ?? '附件图片'">
          </section>
          <section v-if="related.length" class="related-reading">
            <h3>接着读一读</h3>
            <RouterLink v-for="item in related" :key="item.id" :to="{ name: 'bluehub-document', params: { recordId: item.id } }">
              <span class="related-spine" :style="{ background: tagColor(item.tags[0] ?? item.organizationId) }"></span>
              <span><strong>{{ item.title }}</strong><small>{{ item.authorName }} · {{ formatDate(item.updatedAt) }}</small></span>
              <span aria-hidden="true">↗</span>
            </RouterLink>
          </section>
        </aside>
      </div>
    </template>
    <section v-else-if="loading" class="bh-empty missing-document" role="status"><h1>正在打开这份资料…</h1></section>
    <section v-else class="bh-empty missing-document">
      <h1>这份资料暂时无法打开</h1>
      <p>{{ error || '资料可能已被作者移除，或当前账号无权查看。回到书房，寻找更多值得传承的经验。' }}</p>
      <RouterLink class="bh-button is-primary" :to="{ name: 'bluehub-library' }">返回传承书房</RouterLink>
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
.document-byline a{display:flex;align-items:center;gap:8px;text-decoration:none;color:var(--bh-ink)}
.document-byline a>span{width:25px;height:25px;border-radius:50%;display:grid;place-items:center;color:white;font-size:9px}
.private-label{background:#edf2f7;border-radius:4px;padding:4px 7px;color:var(--bh-ink)}
.byline-tags{margin-top:14px}
.header-actions{flex-shrink:0}
.reading-layout{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:28px;align-items:start}
.reading-main{min-width:0}
.paper-document{background:white;border:1px solid var(--bh-line);box-shadow:0 5px 18px #142b4004;padding:34px 55px 35px}
.paper-running-head{display:flex;justify-content:space-between;gap:12px;padding-bottom:18px;border-bottom:1px solid var(--bh-line);font-size:8px;letter-spacing:1px;color:#8395a6}
.paper-title-rule{width:32px;height:3px;margin-top:42px;margin-bottom:25px}
.paper-document>h2{font-family:'Songti SC','STSong',serif;font-size:29px;line-height:1.8;letter-spacing:1.5px;margin:0 0 15px;font-weight:600;overflow-wrap:anywhere}
.paper-author{font-size:10px;letter-spacing:1px;color:var(--bh-muted)}
.paper-author span{padding:0 10px}
.paper-abstract{margin:32px 0;padding:20px 23px;background:#f5f8fb;border-left:2px solid #bdd0e4}
.paper-abstract>span{font-size:10px;font-weight:600;color:var(--bh-blue)}
.paper-abstract p{font-size:12px;color:#5e7182;line-height:2;margin:10px 0 0}
.paper-body{font-size:15px;line-height:2.2;color:#344b5d}
.paper-reflection{margin-top:34px;border-top:1px solid var(--bh-line);padding-top:24px}
.paper-reflection h3,.paper-files h3{font-size:14px;margin:0 0 14px;color:var(--bh-ink)}
.paper-reflection{background:#f2f7f4;border:1px solid #d8e8dd;border-radius:10px;padding:22px 24px;margin-top:30px}
.paper-reflection p{font-size:13px;line-height:2;color:#3c5a49;margin:0}
.paper-files{margin-top:26px}
.file-row{display:flex;align-items:center;gap:14px;width:100%;text-align:left;background:var(--bh-bg);border:1px solid var(--bh-line);border-radius:8px;padding:13px 16px;font:inherit;font-size:12px;cursor:pointer}
.file-row+.file-row{margin-top:8px}
.file-row:hover{border-color:#a8bcd6}
.file-row small{color:var(--bh-muted);flex-shrink:0}
.file-row b{margin-left:auto;font-weight:400;color:var(--bh-blue)}
.file-name{overflow-wrap:anywhere;min-width:0}
.reading-aside{display:flex;flex-direction:column;gap:21px}
.related-reading{border:1px solid var(--bh-line);border-radius:12px;padding:23px 22px;background:white}
.preview-box img{width:100%;border-radius:8px;display:block}
.reading-aside h3{font-size:12px;margin:0 0 19px;font-weight:600}
.related-reading a{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--bh-ink);padding:13px 0;border-bottom:1px solid #edf2f6}
.related-reading a:last-child{border:0;padding-bottom:0}
.related-spine{width:7px;height:39px;flex-shrink:0;border-radius:2px}
.related-reading strong{display:block;font-size:10px;line-height:1.8;font-weight:500}
.related-reading small{display:block;font-size:8px;color:var(--bh-muted);margin-top:4px}
.related-reading a>span:last-child{margin-left:auto;color:var(--bh-muted);font-size:12px}
.reading-bottom{display:flex;justify-content:space-between;gap:15px;font-size:10px;margin:25px 0 40px;color:var(--bh-muted);line-height:1.8}
.reading-bottom a{color:var(--bh-blue);text-decoration:none}
.missing-document{padding:100px 30px;max-width:700px;margin:auto}
.missing-document h1{font-family:'Songti SC',serif;font-size:32px;line-height:1.7}
.missing-document p{line-height:2}
.missing-document .bh-button{margin-top:15px}
.bh-markdown :deep(h1),.bh-markdown :deep(h2),.bh-markdown :deep(h3){line-height:1.6}
.bh-markdown :deep(p){white-space:pre-wrap;overflow-wrap:anywhere}
.bh-markdown :deep(img){max-width:100%}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:1100px){.reading-layout{grid-template-columns:minmax(0,1fr) 245px;gap:20px}.paper-document{padding:30px 35px}.paper-document>h2{font-size:25px}.document-header h1{font-size:30px}}
@media(max-width:760px){.document-breadcrumb{font-size:10px;margin-bottom:26px;gap:9px}.document-header{align-items:start;flex-direction:column;gap:22px;margin-bottom:24px}.document-header h1{font-size:28px;line-height:1.7;margin-bottom:14px}.document-byline{gap:12px;font-size:9px}.header-actions{align-self:stretch}.reading-layout{grid-template-columns:minmax(0,1fr);gap:0}.paper-document{padding:23px 23px 26px}.paper-running-head{font-size:6px;gap:8px;letter-spacing:.5px}.paper-title-rule{margin-top:30px;margin-bottom:18px}.paper-document>h2{font-size:23px;line-height:1.8;letter-spacing:.5px}.paper-author{font-size:8px;letter-spacing:0}.paper-author span{padding:0 6px}.paper-abstract{padding:16px 15px;margin:25px 0}.paper-abstract p{font-size:11px}.paper-body{font-size:14px;line-height:2.1}.reading-aside{gap:16px}.reading-bottom{font-size:9px;margin-bottom:30px}.missing-document{padding:60px 15px}.missing-document h1{font-size:27px}.reading-aside h3{font-size:13px}.related-reading strong{font-size:12px}.related-reading small{font-size:10px}}
</style>
