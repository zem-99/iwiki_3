<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { HOME_SECTIONS, resolveHomeDestination, type HomeSection } from '@/constants/home-sections';

const router = useRouter();
const wiki = useWikiStore();
const notice = ref<HTMLDialogElement>();
const pendingSection = ref<HomeSection>();

function openSection(section: HomeSection) {
  const destination = resolveHomeDestination(section.key, wiki.getRootSharedSpaces());
  if (destination) {
    void router.push(destination);
    return;
  }
  pendingSection.value = section;
  notice.value?.showModal();
}
</script>

<template>
  <section class="home" aria-label="iWiki 四大知识板块">
    <h1 class="home__sr-only">iWiki 首页</h1>
    <button class="home__qa" type="button" @click="router.push('/qa')" aria-label="进入 QA 广场">
      <span class="home__qa-icon" aria-hidden="true">Q<span>↗</span></span><span><strong>QA 广场</strong><small>从阅读中的疑问开始，一起找到答案</small></span><span class="home__qa-arrow" aria-hidden="true">→</span>
    </button>
    <button class="home__military" type="button" aria-label="进入军理学习" @click="router.push('/military')">
      <span class="home__military-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 20 6v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m12 7 1.3 2.8 3.1.4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3.1-.4L12 7Z"/></svg></span>
      <span class="home__military-copy"><strong>军理学习</strong><small>选择题刷题 · 历年真题 · 复习资料</small></span>
      <span class="home__military-cta" aria-hidden="true">开始学习 <span>→</span></span>
    </button>
    <div class="home__grid">
      <button
        v-for="section in HOME_SECTIONS"
        :key="section.key"
        type="button"
        class="home-card"
        :class="`home-card--${section.key}`"
        :aria-label="section.title"
        @click="openSection(section)"
      >
        <span class="home-card__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
            <path v-for="(path, index) in section.icon.paths" :key="index" :d="path" />
            <circle v-for="(circle, index) in section.icon.circles" :key="`circle-${index}`" :cx="circle.cx" :cy="circle.cy" :r="circle.r" />
          </svg>
        </span>
        <span class="home-card__title">{{ section.title }}</span>
        <span class="home-card__description">{{ section.description }}</span>
        <span class="home-card__arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
      </button>
    </div>
    <dialog ref="notice" class="home-notice" aria-labelledby="home-notice-title" aria-describedby="home-notice-description">
      <h2 id="home-notice-title">{{ pendingSection?.title }}</h2>
      <p id="home-notice-description">这个板块的内容正在筹备，开放后可以从这里进入。</p>
      <form method="dialog"><button class="home-notice__close" type="submit" autofocus>知道了</button></form>
    </dialog>
  </section>
</template>

<style scoped>
.home__military{width:min(100%,1040px);margin:0 auto 24px;min-height:100px;box-sizing:border-box;display:flex;align-items:center;gap:20px;padding:22px 30px;border:1px solid #cbd9f5;border-radius:18px;background:linear-gradient(110deg,#e9efff,#f4f7ff 72%,#edf4ff);color:var(--iwiki-fg);font:inherit;text-align:left;cursor:pointer;transition:transform .18s,box-shadow .18s}.home__military-icon{display:grid;place-items:center;width:54px;height:54px;flex:none;border-radius:15px;background:#fff;color:#3567d5}.home__military-icon svg{width:31px;height:31px}.home__military-copy strong{display:block;font-size:22px;margin-bottom:6px}.home__military-copy small{display:block;color:var(--iwiki-fg-secondary);font-size:14px;line-height:1.6}.home__military-cta{display:flex;align-items:center;gap:15px;margin-left:auto;flex:none;font-size:13px;font-weight:600;color:#3567d5}.home__military-cta span{font-size:24px}.home__military:hover{transform:translateY(-2px);box-shadow:0 8px 22px #415ca112}.home__military:focus-visible{outline:3px solid var(--iwiki-primary);outline-offset:4px}
@media(max-width:600px){.home__military{padding:18px;gap:14px;min-height:94px;margin-bottom:18px}.home__military-copy strong{font-size:20px}.home__military-copy small{font-size:12px}.home__military-icon{width:44px;height:44px}.home__military-cta{font-size:0;gap:0}}
@media(min-width:601px) and (max-height:850px){.home__military{min-height:86px;padding:15px 24px;margin-bottom:18px}.home__military-icon{width:48px;height:48px}}
@media(prefers-reduced-motion:reduce){.home__military{transition:none}.home__military:hover{transform:none}}
.home__qa { width: min(100%,1040px); margin: 0 auto 24px; min-height: 106px; padding: 20px 30px; display:flex; align-items:center; gap:22px; text-align:left; border:1px solid #dbe3fb; border-radius:22px; background:linear-gradient(110deg,#f1f4ff,#f6f9ff 65%,#eef8fb); color:var(--iwiki-fg); cursor:pointer; transition:transform .18s,box-shadow .18s; }
.home__qa:hover { transform:translateY(-2px); box-shadow:0 8px 22px #415ca112; }
.home__qa:focus-visible { outline:3px solid var(--iwiki-primary); outline-offset:4px; }
.home__qa strong { display:block; font-size:22px; margin-bottom:6px; }
.home__qa small { color:var(--iwiki-fg-secondary); font-size:14px; }
.home__qa-icon { width:58px; height:58px; border-radius:18px; background:#e1e8ff; color:#4464c8; display:grid; place-content:center; font-size:32px; font-weight:700; position:relative; }
.home__qa-icon span { position:absolute; right:6px; bottom:5px; font-size:17px; }
.home__qa-arrow { margin-left:auto; color:#4464c8; font-size:24px; }
@media(max-width:600px){ .home__qa{padding:18px;gap:14px;min-height:100px}.home__qa small{font-size:12px}.home__qa strong{font-size:20px} }

.home {
  flex: 1;
  display: grid;
  align-content: center;
  padding: clamp(28px, 5vw, 72px);
  padding-bottom: 72px;
  background: var(--iwiki-card);
}
.home__sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.home__grid {
  width: min(100%, 1040px);
  margin-inline: auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
}
.home-card {
  --section-color: #335fc2;
  --section-tint: #f0f4ff;
  --section-border: #dce6fa;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: 254px;
  padding: 32px;
  border: 1px solid var(--section-border);
  border-radius: 22px;
  background: var(--section-tint);
  color: var(--iwiki-fg);
  text-align: left;
  font-family: var(--iwiki-font);
  cursor: pointer;
  transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;
}
.home-card--courses { --section-color: #167a80; --section-tint: #eef8f7; --section-border: #d5ebe8; }
.home-card--growth { --section-color: #577c3d; --section-tint: #f3f7ee; --section-border: #e0ead5; }
.home-card--student-work { --section-color: #ad683a; --section-tint: #fcf4ed; --section-border: #f0e0d3; }
.home-card__icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin-bottom: 26px;
  border-radius: 17px;
  background: #fff;
  color: var(--section-color);
}
.home-card__icon svg { width: 34px; height: 34px; }
.home-card__title {
  padding-right: 30px;
  font-family: var(--iwiki-font-display);
  font-size: clamp(22px, 2vw, 28px);
  font-weight: 650;
  letter-spacing: -.04em;
  line-height: 1.45;
}
.home-card__description {
  margin-top: 8px;
  padding-right: 20px;
  font-size: 14px;
  line-height: 1.65;
  color: var(--iwiki-fg-secondary);
}
.home-card__arrow {
  position: absolute;
  right: 28px;
  top: 36px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--section-color);
  transition: transform 180ms ease;
}
.home-card__arrow svg { width: 24px; height: 24px; }
@media (hover: hover) {
  .home-card:hover { transform: translateY(-4px); border-color: var(--section-color); box-shadow: 0 12px 28px rgb(31 35 41 / 6%); }
  .home-card:hover .home-card__arrow { transform: translateX(4px); }
}
.home-card:focus-visible, .home-notice__close:focus-visible { outline: 3px solid var(--iwiki-primary); outline-offset: 4px; }
.home-notice {
  width: min(420px, calc(100% - 40px));
  padding: 28px;
  border: 1px solid var(--iwiki-border);
  border-radius: 18px;
  color: var(--iwiki-fg);
  box-shadow: 0 20px 60px rgb(31 35 41 / 18%);
}
.home-notice::backdrop { background: rgb(31 35 41 / 30%); }
.home-notice h2 { margin: 0 0 12px; font-size: 20px; }
.home-notice p { margin: 0 0 24px; color: var(--iwiki-fg-secondary); font-size: 14px; line-height: 1.7; }
.home-notice form { display: flex; justify-content: flex-end; }
.home-notice__close { padding: 8px 16px; border: 0; border-radius: 7px; background: var(--iwiki-primary); color: #fff; font: inherit; cursor: pointer; }
@media (min-width: 601px) and (max-height: 850px) {
  .home { padding: 24px; }
  .home__qa { min-height: 88px; padding: 15px 24px; margin-bottom: 18px; }
  .home__qa-icon { width: 52px; height: 52px; }
  .home__grid { gap: 18px; }
  .home-card { min-height: 185px; padding: 24px; }
  .home-card__icon { width: 48px; height: 48px; margin-bottom: 14px; }
  .home-card__icon svg { width: 28px; height: 28px; }
  .home-card__title { font-size: 23px; }
}
@media (max-width: 600px) {
  .home { padding: 20px 18px 72px; align-content: start; }
  .home__grid { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .home-card { min-height: 192px; padding: 24px; border-radius: 18px; }
  .home-card__icon { width: 48px; height: 48px; margin-bottom: 16px; border-radius: 13px; }
  .home-card__icon svg { width: 28px; height: 28px; }
  .home-card__title { font-size: 22px; }
  .home-card__description { font-size: 13px; margin-top: 6px; }
  .home-card__arrow { top: 28px; right: 22px; }
}
@media (prefers-reduced-motion: reduce) {
  .home-card, .home-card__arrow { transition: none; }
  .home-card:hover, .home-card:hover .home-card__arrow { transform: none; }
}
</style>
