<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <section class="growth" aria-labelledby="growth-title">
    <header>
      <p class="growth__eyebrow">同学们走过的路</p>
      <h1 id="growth-title">学生成长经验库</h1>
      <p class="growth__intro">从真实经历出发，找到适合自己的下一步。</p>
    </header>
    <RouterLink class="growth-topic" to="/growth/postgraduate">
      <span class="growth-topic__icon" aria-hidden="true">↗</span>
      <span class="growth-topic__content">
        <span class="growth-topic__category">升学经验</span>
        <strong>保研：从准备到去向选择</strong>
        <span>准备路径、面试经历、常见问题与往届去向，保留完整原帖和来源。</span>
        <span class="growth-topic__meta">30 篇原帖 · 42 篇经验文章 · 46 条 FAQ</span>
      </span>
      <span class="growth-topic__arrow" aria-hidden="true">→</span>
    </RouterLink>
    <RouterLink class="growth-topic growth-topic--career" to="/growth/career">
      <span class="growth-topic__icon" aria-hidden="true">↗</span>
      <span class="growth-topic__content">
        <span class="growth-topic__category">就业经验</span>
        <strong>实习与求职</strong>
        <span>从方向选择、简历投递到面试、入职与工程成长，阅读同学们的完整经历和原帖讨论。</span>
        <span class="growth-topic__meta">9 个板块 · 51 篇经验文章 · 60 条 FAQ</span>
      </span>
      <span class="growth-topic__arrow" aria-hidden="true">→</span>
    </RouterLink>
  </section>
</template>

<style scoped>
.growth { width: min(100%, 1040px); margin: 0 auto; padding: 36px 32px 88px; }
.growth__eyebrow { color: #577c3d; font-size: 13px; margin: 0 0 12px; }
.growth h1 { font-size: clamp(26px, 3vw, 36px); font-weight: 650; margin: 0; }
.growth__intro { margin: 14px 0 36px; color: var(--iwiki-fg-secondary); font-size: 15px; }
.growth-topic { display: flex; align-items: flex-start; gap: 24px; padding: 32px; border: 1px solid #dfe9d5; border-radius: 22px; background: #f3f7ee; text-decoration: none; color: var(--iwiki-fg); }
.growth-topic__icon { display: grid; place-items: center; flex: 0 0 56px; height: 56px; border-radius: 15px; background: #fff; color: #577c3d; font-size: 30px; }
.growth-topic__content { display: flex; flex: 1; flex-direction: column; gap: 12px; min-width: 0; font-size: 14px; line-height: 1.7; color: var(--iwiki-fg-secondary); }
.growth-topic__content strong { font-size: 24px; color: var(--iwiki-fg); line-height: 1.4; }
.growth-topic__category { color: #577c3d; font-size: 13px; }
.growth-topic__meta { margin-top: 8px; font-size: 12px; }
.growth-topic__arrow { font-size: 26px; color: #577c3d; }
.growth-topic:hover { border-color: #577c3d; }
.growth-topic + .growth-topic { margin-top: 20px; }
.growth a:focus-visible { outline: 3px solid var(--iwiki-primary); outline-offset: 4px; }
@media (max-width: 600px) { .growth { padding: 24px 20px 88px; } .growth-topic { padding: 24px; gap: 16px; flex-wrap: wrap; } .growth-topic__content { flex-basis: calc(100% - 72px); } .growth-topic__content strong { font-size: 20px; } .growth-topic__arrow { display: none; } }
</style>
