<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, type CodeWikiProModelQuota } from '@/services/api';

const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ registered: [id: string] }>();

const router = useRouter();
const repoUrl = ref('');
const modelId = ref('deepseek-v4-pro');
const models = ref<{ id: string; label: string; available: boolean }[]>([]);
const proQuota = ref<CodeWikiProModelQuota | null>(null);
const loading = ref(false);
const error = ref('');
const hint = ref('');

const availableModels = computed(() => models.value.filter((m) => m.available));

const proExhausted = computed(() => {
  const q = proQuota.value;
  if (!q || q.unlimited) return false;
  return (q.remaining ?? 0) <= 0;
});

const proHint = computed(() => {
  const q = proQuota.value;
  if (!q) return '';
  if (q.unlimited) return '管理员账号：DeepSeek V4 Pro 不限额。';
  const left = q.remaining ?? 0;
  if (left <= 0) {
    return `DeepSeek V4 Pro 已用完（${q.used}/${q.limit} 次，新建与更新合计）。请改选 Flash。`;
  }
  return `DeepSeek V4 Pro 剩余 ${left} 次（共 ${q.limit} 次，新建与更新合计；取消排队未开跑不扣次）。`;
});

function modelOptionLabel(m: { id: string; label: string }) {
  if (m.id === 'deepseek-v4-pro') {
    if (proExhausted.value) return `${m.label}（已用完）`;
    return `${m.label}（推荐，文档更完整）`;
  }
  if (m.id === 'deepseek-v4-flash') return `${m.label}（更快更省）`;
  return m.label;
}

async function loadModels() {
  try {
    const [modelsRes, wikiRes] = await Promise.all([
      api.getAiModels(),
      api.listMyCodeWikis().catch(() => null),
    ]);
    models.value = modelsRes.models;
    proQuota.value = wikiRes?.proModelQuota ?? null;

    const proOk =
      modelsRes.models.find((m) => m.id === 'deepseek-v4-pro' && m.available) &&
      !proExhausted.value;
    const prefer =
      (proOk ? 'deepseek-v4-pro' : null) ||
      modelsRes.models.find((m) => m.id === 'deepseek-v4-flash' && m.available)?.id ||
      modelsRes.default ||
      modelsRes.models.find((m) => m.available)?.id;
    if (prefer) modelId.value = prefer;
  } catch {
    models.value = [];
    proQuota.value = null;
  }
}

watch(open, (v) => {
  if (v) void loadModels();
});

watch(proExhausted, (exhausted) => {
  if (exhausted && modelId.value === 'deepseek-v4-pro') {
    const flash = models.value.find((m) => m.id === 'deepseek-v4-flash' && m.available);
    if (flash) modelId.value = flash.id;
  }
});

onMounted(loadModels);

async function submit() {
  error.value = '';
  hint.value = '';
  const url = repoUrl.value.trim();
  if (!url) {
    error.value = '请粘贴 Git 仓库地址';
    return;
  }
  if (modelId.value === 'deepseek-v4-pro' && proExhausted.value) {
    error.value = 'DeepSeek V4 Pro 次数已用完，请改选 Flash';
    return;
  }
  loading.value = true;
  try {
    const res = await api.registerCodeWiki(url, modelId.value || undefined);
    if (res.proModelQuota) proQuota.value = res.proModelQuota;
    if (res.kind === 'existing') {
      hint.value = '该仓库已登记，正在跳转…';
    }
    open.value = false;
    repoUrl.value = '';
    emit('registered', res.wiki.id);
    await router.push({ name: 'code-wiki-progress', params: { id: res.wiki.id } });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '登记失败';
  } finally {
    loading.value = false;
  }
}

function close() {
  if (loading.value) return;
  open.value = false;
  error.value = '';
  hint.value = '';
}
</script>

<template>
  <SlModal v-model="open" title="生成代码仓库 Wiki" width="520px">
    <p class="cw-modal__desc">
      粘贴仓库地址后提交即可：服务端会自动克隆代码、探索结构并写成 Wiki，可随时离开本页看进度。
      默认推荐 <strong>DeepSeek V4 Pro</strong>（质量更好，每人最多 3 次）；若要更快、更省费用，可改选 Flash。
    </p>
    <SlInput
      v-model="repoUrl"
      label="Git 仓库地址"
      placeholder="https://github.com/org/repo.git 或 git@github.com:org/repo.git"
      :disabled="loading"
      @keydown.enter="submit"
    />
    <label class="cw-modal__label">生成模型</label>
    <select v-model="modelId" class="cw-modal__select" :disabled="loading || !availableModels.length">
      <option
        v-for="m in availableModels"
        :key="m.id"
        :value="m.id"
        :disabled="m.id === 'deepseek-v4-pro' && proExhausted"
      >
        {{ modelOptionLabel(m) }}
      </option>
    </select>
    <p v-if="proHint" class="cw-modal__hint">{{ proHint }}</p>
    <p v-if="!availableModels.length" class="cw-modal__hint">
      暂无可用模型，请先在平台管理配置 DeepSeek API Key。
    </p>
    <p v-if="error" class="cw-modal__error">{{ error }}</p>
    <p v-else-if="hint" class="cw-modal__hint">{{ hint }}</p>
    <template #footer>
      <SlButton variant="secondary" :disabled="loading" @click="close">取消</SlButton>
      <SlButton :loading="loading" :disabled="!availableModels.length" @click="submit">
        确认生成
      </SlButton>
    </template>
  </SlModal>
</template>

<style scoped>
.cw-modal__desc {
  margin: 0 0 16px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--sl-text-secondary, #64748b);
}
.cw-modal__desc code {
  font-size: 12px;
}
.cw-modal__label {
  display: block;
  margin: 14px 0 6px;
  font-size: 13px;
  color: var(--sl-text-secondary, #64748b);
}
.cw-modal__select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--sl-border, #e2e8f0);
  border-radius: 8px;
  background: #fff;
  font-size: 14px;
}
.cw-modal__error {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--sl-error, #ef4444);
}
.cw-modal__hint {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--sl-info, #3b82f6);
}
</style>
