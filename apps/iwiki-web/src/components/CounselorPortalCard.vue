<script setup lang="ts">
import { ref } from 'vue';
import { COUNSELOR_AUTHORS } from '@/constants/counselor-authors';

const author = COUNSELOR_AUTHORS[0];
const imageFailed = ref(false);
</script>

<template>
  <RouterLink
    to="/counselor"
    class="counselor-portal-card"
    data-counselor-entry
  >
    <span class="counselor-portal-card__portrait" aria-hidden="true">
      <span class="counselor-portal-card__face">
        <img v-if="!imageFailed" :src="author.avatar" alt="" @error="imageFailed = true">
        <span v-else class="counselor-portal-card__fallback">{{ author.name.slice(0, 1) }}</span>
      </span>
    </span>
    <span class="counselor-portal-card__copy">
      <strong>听导员的话</strong>
      <small>生活推荐 · 成长答疑</small>
    </span>
    <span class="counselor-portal-card__arrow" aria-hidden="true">↗</span>
  </RouterLink>
</template>

<style scoped>
.counselor-portal-card { min-height:106px; display:flex; align-items:center; gap:14px; padding:20px 18px; border:1px solid #e4dff0; border-radius:6px; color:#25324b; text-decoration:none; background:linear-gradient(125deg,#fbf8fe,#f5f7fe); transition:border-color .2s,box-shadow .2s; }
.counselor-portal-card:hover { border-color:#b9add5; box-shadow:0 6px 20px #5247740b; }
.counselor-portal-card:focus-visible { outline:2px solid var(--iwiki-primary); outline-offset:3px; }
.counselor-portal-card__portrait { width:48px; height:48px; flex:none; position:relative; border-radius:50%; background:#eee6f7; box-shadow:0 0 0 4px #fff; overflow:hidden; }
.counselor-portal-card__face { position:absolute; inset:0; }
.counselor-portal-card__face img { width:100%; height:100%; object-fit:cover; display:block; }
.counselor-portal-card__fallback { display:grid; place-items:center; height:100%; color:#65507e; font-size:20px; }
.counselor-portal-card__copy { min-width:0; }
.counselor-portal-card__copy strong { display:block; font-size:18px; font-weight:650; letter-spacing:-.025em; white-space:nowrap; }
.counselor-portal-card__copy small { display:block; margin-top:7px; color:#8990a5; font-size:11px; }
.counselor-portal-card__arrow { margin-left:auto; color:#9580b7; font-size:21px; }
@media(max-width:1150px) and (min-width:901px){.counselor-portal-card{padding:17px 14px;gap:11px}.counselor-portal-card__copy strong{font-size:17px}.counselor-portal-card__portrait{width:40px;height:40px}.counselor-portal-card__arrow{font-size:18px}}
@media(prefers-reduced-motion:reduce){.counselor-portal-card,.counselor-portal-card__face{transition:none}}
</style>
