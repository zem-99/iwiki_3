<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { activityApi } from '@/services/activity-api';
import type { ActivityComment, ActivityTargetType } from '@/types/activity';

const props = defineProps<{ targetType: ActivityTargetType; targetId: string }>();
const emit = defineEmits<{ changed: [] }>();
const comments = ref<ActivityComment[]>([]);
const content = ref('');
const replyTo = ref<ActivityComment | null>(null);
const loading = ref(false);
const sending = ref(false);
const error = ref('');
const roots = computed(() => comments.value.filter((item) => !item.parentId));
const replies = (id: string) => comments.value.filter((item) => item.parentId === id);
const formatTime = (value: string) => new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));

async function load() {
  loading.value = true;
  error.value = '';
  try { comments.value = (await activityApi.comments(props.targetType, props.targetId)).items; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '评论加载失败'; }
  finally { loading.value = false; }
}
async function submit() {
  if (!content.value.trim() || sending.value) return;
  sending.value = true;
  error.value = '';
  try {
    await activityApi.comment(props.targetType, props.targetId, content.value, replyTo.value?.id ?? null);
    content.value = '';
    replyTo.value = null;
    await load();
    emit('changed');
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '评论发送失败'; }
  finally { sending.value = false; }
}
function reply(comment: ActivityComment) { replyTo.value = comment; content.value = ''; }
onMounted(load);
watch(() => props.targetId, load);
</script>

<template>
  <section class="comments">
    <h2>讨论 <span>{{ comments.length }}</span></h2>
    <div class="comments__composer">
      <div v-if="replyTo" class="comments__replying">回复 {{ replyTo.user.name }} <button type="button" @click="replyTo = null">取消</button></div>
      <textarea v-model="content" rows="3" maxlength="8000" placeholder="分享经验或提出问题…" />
      <div><span>{{ content.length }}/8000</span><button type="button" :disabled="!content.trim() || sending" @click="submit">{{ sending ? '发送中…' : '发表评论' }}</button></div>
    </div>
    <p v-if="error" class="comments__error">{{ error }}</p>
    <div v-if="loading" class="comments__empty">评论加载中…</div>
    <div v-else-if="!roots.length" class="comments__empty">还没有讨论，来分享第一条经验。</div>
    <div v-for="comment in roots" v-else :key="comment.id" class="comment">
      <div class="comment__avatar">{{ comment.user.name.slice(0, 1) }}</div>
      <div class="comment__body">
        <div class="comment__meta"><strong>{{ comment.user.name }}</strong><time>{{ formatTime(comment.createdAt) }}</time></div>
        <p>{{ comment.content }}</p>
        <button type="button" class="comment__reply" @click="reply(comment)">回复</button>
        <div v-for="child in replies(comment.id)" :key="child.id" class="comment comment--child">
          <div class="comment__avatar">{{ child.user.name.slice(0, 1) }}</div>
          <div class="comment__body"><div class="comment__meta"><strong>{{ child.user.name }}</strong><time>{{ formatTime(child.createdAt) }}</time></div><p>{{ child.content }}</p></div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.comments { margin-top: 28px; }
h2 { font-size: 17px; color: #1f2937; } h2 span { margin-left: 6px; color: #6b7280; font-size: 13px; font-weight: 400; }
.comments__composer { padding: 14px; border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; border: 0; outline: 0; color: #1f2937; font: inherit; font-size: 14px; line-height: 1.7; }
.comments__composer > div:last-child { display: flex; align-items: center; justify-content: space-between; color: #9ca3af; font-size: 11px; }
.comments__composer button { padding: 7px 16px; border: 0; border-radius: 7px; background: #2563eb; color: #fff; cursor: pointer; }
.comments__composer button:disabled { opacity: .45; cursor: default; }
.comments__replying { margin-bottom: 8px; color: #6b7280; font-size: 12px; }
.comments__replying button { padding: 0; margin-left: 6px; background: transparent; color: #2563eb; }
.comments__error { color: #dc2626; font-size: 13px; }
.comments__empty { padding: 32px 0; color: #9ca3af; text-align: center; font-size: 13px; }
.comment { display: flex; gap: 10px; padding: 18px 0; border-bottom: 1px solid #f3f4f6; }
.comment__avatar { width: 30px; height: 30px; flex: 0 0 30px; display: grid; place-items: center; border-radius: 50%; background: #dbeafe; color: #2563eb; font-size: 12px; }
.comment__body { flex: 1; min-width: 0; }
.comment__meta { display: flex; gap: 10px; align-items: center; }
.comment__meta strong { color: #374151; font-size: 13px; }
.comment__meta time { color: #9ca3af; font-size: 11px; }
.comment__body > p { margin: 7px 0; white-space: pre-wrap; color: #4b5563; font-size: 14px; line-height: 1.7; }
.comment__reply { padding: 0; border: 0; background: transparent; color: #2563eb; font-size: 12px; cursor: pointer; }
.comment--child { margin-top: 10px; padding: 10px; border: 0; border-radius: 8px; background: #f9fafb; }
</style>
