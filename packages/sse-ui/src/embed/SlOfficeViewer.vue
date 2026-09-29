<script setup lang="ts">
/**
 * Office 文档在线预览（PPT/PPTX）。
 *
 * 为什么用微软官方 Web Viewer：PPT 是二进制格式，浏览器读不了；
 * 本机又不装 LibreOffice，所以把渲染交给微软的在线 viewer —— 零安装、零转换，
 * 直接把「文件的公网 URL」交给它，文档里就是一个可翻页的预览。
 *
 * 前提与降级：
 * - viewer 是从公网来抓文件的，所以 **文件必须公网可读**，且页面必须是公网地址；
 *   本地开发（localhost）它抓不到 → 这里显示提示并引导「下载源文件 / 新标签打开」。
 * - 也提供底部工具条：下载源文件、新标签打开（viewer 自带的能力之外再给一条明确入口）。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { fileUrlById, type EmbedKind } from './embed-types';

const props = defineProps<{
  /** 源文件 id（优先）或渲染用 id */
  srcFileId?: string;
  fileId?: string;
  kind?: EmbedKind;
  name?: string;
  readonly?: boolean;
}>();

/** 相对地址 → 绝对地址（viewer 需要绝对 URL） */
const absoluteUrl = computed(() => {
  const rel = fileUrlById(props.srcFileId || props.fileId || '', props.kind === 'html' ? 'file' : (props.kind ?? 'file'));
  if (!rel) return '';
  try {
    return new URL(rel, window.location.origin).href;
  } catch {
    return rel;
  }
});

/**
 * 非公网环境：本地 / 内网地址微软的 viewer 都抓不到文件
 * （只判断 localhost 不够 —— 用 192.168.x.x、10.x、172.16-31.x 打开同样会失败，
 *  而且失败表现是 viewer 页面里的英文 "File not found"，用户看不懂）。
 */
const isNonPublicHost = computed(() => {
  const host = window.location.hostname;
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127) return true; // 私有网段 / 回环
  if (a === 192 && b === 168) return true; // 家用/办公局域网
  if (a === 172 && b >= 16 && b <= 31) return true; // 私有网段
  if (a === 169 && b === 254) return true; // link-local
  return false;
});

const needsPublicUrl = computed(() => isNonPublicHost.value || !/^https?:/i.test(absoluteUrl.value));

const viewerUrl = computed(() => {
  if (!absoluteUrl.value) return '';
  return `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(absoluteUrl.value)}`;
});

/** 加载超时/失败兜底：viewer 不触发 onerror，用超时提示（不阻断使用，只是给条说明） */
const slow = ref(false);
let slowTimer: ReturnType<typeof setTimeout> | null = null;
function onFrameLoad() {
  slow.value = false;
  if (slowTimer) clearTimeout(slowTimer);
}
onMounted(() => {
  if (viewerUrl.value) slowTimer = setTimeout(() => { slow.value = true; }, 15_000);
});
onBeforeUnmount(() => {
  if (slowTimer) clearTimeout(slowTimer);
});
</script>

<template>
  <div class="sl-office">
    <!-- 本地/非公网环境：viewer 无法抓取，直接给可用的替代入口 -->
    <div v-if="needsPublicUrl" class="sl-office__fallback">
      <p class="sl-office__fallback-title">Office 在线预览需要公网环境</p>
      <p class="sl-office__fallback-text">
        预览由微软官方 viewer 抓取文件地址生成，本地（localhost）与局域网地址（192.168.x.x 等）它都访问不到。
        用公网域名打开本页即可在此处直接翻页预览，或先用下面的入口查看。
      </p>
      <div class="sl-office__actions">
        <a class="sl-office__btn" :href="absoluteUrl" target="_blank" rel="noopener">新标签打开</a>
        <a class="sl-office__btn sl-office__btn--primary" :href="absoluteUrl" download>下载源文件</a>
      </div>
    </div>

    <template v-else>
      <iframe
        class="sl-office__frame"
        :src="viewerUrl"
        :title="name || 'Office 文档预览'"
        loading="lazy"
        referrerpolicy="no-referrer"
        @load="onFrameLoad"
      />
      <div class="sl-office__bar">
        <span class="sl-office__hint">{{ slow ? '加载较慢，可直接下载查看' : '由 Office 在线预览提供，可在预览内翻页' }}</span>
        <a class="sl-office__btn" :href="absoluteUrl" target="_blank" rel="noopener">新标签打开</a>
        <a class="sl-office__btn" :href="absoluteUrl" download>下载源文件</a>
      </div>
    </template>
  </div>
</template>

<style scoped>
.sl-office {
  margin: 0.5rem 0;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px;
  overflow: hidden;
  background: var(--iwiki-card, #fff);
}
.sl-office__frame {
  display: block;
  width: 100%;
  height: 520px;
  border: 0;
  background: #fff;
}
.sl-office__bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.35rem 0.6rem;
  border-top: 1px solid var(--iwiki-border-subtle, #eef0f3);
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg, #6b7280);
}
.sl-office__hint { flex: 1; min-width: 0; }
.sl-office__btn {
  padding: 0.2rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 6px;
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-fg-secondary, #475569);
  font-size: 0.72rem;
  text-decoration: none;
  white-space: nowrap;
}
.sl-office__btn:hover { border-color: var(--iwiki-primary-border, #c7d9ff); color: var(--iwiki-primary, #2563eb); }
.sl-office__btn--primary { border-color: var(--iwiki-primary-border, #c7d9ff); color: var(--iwiki-primary, #2563eb); }
.sl-office__fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4rem;
  padding: 2rem 1rem;
  text-align: center;
}
.sl-office__fallback-title { margin: 0; font-size: 0.85rem; font-weight: 600; color: var(--iwiki-fg, #111827); }
.sl-office__fallback-text { margin: 0; max-width: 30rem; font-size: 0.76rem; line-height: 1.6; color: var(--iwiki-muted-fg, #6b7280); }
.sl-office__actions { display: flex; gap: 0.5rem; margin-top: 0.35rem; }
</style>
