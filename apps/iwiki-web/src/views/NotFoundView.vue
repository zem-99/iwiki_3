<script setup lang="ts">
import { useRouter } from 'vue-router';
import ResourceNotFound from '@/components/ResourceNotFound.vue';

const router = useRouter();

function goHome() {
  router.push({ name: 'spaces' });
}
</script>

<template>
  <ResourceNotFound
    title="页面不存在"
    description="您访问的地址不存在，或链接已失效。"
  >
    <SlButton @click="goHome">返回文档首页</SlButton>
  </ResourceNotFound>
</template>
