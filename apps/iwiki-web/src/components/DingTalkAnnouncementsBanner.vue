<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <section class="announcements-banner" aria-label="钉钉公告栏">
    <RouterLink
      to="/flows/activities"
      class="announcements-banner__link"
      aria-label="查看钉钉公告栏"
      data-announcements-banner
    >
      <span class="announcements-banner__title">
        <span class="announcements-banner__eyebrow">学院通知与活动</span>
        <strong>钉钉公告栏</strong>
      </span>
      <span class="announcements-banner__button" aria-hidden="true">
        <span>查看公告</span><span class="announcements-banner__arrow">↗</span>
      </span>
    </RouterLink>
  </section>
</template>

<style scoped>
.announcements-banner {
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
.announcements-banner::after {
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
.announcements-banner__link {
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
.announcements-banner__title {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.announcements-banner__eyebrow {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.06em;
  color: #acc0e2;
}
.announcements-banner__title strong {
  font-family: var(--iwiki-font-display);
  font-size: 24px;
  line-height: 1.3;
  letter-spacing: -0.025em;
}
.announcements-banner__button {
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
.announcements-banner__arrow {
  font-size: 16px;
  line-height: 1;
  transition: transform 0.16s;
}
.announcements-banner__link:hover .announcements-banner__button {
  background: #deebff;
}
.announcements-banner__link:hover .announcements-banner__arrow {
  transform: translate(1px, -1px);
}
.announcements-banner__link:focus-visible {
  outline: 2px solid #cdddff;
  outline-offset: -4px;
  border-radius: inherit;
}
@media (max-width: 640px) {
  .announcements-banner__link {
    min-height: 88px;
    gap: 12px;
    padding: 16px 18px;
  }
  .announcements-banner__title strong {
    font-size: 20px;
  }
  .announcements-banner__button {
    gap: 10px;
    padding: 9px 12px;
  }
}
@media (max-width: 380px) {
  .announcements-banner__button > span:first-child {
    display: none;
  }
  .announcements-banner__button {
    padding: 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .announcements-banner__button,
  .announcements-banner__arrow {
    transition: none;
  }
  .announcements-banner__link:hover .announcements-banner__arrow {
    transform: none;
  }
}
</style>
