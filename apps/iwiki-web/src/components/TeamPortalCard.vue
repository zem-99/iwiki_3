<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <RouterLink
    to="/competition/square"
    class="team-portal-card"
    data-team-entry
  >
    <span class="team-portal-card__portrait" aria-hidden="true">
      <span class="team-portal-card__face">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/></svg>
      </span>
    </span>
    <span class="team-portal-card__copy">
      <strong>组队模块</strong>
      <small>找队友 · 发起招募</small>
    </span>
    <span class="team-portal-card__arrow" aria-hidden="true">↗</span>
  </RouterLink>
</template>

<style scoped>
.team-portal-card { min-height:106px; display:flex; align-items:center; gap:14px; padding:20px 18px; border:1px solid #e4dff0; border-radius:6px; color:#25324b; text-decoration:none; background:linear-gradient(125deg,#fbf8fe,#f5f7fe); transition:border-color .2s,box-shadow .2s; }
.team-portal-card:hover { border-color:#b9add5; box-shadow:0 6px 20px #5247740b; }
.team-portal-card:focus-visible { outline:2px solid var(--iwiki-primary); outline-offset:3px; }
.team-portal-card__portrait { width:48px; height:48px; flex:none; position:relative; border-radius:50%; background:#eee6f7; box-shadow:0 0 0 4px #fff; overflow:hidden; }
.team-portal-card__face { position:absolute; inset:0; display:grid; place-items:center; color:#65507e; }
.team-portal-card__face svg { width:28px; height:28px; }
.team-portal-card__copy { min-width:0; }
.team-portal-card__copy strong { display:block; font-size:18px; font-weight:650; letter-spacing:-.025em; white-space:nowrap; }
.team-portal-card__copy small { display:block; margin-top:7px; color:#8990a5; font-size:11px; }
.team-portal-card__arrow { margin-left:auto; color:#9580b7; font-size:21px; }
@media(max-width:1150px) and (min-width:901px){.team-portal-card{padding:17px 14px;gap:11px}.team-portal-card__copy strong{font-size:17px}.team-portal-card__portrait{width:40px;height:40px}.team-portal-card__arrow{font-size:18px}}
@media(prefers-reduced-motion:reduce){.team-portal-card,.team-portal-card__face{transition:none}}
</style>
