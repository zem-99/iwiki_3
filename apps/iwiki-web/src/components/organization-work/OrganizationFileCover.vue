<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import * as pdfjs from 'pdfjs-dist';
import {getAppBasePath} from '@/config/app-base';
import {useOrganizationFile} from '@/composables/organization-work/useOrganizationFile';
import type {OrganizationClient,OrganizationFile} from '@/types/organization-work';
const props=defineProps<{file:OrganizationFile|null;client:OrganizationClient;enabled:boolean}>();
const preview=useOrganizationFile(props.client,()=>props.file,()=>props.enabled&&!!props.file?.previewable,'cover');const canvas=ref<HTMLCanvasElement|null>(null),failed=ref(false);let tick=0,task:ReturnType<typeof pdfjs.getDocument>|null=null;
const isImage=computed(()=>preview.mime.value.startsWith('image/'));const suffix=computed(()=>props.file?.name.split('.').pop()?.toUpperCase()||'资料');
watch(()=>preview.url.value,()=>{failed.value=false;});
watch(()=>[preview.url.value,canvas.value],async()=>{const current=++tick;if(task){void task.destroy();task=null;}if(!preview.url.value||preview.mime.value!=='application/pdf'||!canvas.value)return;
 try{pdfjs.GlobalWorkerOptions.workerSrc=new URL(getAppBasePath()+'pdf.worker.min.js',window.location.origin).href;task=pdfjs.getDocument({url:preview.url.value});const doc=await task.promise;if(current!==tick)return;const page=await doc.getPage(1);if(current!==tick||!canvas.value)return;const viewport=page.getViewport({scale:240/page.getViewport({scale:1}).width});const surface=canvas.value;surface.width=viewport.width;surface.height=viewport.height;const context=surface.getContext('2d');if(context)await page.render({canvas:surface,canvasContext:context,viewport}).promise;}catch{if(current===tick)failed.value=true;}
},{flush:'post'});onBeforeUnmount(()=>{tick++;if(task)void task.destroy();});
</script>
<template><div class="organization-cover"><img v-if="isImage&&preview.url.value" :src="preview.url.value" :alt="file?.name||'活动封面'" @error="failed=true"><canvas v-else-if="preview.url.value&&preview.mime.value==='application/pdf'&&!failed" ref="canvas" :aria-label="`${file?.name} 第一页`" role="img"/><span v-else>{{suffix}}</span><small v-if="preview.error.value||failed">封面暂不可用</small></div></template>
<style scoped>.organization-cover{height:160px;background:var(--course-topic-wash);display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;color:var(--course-topic-muted);border-bottom:1px solid var(--course-topic-line)}.organization-cover img{width:100%;height:100%;object-fit:cover}.organization-cover canvas{max-width:100%;height:100%;object-fit:contain}.organization-cover span{font-size:25px;font-weight:650}.organization-cover small{font-size:11px;margin-top:8px}</style>
