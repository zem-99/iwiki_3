<script setup lang="ts">
import { useProductRules } from '@/composables/useProductRules';
const { openRules } = useProductRules();
</script>

<template>
  <button type="button" class="product-rules-banner" data-product-rules-banner aria-haspopup="dialog" @click="openRules">
    <svg class="product-rules-banner__icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 8 9 8 9s8-4.5 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>
    <strong>集市与iWiki氛围守则</strong>
    <span class="product-rules-banner__description">让交流更友善，让分享更有价值</span>
    <span class="product-rules-banner__link">阅读全文 <span aria-hidden="true">↗</span></span>
  </button>
</template>

<style scoped>
.product-rules-banner{display:flex;align-items:center;gap:10px;width:100%;min-height:38px;margin:0 0 12px;padding:8px 14px;box-sizing:border-box;border:1px solid #e1e9f7;border-radius:8px;background:#f5f8ff;color:#536b91;font:inherit;font-size:12px;text-align:left;cursor:pointer;transition:background .16s,border-color .16s}
.product-rules-banner:hover{background:#edf3ff;border-color:#cbdafa}.product-rules-banner:focus-visible{outline:2px solid #3370ff;outline-offset:3px}.product-rules-banner__icon{flex:none;color:#3370ff}.product-rules-banner strong{flex:none;font-size:12px;font-weight:600;color:#274675}.product-rules-banner__description{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#8190a8}.product-rules-banner__link{margin-left:auto;white-space:nowrap;flex:none;color:#3370ff;font-size:11px}
@media(max-width:640px){.product-rules-banner{min-height:44px;padding:8px 10px;gap:8px;margin-bottom:10px}.product-rules-banner__description{display:none}.product-rules-banner strong{font-size:12px}.product-rules-banner__link{font-size:11px}}
@media(prefers-reduced-motion:reduce){.product-rules-banner{transition:none}}
</style>
