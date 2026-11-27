<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { competitionApi } from './api';
import CompetitionIcon from './CompetitionIcon.vue';
import { dateTime, type CompetitionApplication, type CompetitionPost } from './types';

const route = useRoute();
const postId = String(route.params.postId);
const post = ref<CompetitionPost>();
const applications = ref<CompetitionApplication[]>([]);
const loading = ref(true);
const error = ref('');

async function load() {
  loading.value = true; error.value = '';
  try {
    const [detail, list] = await Promise.all([competitionApi.post(postId), competitionApi.postApplications(postId)]);
    post.value = detail;
    applications.value = list.items;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '报名汇总载入失败'; }
  finally { loading.value = false; }
}

onMounted(load);
</script>

<template>
  <section aria-labelledby="ct-signups-title">
    <header class="ct-section-head">
      <div>
        <span class="ct-eyebrow">Applications</span>
        <h1 id="ct-signups-title" class="ct-heading">报名汇总</h1>
        <p class="ct-lead">{{ post?.title || '组队帖' }} · 通过绑定问卷提交的入队申请。</p>
      </div>
      <div class="ct-sub">
        <RouterLink class="ct-button" :to="{ name: 'competition-post', params: { id: postId } }">返回组队帖</RouterLink>
        <RouterLink v-if="post?.formId" class="ct-button is-soft" :to="{ name: 'form-data', params: { id: post.formId } }">问卷数据<CompetitionIcon name="arrow" :size="13" /></RouterLink>
      </div>
    </header>

    <p v-if="error" class="ct-error" role="alert">{{ error }} <button class="ct-button is-small" @click="load">重试</button></p>
    <p v-if="loading" class="ct-count">正在载入申请…</p>
    <template v-else-if="applications.length">
      <p class="ct-count">共 {{ applications.length }} 份申请</p>
      <div class="ct-table-wrap">
        <table class="ct-table">
          <thead><tr><th>#</th><th>申请人</th><th>提交时间</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="(item, index) in applications" :key="item.id">
              <td>{{ index + 1 }}</td>
              <td>{{ item.applicantName || '匿名申请人' }}</td>
              <td>{{ dateTime(item.createdAt) }}</td>
              <td>
                <RouterLink v-if="post?.formId" class="ct-button is-small is-soft" :to="{ name: 'form-data', params: { id: post.formId }, query: { focus: item.responseId } }">查看答卷</RouterLink>
                <span v-else class="ct-count">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <div v-else class="ct-empty">
      <h2>还没有申请</h2>
      <p>组队帖上架后，同学通过报名问卷提交的申请会出现在这里。</p>
    </div>
  </section>
</template>
