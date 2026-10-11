import { createApp } from 'vue';
import { createPinia } from 'pinia';
import SseUi from '@sse/ui';

// 自托管字体：拉丁/数字用 Inter + Plus Jakarta Sans，中文回落到系统字体栈。
// 不依赖外部 CDN，避免国内访问 Google Fonts 失败导致字体回退。
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-600-italic.css';
import '@fontsource/plus-jakarta-sans/latin-700-italic.css';
import '@fontsource/plus-jakarta-sans/latin-800-italic.css';

import '@/styles/iwiki-theme.css';
import '@/styles/mobile-experience.css';

import App from './App.vue';
import router from './router';
import { bootGuardOAuthCallback } from '@/composables/auth/oauth-guard';
import { initFontPref } from '@/services/font-pref';
import { installVersionRecovery } from '@/utils/version-recovery';

bootGuardOAuthCallback();
initFontPref();
installVersionRecovery(router);

// 版本标识暴露：console 首屏可见，排查环境错位时一翻便知（对应部署台 release 命名里的 commit）
try {
  (window as unknown as Record<string, unknown>).__IWK_BUILD__ = __IWK_BUILD__;
  console.info(`[iwiki] build ${__IWK_BUILD__.commit} @ ${__IWK_BUILD__.time}`);
} catch {
  /* define 缺失（异常构建环境）时静默 */
}

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(SseUi);

router.isReady().then(() => {
  app.mount('#app');
});
