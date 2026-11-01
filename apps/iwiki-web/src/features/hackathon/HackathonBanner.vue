<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <section class="hackathon-banner" aria-label="软件工程学院赛事优秀作品展">
    <RouterLink
      :to="{ name: 'hackathon' }"
      class="hackathon-banner__link"
      aria-label="浏览软件工程学院赛事优秀作品展"
      data-hackathon-banner
    >
      <span class="hackathon-banner__title">
        <span class="hackathon-banner__eyebrow">软件工程学院</span>
        <strong>赛事优秀作品展</strong>
      </span>
      <span class="hackathon-banner__button" aria-hidden="true">
        <span>进入展厅</span><span class="hackathon-banner__arrow">↗</span>
      </span>
    </RouterLink>
  </section>
</template>

<style scoped>
.hackathon-banner {
  position: relative;
  margin-top: 18px;
  overflow: hidden;
  border: 1px solid #20375d;
  border-radius: var(--iwiki-radius);
  background:
    radial-gradient(ellipse at 90% 0%, #31568a66, transparent 65%),
    linear-gradient(110deg, #101f3d, #1d3761);
  color: #f2f6ff;
}
.hackathon-banner::after {
  position: absolute;
  top: -160px;
  right: 15%;
  width: 230px;
  height: 230px;
  border: 1px solid #ffffff0a;
  border-radius: 50%;
  box-shadow: 0 0 0 28px #ffffff03, 0 0 0 56px #ffffff03;
  content: "";
  pointer-events: none;
}
.hackathon-banner__link {
  position: relative;
  z-index: 1;
  display: flex;
  min-height: 100px;
  box-sizing: border-box;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 18px 28px;
  color: inherit;
  text-decoration: none;
}
.hackathon-banner__title {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.hackathon-banner__eyebrow {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.06em;
  color: #acc0e2;
}
.hackathon-banner__title strong {
  font-family: var(--iwiki-font-display);
  font-size: 24px;
  line-height: 1.3;
  letter-spacing: -0.025em;
}
.hackathon-banner__button {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 18px;
  padding: 10px 16px;
  border: 1px solid #ffffff33;
  border-radius: 6px;
  background: #f5f8ff;
  color: #203b64;
  font-size: 12px;
  font-weight: 600;
  transition: background 0.16s;
}
.hackathon-banner__arrow {
  font-size: 16px;
  line-height: 1;
  transition: transform 0.16s;
}
.hackathon-banner__link:hover .hackathon-banner__button {
  background: #deebff;
}
.hackathon-banner__link:hover .hackathon-banner__arrow {
  transform: translate(1px, -1px);
}
.hackathon-banner__link:focus-visible {
  outline: 2px solid #cdddff;
  outline-offset: -4px;
  border-radius: inherit;
}
@media (max-width: 640px) {
  .hackathon-banner__link {
    min-height: 88px;
    gap: 12px;
    padding: 16px 18px;
  }
  .hackathon-banner__title strong {
    font-size: 20px;
  }
  .hackathon-banner__button {
    gap: 10px;
    padding: 9px 12px;
  }
}
@media (max-width: 380px) {
  .hackathon-banner__button > span:first-child {
    display: none;
  }
  .hackathon-banner__button {
    padding: 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hackathon-banner__button,
  .hackathon-banner__arrow {
    transition: none;
  }
  .hackathon-banner__link:hover .hackathon-banner__arrow {
    transform: none;
  }
}
</style>
