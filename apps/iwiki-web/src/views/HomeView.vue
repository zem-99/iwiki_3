<script setup lang="ts">
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';

const router = useRouter();
const wiki = useWikiStore();
</script>

<template>
  <section class="hero">
    <div class="hero__blobs" aria-hidden="true">
      <div class="hero__blob hero__blob--1" />
      <div class="hero__blob hero__blob--2" />
      <div class="hero__blob hero__blob--3" />
    </div>

    <div class="hero__content">
      <h1 class="hero__title iwiki-animate-in">
        集知识库与文档于一体的
        <span class="hero__highlight">协作平台</span>
      </h1>
      <p class="hero__desc iwiki-animate-in iwiki-animate-in-delay-1">
        沉淀实训方案、架构设计与 API 文档。与 TQPD、Deploy 解耦，专注写作与阅读体验。
      </p>
      <div class="hero__actions iwiki-animate-in iwiki-animate-in-delay-2">
        <SlButton size="lg" @click="router.push({ name: 'spaces' })">浏览文档</SlButton>
        <SlButton size="lg" variant="secondary" @click="router.push({ name: 'spaces' })">开始写作</SlButton>
      </div>
    </div>
  </section>

  <section class="iwiki-container home-recent">
    <h2 class="home-recent__title">最近更新</h2>
    <div class="home-recent__grid">
      <DocCard
        v-for="page in wiki.hotPages.slice(0, 4)"
        :key="page.id"
        :page="page"
        :space="wiki.getSpace(page.spaceId)"
        @click="router.push({ name: 'page', params: { spaceId: page.spaceId, pageId: page.id } })"
      />
    </div>
  </section>
</template>

<script lang="ts">
import DocCard from '@/components/DocCard.vue';
export default { components: { DocCard } };
</script>

<style scoped>
.hero {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: calc(100vh - var(--iwiki-header-h));
  padding: 3rem 1.5rem;
  text-align: center;
  overflow: hidden;
}
.hero__blobs { position: absolute; inset: 0; pointer-events: none; }
.hero__blob {
  position: absolute;
  border-radius: 50%;
  filter: blur(60px);
  opacity: 0.5;
  animation: iwiki-float 12s ease-in-out infinite;
}
.hero__blob--1 {
  width: 320px; height: 320px;
  background: #c7d2fe;
  top: 10%; left: 15%;
}
.hero__blob--2 {
  width: 280px; height: 280px;
  background: #ddd6fe;
  bottom: 15%; right: 10%;
  animation-delay: -4s;
}
.hero__blob--3 {
  width: 200px; height: 200px;
  background: #bfdbfe;
  top: 50%; left: 50%;
  transform: translate(-50%, -50%);
  animation-delay: -8s;
}
.hero__content { position: relative; z-index: 1; max-width: 42rem; }
.hero__title {
  font-size: clamp(1.75rem, 4vw, 2.5rem);
  font-weight: 700;
  letter-spacing: -0.03em;
  line-height: 1.2;
  margin: 0 0 1rem;
}
.hero__highlight {
  background: linear-gradient(135deg, #60a5fa, var(--iwiki-primary));
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}
.hero__desc {
  font-size: 1.125rem;
  color: var(--iwiki-muted-fg);
  margin: 0 0 2rem;
  line-height: 1.6;
}
.hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  justify-content: center;
}
.home-recent {
  padding-bottom: 4rem;
}
.home-recent__title {
  font-size: 1.125rem;
  font-weight: 600;
  margin: 0 0 1.25rem;
  letter-spacing: -0.01em;
}
.home-recent__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 1.25rem;
}
</style>
