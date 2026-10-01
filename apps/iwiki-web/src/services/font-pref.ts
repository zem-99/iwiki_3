/**
 * 字体偏好：用户在个人主页选择正文字体，localStorage 持久化，
 * 挂载到 <html data-font-pref> 上，由 iwiki-theme.css 的属性选择器生效。
 *
 * 档位：
 * - system（默认）：Inter + 苹方/微软雅黑 系统栈，大众且现代
 * - yahei：微软雅黑优先
 * - kai：楷体（正文阅读向）
 * - song：宋体/衬线（书卷气）
 * - hei：黑体（思源黑体优先）
 * - tencent：腾讯体（TencentSans W7，自托管 woff2，只在用到时才下载）
 *
 * 同一份档位也被「文档级字体」复用（见 PageEditView 的字体下拉）：文档没选字体时用这里的
 * 浏览器偏好，选了就以文档为准（挂 [data-doc-font]，CSS 在 iwiki-theme.css）。
 */

export type FontPref = 'system' | 'yahei' | 'kai' | 'song' | 'hei' | 'tencent';

const STORAGE_KEY = 'iwiki.font-pref';

export const FONT_PREFS: { value: FontPref; label: string; sample: string; desc: string }[] = [
  { value: 'system', label: '默认', sample: '默认 Aa', desc: 'Inter + 苹方/雅黑，现代无衬线' },
  { value: 'yahei', label: '微软雅黑', sample: '微软雅黑 Aa', desc: 'Windows 常见，屏幕清晰' },
  { value: 'kai', label: '楷体', sample: '楷体 Aa', desc: '手写感，适合正文阅读' },
  { value: 'song', label: '宋体', sample: '宋体 Aa', desc: '衬线，书卷气' },
  { value: 'hei', label: '黑体', sample: '黑体 Aa', desc: '思源黑体，笔画均匀' },
  { value: 'tencent', label: '腾讯体', sample: '腾讯体 Aa', desc: 'TencentSans W7，笔画现代' },
];

export function loadFontPref(): FontPref {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && FONT_PREFS.some((p) => p.value === raw)) return raw as FontPref;
  } catch {
    /* ignore */
  }
  return 'system';
}

export function saveFontPref(pref: FontPref) {
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    /* ignore */
  }
  applyFontPref(pref);
}

export function applyFontPref(pref: FontPref) {
  const el = document.documentElement;
  if (pref === 'system') delete el.dataset.fontPref;
  else el.dataset.fontPref = pref;
}

/** 应用启动时调用：把持久化的偏好套到根元素 */
export function initFontPref() {
  applyFontPref(loadFontPref());
}
