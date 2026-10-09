<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import SlPdfViewer from '../../../../../packages/sse-ui/src/embed/SlPdfViewer.vue';
import { getAppBasePath } from '@/config/app-base';
import { useMilitaryPreview, downloadMilitaryFile } from '@/composables/military/useMilitaryFile';
import type { MilitaryClient, MilitaryResource } from '@/types/military';
const props=defineProps<{resource:MilitaryResource;client:MilitaryClient}>();
const {url,mime,loading,error,load}=useMilitaryPreview(props.client,()=>props.resource);
const downloading=ref(false),downloadError=ref('');
const worker=computed(()=>new URL(getAppBasePath()+'pdf.worker.min.js',window.location.origin).href);
let downloadController:AbortController|undefined;
watch(()=>props.resource.id,()=>{downloadController?.abort();downloading.value=false;downloadError.value='';});
onBeforeUnmount(()=>downloadController?.abort());
async function download(){if(downloading.value)return;const controller=downloadController=new AbortController();downloading.value=true;downloadError.value='';try{await downloadMilitaryFile(props.client,props.resource,controller.signal);}catch(failure){if(!controller.signal.aborted)downloadError.value=failure instanceof Error?failure.message:'下载失败，请重试。';}finally{if(downloadController===controller)downloading.value=false;}}
</script>
<template>
  <section class="military-preview" :aria-label="resource.originalName">
    <div class="military-preview__actions"><span>{{ resource.originalName }}</span><button type="button" :disabled="downloading" @click="download">{{ downloading?'正在下载…':'下载原文件' }}</button></div>
    <p v-if="downloadError" class="military-error" role="alert">{{ downloadError }}</p><p v-if="loading" class="military-muted" role="status">正在加载预览…</p>
    <div v-else-if="error"><p class="military-warning" role="status">{{ error }}</p><button v-if="resource.previewable" type="button" @click="load">重试预览</button></div>
    <SlPdfViewer v-else-if="url&&mime==='application/pdf'" :url="url" :name="resource.originalName" :worker-src="worker" readonly/>
    <img v-else-if="url&&mime.startsWith('image/')" :src="url" :alt="resource.title">
    <p v-else class="military-muted">此文件暂不支持直接预览，请下载原文件。</p>
  </section>
</template>
<style scoped>.military-preview__actions{display:flex;justify-content:space-between;align-items:center;gap:15px;margin-bottom:20px}.military-preview__actions span{font-size:12px;color:var(--course-topic-muted);overflow-wrap:anywhere;min-width:0}.military-preview__actions button{flex:none}.military-preview img{display:block;max-width:100%;max-height:65vh;object-fit:contain;margin:auto}</style>
