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
  if (!window.confirm('确定删除留底签名？删除后生成的表格将没有你的签名。')) return;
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
  <section class="pa-sign">
    <header class="pa-section-head">
      <div>
        <h2>电子签名</h2>
        <p>推优材料里的签字由系统自动填入这里保存的签名。</p>
      </div>
      <span v-if="state?.updatedAt" class="pa-tag">更新于 {{ state.updatedAt.slice(0, 16).replace('T', ' ') }}</span>
    </header>

    <div class="pa-card">
      <p class="pa-sign__notice">
        签名仅你本人可见：后台不做任何形式的查看/导出，生成表格时也只在服务端内存中使用。
        请上传纯白底、横平竖直的手写签名照片。
      </p>
      <p v-if="error" class="pa-error" role="alert">{{ error }}</p>
      <p v-if="notice" class="pa-toast" role="status">{{ notice }}</p>

      <p v-if="loading" class="pa-sign__state" role="status">正在读取签名…</p>
      <template v-else>
        <figure v-if="state?.hasSignature && previewUrl" class="pa-sign__preview">
          <img :src="previewUrl" alt="我的签名" />
          <figcaption>已保存的签名（{{ Math.round((state?.sizeBytes ?? 0) / 1024) }} KB）</figcaption>
        </figure>
        <p v-else class="pa-sign__state">还没有上传签名。</p>

        <div class="pa-sign__actions">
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
          <button v-if="state?.hasSignature" type="button" class="pa-button is-danger" :disabled="busy" @click="remove">
            删除签名
          </button>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.pa-sign__notice{margin:0 0 18px;font-size:13px;line-height:1.9;color:var(--pa-muted)}
.pa-sign__state{margin:0 0 18px;font-size:13px;color:var(--pa-muted)}
.pa-sign__preview{margin:0 0 18px;padding:16px;border:1px dashed var(--pa-line);border-radius:10px;background:#fff;text-align:center}
.pa-sign__preview img{max-width:100%;max-height:180px;object-fit:contain}
.pa-sign__preview figcaption{margin-top:10px;font-size:12px;color:var(--pa-muted)}
.pa-sign__actions{display:flex;gap:10px;flex-wrap:wrap}
.pa-sign__actions label{cursor:pointer}
</style>
