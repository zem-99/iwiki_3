<template>
  <div class="heritage-notes">
    <div class="page-header">
      <div>
        <h1>注意事项</h1>
        <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
      </div>
      <button class="btn-primary" @click="openCompose">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        {{ currentPost ? '编辑帖子' : '发布帖子' }}
      </button>
    </div>

    <div v-if="loading" class="loading">加载中...</div>

    <div v-else-if="viewingPost" class="post-detail">
      <button class="btn-ghost back-btn" @click="viewingPost = null; load()">← 返回列表</button>
      <h2 class="post-title">{{ viewingPost.title }}</h2>
      <div class="post-meta">
        <span class="post-author">{{ viewingPost.author_name || '匿名' }}</span>
        <span class="post-time">{{ formatTime(viewingPost.created_at) }}</span>
      </div>
      <div class="post-body" v-html="renderedBody"></div>
      <div class="post-actions">
        <button class="btn-ghost" @click="editPost(viewingPost)">编辑</button>
        <button class="btn-danger" @click="deletePost(viewingPost)">删除</button>
      </div>
    </div>

    <div v-else>
      <div v-if="posts.length === 0" class="empty">
        <p>暂无帖子</p>
      </div>

      <div v-else class="post-list">
        <div v-for="post in posts" :key="post.id" class="post-item" @click="viewPost(post)">
          <div class="post-item-title">{{ post.title }}</div>
          <div class="post-item-meta">
            <span>{{ post.author_name || '匿名' }}</span>
            <span>{{ formatTime(post.created_at) }}</span>
          </div>
        </div>
      </div>
    </div>

    <div v-if="composing" class="dialog-mask" @click.self="composing = false">
      <div class="dialog compose-dialog">
        <h3>{{ currentPost ? '编辑帖子' : '发布新帖' }}</h3>
        <div class="form-group">
          <label>标题 *</label>
          <input v-model="form.title" placeholder="例如：与 XX 公司对接要注意" />
        </div>
        <div class="form-group">
          <label>正文 *</label>
          <textarea v-model="form.content" rows="14" placeholder="记录你的经验和注意事项..."></textarea>
        </div>
        <div class="form-actions">
          <button class="btn-ghost" @click="composing = false; currentPost = null">取消</button>
          <button class="btn-primary" :disabled="submitting" @click="submit">
            {{ submitting ? '提交中...' : '发布' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { apiRequest } from '@/services/api';

interface NotePost {
  id: number;
  title: string;
  content: string;
  author_name?: string;
  created_at: number;
  updated_at: number;
}

const posts = ref<NotePost[]>([]);
const loading = ref(false);
const composing = ref(false);
const submitting = ref(false);
const currentPost = ref<NotePost | null>(null);
const viewingPost = ref<NotePost | null>(null);

const form = ref({ title: '', content: '' });

const subtitle = computed(() => posts.value.length ? `共 ${posts.value.length} 条帖子` : '');

const renderedBody = computed(() => {
  if (!viewingPost.value) return '';
  return (viewingPost.value.content || '').replace(/\n/g, '<br/>');
});

const formatTime = (ts: number) => {
  if (!ts) return '';
  const d = new Date(typeof ts === 'number' ? ts * 1000 : ts);
  return d.toLocaleString('zh-CN');
};

const load = async () => {
  loading.value = true;
  try {
    const data = await apiRequest<NotePost[]>('/heritage/notes');
    posts.value = data;
  } finally {
    loading.value = false;
  }
};

onMounted(load);

const openCompose = () => {
  form.value = { title: currentPost.value?.title || '', content: currentPost.value?.content || '' };
  composing.value = true;
};

const viewPost = (post: NotePost) => {
  viewingPost.value = post;
};

const editPost = (post: NotePost) => {
  currentPost.value = post;
  openCompose();
};

const submit = async () => {
  if (!form.value.title.trim() || !form.value.content.trim()) {
    alert('标题和正文不能为空'); return;
  }
  submitting.value = true;
  try {
    if (currentPost.value) {
      await apiRequest(`/heritage/notes/${currentPost.value.id}`, {
        method: 'PUT',
        body: JSON.stringify(form.value)
      });
    } else {
      await apiRequest('/heritage/notes', {
        method: 'POST',
        body: JSON.stringify(form.value)
      });
    }
    composing.value = false;
    currentPost.value = null;
    load();
  } finally {
    submitting.value = false;
  }
};

const deletePost = async (post: NotePost) => {
  if (!confirm(`确定删除帖子「${post.title}」吗？`)) return;
  try {
    await apiRequest(`/heritage/notes/${post.id}`, { method: 'DELETE' });
    viewingPost.value = null;
    load();
  } catch (e: any) {
    alert(e?.message || '删除失败');
  }
};
</script>

<style scoped>
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
.page-header h1 { margin: 0; font-size: 22px; color: var(--v-text-primary, #1f2328); }
.subtitle { margin: 4px 0 0; font-size: 13px; color: var(--v-text-secondary, #57606a); }
.btn-primary { background: var(--v-primary-color, #2f81f7); color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; display: inline-flex; align-items: center; gap: 6px; }
.btn-primary:hover { opacity: 0.9; }
.btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-ghost { background: transparent; border: 1px solid var(--v-border-color, #e1e4e8); padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; }
.btn-ghost:hover { background: var(--v-hover-bg, rgba(0,0,0,0.04)); }
.btn-danger { background: #d73a49; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; }
.btn-danger:hover { opacity: 0.9; }
.loading, .empty { text-align: center; padding: 60px 20px; color: var(--v-text-secondary, #57606a); }

.post-list { display: flex; flex-direction: column; gap: 0; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 6px; overflow: hidden; }
.post-item { padding: 14px 18px; border-bottom: 1px solid var(--v-border-color, #e1e4e8); cursor: pointer; transition: background 0.15s; }
.post-item:last-child { border-bottom: none; }
.post-item:hover { background: var(--v-hover-bg, #f6f8fa); }
.post-item-title { font-size: 15px; font-weight: 500; color: var(--v-text-primary, #1f2328); margin-bottom: 6px; }
.post-item-meta { font-size: 12px; color: var(--v-text-secondary, #57606a); display: flex; gap: 12px; }

.post-detail { padding: 8px 0; }
.back-btn { margin-bottom: 16px; }
.post-title { font-size: 22px; margin: 0 0 10px; color: var(--v-text-primary, #1f2328); }
.post-meta { display: flex; gap: 14px; font-size: 13px; color: var(--v-text-secondary, #57606a); margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid var(--v-border-color, #e1e4e8); }
.post-body { font-size: 15px; line-height: 1.8; color: var(--v-text-primary, #1f2328); white-space: pre-wrap; word-break: break-word; }
.post-actions { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--v-border-color, #e1e4e8); display: flex; gap: 8px; }

.dialog-mask { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 100; }
.dialog { background: #fff; border-radius: 8px; width: 560px; max-width: 90vw; max-height: 90vh; overflow-y: auto; padding: 24px; }
.dialog h3 { margin: 0 0 16px; font-size: 18px; }
.compose-dialog textarea { font-family: inherit; }
.form-group { margin-bottom: 14px; }
.form-group label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 6px; color: var(--v-text-primary, #1f2328); }
.form-group input, .form-group textarea { width: 100%; padding: 8px 10px; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 4px; font-size: 14px; box-sizing: border-box; background: #fff; resize: vertical; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
</style>