import { gunzipSync, gzipSync } from 'zlib';

export function gzipText(text: string): Buffer {
  return gzipSync(Buffer.from(text, 'utf8'));
}

export function gunzipText(data: Buffer | string | null | undefined): string {
  if (!data) return '';
  const buf = typeof data === 'string' ? Buffer.from(data, 'base64') : data;
  return gunzipSync(buf).toString('utf8');
}

export function gzipJson(value: unknown): Buffer {
  return gzipText(JSON.stringify(value));
}

export function gunzipJson<T>(data: Buffer | string | null | undefined): T {
  const raw = gunzipText(data);
  return JSON.parse(raw) as T;
}
