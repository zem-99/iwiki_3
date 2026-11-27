<script setup lang="ts">
/**
 * 电子签名留底（PRD 2.1 ps1）。
 *
 * 只服务「本人」：上传/预览/删除都走 /party/signature/me*，服务端没有任何按 userId
 * 取他人签名的出口。生成的表格里插入签名由后端合成，本页不提供下载他人签名的能力。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { partyApi } from './api';
import type { SignatureState } from './types';

const state = ref<SignatureState | null>(null);
const loading = ref(true);
const busy = ref(false);
const error = ref('');
const notice = ref('');
const previewUrl = ref('');
const fileInput = ref<HTMLInputElement>();

function setPreview(blob: Blob | null) {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = blob ? URL.createObjectURL(blob) : '';
}

async function reload() {
  loading.value = true;
  error.value = '';
  try {
    state.value = await partyApi.signature();
    if (state.value.hasSignature) {
      const image = await partyApi.signatureImage();
      setPreview(image.blob);
    } else setPreview(null);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '签名状态读取失败';
  } finally {
    loading.value = false;
  }
}

async function onPick(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  if (!/^image\/(png|jpe?g)$/.test(file.type)) {
    error.value = '签名仅支持 PNG / JPG 图片';
    return;
  }
  if (file.size > 4 * 1024 * 1024) {
    error.value = '签名图片不能超过 4MB';
    return;
  }
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    state.value = await partyApi.uploadSignature(file);
    setPreview(file);
    notice.value = '签名已保存（白底化处理待文档引擎接入后自动进行）';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '签名上传失败';
  } finally {
    busy.value = false;
    if (fileInput.value) fileInput.value.value = '';
  }
}

async function remove() {
  if (!window.confirm('确定删除留底签名？删除后生成的表格将没有你的签名。\n\n已被「已提交 / 已归档」批次引用的签名不能删除；如需更换签名，请直接重新上传（会覆盖旧签名）。')) return;
  busy.value = true;
  error.value = '';
  try {
    state.value = await partyApi.deleteSignature();
    setPreview(null);
    notice.value = '签名已删除';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '删除失败';
  } finally {
    busy.value = false;
  }
}

onMounted(reload);
onBeforeUnmount(() => setPreview(null));
</script>

<template>
  <section class="sg">
    <header class="sg-head">
      <p class="sg-eyebrow">Signature</p>
      <h1 class="sg-title">电子签名</h1>
      <p class="sg-sub">仅本人可见，用于自动填入推优材料。</p>
    </header>

    <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>

    <div class="sg-card">
      <div class="sg-card-head">
        <h2>我的签名</h2>
        <span v-if="state?.updatedAt" class="sg-chip">更新于 {{ state.updatedAt.slice(0, 16).replace('T', ' ') }}</span>
      </div>

      <p v-if="loading" class="sg-state" role="status">正在读取…</p>
      <template v-else>
        <figure v-if="state?.hasSignature && previewUrl" class="sg-preview">
          <img :src="previewUrl" alt="我的签名" />
          <figcaption v-if="state" class="sg-caption">{{ Math.round((state.sizeBytes ?? 0) / 1024) }} KB</figcaption>
        </figure>
        <div v-else class="sg-empty">还没有上传签名</div>

        <div class="sg-actions">
          <label class="pa-button is-primary">
            <input
              ref="fileInput"
              type="file"
              accept="image/png,image/jpeg"
              hidden
              :disabled="busy"
              @change="onPick"
            />
            {{ busy ? '处理中…' : state?.hasSignature ? '重新上传' : '上传签名' }}
          </label>
          <button v-if="state?.hasSignature" type="button" class="pa-button sg-danger" :disabled="busy" @click="remove">
            删除签名
          </button>
        </div>

        <p class="sg-note">纯白底、横平竖直的手写签名照片，PNG / JPG，不超过 4 MB。</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.sg{max-width:620px}
.sg-head{margin-bottom:18px}
.sg-eyebrow{margin:0 0 8px;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:#9aa0a6;font-weight:600}
.sg-title{margin:0;font-size:28px;font-weight:700;letter-spacing:-.01em}
.sg-sub{margin:6px 0 0;font-size:13px;color:#6b7280;line-height:1.7}
.sg-card{background:#fff;border:1px solid #ececec;border-radius:12px;padding:22px 24px;box-shadow:0 1px 2px #00000005}
.sg-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.sg-card-head h2{margin:0;font-size:15px;font-weight:600}
.sg-chip{padding:2px 8px;border-radius:5px;background:#f4f4f5;color:#8b8f95;font-size:11px}
.sg-state{margin:18px 0;font-size:12px;color:#8b8f95}
.sg-preview{margin:18px 0;padding:20px;border:1px dashed #e0e0e0;border-radius:10px;background:#fcfcfc;text-align:center}
.sg-preview img{max-width:100%;max-height:160px;object-fit:contain}
.sg-empty{margin:18px 0;padding:36px;border:1px dashed #e0e0e0;border-radius:10px;background:#fcfcfc;text-align:center;font-size:12px;color:#a1a5aa}
.sg-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sg-actions label{cursor:pointer}
.sg-caption{margin-top:10px;font-size:11px;color:#a1a5aa}
.sg-danger{color:#9e3a30;border-color:#eed7d2;background:#fff}
.sg-danger:hover{background:#fff7f5;border-color:#e3bdb4}
.sg-note{margin:14px 0 0;font-size:11px;color:#a1a5aa;line-height:1.7}
</style>
