const marketplaceVideoUrlPattern = /^https?:\/\//i;

const allowedHosts = new Set([
  'ssemarket.cn',
  'www.ssemarket.cn',
]);

const videoPathPattern = /(?:^|\/)(?:new\/)?(?:embed\/)?video\/(\d+)\/?$/;

export function parseVideoReference(value: string | number): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? value : null;
  }

  const text = value.trim();
  if (/^\d+$/.test(text)) {
    const id = Number(text);
    return id > 0 ? id : null;
  }

  if (marketplaceVideoUrlPattern.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (!allowedHosts.has(url.hostname.toLowerCase())) return null;
    const match = videoPathPattern.exec(url.pathname);
    if (!match) return null;
    const id = Number(match[1]);
    return id > 0 ? id : null;
  }

  const match = videoPathPattern.exec(text);
  if (!match) return null;
  const id = Number(match[1]);
  return id > 0 ? id : null;
}

export type VideoReferenceVerification =
  | { ok: true; videoID: number; title: string }
  | { ok: false; message: string };

export async function verifyVideoReference(
  value: string,
  fetchLike: typeof fetch = fetch,
): Promise<VideoReferenceVerification> {
  const text = value.trim();
  const videoID = parseVideoReference(text);
  if (!videoID) {
    if (/^https?:\/\//i.test(text)) {
      try {
        const url = new URL(text);
        if (!allowedHosts.has(url.hostname.toLowerCase())) {
          return { ok: false, message: '仅支持集市视频链接' };
        }
      } catch {
        return { ok: false, message: '视频链接格式不正确' };
      }
      return { ok: false, message: '链接里没有视频编号' };
    }
    return { ok: false, message: '请输入集市视频 ID 或链接' };
  }

  try {
    const response = await fetchLike(`https://ssemarket.cn/api/auth/videos/${videoID}`);
    if (!response.ok) {
      return { ok: false, message: '没有找到这个集市视频' };
    }
    const body = (await response.json()) as {
      code?: number;
      data?: { video?: { title?: unknown } };
    };
    if (body.code !== 200 || !body.data?.video) {
      return { ok: false, message: '没有找到这个集市视频' };
    }
    const title = typeof body.data.video.title === 'string' ? body.data.video.title : '';
    return { ok: true, videoID, title };
  } catch {
    return { ok: false, message: '视频状态检查失败，请稍后重试' };
  }
}

export function videoEmbedIframeHtml(videoID: number): string {
  return [
    '<iframe',
    '  class="sl-md-video-embed"',
    `  src="https://ssemarket.cn/embed/video/${videoID}"`,
    `  title="SSE Market 视频 ${videoID}"`,
    '  loading="lazy"',
    '  sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"',
    '  allow="fullscreen; picture-in-picture"',
    '  referrerpolicy="strict-origin-when-cross-origin"',
    '></iframe>',
  ].join('\n');
}

export function videoEmbedCardHtml(videoID: number): string {
  return [
    `<figure class="sl-md-video-card" contenteditable="false" data-video-id="${videoID}">`,
    '  <span class="sl-md-video-card__icon" aria-hidden="true">▶</span>',
    '  <span class="sl-md-video-card__body">',
    `    <strong>集市视频 #${videoID}</strong>`,
    '    <small>阅读页加载播放器</small>',
    '  </span>',
    '</figure>',
  ].join('\n');
}
