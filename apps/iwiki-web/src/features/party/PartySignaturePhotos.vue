<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { partyApi, saveBlob, type MeetingPhoto, type MeetingSignatureSelection, type SignatureCrop,
  type SavedPartySignature, type SignatureMode, type SignatureResult, type SignatureSplit } from './api';
import { usePartySession } from './store';
import PartyIcon from './PartyIcon.vue';

type Preview = SignatureResult & { original: string; processed: string };
type OutputMode = 'auto' | 'preserve';
type SignaturePhoto = MeetingPhoto & {
  source?: string;
  crop: SignatureCrop;
  mode: SignatureMode;
  outputMode: OutputMode;
  split?: SignatureSplit;
  previews: Partial<Record<SignatureMode, Preview>>;
};
type Point = [number, number];

const props = defineProps<{ meeting?: boolean }>();
const emit = defineEmits<{
  busy: [processing: boolean];
  confirm: [selection: MeetingSignatureSelection];
  attendance: [parts: MeetingSignatureSelection['attendance']];
  edit: [hasPhotos: boolean];
}>();
const session = usePartySession();
const photos = ref<SignaturePhoto[]>([]);
const secretaryId = ref('');
const currentId = ref('');
const current = computed(() => photos.value.find(item => item.id === currentId.value));
const preview = computed(() => current.value?.previews[current.value.mode]);
const output = computed(() => outputOf(current.value));
const qualityIssue = computed(() => current.value?.previews[current.value.outputMode]?.qualityIssue);
const options: Array<{ id: SignatureMode; label: string }> = [
  { id: 'auto', label: '自动处理' },
  { id: 'preserve', label: '白底保笔' },
  { id: 'grid-review', label: '格线淡化' },
  { id: 'red-review', label: '红印淡化' },
];
const labels = ['左边界', '上边界', '右边界', '下边界'];
const input = ref<HTMLInputElement>();
const busy = ref('');
const error = ref('');
const hint = ref('');
const saved = ref<SavedPartySignature | null>();
const drag = ref<{ pointerId: number; start: Point; finish: Point }>();
const touchCrop = ref(false);
const limit = props.meeting ? 5 : 4;
let mounted = true;

const ready = computed(() => photos.value.length > Number(!!secretaryId.value) &&
  photos.value.length - Number(!!secretaryId.value) <= 4 && photos.value.every(item => !!outputOf(item)));
const splitStyle = computed(() => {
  const split = current.value?.split;
  return split?.axis === 'x' ? { left: split.fraction * 100 + '%' } : { top: (split?.fraction ?? .5) * 100 + '%' };
});

watch(() => photos.value.map(item => [item.id, outputOf(item)?.id, item.split?.axis, item.split?.fraction]),
  () => { if (props.meeting) emit('edit', photos.value.length > 0); });
watch(secretaryId, () => emit('edit', photos.value.length > 0));
watch(busy, value => { if (props.meeting) emit('busy', !!value); });
watch(() => [session.state.user.id, session.state.role, session.state.localMeetingPhotos], async () => {
  if (props.meeting || !session.state.localMeetingPhotos || !session.state.user.id) return;
  saved.value = undefined;
  try { saved.value = await partyApi.savedSignature(); }
  catch (failure) { if (mounted) error.value = errorText(failure); }
}, { immediate: true });

function move(item: SignaturePhoto, offset: number) {
  const index = photos.value.indexOf(item);
  const target = index + offset;
  if (target < 0 || target >= photos.value.length) return;
  [photos.value[index], photos.value[target]] = [photos.value[target], photos.value[index]];
}

function setRole(item: SignaturePhoto, event: Event) {
  if ((event.target as HTMLSelectElement).value === 'secretary') {
    secretaryId.value = item.id;
    item.split = undefined;
  } else if (secretaryId.value === item.id) {
    secretaryId.value = '';
  }
}

function setSplit(item: SignaturePhoto, event: Event) {
  const axis = (event.target as HTMLSelectElement).value;
  item.split = axis === 'x' || axis === 'y' ? { axis, fraction: item.split?.fraction ?? .5 } : undefined;
}

function setSplitPercent(item: SignaturePhoto, event: Event) {
  const control = event.target as HTMLInputElement;
  const position = control.valueAsNumber;
  if (item.split && Number.isFinite(position) && position >= 10 && position <= 90) {
    item.split = { ...item.split, fraction: position / 100 };
  } else if (item.split) {
    control.value = String(Math.round(item.split.fraction * 100));
  }
}

function outputOf(item?: SignaturePhoto) {
  const result = item?.previews[item.outputMode];
  return result?.qualityIssue ? undefined : result;
}

function selectOutput(mode: OutputMode) {
  const item = current.value;
  if (!item?.previews[mode] || item.outputMode === mode) return;
  item.outputMode = mode;
  item.split = undefined;
  error.value = '';
  hint.value = '';
}

function confirmMeeting() {
  const secretary = outputOf(photos.value.find(item => item.id === secretaryId.value));
  if (!ready.value) return;
  const attendance = photos.value.filter(item => item.id !== secretaryId.value).map(item => ({
    id: outputOf(item)!.id, split: item.split,
  }));
  if (secretary) emit('confirm', { attendance, secretary: secretary.id });
  else emit('attendance', attendance);
}

async function storeSignature() {
  const result = output.value;
  if (!result || busy.value || !window.confirm('将此白底签名保存为本人的电子签名？')) return;
  busy.value = '正在加密保存…';
  error.value = '';
  hint.value = '';
  try {
    saved.value = await partyApi.saveSignature(result.id);
    hint.value = '已保存本人的电子签名。';
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = '';
  }
}

async function revokeSaved() {
  if (!saved.value || busy.value || !window.confirm('撤销当前签名？待生成材料需要重新确认。')) return;
  busy.value = '正在撤销…';
  error.value = '';
  hint.value = '';
  try {
    await partyApi.revokeSignature(saved.value.id);
    saved.value = null;
    hint.value = '已撤销当前签名。';
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = '';
  }
}

const shownCrop = computed<SignatureCrop>(() => {
  if (!drag.value) return current.value?.crop ?? [0, 0, 1, 1];
  const { start, finish } = drag.value;
  return [Math.min(start[0], finish[0]), Math.min(start[1], finish[1]),
    Math.max(start[0], finish[0]), Math.max(start[1], finish[1])];
});
const cropStyle = computed(() => {
  const [left, top, right, bottom] = shownCrop.value;
  return { left: left * 100 + '%', top: top * 100 + '%',
    width: (right - left) * 100 + '%', height: (bottom - top) * 100 + '%' };
});

function errorText(value: unknown) {
  return value instanceof Error ? value.message : '处理未完成，请重试。';
}

function releaseResults(item: SignaturePhoto) {
  for (const result of Object.values(item.previews)) {
    URL.revokeObjectURL(result.original);
    URL.revokeObjectURL(result.processed);
  }
  item.previews = {};
  item.mode = 'auto';
  item.outputMode = 'auto';
  item.split = undefined;
}

async function openPhoto(item: SignaturePhoto) {
  if (busy.value) return;
  stopCropping();
  currentId.value = item.id;
  error.value = '';
  hint.value = '';
  if (item.source) return;
  busy.value = '正在读取原图…';
  try {
    const { blob } = await partyApi.signatureSource(item.id);
    if (mounted) item.source = URL.createObjectURL(blob);
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = '';
  }
}

async function upload(event: Event) {
  const picker = event.target as HTMLInputElement;
  const files = Array.from(picker.files ?? []);
  picker.value = '';
  if (!files.length || busy.value) return;
  busy.value = '正在上传签字照…';
  error.value = '';
  hint.value = '';
  const issues: string[] = [];
  try {
    for (const file of files) {
      if (photos.value.length >= limit) {
        issues.push('本地试用最多上传 ' + limit + ' 张签字照。');
        break;
      }
      try {
        if (file.size > 20 * 1024 * 1024) throw new Error('单张超过 20 MB。');
        const photo = await partyApi.uploadMeetingPhoto(file);
        if (!mounted) return;
        photos.value.push({ ...photo, crop: [0, 0, 1, 1], mode: 'auto', outputMode: 'auto', previews: {} });
      } catch (failure) {
        issues.push((file.name ? file.name + ' ' : '') + errorText(failure));
      }
    }
  } finally {
    busy.value = '';
  }
  if (mounted && !current.value && photos.value.length) await openPhoto(photos.value[0]);
  if (issues.length) error.value = [error.value, ...issues].filter(Boolean).join(' ');
}

function removePhoto(item: SignaturePhoto) {
  releaseResults(item);
  if (secretaryId.value === item.id) secretaryId.value = '';
  if (item.source) URL.revokeObjectURL(item.source);
  photos.value = photos.value.filter(photo => photo.id !== item.id);
  if (currentId.value !== item.id) return;
  stopCropping();
  currentId.value = '';
  error.value = '';
  hint.value = '';
  if (photos.value.length) void openPhoto(photos.value[0]);
}

function assignCrop(crop: SignatureCrop) {
  const item = current.value;
  if (!item || busy.value) return;
  if (crop[2] <= crop[0] || crop[3] <= crop[1]) {
    error.value = '请框选完整的签字区域。';
    return;
  }
  stopCropping();
  item.crop = crop;
  releaseResults(item);
  error.value = '';
  hint.value = '';
}

function setBoundary(index: number, event: Event) {
  const item = current.value;
  if (!item) return;
  const field = event.target as HTMLInputElement;
  const value = field.valueAsNumber;
  const crop: SignatureCrop = [...item.crop];
  if (Number.isFinite(value)) {
    crop[index] = Math.max(0, Math.min(value, 100)) / 100;
    assignCrop(crop);
  }
  field.value = String(Math.round(item.crop[index] * 1000) / 10);
}

function position(event: PointerEvent): Point {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  return [Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
    Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))];
}

function startCrop(event: PointerEvent) {
  if (busy.value || drag.value || !event.isPrimary || event.button !== 0 ||
      (event.pointerType === 'touch' && !touchCrop.value)) return;
  event.preventDefault();
  const point = position(event);
  drag.value = { pointerId: event.pointerId, start: point, finish: point };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function updateCrop(event: PointerEvent) {
  if (drag.value?.pointerId === event.pointerId) drag.value.finish = position(event);
}

function stopCropping() {
  drag.value = undefined;
  touchCrop.value = false;
}

function cancelDrag(event: PointerEvent) {
  if (drag.value?.pointerId === event.pointerId) drag.value = undefined;
}

function toggleTouchCrop() {
  if (touchCrop.value) stopCropping();
  else touchCrop.value = true;
}

function finishCrop(event: PointerEvent) {
  if (drag.value?.pointerId !== event.pointerId) return;
  updateCrop(event);
  const crop = shownCrop.value;
  drag.value = undefined;
  const { width, height } = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const minEdge = event.pointerType === 'touch' ? 12 : 0;
  if (crop[2] - crop[0] > .01 && crop[3] - crop[1] > .01 &&
      (crop[2] - crop[0]) * width >= minEdge && (crop[3] - crop[1]) * height >= minEdge) assignCrop(crop);
}

async function process(mode: SignatureMode) {
  const item = current.value;
  if (!item?.source || busy.value) return;
  error.value = '';
  hint.value = '';
  if (item.previews[mode]) {
    item.mode = mode;
    return;
  }
  stopCropping();
  busy.value = '正在处理签字照…';
  try {
    const result = await partyApi.processSignature(item.id, item.crop, mode);
    const [original, processed] = await Promise.all([
      partyApi.signatureFile(result.id, 'original.png'),
      partyApi.signatureFile(result.id, 'processed.png'),
    ]);
    if (!mounted) return;
    item.previews[mode] = { ...result, original: URL.createObjectURL(original.blob),
      processed: URL.createObjectURL(processed.blob) };
    item.mode = mode;
    if ((mode === 'grid-review' || mode === 'red-review') && !result.changedPixels) {
      hint.value = '当前范围内未检测到可可靠淡化的区域。';
    }
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = '';
  }
}

function reselect() {
  if (!current.value) return;
  stopCropping();
  releaseResults(current.value);
  error.value = '';
  hint.value = '';
}

async function download() {
  const item = current.value;
  const result = output.value;
  if (!item || !result || busy.value) return;
  busy.value = '正在下载白底成品…';
  error.value = '';
  try {
    const { blob } = await partyApi.signatureExport(result.id);
    const name = item.name.replace(/\.[^.]+$/, '') || '签字照';
    if (mounted) saveBlob(blob, name + '-白底成品.png');
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = '';
  }
}

onUnmounted(() => {
  mounted = false;
  for (const item of photos.value) {
    releaseResults(item);
    if (item.source) URL.revokeObjectURL(item.source);
  }
});
</script>

<template>
  <div>
  <header v-if="!meeting" class="signature-heading">
    <h1 class="pa-heading">签字照片</h1>
    <p class="pa-lead">框选纸面，核对原图与白底成品。</p>
  </header>
  <div v-if="!session.state.localMeetingPhotos" class="pa-card">当前账号无法使用本地签字照试用。</div>
  <div v-else class="signature-grid" :class="{ 'signature-embedded': meeting }">
    <section :class="{ 'pa-card': !meeting }" aria-labelledby="signature-inputs">
      <div class="signature-head">
        <h2 id="signature-inputs">已选照片</h2>
        <span class="signature-note">{{ photos.length }} / {{ limit }} 张</span>
      </div>
      <input ref="input" type="file" hidden multiple accept=".jpg,.jpeg,.png,.heic,.heif" @change="upload">
      <button type="button" class="pa-button is-soft signature-add" :disabled="!!busy || photos.length >= limit" @click="input?.click()">
        <PartyIcon name="plus" :size="16" />上传签字照
      </button>
      <ul v-if="photos.length" class="signature-files" aria-label="签字照片">
        <li v-for="item in photos" :key="item.id">
          <button type="button" class="signature-file" :aria-pressed="currentId === item.id" :disabled="!!busy" @click="openPhoto(item)">
            <PartyIcon name="file" :size="16" /><span>{{ item.name }}</span>
          </button>
          <button type="button" class="pa-button is-small" :disabled="!!busy" :aria-label="'移除 ' + item.name" @click="removePhoto(item)">移除</button>
          <div v-if="meeting" class="signature-order">
            <span>{{ item.id === secretaryId ? '团支书确认签名' :
              (outputOf(item) ? '出席签字 · 已处理' : '出席签字 · 待处理') }}</span>
            <template v-if="item.id !== secretaryId && photos.length > 1">
              <button class="pa-button is-small" type="button" :disabled="!!busy || photos[0].id === item.id"
                      :aria-label="'上移 ' + item.name" @click="move(item, -1)">上移</button>
              <button class="pa-button is-small" type="button" :disabled="!!busy || photos.at(-1)?.id === item.id"
                      :aria-label="'下移 ' + item.name" @click="move(item, 1)">下移</button>
            </template>
          </div>
        </li>
      </ul>
      <p class="signature-note">JPG、PNG、HEIC · 每张最大 20 MB</p>
      <p v-if="meeting" class="signature-note">最多 4 张出席签字照及 1 张团支书确认签名。</p>
      <div v-else-if="saved !== undefined" class="signature-saved">
        <p class="signature-note">{{ saved ? '已保存本人的电子签名' : '还未保存电子签名' }}</p>
        <button v-if="saved" class="pa-button is-small" type="button" :disabled="!!busy" @click="revokeSaved">撤销签名</button>
      </div>
      <p v-if="busy || hint" class="signature-note" role="status">{{ busy || hint }}</p>
      <p v-if="error" class="pa-error signature-error" role="alert">{{ error }}</p>
    </section>

    <section class="signature-work" :class="{ 'pa-card': !meeting }" aria-labelledby="signature-work-title" :aria-busy="!!busy"
             @keydown.esc="stopCropping">
      <div class="signature-head">
        <h2 id="signature-work-title">{{ preview ? '处理结果' : '框选签字区域' }}</h2>
        <div v-if="preview" class="signature-actions">
          <button type="button" class="pa-button is-small" :disabled="!!busy" @click="reselect">重选范围</button>
          <button type="button" class="pa-button is-primary is-small" :disabled="!!busy || !output" @click="download">
            <PartyIcon name="download" :size="16" />下载白底成品
          </button>
          <button v-if="!meeting" class="pa-button is-small" type="button"
                  :disabled="!!busy || !output" @click="storeSignature">保存为我的签名</button>
        </div>
      </div>

      <template v-if="preview">
        <div class="pa-tabs signature-tabs" aria-label="处理方式">
          <button v-for="option in options" :key="option.id" type="button"
                  :class="{ 'is-active': current?.mode === option.id }" :aria-pressed="current?.mode === option.id"
                  :disabled="!!busy || (option.id === 'red-review' && !current?.previews.auto?.redPresent)"
                  @click="process(option.id)">{{ option.label }}</button>
        </div>
        <p v-if="qualityIssue" class="pa-error" role="alert">{{ qualityIssue }} 当前结果仅供预览。</p>
        <p v-else-if="output" class="signature-note signature-review-note">
          {{ output.changedPixels ? '当前成品已淡化可确认的格线。' : '当前成品为白底保笔版。' }}
          <template v-if="current?.mode === 'grid-review' || current?.mode === 'red-review'">当前预览供对照核字。</template>
          <button v-if="current?.mode === 'preserve' && current.outputMode === 'auto' && output.changedPixels"
                  class="pa-button is-small" type="button" :disabled="!!busy" @click="selectOutput('preserve')">成品改用保笔版</button>
          <button v-if="current?.mode === 'auto' && current.outputMode === 'preserve'"
                  class="pa-button is-small" type="button" :disabled="!!busy" @click="selectOutput('auto')">成品改用自动处理</button>
        </p>
        <div class="signature-compare">
          <figure><figcaption>同范围原图</figcaption><img :src="preview.original" alt="同范围原图"></figure>
          <figure><figcaption>{{ options.find(option => option.id === preview?.mode)?.label }}</figcaption>
            <img :src="preview.processed" alt="签字照处理结果"></figure>
        </div>
        <div v-if="meeting && current && output" class="signature-meeting-options">
          <label>
            当前照片用途
            <select class="pa-input" :value="secretaryId === current.id ? 'secretary' : 'attendance'"
                    :disabled="!!busy" @change="setRole(current, $event)">
              <option value="attendance">出席签字</option>
              <option value="secretary">团支书确认签名</option>
            </select>
          </label>
          <template v-if="secretaryId !== current.id">
            <div class="signature-split-settings">
              <label>
                分段方向
                <select class="pa-input" :value="current.split?.axis ?? ''" :disabled="!!busy" @change="setSplit(current, $event)">
                  <option value="">整张使用</option>
                  <option value="x">左、右两段</option>
                  <option value="y">上、下两段</option>
                </select>
              </label>
              <label v-if="current.split">
                分段位置（%）
                <input class="pa-input" type="number" min="10" max="90" step="1"
                       :value="Math.round(current.split.fraction * 100)" :disabled="!!busy" @change="setSplitPercent(current, $event)">
              </label>
              <button v-if="output.suggestedSplit" type="button" class="pa-button is-small" :disabled="!!busy"
                      @click="current.split = output.suggestedSplit ?? undefined">使用建议分段</button>
            </div>
            <template v-if="current.split">
              <p class="signature-note">确认红线穿过空白。分段后按左到右或上到下的顺序排版。</p>
              <div class="signature-split-preview">
                <img :src="output.processed" alt="白底成品分段预览">
                <span :class="'signature-divider is-' + current.split.axis" :style="splitStyle" aria-hidden="true"></span>
              </div>
            </template>
          </template>
        </div>
      </template>

      <template v-else-if="current?.source">
        <p class="signature-note signature-mouse-hint">拖动框选纸面或签字区域，也可以用整张。</p>
        <div class="signature-touch-controls">
          <p class="signature-note" role="status">
            {{ touchCrop ? '拖动框选签字区域。' : '可上下滑动查看照片。' }}
          </p>
          <button type="button" class="pa-button is-small" :disabled="!!busy" @click="toggleTouchCrop">
            {{ touchCrop ? '退出裁切' : '开始裁切' }}
          </button>
        </div>
        <div class="signature-stage">
          <div class="signature-crop-area" :class="{ 'is-cropping': touchCrop }"
               @pointerdown="startCrop" @pointermove="updateCrop" @pointerup="finishCrop"
               @pointercancel="cancelDrag" @lostpointercapture="cancelDrag">
            <img :src="current.source" alt="签字照原图" draggable="false">
            <span class="signature-crop-box" :style="cropStyle" aria-hidden="true"></span>
          </div>
        </div>
        <details class="signature-bounds">
          <summary>手动填写裁切位置</summary>
          <div class="signature-fields">
            <label v-for="(label, index) in labels" :key="label">
              {{ label }}（%）
              <input class="pa-input" type="number" min="0" max="100" step=".1" :disabled="!!busy"
                     :value="Math.round(current.crop[index] * 1000) / 10" @change="setBoundary(index, $event)">
            </label>
          </div>
        </details>
        <div class="signature-actions signature-process">
          <button type="button" class="pa-button is-primary" :disabled="!!busy" @click="process('auto')">生成白底版</button>
          <button type="button" class="pa-button" :disabled="!!busy" @click="assignCrop([0, 0, 1, 1])">使用整张</button>
        </div>
      </template>

      <div v-else class="signature-placeholder">
        <PartyIcon name="file" :size="27" />
        <p>{{ current ? '原图加载后可框选范围。' : '上传一张签字照片开始。' }}</p>
        <button v-if="current && !busy" type="button" class="pa-button is-small" @click="openPhoto(current)">重试读取原图</button>
      </div>
    </section>
    <footer v-if="meeting && photos.length" class="signature-confirm">
      <p class="signature-note">
        {{ secretaryId ? '同一张团支书确认签名会用于两页。' :
          '提交材料批次时，使用团支书在签字照片页保存的签名。' }}
      </p>
      <button class="pa-button is-primary" type="button" :disabled="!ready || !!busy" @click="confirmMeeting">
        {{ secretaryId ? '确认签字照片' : '确认出席签字' }}
      </button>
    </footer>
  </div>
</div>
</template>

<style scoped>
.signature-heading { margin-bottom: 22px; }
.signature-grid { display: grid; grid-template-columns: minmax(235px, .7fr) minmax(0, 1.9fr); gap: 18px; align-items: start; }
.signature-work { min-width: 0; }
.signature-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 9px; }
.signature-head h2 { color: var(--pa-ink); font-size: 17px; font-weight: 650; }
.signature-grid .signature-note { margin-top: 8px; color: var(--pa-muted); font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; }
.signature-head .signature-note { margin: 0; }
.signature-add { margin-top: 13px; }
.signature-files { list-style: none; margin: 15px 0 0; padding: 0; }
.signature-files li { border-top: 1px solid var(--pa-line); padding: 7px 0; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.signature-file { border: 0; background: transparent; border-radius: 6px; padding: 5px 4px; min-width: 0; flex: 1; display: flex; gap: 6px; align-items: center; text-align: left; }
.signature-file span { overflow-wrap: anywhere; }
.signature-file[aria-pressed="true"] { background: var(--pa-soft); color: var(--pa-red); }
.signature-grid .signature-error { overflow-wrap: anywhere; margin-top: 12px; }
.signature-stage { display: grid; place-items: center; margin-top: 13px; background: var(--pa-wash); padding: 12px; border-radius: 8px; }
.signature-crop-area { display: inline-block; position: relative; overflow: hidden; cursor: crosshair; user-select: none; max-width: 100%; }
.signature-crop-area.is-cropping { touch-action: none; }
.signature-touch-controls { display: none; }
.signature-crop-area img { display: block; max-width: 100%; max-height: 490px; object-fit: contain; }
.signature-crop-box { position: absolute; border: 2px solid #c83844; box-shadow: 0 0 0 1400px #17242c47; pointer-events: none; }
.signature-bounds { margin-top: 13px; color: var(--pa-muted); font-size: 13px; }
.signature-bounds summary { cursor: pointer; }
.signature-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 8px; margin-top: 8px; }
.signature-fields input { margin-top: 3px; }
.signature-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.signature-process { margin-top: 14px; }
.signature-tabs { margin-block: 14px 12px; }
.signature-compare { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.signature-compare figure { margin: 0; min-width: 0; }
.signature-compare figcaption { color: var(--pa-muted); margin-bottom: 5px; font-size: 13px; }
.signature-compare img { display: block; width: 100%; max-height: 520px; object-fit: contain; border: 1px solid var(--pa-line); background: white; }
.signature-grid .signature-review-note { margin-bottom: 10px; }
.signature-placeholder { display: grid; justify-items: center; align-content: center; gap: 8px; min-height: 235px; margin-top: 12px; background: var(--pa-wash); color: var(--pa-muted); border-radius: 8px; }
.signature-embedded { gap: 16px 24px; }
.signature-saved { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 7px; margin-top: 12px; }
.signature-saved .signature-note { margin: 0; }
.signature-order { flex: 0 0 100%; display: flex; gap: 5px; align-items: center; flex-wrap: wrap; padding-left: 4px; }
.signature-order span { flex: 1; min-width: min(105px, 100%); font-size: 12px; color: var(--pa-muted); }
.signature-meeting-options { padding-top: 14px; margin-top: 14px; border-top: 1px solid var(--pa-line); display: grid; gap: 10px; }
.signature-meeting-options label { display: grid; gap: 3px; max-width: 200px; font-size: 13px; }
.signature-split-settings { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.signature-split-settings input { max-width: 120px; }
.signature-split-preview { position: relative; justify-self: start; max-width: 100%; border: 1px solid var(--pa-line); }
.signature-split-preview img { display: block; max-width: 100%; max-height: 350px; }
.signature-divider { position: absolute; background: var(--pa-red); pointer-events: none; }
.signature-divider.is-x { inset-block: 0; width: 2px; }
.signature-divider.is-y { inset-inline: 0; height: 2px; }
.signature-confirm { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; border-top: 1px solid var(--pa-line); padding-top: 12px; }
.signature-confirm .signature-note { margin: 0; }
@media (max-width: 980px) { .signature-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 550px) { .signature-compare { grid-template-columns: minmax(0, 1fr); } }
@media (any-pointer: coarse) {
  .signature-work .signature-mouse-hint { display: none; }
  .signature-touch-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .signature-touch-controls .signature-note { margin-top: 0; }
  .signature-crop-area:not(.is-cropping) { cursor: auto; }
}
</style>
