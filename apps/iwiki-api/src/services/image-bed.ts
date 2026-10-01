const DEFAULT_IMAGE_BED_API_URL = 'https://image.ssemarket.cn';
const IMAGE_BED_TIMEOUT_MS = 60_000;

interface ImageBedImage {
  id?: string;
  url?: string;
  original_name?: string;
  filename?: string;
  size?: number;
}

interface ImageBedEnvelope {
  code?: number;
  message?: string;
  data?: ImageBedImage[] | ImageBedImage;
}

export interface ImageBedUploadResult {
  url: string;
  filename: string;
  size: number;
}

function imageBedApiUrl(): string {
  return (process.env.IMAGE_BED_API_URL || DEFAULT_IMAGE_BED_API_URL).replace(/\/+$/, '');
}

function getUploadedImage(payload: unknown): ImageBedImage | null {
  if (!payload || typeof payload !== 'object') return null;

  const envelope = payload as ImageBedEnvelope;
  const data = envelope.data ?? payload;
  if (Array.isArray(data)) return (data[0] as ImageBedImage | undefined) ?? null;
  if (data && typeof data === 'object') return data as ImageBedImage;
  return null;
}

/** 将图片传到 image.ssemarket.cn。Token 只保存在后端环境变量中。 */
export async function uploadToImageBed(
  buffer: Buffer,
  filename: string,
  mimeType?: string
): Promise<ImageBedUploadResult> {
  const token = process.env.IMAGE_BED_API_TOKEN?.trim();
  if (!token) {
    throw new Error('图床未配置：请设置 IMAGE_BED_API_TOKEN');
  }

  const form = new FormData();
  form.append(
    'file',
    new Blob([Uint8Array.from(buffer)], { type: mimeType || 'application/octet-stream' }),
    filename
  );

  let response: Response;
  try {
    response = await fetch(`${imageBedApiUrl()}/api/images`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: AbortSignal.timeout(IMAGE_BED_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '网络错误';
    throw new Error(`连接图床失败：${message}`);
  }

  const payload = (await response.json().catch(() => null)) as ImageBedEnvelope | null;
  if (!response.ok || (payload?.code != null && payload.code !== 0)) {
    throw new Error(payload?.message || `图床上传失败 (${response.status})`);
  }

  const image = getUploadedImage(payload);
  if (!image?.url) {
    throw new Error('图床返回结果缺少图片地址');
  }

  let normalizedUrl: URL;
  try {
    normalizedUrl = new URL(image.url, `${imageBedApiUrl()}/`);
  } catch {
    throw new Error('图床返回了无效的图片地址');
  }
  if (!['http:', 'https:'].includes(normalizedUrl.protocol)) {
    throw new Error('图床返回了不安全的图片地址');
  }

  return {
    url: normalizedUrl.toString(),
    filename: image.filename || image.id || filename,
    size: image.size ?? buffer.length,
  };
}
