<template>
  <div class="heritage-media">
    <div class="page-header">
      <div>
        <h1>{{ title }}</h1>
        <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
      </div>
      <button v-if="selectedEvent" class="btn-primary" @click="showAddDialog = true">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        上传影像
      </button>
    </div>

    <div v-if="!hasCategory" class="empty">
      <p>请先从左侧选择活动类型或主办部门</p>
    </div>

    <template v-else>
      <div class="section-title">选择具体活动</div>
      <div v-if="loadingEvents" class="loading">加载中...</div>
      <div v-else-if="events.length === 0" class="empty-inline">
        <p>暂无活动</p>
      </div>
      <div v-else class="event-list">
        <button
          v-for="ev in events"
          :key="ev.id"
          class="event-chip"
          :class="{ active: selectedEventId === ev.id }"
          @click="selectEvent(ev)"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
          {{ ev.name }}
        </button>
        <button class="event-chip new" @click="showAddEventDialog = true">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          新活动
        </button>
      </div>

      <div v-if="selectedEvent" class="media-header">
        <h3>{{ selectedEvent.name }}</h3>
        <a v-if="selectedEvent.archive_url" :href="selectedEvent.archive_url" download class="btn-primary">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          下载全部资料
        </a>
      </div>

      <div v-if="selectedEvent">
        <div v-if="loadingMedia" class="loading">加载中...</div>
        <div v-else-if="mediaItems.length === 0" class="empty-inline">
          <p>暂无影像资料</p>
        </div>
        <div v-else class="media-grid">
          <div v-for="m in mediaItems" :key="m.id" class="media-card" @click="openMedia(m)">
            <div class="thumb-wrap">
              <img v-if="isImage(m.file_ext)" :src="m.file_url" />
              <div v-else-if="m.cover_url" class="video-cover">
                <img :src="m.cover_url" />
              </div>
              <div v-else class="video-cover placeholder-video">
                <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="#fff" stroke-width="1.5"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              </div>
              <div v-if="!isImage(m.file_ext)" class="play-badge">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="#fff"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              </div>
            </div>
            <div class="media-info">
              <span class="media-name" :title="m.name">{{ m.name }}</span>
              <a :href="m.file_url" download class="media-download" @click.stop title="下载">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              </a>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div v-if="showAddDialog" class="dialog-mask" @click.self="showAddDialog = false">
      <div class="dialog">
        <h3>上传影像</h3>
        <div class="form-group">
          <label>图片或视频（可多选）*</label>
          <input type="file" multiple accept="image/*,video/*" @change="onMediaFilesChange" />
          <div v-if="mediaFileNames.length" class="file-preview">已选 {{ mediaFileNames.length }} 个文件：{{ mediaFileNames.slice(0,3).join(', ') }}{{ mediaFileNames.length > 3 ? '...' : '' }}</div>
        </div>
        <div class="form-group">
          <label>活动影像压缩包（可选）</label>
          <input type="file" accept=".zip,.rar,.7z,.tar,.gz" @change="onArchiveChange" />
          <div v-if="form.archive_name" class="file-preview">{{ form.archive_name }}</div>
        </div>
        <div class="form-actions">
          <button class="btn-ghost" @click="showAddDialog = false">取消</button>
          <button class="btn-primary" :disabled="submitting" @click="submitMedia">
            {{ submitting ? '上传中...' : '上传' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="showAddEventDialog" class="dialog-mask" @click.self="showAddEventDialog = false">
      <div class="dialog">
        <h3>新增活动</h3>
        <div class="form-group">
          <label>活动名称 *</label>
          <input v-model="newEventName" placeholder="例如：2025 年迎新晚会" @keyup.enter="createEvent" />
        </div>
        <div class="form-actions">
          <button class="btn-ghost" @click="showAddEventDialog = false">取消</button>
          <button class="btn-primary" :disabled="!newEventName.trim()" @click="createEvent">创建</button>
        </div>
      </div>
    </div>

    <div v-if="previewItem" class="lightbox" @click="previewItem = null">
      <template v-if="isImage(previewItem.file_ext)">
        <img :src="previewItem.file_url" />
      </template>
      <template v-else>
        <video controls :src="previewItem.file_url" @click.stop></video>
      </template>
      <button class="lb-close">✕</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiRequest } from '@/services/api';
import { ACTIVITY_TYPES, DEPARTMENTS } from '@/composables/useHeritage';
import { useUploadApi, UploadedFile } from '@/composables/useUploadApi';

const route = useRoute();
const router = useRouter();
const { uploadFile, uploadImage, uploadArchive } = useUploadApi();

interface EventItem {
  id: number;
  name: string;
  activity_type?: string;
  department?: string;
  archive_url?: string;
}
interface MediaItem {
  id: number;
  event_id: number;
  name: string;
  file_url: string;
  file_ext: string;
  file_size: number;
  cover_url?: string;
  is_video: number;
}

const events = ref<EventItem[]>([]);
const mediaItems = ref<MediaItem[]>([]);
const selectedEventId = ref<number>(0);
const selectedEvent = computed(() => events.value.find(e => e.id === selectedEventId.value) || null);

const loadingEvents = ref(false);
const loadingMedia = ref(false);
const showAddDialog = ref(false);
const showAddEventDialog = ref(false);
const submitting = ref(false);
const newEventName = ref('');
const previewItem = ref<MediaItem | null>(null);

const form = ref({ archive_url: '', archive_name: '' });
const pendingMediaFiles = ref<File[]>([]);
const mediaFileNames = computed(() => pendingMediaFiles.value.map(f => f.name));

const hasCategory = computed(() => {
  return !!(route.query.activity_type || route.query.department);
});

const title = computed(() => {
  const at = route.query.activity_type as string;
  const dp = route.query.department as string;
  if (at) return `影像记录 · ${at}`;
  if (dp) return `影像记录 · ${dp}`;
  return '影像记录';
});
const subtitle = computed(() => selectedEvent.value ? `${selectedEvent.value.name} · ${mediaItems.value.length} 个文件` : '');

const isImage = (ext: string) => ['jpg','jpeg','png','gif','bmp','webp','svg'].includes((ext || '').toLowerCase());

const loadEvents = async () => {
  if (!hasCategory.value) { events.value = []; return; }
  loadingEvents.value = true;
  try {
    const params = new URLSearchParams();
    if (route.query.activity_type) params.set('activity_type', route.query.activity_type as string);
    if (route.query.department) params.set('department', route.query.department as string);
    const data = await apiRequest<EventItem[]>(`/heritage/events?${params.toString()}`);
    events.value = data;
    if (events.value.length && !selectedEventId.value) {
      selectEvent(events.value[0]);
    } else if (selectedEventId.value) {
      const stillExists = events.value.find(e => e.id === selectedEventId.value);
      if (!stillExists) selectedEventId.value = events.value[0]?.id || 0;
    }
  } finally {
    loadingEvents.value = false;
  }
};

const loadMedia = async () => {
  if (!selectedEventId.value) { mediaItems.value = []; return; }
  loadingMedia.value = true;
  try {
    const data = await apiRequest<MediaItem[]>(`/heritage/media?event_id=${selectedEventId.value}`);
    mediaItems.value = data;
  } finally {
    loadingMedia.value = false;
  }
};

const selectEvent = (ev: EventItem) => {
  selectedEventId.value = ev.id;
  loadMedia();
};

onMounted(async () => {
  await loadEvents();
  loadMedia();
});
watch(() => route.query, async () => {
  selectedEventId.value = 0;
  await loadEvents();
  loadMedia();
}, { deep: true });

const onMediaFilesChange = (e: Event) => {
  const files = (e.target as HTMLInputElement).files;
  if (files) pendingMediaFiles.value = Array.from(files);
};

const onArchiveChange = async (e: Event) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const data = await uploadArchive(file);
  form.value.archive_url = data.url;
  form.value.archive_name = data.name;
};

const createEvent = async () => {
  if (!newEventName.value.trim()) return;
  try {
    const body: any = { name: newEventName.value.trim() };
    if (route.query.activity_type) body.activity_type = route.query.activity_type;
    if (route.query.department) body.department = route.query.department;
    const res = await apiRequest<{ id: number }>('/heritage/events', {
      method: 'POST',
      body: JSON.stringify(body)
    });
    newEventName.value = '';
    showAddEventDialog.value = false;
    await loadEvents();
    selectedEventId.value = res.id;
    loadMedia();
  } catch (e: any) {
    alert(e?.message || '创建失败');
  }
};

const submitMedia = async () => {
  if (!selectedEventId.value) { alert('请选择活动'); return; }
  if (pendingMediaFiles.value.length === 0 && !form.value.archive_url) {
    alert('请选择要上传的文件'); return;
  }
  submitting.value = true;
  try {
    for (const f of pendingMediaFiles.value) {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      let uploaded: UploadedFile;
      if (isImage(ext)) {
        uploaded = await uploadImage(f);
      } else {
        uploaded = await uploadFile(f);
      }
      await apiRequest('/heritage/media', {
        method: 'POST',
        body: JSON.stringify({
          event_id: selectedEventId.value,
          name: f.name,
          file_url: uploaded.url,
          file_ext: ext,
          file_size: f.size,
          is_video: isImage(ext) ? 0 : 1
        })
      });
    }
    if (form.value.archive_url) {
      await apiRequest(`/heritage/events/${selectedEventId.value}/archive`, {
        method: 'PUT',
        body: JSON.stringify({ archive_url: form.value.archive_url })
      });
    }
    showAddDialog.value = false;
    pendingMediaFiles.value = [];
    form.value = { archive_url: '', archive_name: '' };
    await loadEvents();
    loadMedia();
  } finally {
    submitting.value = false;
  }
};

const openMedia = (m: MediaItem) => {
  previewItem.value = m;
};
</script>

<style scoped>
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
.page-header h1 { margin: 0; font-size: 22px; color: var(--v-text-primary, #1f2328); }
.subtitle { margin: 4px 0 0; font-size: 13px; color: var(--v-text-secondary, #57606a); }
.btn-primary { background: var(--v-primary-color, #2f81f7); color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; display: inline-flex; align-items: center; gap: 6px; }
.btn-primary:hover { opacity: 0.9; }
.btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-ghost { background: transparent; border: 1px solid var(--v-border-color, #e1e4e8); padding: 8px 16px; border-radius: 6px; cursor: pointer; }
.btn-ghost:hover { background: var(--v-hover-bg, rgba(0,0,0,0.04)); }
.loading, .empty, .empty-inline { text-align: center; padding: 40px 20px; color: var(--v-text-secondary, #57606a); }
.empty-inline { padding: 20px; }

.section-title { font-size: 13px; font-weight: 600; color: var(--v-text-secondary, #57606a); margin: 20px 0 10px; text-transform: uppercase; letter-spacing: 0.5px; }
.event-list { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.event-chip { display: inline-flex; align-items: center; gap: 5px; padding: 7px 14px; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 20px; background: #fff; font-size: 13px; color: var(--v-text-primary, #1f2328); cursor: pointer; transition: all 0.15s; }
.event-chip:hover { background: var(--v-hover-bg, #f6f8fa); }
.event-chip.active { background: var(--v-primary-color, #2f81f7); color: #fff; border-color: var(--v-primary-color, #2f81f7); }
.event-chip.new { border-style: dashed; color: var(--v-text-secondary, #57606a); }
.event-chip.new:hover { border-color: var(--v-primary-color, #2f81f7); color: var(--v-primary-color, #2f81f7); }

.media-header { display: flex; justify-content: space-between; align-items: center; margin: 20px 0 14px; padding: 12px 0; border-bottom: 1px solid var(--v-border-color, #e1e4e8); }
.media-header h3 { margin: 0; font-size: 16px; color: var(--v-text-primary, #1f2328); }

.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px; }
.media-card { background: #fff; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 8px; overflow: hidden; cursor: pointer; transition: transform 0.15s, box-shadow 0.15s; }
.media-card:hover { transform: translateY(-2px); box-shadow: 0 4px 16px rgba(0,0,0,0.08); }
.thumb-wrap { position: relative; width: 100%; height: 150px; background: #000; overflow: hidden; }
.thumb-wrap img, .video-cover img { width: 100%; height: 100%; object-fit: cover; }
.video-cover { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #1a1a1a; }
.placeholder-video svg { opacity: 0.6; }
.play-badge { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.25); pointer-events: none; }
.media-info { padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.media-name { font-size: 13px; color: var(--v-text-primary, #1f2328); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.media-download { color: var(--v-text-secondary, #57606a); text-decoration: none; display: inline-flex; align-items: center; padding: 4px; border-radius: 4px; }
.media-download:hover { background: var(--v-hover-bg, #f0f0f0); color: var(--v-primary-color, #2f81f7); }

.lightbox { position: fixed; inset: 0; background: rgba(0,0,0,0.9); z-index: 200; display: flex; align-items: center; justify-content: center; cursor: zoom-out; }
.lightbox img, .lightbox video { max-width: 90vw; max-height: 90vh; object-fit: contain; cursor: default; }
.lb-close { position: absolute; top: 20px; right: 24px; background: transparent; color: #fff; border: none; font-size: 24px; cursor: pointer; }

.dialog-mask { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 100; }
.dialog { background: #fff; border-radius: 8px; width: 480px; max-width: 90vw; max-height: 90vh; overflow-y: auto; padding: 24px; }
.dialog h3 { margin: 0 0 16px; font-size: 18px; }
.form-group { margin-bottom: 14px; }
.form-group label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 6px; color: var(--v-text-primary, #1f2328); }
.form-group input { width: 100%; padding: 8px 10px; border: 1px solid var(--v-border-color, #e1e4e8); border-radius: 4px; font-size: 14px; box-sizing: border-box; background: #fff; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.file-preview { margin-top: 6px; font-size: 12px; color: var(--v-text-secondary, #57606a); }
</style>