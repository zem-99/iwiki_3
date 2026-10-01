import { appPath } from '@/utils/app-path';

/**
 * 站点 logo：走本地 `public/iwiki-logo.png`，
 * 随构建产物一起发布，避免依赖外部图床导致内网/弱网下 logo 加载失败。
 */
export const IWIKI_LOGO_URL = appPath('/iwiki-logo.png');
