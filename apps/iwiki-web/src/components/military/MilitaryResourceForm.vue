<script setup lang="ts">
import { ref } from 'vue';
import { MILITARY_KINDS } from '@/composables/military/military-route';
import { useOrganizationModal } from '@/composables/organization-work/useOrganizationModal';
import type { useMilitaryResources } from '@/composables/military/useMilitaryResources';
const props=defineProps<{state:ReturnType<typeof useMilitaryResources>}>();
const dialog=ref<HTMLElement|null>(null);
const modal=useOrganizationModal(()=>props.state.formOpen.value,dialog,()=>props.state.closeForm());
function chooseFile(event:Event){props.state.file.value=(event.target as HTMLInputElement).files?.[0]??null;props.state.formError.value='';}
function setYear(event:Event){const value=(event.target as HTMLInputElement).value;props.state.draft.year=value===''?null:Number(value);}
</script>
<template>
  <Teleport to="body"><div v-if="state.formOpen.value" class="military-modal-mask" @click.self="state.closeForm">
    <section ref="dialog" role="dialog" aria-modal="true" aria-labelledby="military-form-title" class="military-modal" tabindex="-1" @keydown="modal.handleKeydown">
      <h2 id="military-form-title">{{ state.editing.value?'编辑资料':'上传军理资料' }}</h2>
      <form class="military-form" @submit.prevent="state.save">
        <fieldset :disabled="state.saving.value||!!state.receipt.value">
          <label>资料标题<input v-model="state.draft.title" aria-label="资料标题" type="text" maxlength="200" required></label>
          <div class="military-form__row"><label>资料类型<select v-model="state.draft.kind" aria-label="资料类型"><option v-for="kind in MILITARY_KINDS" :key="kind" :value="kind">{{ kind }}</option></select></label><label>年份（可选）<input aria-label="资料年份" type="number" min="1900" max="2100" step="1" :value="state.draft.year??''" @input="setYear"></label></div>
          <label>补充说明<textarea v-model="state.draft.note" aria-label="补充说明" rows="4" maxlength="2000"/></label>
          <label v-if="!state.editing.value">原文件<input :key="state.receipt.value?'uploaded':'new'" aria-label="原文件" type="file" accept=".pdf,.doc,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.zip" required @change="chooseFile"></label>
          <p v-else class="military-muted">保留原件：{{ state.editing.value.originalName }}</p>
        </fieldset>
        <p class="military-muted">支持 PDF、Word、PPT、常用图片和 ZIP；单文件最多 50 MiB。</p>
        <p v-if="state.receipt.value" class="military-warning" role="status">原件已上传，登记失败时可直接重试，无需重新上传。为保证重复登记一致，资料信息暂时锁定。</p>
        <p v-if="state.formError.value" class="military-error" role="alert">{{ state.formError.value }}</p>
        <div class="military-actions"><button class="military-primary" type="submit" :disabled="state.saving.value">{{ state.saving.value?'正在保存…':state.editing.value?'保存修改':state.receipt.value?'重试登记':'上传并登记' }}</button><button type="button" @click="state.closeForm">取消</button><button v-if="state.receipt.value" type="button" :disabled="state.saving.value" @click="state.discardReceipt">重新选择文件</button></div>
      </form>
    </section>
  </div></Teleport>
</template>
<style scoped>.military-form fieldset{padding:0;border:0;min-width:0}.military-form label{display:flex;flex-direction:column;gap:8px;margin-bottom:17px;font-size:12px;color:#61718a}.military-form input,.military-form textarea,.military-form select{width:100%}.military-form__row{display:grid;grid-template-columns:1fr 1fr;gap:16px}.military-form input[type=file]{font-size:12px}.military-form :disabled{opacity:.65}.military-form textarea{resize:vertical}@media(max-width:420px){.military-form__row{gap:10px}}</style>
