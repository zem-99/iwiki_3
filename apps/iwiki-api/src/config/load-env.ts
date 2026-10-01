import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

/** 轻量 .env 加载，避免额外依赖 */
export function loadEnvFile() {
  const envPath = process.env.IWIKI_ENV_FILE
    ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
  if (!existsSync(envPath)) return;
  const text = readFileSync(envPath, 'utf8');
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    // .env 文件优先（改 apps/iwiki-api/.env 后重启 API 即生效）
    process.env[key] = value;
  }
}
