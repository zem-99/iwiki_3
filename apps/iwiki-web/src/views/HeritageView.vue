<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { heritageApi, fileUrl, type HeritagePlan, type HeritageMethod, type HeritageNote, type HeritageMedia, type HeritageMethodType } from '@/services/heritage';
import { ACTIVITY_TYPES, HOST_DEPTS } from '@/constants/heritage';
import { useWikiStore } from '@/stores/wiki';

type Category = 'plans' | 'methods' | 'notes' | 'media';
type PlansDimension = 'activity' | 'dept';
type MediaDimension = 'activity' | 'dept';

const wiki = useWikiStore();

const category = ref<Category>('plans');
const plansDim = ref<PlansDimension>('activity');
const plansSel = ref<string>(ACTIVITY_TYPES[0]);
const mediaDim = ref<MediaDimension>('activity');
const mediaSel = ref<string>(ACTIVITY_TYPES[0]);
const mediaActivity = ref<string>('');
const methodTypeSel = ref<string>('');
const expanded = ref<Record<string, boolean>>({ plans: true, methods: true, notes: false, media: true });

const plans = ref<HeritagePlan[]>([]);
const methodTypes = ref<HeritageMethodType[]>([]);
const methods = ref<HeritageMethod[]>([]);
const notes = ref<HeritageNote[]>([]);
const media = ref<HeritageMedia[]>([]);

const loading = ref(false);
const errorMsg = ref('');

const uploadProgress = ref<Record<string, number>>({});
const modalOpen = ref(false);
type ModalType = 'plan' | 'method' | 'methodType' | 'note' | 'media' | null;

const modalType = ref<ModalType>(null);
const modalTarget = ref<HeritagePlan | HeritageMethod | HeritageNote | null>(null);

const planForm = ref({ title: '' as string, activity_type: ACTIVITY_TYPES[0] as string, host_dept: HOST_DEPTS[0] as string, file_id: '' as string, package_id: '' as string });
const methodForm = ref({ title: '' as string, type_id: '' as string, file_id: '' as string, package_id: '' as string });
const methodTypeName = ref('');
const noteForm = ref({ title: '' as string, content: '' as string });
const mediaForm = ref({ activity_type: ACTIVITY_TYPES[0] as string, host_dept: HOST_DEPTS[0] as string, activity_name: '' as string, media_type: 'image' as 'image' | 'video', file_id: '' as string, package_id: '' as string });

const activeFilePreview = ref<string | null>(null);
const activeFileName = ref('');

function toggleExpand(key: string) {
  expanded.value[key] = !expanded.value[key];
}

function selectCat(c: Category) {
  category.value = c;
  mediaActivity.value = '';
  loadAll();
}

function handleCategoryClick(c: Category) {
  selectCat(c);
  toggleExpand(c);
}

function switchPlansDim(d: PlansDimension) {
  plansDim.value = d;
  plansSel.value = d === 'activity' ? ACTIVITY_TYPES[0] : HOST_DEPTS[0];
  loadPlans();
}

function switchMediaDim(d: MediaDimension) {
  mediaDim.value = d;
  mediaSel.value = d === 'activity' ? ACTIVITY_TYPES[0] : HOST_DEPTS[0];
  mediaActivity.value = '';
  loadMedia();
}

const planCategories = computed(() => plansDim.value === 'activity' ? ACTIVITY_TYPES : HOST_DEPTS);
const mediaCategories = computed(() => mediaDim.value === 'activity' ? ACTIVITY_TYPES : HOST_DEPTS);

const mediaActivities = computed(() => {
  const names = new Set<string>();
  media.value.forEach(m => names.add(m.activity_name));
  return Array.from(names);
});

async function loadPlans() {
  loading.value = true;
  try {
    if (plansDim.value === 'activity') {
      const res = await heritageApi.getPlansByActivity(plansSel.value);
      plans.value = res.items;
    } else {
      const res = await heritageApi.getPlansByDept(plansSel.value);
      plans.value = res.items;
    }
  } catch (e: any) { errorMsg.value = e.message; } finally { loading.value = false; }
}

async function loadMethods() {
  loading.value = true;
  try {
    const typesRes = await heritageApi.getMethodTypes();
    methodTypes.value = typesRes.items;
    if (!methodTypeSel.value && typesRes.items.length) {
      methodTypeSel.value = typesRes.items[0].id;
    }
    if (methodTypeSel.value) {
      const res = await heritageApi.getMethodsByType(methodTypeSel.value);
      methods.value = res.items;
    } else {
      methods.value = [];
    }
  } catch (e: any) { errorMsg.value = e.message; } finally { loading.value = false; }
}

async function loadNotes() {
  loading.value = true;
  try {
    const res = await heritageApi.getNotes();
    notes.value = res.items;
  } catch (e: any) { errorMsg.value = e.message; } finally { loading.value = false; }
}

async function loadMedia() {
  loading.value = true;
  try {
    let res;
    if (mediaDim.value === 'activity') {
      res = await heritageApi.getMediaByActivity(mediaSel.value);
    } else {
      res = await heritageApi.getMediaByDept(mediaSel.value);
    }
    media.value = res.items;
    if (mediaActivity.value) {
      media.value = media.value.filter(m => m.activity_name === mediaActivity.value);
    }
  } catch (e: any) { errorMsg.value = e.message; } finally { loading.value = false; }
}

function loadAll() {
  errorMsg.value = '';
  if (category.value === 'plans') loadPlans();
  else if (category.value === 'methods') loadMethods();
  else if (category.value === 'notes') loadNotes();
  else if (category.value === 'media') loadMedia();
}

onMounted(loadAll);

watch([plansSel, plansDim], loadPlans);
watch(methodTypeSel, loadMethods);
watch([mediaSel, mediaDim, mediaActivity], loadMedia);

function fileTypeLabel(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    pdf: 'PDF', doc: 'DOC', docx: 'DOCX', xls: 'XLS', xlsx: 'XLSX',
    ppt: 'PPT', pptx: 'PPTX', zip: 'ZIP', rar: 'RAR', '7z': '7Z',
    png: 'PNG', jpg: 'JPG', jpeg: 'JPEG', gif: 'GIF', mp4: 'MP4', mov: 'MOV',
  };
  return map[ext] || ext.toUpperCase() || 'FILE';
}

function openPreview(fileId: string, name: string) {
  activeFilePreview.value = fileId;
  activeFileName.value = name;
}

function closePreview() {
  activeFilePreview.value = null;
}

function downloadFile(fileId: string | null | undefined, name: string) {
  if (!fileId) return;
  const a = document.createElement('a');
  a.href = fileUrl(fileId);
  a.download = name;
  a.click();
}

function openModal(type: ModalType, target: any = null) {
  modalType.value = type;
  modalTarget.value = target;
  if (type === 'plan') {
    if (target) {
      planForm.value = { title: target.title, activity_type: target.activity_type, host_dept: target.host_dept, file_id: target.file_id, package_id: target.package_id || '' };
    } else {
      planForm.value = { title: '', activity_type: plansSel.value, host_dept: HOST_DEPTS[0], file_id: '', package_id: '' };
    }
  } else if (type === 'method') {
    methodForm.value = { title: '', type_id: methodTypeSel.value, file_id: '', package_id: '' };
  } else if (type === 'methodType') {
    methodTypeName.value = '';
  } else if (type === 'note') {
    noteForm.value = target ? { title: target.title, content: target.content } : { title: '', content: '' };
  } else if (type === 'media') {
    mediaForm.value = {
      activity_type: mediaSel.value, host_dept: HOST_DEPTS[0],
      activity_name: mediaActivity.value || '', media_type: 'image',
      file_id: '', package_id: '',
    };
  }
  modalOpen.value = true;
}

function closeModal() {
  modalOpen.value = false;
  modalType.value = null;
  modalTarget.value = null;
}

async function handleFileInput(e: Event, field: 'file_id' | 'package_id', form: any, key: string) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  uploadProgress.value[key] = 0;
  try {
    const res = await heritageApi.uploadFile(file, (p) => { uploadProgress.value[key] = p; });
    const target = form.value ?? form;
    target[field] = res.filename;
  } catch (err: any) {
    errorMsg.value = '上传失败: ' + err.message;
  } finally {
    delete uploadProgress.value[key];
  }
}

async function submitModal() {
  try {
    if (modalType.value === 'plan') {
      if (!planForm.value.title || !planForm.value.file_id) { errorMsg.value = '请填写标题并上传资料'; return; }
      await heritageApi.createPlan(planForm.value);
      closeModal(); loadPlans();
    } else if (modalType.value === 'method') {
      if (!methodForm.value.title || !methodForm.value.file_id) { errorMsg.value = '请填写标题并上传资料'; return; }
      await heritageApi.createMethod(methodForm.value);
      closeModal(); loadMethods();
    } else if (modalType.value === 'methodType') {
      if (!methodTypeName.value.trim()) { errorMsg.value = '请填写类型名称'; return; }
      const res = await heritageApi.createMethodType(methodTypeName.value.trim());
      closeModal();
      methodTypeSel.value = res.item.id;
      await loadMethods();
    } else if (modalType.value === 'note') {
      if (!noteForm.value.title.trim()) { errorMsg.value = '请填写标题'; return; }
      if (modalTarget.value) {
        await heritageApi.updateNote(modalTarget.value.id, noteForm.value);
      } else {
        await heritageApi.createNote(noteForm.value);
      }
      closeModal(); loadNotes();
    } else if (modalType.value === 'media') {
      if (!mediaForm.value.activity_name.trim() || !mediaForm.value.file_id) { errorMsg.value = '请填写活动名称并上传文件'; return; }
      await heritageApi.createMedia(mediaForm.value);
      closeModal(); loadMedia();
    }
    errorMsg.value = '';
  } catch (e: any) { errorMsg.value = e.message; }
}

async function deleteItem(type: string, id: string) {
  if (!confirm('确定删除？')) return;
  try {
    if (type === 'plan') await heritageApi.deletePlan(id);
    else if (type === 'method') await heritageApi.deleteMethod(id);
    else if (type === 'note') await heritageApi.deleteNote(id);
    else if (type === 'media') await heritageApi.deleteMedia(id);
    loadAll();
  } catch (e: any) { errorMsg.value = e.message; }
}

async function deleteMethodType(id: string) {
  if (!confirm('删除该类型会同时删除其下所有工作方法资料，确定？')) return;
  try {
    await heritageApi.deleteMethodType(id);
    methodTypeSel.value = '';
    loadMethods();
  } catch (e: any) { errorMsg.value = e.message; }
}
</script>

<template>
  <div class="heritage">
    <aside class="heritage__sidebar">
      <div class="heritage__sidebar-title">组织工作传承库</div>

      <div class="htree">
        <button class="htree__node htree__node--parent" :class="{ active: category === 'plans' }" @click="handleCategoryClick('plans')">
          <span class="htree__caret" :class="{ open: expanded.plans }">▸</span>
          <span>策划案</span>
        </button>
        <template v-if="expanded.plans && category === 'plans'">
          <div class="htree__switch">
            <button :class="{ on: plansDim === 'activity' }" @click="switchPlansDim('activity')">按活动类型</button>
            <button :class="{ on: plansDim === 'dept' }" @click="switchPlansDim('dept')">按主办部门</button>
          </div>
          <button
            v-for="c in planCategories" :key="c"
            class="htree__node htree__node--leaf"
            :class="{ active: plansSel === c }"
            @click="plansSel = c"
          >{{ c }}</button>
        </template>

        <button class="htree__node htree__node--parent" :class="{ active: category === 'methods' }" @click="handleCategoryClick('methods')">
          <span class="htree__caret" :class="{ open: expanded.methods }">▸</span>
          <span>工作方法</span>
        </button>
        <template v-if="expanded.methods && category === 'methods'">
          <button
            v-for="t in methodTypes" :key="t.id"
            class="htree__node htree__node--leaf"
            :class="{ active: methodTypeSel === t.id }"
            @click="methodTypeSel = t.id"
          >{{ t.name }}</button>
          <button class="htree__node htree__node--add" @click="openModal('methodType')">+ 新增类型</button>
        </template>

        <button class="htree__node htree__node--parent" :class="{ active: category === 'notes' }" @click="selectCat('notes')">
          <span class="htree__caret" :class="{ open: expanded.notes }">▸</span>
          <span>注意事项</span>
        </button>

        <button class="htree__node htree__node--parent" :class="{ active: category === 'media' }" @click="handleCategoryClick('media')">
          <span class="htree__caret" :class="{ open: expanded.media }">▸</span>
          <span>影像记录</span>
        </button>
        <template v-if="expanded.media && category === 'media'">
          <div class="htree__switch">
            <button :class="{ on: mediaDim === 'activity' }" @click="switchMediaDim('activity')">按活动类型</button>
            <button :class="{ on: mediaDim === 'dept' }" @click="switchMediaDim('dept')">按主办部门</button>
          </div>
          <button
            v-for="c in mediaCategories" :key="c"
            class="htree__node htree__node--leaf"
            :class="{ active: mediaSel === c }"
            @click="mediaSel = c; mediaActivity = ''"
          >{{ c }}</button>
        </template>
      </div>
    </aside>

    <main class="heritage__content">
      <header class="hcontent__header">
        <div class="hcontent__title">
          <template v-if="category === 'plans'">
            <strong>策划案</strong>
            <span class="hcontent__breadcrumb"> / {{ plansDim === 'activity' ? '按活动类型' : '按主办部门' }} / {{ plansSel }}</span>
          </template>
          <template v-else-if="category === 'methods'">
            <strong>工作方法</strong>
            <span v-if="methodTypeSel" class="hcontent__breadcrumb"> / {{ methodTypes.find(t => t.id === methodTypeSel)?.name }}</span>
          </template>
          <template v-else-if="category === 'notes'">
            <strong>注意事项</strong>
          </template>
          <template v-else-if="category === 'media'">
            <strong>影像记录</strong>
            <span class="hcontent__breadcrumb"> / {{ mediaDim === 'activity' ? '按活动类型' : '按主办部门' }} / {{ mediaSel }}</span>
            <template v-if="mediaActivity">
              <span class="hcontent__breadcrumb"> / {{ mediaActivity }}</span>
            </template>
          </template>
        </div>
        <div class="hcontent__actions">
          <template v-if="category === 'media' && mediaActivities.length > 0 && !mediaActivity">
            <select v-model="mediaActivity" class="hcontent__select">
              <option value="">全部活动</option>
              <option v-for="a in mediaActivities" :key="a" :value="a">{{ a }}</option>
            </select>
          </template>
          <button
            v-if="(category === 'plans') || (category === 'methods' && methodTypeSel) || category === 'notes' || category === 'media'"
            class="btn btn-primary"
            @click="openModal(category === 'media' ? 'media' : (category === 'notes' ? 'note' : (category === 'methods' ? 'method' : 'plan')))"
          >+ 新增</button>
        </div>
      </header>

      <div v-if="errorMsg" class="hcontent__error">{{ errorMsg }}</div>
      <div v-if="loading" class="hcontent__loading">加载中...</div>

      <template v-else-if="category === 'plans'">
        <div v-if="plans.length === 0" class="hcontent__empty">
          <p>暂无资料</p>
          <button class="btn btn-primary" @click="openModal('plan')">+ 新增策划案</button>
        </div>
        <div v-else class="card-grid">
          <div v-for="p in plans" :key="p.id" class="card" @click="openPreview(p.file_id, p.title)">
            <div class="card__thumb card__thumb--generic" :style="{ borderColor: fileUrl(p.file_id) }">
              <span class="file-badge">{{ fileTypeLabel(p.file_id) }}</span>
            </div>
            <div class="card__body">
              <div class="card__title" :title="p.title">{{ p.title }}</div>
              <div class="card__meta">
                <span>{{ p.activity_type }}</span> · <span>{{ p.host_dept }}</span>
              </div>
              <div class="card__actions" @click.stop>
                <button class="btn btn-sm" @click="downloadFile(p.file_id, p.title)">下载</button>
                <button v-if="p.package_id" class="btn btn-sm" @click="downloadFile(p.package_id, p.title + '-资料包.zip')">下载资料包</button>
                <button class="btn btn-sm btn-danger" @click="deleteItem('plan', p.id)">删除</button>
              </div>
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="category === 'methods'">
        <div v-if="!methodTypeSel" class="hcontent__empty"><p>请先选择一种工作方法类型</p></div>
        <div v-else-if="methods.length === 0" class="hcontent__empty">
          <p>暂无资料</p>
          <button class="btn btn-primary" @click="openModal('method')">+ 新增资料</button>
        </div>
        <div v-else class="card-grid">
          <div v-for="m in methods" :key="m.id" class="card" @click="openPreview(m.file_id, m.title)">
            <div class="card__thumb card__thumb--generic">
              <span class="file-badge">{{ fileTypeLabel(m.file_id) }}</span>
            </div>
            <div class="card__body">
              <div class="card__title" :title="m.title">{{ m.title }}</div>
              <div class="card__meta">{{ m.author_name || '—' }} · {{ new Date(m.updated_at).toLocaleDateString() }}</div>
              <div class="card__actions" @click.stop>
                <button class="btn btn-sm" @click="downloadFile(m.file_id, m.title)">下载</button>
                <button v-if="m.package_id" class="btn btn-sm" @click="downloadFile(m.package_id, m.title + '-资料包.zip')">下载资料包</button>
                <button class="btn btn-sm btn-danger" @click="deleteItem('method', m.id)">删除</button>
              </div>
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="category === 'notes'">
        <div v-if="notes.length === 0" class="hcontent__empty">
          <p>暂无帖子</p>
          <button class="btn btn-primary" @click="openModal('note')">+ 发布注意事项</button>
        </div>
        <div v-else class="note-list">
          <div v-for="n in notes" :key="n.id" class="note-item" @click="openPreview('', n.title)">
            <div class="note-item__main">
              <div class="note-item__title">{{ n.title }}</div>
              <div v-if="n.content" class="note-item__preview">{{ n.content.replace(/[#*\n]/g, ' ').slice(0, 100) }}{{ n.content.length > 100 ? '...' : '' }}</div>
              <div class="note-item__meta">
                <span>{{ n.author_name || '匿名' }}</span>
                <span>{{ new Date(n.created_at).toLocaleString() }}</span>
              </div>
            </div>
            <div class="note-item__actions" @click.stop>
              <button class="btn btn-sm" @click="openModal('note', n)">编辑</button>
              <button class="btn btn-sm btn-danger" @click="deleteItem('note', n.id)">删除</button>
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="category === 'media'">
        <div v-if="media.length === 0" class="hcontent__empty">
          <p>暂无影像资料</p>
          <button class="btn btn-primary" @click="openModal('media')">+ 新增影像</button>
        </div>
        <div v-else class="media-grid">
          <div v-for="m in media" :key="m.id" class="media-card" @click="openPreview(m.file_id, m.activity_name)">
            <div v-if="m.media_type === 'image'" class="media-card__thumb" :style="{ backgroundImage: `url(${fileUrl(m.file_id)})` }"></div>
            <div v-else class="media-card__thumb media-card__thumb--video">
              <video :src="fileUrl(m.file_id)" preload="metadata"></video>
              <span class="video-badge">▶ 视频</span>
            </div>
            <div class="media-card__body">
              <div class="media-card__title">{{ m.activity_name }}</div>
              <div class="card__actions" @click.stop>
                <button class="btn btn-sm" @click="downloadFile(m.file_id, m.activity_name)">下载</button>
                <button v-if="m.package_id" class="btn btn-sm" @click="downloadFile(m.package_id, m.activity_name + '.zip')">下载全部资料</button>
                <button class="btn btn-sm btn-danger" @click="deleteItem('media', m.id)">删除</button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </main>

    <div v-if="activeFilePreview" class="preview-overlay" @click.self="closePreview">
      <button class="preview-close" @click="closePreview">×</button>
      <div class="preview-container">
        <template v-if="/\.(png|jpe?g|gif|webp)$/i.test(activeFileName)">
          <img :src="fileUrl(activeFilePreview)" :alt="activeFileName" />
        </template>
        <template v-else-if="/\.(mp4|mov|webm|ogg)$/i.test(activeFileName)">
          <video :src="fileUrl(activeFilePreview)" controls></video>
        </template>
        <template v-else-if="/\.(pdf)$/i.test(activeFileName)">
          <iframe :src="fileUrl(activeFilePreview)" class="preview-iframe"></iframe>
        </template>
        <template v-else>
          <div class="preview-fallback">
            <p>{{ activeFileName }}</p>
            <button class="btn btn-primary" @click="downloadFile(activeFilePreview, activeFileName)">下载文件</button>
          </div>
        </template>
      </div>
    </div>

    <div v-if="modalOpen" class="modal-overlay" @click.self="closeModal">
      <div class="modal">
        <header class="modal__header">
          <span v-if="modalType === 'plan'">{{ modalTarget ? '编辑策划案' : '新增策划案' }}</span>
          <span v-else-if="modalType === 'method'">新增工作方法资料</span>
          <span v-else-if="modalType === 'methodType'">新增工作方法类型</span>
          <span v-else-if="modalType === 'note'">{{ modalTarget ? '编辑注意事项' : '发布注意事项' }}</span>
          <span v-else-if="modalType === 'media'">新增影像</span>
          <button class="modal__close" @click="closeModal">×</button>
        </header>
        <div class="modal__body">
          <div v-if="modalType === 'plan'">
            <label>名称<input v-model="planForm.title" placeholder="策划案名称" /></label>
            <div class="form-row">
              <label>活动类型
                <select v-model="planForm.activity_type">
                  <option v-for="a in ACTIVITY_TYPES" :key="a" :value="a">{{ a }}</option>
                </select>
              </label>
              <label>主办部门
                <select v-model="planForm.host_dept">
                  <option v-for="d in HOST_DEPTS" :key="d" :value="d">{{ d }}</option>
                </select>
              </label>
            </div>
            <label>资料文件（必填）
              <input type="file" @change="(e) => handleFileInput(e, 'file_id', planForm, 'plan-main')" />
              <div v-if="uploadProgress['plan-main'] != null" class="progress-bar"><div :style="{ width: uploadProgress['plan-main'] + '%' }"></div></div>
              <div v-if="planForm.file_id" class="file-done">✓ 已上传</div>
            </label>
            <label>资料压缩包（可选）
              <input type="file" @change="(e) => handleFileInput(e, 'package_id', planForm, 'plan-pkg')" />
              <div v-if="uploadProgress['plan-pkg'] != null" class="progress-bar"><div :style="{ width: uploadProgress['plan-pkg'] + '%' }"></div></div>
              <div v-if="planForm.package_id" class="file-done">✓ 已上传</div>
            </label>
          </div>

          <div v-else-if="modalType === 'method'">
            <label>名称<input v-model="methodForm.title" placeholder="资料名称" /></label>
            <label>方法类型
              <select v-model="methodForm.type_id">
                <option v-for="t in methodTypes" :key="t.id" :value="t.id">{{ t.name }}</option>
              </select>
            </label>
            <label>资料文件（必填）
              <input type="file" @change="(e) => handleFileInput(e, 'file_id', methodForm, 'method-main')" />
              <div v-if="uploadProgress['method-main'] != null" class="progress-bar"><div :style="{ width: uploadProgress['method-main'] + '%' }"></div></div>
              <div v-if="methodForm.file_id" class="file-done">✓ 已上传</div>
            </label>
            <label>资料压缩包（可选）
              <input type="file" @change="(e) => handleFileInput(e, 'package_id', methodForm, 'method-pkg')" />
              <div v-if="uploadProgress['method-pkg'] != null" class="progress-bar"><div :style="{ width: uploadProgress['method-pkg'] + '%' }"></div></div>
            </label>
          </div>

          <div v-else-if="modalType === 'methodType'">
            <label>类型名称<input v-model="methodTypeName" placeholder="例如：场地申请流程" /></label>
          </div>

          <div v-else-if="modalType === 'note'">
            <label>标题<input v-model="noteForm.title" placeholder="例如：与 XX 公司对接要注意" /></label>
            <label>正文（支持 Markdown）
              <textarea v-model="noteForm.content" rows="10" placeholder="注意事项正文..."></textarea>
            </label>
          </div>

          <div v-else-if="modalType === 'media'">
            <div class="form-row">
              <label>活动类型
                <select v-model="mediaForm.activity_type">
                  <option v-for="a in ACTIVITY_TYPES" :key="a" :value="a">{{ a }}</option>
                </select>
              </label>
              <label>主办部门
                <select v-model="mediaForm.host_dept">
                  <option v-for="d in HOST_DEPTS" :key="d" :value="d">{{ d }}</option>
                </select>
              </label>
            </div>
            <label>具体活动名称<input v-model="mediaForm.activity_name" placeholder="例如：2025 年春季社会实践" /></label>
            <label>文件类型
              <select v-model="mediaForm.media_type">
                <option value="image">图片</option>
                <option value="video">视频</option>
              </select>
            </label>
            <label>{{ mediaForm.media_type === 'image' ? '图片' : '视频' }}文件（必填）
              <input type="file" @change="(e) => handleFileInput(e, 'file_id', mediaForm, 'media-main')" />
              <div v-if="uploadProgress['media-main'] != null" class="progress-bar"><div :style="{ width: uploadProgress['media-main'] + '%' }"></div></div>
              <div v-if="mediaForm.file_id" class="file-done">✓ 已上传</div>
            </label>
            <label>活动影像压缩包（可选）
              <input type="file" @change="(e) => handleFileInput(e, 'package_id', mediaForm, 'media-pkg')" />
              <div v-if="uploadProgress['media-pkg'] != null" class="progress-bar"><div :style="{ width: uploadProgress['media-pkg'] + '%' }"></div></div>
            </label>
          </div>

          <div v-if="errorMsg" class="form-error">{{ errorMsg }}</div>
        </div>
        <footer class="modal__footer">
          <button class="btn" @click="closeModal">取消</button>
          <button class="btn btn-primary" @click="submitModal">确定</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
.heritage {
  display: flex;
  height: 100%;
  min-height: 0;
  background: var(--iwiki-bg, #fafbfc);
}

.heritage__sidebar {
  width: 240px;
  flex-shrink: 0;
  background: var(--iwiki-card, #fff);
  border-right: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  padding: 1rem 0.5rem;
  overflow-y: auto;
}

.heritage__sidebar-title {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--iwiki-fg-secondary, #6b7280);
  padding: 0 0.75rem 0.75rem;
  border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  margin-bottom: 0.5rem;
}

.htree { display: flex; flex-direction: column; gap: 0.125rem; }
.htree__node {
  display: flex; align-items: center; gap: 0.375rem;
  width: 100%;
  padding: 0.4rem 0.75rem;
  border: none; background: transparent;
  border-radius: 6px;
  font-size: 0.85rem; text-align: left;
  color: var(--iwiki-fg, #1f2329);
  cursor: pointer;
  transition: background 0.15s;
}
.htree__node:hover { background: var(--iwiki-muted, #f3f4f6); }
.htree__node.active { background: var(--iwiki-primary-soft, #eef2ff); color: var(--iwiki-primary, #4f46e5); font-weight: 500; }
.htree__node--leaf { padding-left: 1.5rem; font-size: 0.8rem; }
.htree__node--add { padding-left: 1.5rem; color: var(--iwiki-primary, #4f46e5); font-size: 0.8rem; }
.htree__caret { transition: transform 0.15s; display: inline-block; width: 0.75rem; font-size: 0.6rem; color: var(--iwiki-fg-secondary, #6b7280); }
.htree__caret.open { transform: rotate(90deg); }

.htree__switch {
  display: flex; gap: 0.25rem; padding: 0 0.75rem; margin: 0.25rem 0 0.125rem;
}
.htree__switch button {
  flex: 1;
  padding: 0.25rem 0.5rem; font-size: 0.72rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  background: transparent; border-radius: 4px;
  cursor: pointer; color: var(--iwiki-fg-secondary, #6b7280);
}
.htree__switch button.on { background: var(--iwiki-primary-soft, #eef2ff); border-color: var(--iwiki-primary, #4f46e5); color: var(--iwiki-primary, #4f46e5); }

.heritage__content {
  flex: 1; min-width: 0;
  padding: 1.25rem 1.5rem;
  overflow-y: auto;
}

.hcontent__header {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 1rem; padding-bottom: 0.75rem;
  border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
}
.hcontent__title strong { font-size: 1.1rem; }
.hcontent__breadcrumb { color: var(--iwiki-fg-secondary, #6b7280); font-size: 0.85rem; }
.hcontent__actions { display: flex; gap: 0.5rem; align-items: center; }
.hcontent__select { padding: 0.35rem 0.5rem; border-radius: 6px; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); font-size: 0.85rem; }
.hcontent__error { background: #fee2e2; color: #dc2626; padding: 0.5rem 0.75rem; border-radius: 6px; margin-bottom: 0.75rem; font-size: 0.85rem; }
.hcontent__loading { text-align: center; color: var(--iwiki-fg-secondary, #6b7280); padding: 2rem; }
.hcontent__empty { text-align: center; padding: 3rem; color: var(--iwiki-fg-secondary, #6b7280); }
.hcontent__empty p { margin-bottom: 1rem; }

.btn {
  padding: 0.45rem 0.85rem; border-radius: 6px; border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  background: var(--iwiki-card, #fff); cursor: pointer; font-size: 0.85rem;
  transition: background 0.15s;
}
.btn:hover { background: var(--iwiki-muted, #f3f4f6); }
.btn-primary { background: var(--iwiki-primary, #4f46e5); color: #fff; border-color: var(--iwiki-primary, #4f46e5); }
.btn-primary:hover { background: var(--iwiki-primary-hover, #4338ca); }
.btn-sm { padding: 0.25rem 0.5rem; font-size: 0.75rem; }
.btn-danger { color: #dc2626; border-color: #fecaca; background: #fff; }
.btn-danger:hover { background: #fef2f2; }

.card-grid {
  display: grid; gap: 1rem;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
}
.card {
  background: var(--iwiki-card, #fff); border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px; overflow: hidden; cursor: pointer;
  transition: box-shadow 0.15s, transform 0.15s;
  display: flex; flex-direction: column;
}
.card:hover { box-shadow: 0 4px 12px rgba(0,0,0,0.08); transform: translateY(-1px); }
.card__thumb {
  height: 140px; background: var(--iwiki-muted, #f3f4f6);
  display: flex; align-items: center; justify-content: center;
}
.card__thumb--generic { background: linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%); }
.file-badge {
  background: var(--iwiki-primary, #4f46e5); color: #fff; padding: 0.35rem 0.75rem;
  border-radius: 4px; font-size: 0.75rem; font-weight: 600; letter-spacing: 0.5px;
}
.card__body { padding: 0.75rem; display: flex; flex-direction: column; gap: 0.35rem; flex: 1; }
.card__title { font-weight: 500; font-size: 0.9rem; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.card__meta { font-size: 0.75rem; color: var(--iwiki-fg-secondary, #6b7280); }
.card__actions { display: flex; gap: 0.25rem; flex-wrap: wrap; margin-top: auto; }

.note-list { display: flex; flex-direction: column; gap: 0.5rem; }
.note-item {
  display: flex; justify-content: space-between; align-items: flex-start;
  padding: 0.85rem 1rem; background: var(--iwiki-card, #fff);
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px; cursor: pointer;
  transition: background 0.15s;
}
.note-item:hover { background: var(--iwiki-muted, #f9fafb); }
.note-item__main { flex: 1; min-width: 0; }
.note-item__title { font-weight: 500; margin-bottom: 0.25rem; }
.note-item__preview { font-size: 0.8rem; color: var(--iwiki-fg-secondary, #6b7280); margin-bottom: 0.35rem; }
.note-item__meta { font-size: 0.72rem; color: var(--iwiki-fg-secondary, #6b7280); display: flex; gap: 1rem; }
.note-item__actions { display: flex; gap: 0.25rem; flex-shrink: 0; margin-left: 0.75rem; }

.media-grid {
  display: grid; gap: 1rem;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
}
.media-card {
  background: var(--iwiki-card, #fff); border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px; overflow: hidden; cursor: pointer;
  transition: box-shadow 0.15s, transform 0.15s;
}
.media-card:hover { box-shadow: 0 4px 12px rgba(0,0,0,0.08); transform: translateY(-1px); }
.media-card__thumb {
  height: 160px; background: var(--iwiki-muted, #f3f4f6);
  background-size: cover; background-position: center;
  position: relative;
}
.media-card__thumb--video video { width: 100%; height: 100%; object-fit: cover; }
.video-badge {
  position: absolute; bottom: 0.35rem; right: 0.35rem;
  background: rgba(0,0,0,0.6); color: #fff; padding: 0.15rem 0.5rem;
  border-radius: 3px; font-size: 0.7rem;
}
.media-card__body { padding: 0.65rem; }
.media-card__title { font-size: 0.85rem; font-weight: 500; margin-bottom: 0.35rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.preview-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.85);
  display: flex; align-items: center; justify-content: center;
  z-index: 1000;
}
.preview-close {
  position: absolute; top: 1rem; right: 1rem; font-size: 2rem;
  background: transparent; border: none; color: #fff; cursor: pointer;
  width: 2.5rem; height: 2.5rem; border-radius: 50%;
}
.preview-close:hover { background: rgba(255,255,255,0.15); }
.preview-container { max-width: 90vw; max-height: 85vh; display: flex; flex-direction: column; align-items: center; }
.preview-container img, .preview-container video { max-width: 100%; max-height: 80vh; border-radius: 4px; }
.preview-iframe { width: 85vw; height: 80vh; border: none; background: #fff; border-radius: 4px; }
.preview-fallback { color: #fff; text-align: center; padding: 2rem; }

.modal-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.5);
  display: flex; align-items: center; justify-content: center;
  z-index: 999;
}
.modal {
  background: var(--iwiki-card, #fff); border-radius: 12px;
  width: 520px; max-width: 92vw; max-height: 88vh;
  display: flex; flex-direction: column; overflow: hidden;
  box-shadow: 0 20px 60px rgba(0,0,0,0.25);
}
.modal__header {
  display: flex; justify-content: space-between; align-items: center;
  padding: 1rem 1.25rem; border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  font-weight: 600;
}
.modal__close {
  background: transparent; border: none; font-size: 1.5rem; cursor: pointer;
  color: var(--iwiki-fg-secondary, #6b7280); line-height: 1;
}
.modal__body { padding: 1.25rem; overflow-y: auto; display: flex; flex-direction: column; gap: 0.85rem; }
.modal__body label { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.85rem; color: var(--iwiki-fg-secondary, #6b7280); }
.modal__body input, .modal__body select, .modal__body textarea {
  padding: 0.45rem 0.6rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 6px; font-size: 0.85rem; background: var(--iwiki-bg, #fafbfc);
  color: var(--iwiki-fg, #1f2329);
}
.modal__body textarea { resize: vertical; min-height: 120px; font-family: inherit; }
.form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
.progress-bar { height: 4px; background: var(--iwiki-muted, #f3f4f6); border-radius: 2px; overflow: hidden; }
.progress-bar > div { height: 100%; background: var(--iwiki-primary, #4f46e5); transition: width 0.2s; }
.file-done { color: #059669; font-size: 0.8rem; }
.form-error { background: #fee2e2; color: #dc2626; padding: 0.5rem 0.75rem; border-radius: 6px; font-size: 0.8rem; }
.modal__footer {
  display: flex; justify-content: flex-end; gap: 0.5rem;
  padding: 0.85rem 1.25rem; border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb);
}

@media (max-width: 900px) {
  .heritage__sidebar { width: 180px; padding: 0.75rem 0.25rem; }
  .heritage__content { padding: 1rem; }
  .card-grid { grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); }
  .media-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .form-row { grid-template-columns: 1fr; }
}
</style>