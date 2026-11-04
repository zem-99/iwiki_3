<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <section class="student-affairs" aria-labelledby="student-affairs-title">
    <header>
      <p class="student-affairs__eyebrow">CAMPUS / ORGANIZATIONS</p>
      <h1 id="student-affairs-title">党团学工板块</h1>
      <p class="student-affairs__lead">组织传承与党团事务，从这里进入。</p>
    </header>
    <nav class="student-affairs__entries" aria-label="党团学工入口">
      <RouterLink class="student-affairs__entry" to="/bluehub">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="5" r="3"/><circle cx="5" cy="19" r="3"/><circle cx="19" cy="19" r="3"/><path d="M12 8v4M5 16v-4h14v4"/></svg>
        <strong>组织库</strong>
        <span>组织图谱、传承资料与工作足迹</span>
        <span class="student-affairs__action">进入组织库 →</span>
      </RouterLink>
      <RouterLink class="student-affairs__entry" to="/party">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 3v18M5 4h13l-2.5 4L18 12H5"/></svg>
        <strong>党团板块</strong>
        <span>党团组织、活动与培养记录</span>
        <span class="student-affairs__action">进入党团板块 →</span>
      </RouterLink>
    </nav>
  </section>
</template>

<style scoped>
.student-affairs { width:min(880px,100%); box-sizing:border-box; margin:0 auto; padding:56px 24px 80px; color:var(--iwiki-fg,#18233d); }
.student-affairs__eyebrow { margin:0 0 14px; font-size:11px; letter-spacing:.12em; color:var(--iwiki-muted-fg,#77849a); }
h1 { margin:0; font-size:32px; letter-spacing:-.03em; }
.student-affairs__lead { margin:14px 0 0; font-size:14px; line-height:1.8; color:var(--iwiki-muted-fg,#77849a); }
.student-affairs__entries { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:20px; margin-top:32px; }
.student-affairs__entry { display:flex; flex-direction:column; align-items:flex-start; gap:14px; padding:30px; border:1px solid var(--iwiki-border,#dce3ee); border-radius:12px; color:inherit; text-decoration:none; background:var(--iwiki-card,#fff); transition:border-color .15s,box-shadow .15s; }
.student-affairs__entry:hover { border-color:var(--iwiki-primary,#2864df); box-shadow:0 8px 24px #20446a0b; }
.student-affairs__entry:focus-visible { outline:3px solid var(--iwiki-primary,#2864df); outline-offset:4px; }
.student-affairs__entry svg { width:32px; height:32px; color:var(--iwiki-primary,#2864df); margin-bottom:12px; }
.student-affairs__entry strong { font-size:23px; }
.student-affairs__entry>span { font-size:13px; line-height:1.8; color:var(--iwiki-muted-fg,#77849a); }
.student-affairs__entry .student-affairs__action { margin-top:16px; color:var(--iwiki-primary,#2864df); font-weight:600; }
@media(max-width:600px) { .student-affairs { padding:30px 16px 48px; } h1 { font-size:27px; } .student-affairs__entries { grid-template-columns:1fr; gap:14px; margin-top:24px; } .student-affairs__entry { padding:24px; } }
@media(prefers-reduced-motion:reduce) { .student-affairs__entry { transition:none; } }
</style>
