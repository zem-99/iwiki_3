import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  CLASS_MATERIALS_MAX_BYTES, packClassMaterialsZip, type ClassMaterial, type ClassMaterialsManifest,
} from '../services/party/class-materials.js';
import { fail, object, PartyError } from '../services/party/contracts.js';
import { type MaterialRenderers, type PartyMaterialReleases, type SignoffPart } from '../services/party/material-releases.js';
import type { MaterialActor } from '../services/party/saved-signatures.js';
import { personalFormNames, PersonalFormInputError, renderPersonalDocx } from '../services/party/personal-recommendation.js';
import { determinePersonalForms, personalSampleClass, personalSampleDate, personalSamples } from '../services/party/personal-recommendation-samples.js';

const RAW_LIMIT = 20 * 1024 * 1024;
const LIFETIME = 20 * 60_000;
const MAX_PROTECTED_DOWNLOADS = 8;
const MAX_PREVIEW_DOWNLOADS = 4;
const MAX_UPLOADS = 4;
const MAX_ACTOR_UPLOADS = 2;
type WorkerRequest = { method?: string; headers?: Record<string, string>; body?: string | Uint8Array };
type WorkerResponse = { status: number; ok: boolean; headers: Headers; bytes: Buffer };
const allowedId = /^[0-9a-f]{32}$/;
const files = new Set(['meeting.docx', 'meeting.pdf', 'page-1.png', 'page-2.png', 'photo-layout.png']);

export function meetingPhotosLocalEnabled() {
  return process.env.IWIKI_MEETING_MATERIALS === '1' || process.env.IWIKI_MEETING_PHOTOS_LOCAL === '1';
}

export function createMeetingPhotosRouter(authorize: (req: Request) => string, actual?: {
  releases: PartyMaterialReleases;
  actor: (req: Request) => MaterialActor;
}) {
  const router = express.Router();
  const photoOwners = new Map<string, { actor: string; expires: number }>();
  const reportOwners = new Map<string, { actor: string; expires: number }>();
  const signatureOwners = new Map<string, { actor: string; expires: number }>();
  const personalOwners = new Map<string, { actor: string; expires: number }>();
  const packages = new Map<string, { actor: string; expires: number; bytes: Buffer; timer: ReturnType<typeof setTimeout> }>();
  let buildingPackage = false;
  let protectedDownloads = 0;
  let previewDownloads = 0;
  let activeUploads = 0;
  const userUploads = new Map<string, number>();

  function evictPackage(id: string) {
    const stored = packages.get(id);
    if (stored) clearTimeout(stored.timer);
    packages.delete(id);
  }

  function remember(map: typeof photoOwners, id: unknown, actor: string) {
    if (typeof id !== 'string' || !allowedId.test(id)) fail(502, '本地照片服务返回了无效结果。');
    const now = Date.now();
    for (const [key, value] of map) {
      if (value.expires <= now) map.delete(key);
    }
    if (map.size >= 256) {
      const oldest = map.keys().next().value;
      if (oldest) map.delete(oldest);
    }
    map.set(id, { actor, expires: now + LIFETIME });
  }

  function owns(map: typeof photoOwners, id: string, actor: string) {
    const record = map.get(id);
    return !!record && record.actor === actor && record.expires > Date.now();
  }

  async function fromWorker(path: string, options: WorkerRequest = {}, timeout = 35_000): Promise<WorkerResponse> {
    try {
      const tokenPath = process.env.IWIKI_MEETING_WORKER_TOKEN_PATH ??
        join(process.env.LOCALAPPDATA || homedir(), '.iwiki-local', 'meeting-worker-token');
      const token = (await readFile(tokenPath, 'utf8')).trim();
      if (!/^[0-9a-f]{64}$/.test(token)) fail(503, '本机材料处理服务未就绪。');
      const port = Number(process.env.IWIKI_MEETING_WORKER_PORT ?? 18766);
      if (!Number.isInteger(port) || port < 1 || port > 65535) fail(503, '材料服务端口配置无效。');
      const { body, method } = options;
      const headers = { ...options.headers, 'X-IWiki-Local': token,
        ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }) };
      return await new Promise<WorkerResponse>((resolve, reject) => {
        // Consume the loopback response before replying. Browser backpressure must not
        // pause Undici's HTTP parser (nodejs/undici#5360).
        const request = httpRequest({ hostname: '127.0.0.1', port, path, method,
          headers, agent: false, signal: AbortSignal.timeout(timeout) }, response => {
          response.on('error', reject);
          const status = response.statusCode ?? 502;
          const size = Number(response.headers['content-length']);
          const limit = status >= 200 && status < 300 ? CLASS_MATERIALS_MAX_BYTES : 64 * 1024;
          if (!Number.isSafeInteger(size) || size < 1 || size > limit) {
            reject(new PartyError(size > limit ? 413 : 502, '本地处理服务未返回有效的文件大小。'));
            response.destroy();
            return;
          }
          const bytes = Buffer.allocUnsafe(size);
          let offset = 0;
          response.on('data', (chunk: Buffer) => {
            if (offset + chunk.length > bytes.length) {
              reject(new PartyError(502, '本地处理服务返回的文件大小不符。'));
              response.destroy();
              return;
            }
            offset += chunk.copy(bytes, offset);
          });
          response.on('end', () => {
            if (offset !== size || !response.complete) {
              reject(new PartyError(502, '本地处理服务返回的文件读取不完整。'));
              return;
            }
            const resultHeaders = new Headers();
            for (const name of ['content-type', 'content-disposition', 'content-length'] as const) {
              const value = response.headers[name];
              if (typeof value === 'string') resultHeaders.set(name, value);
            }
            resolve({ status, ok: status >= 200 && status < 300, headers: resultHeaders, bytes });
          });
        });
        request.on('error', reject);
        request.end(body);
      });
    } catch (error) {
      if (error instanceof PartyError) throw error;
      fail(503, '本机的材料处理服务未启动或响应超时。');
    }
  }

  function json<T>(upstream: WorkerResponse) {
    let body: (T & { error?: string }) | null = null;
    try { body = JSON.parse(upstream.bytes.toString('utf8')); } catch { /* Worker error may be non-JSON. */ }
    if (!upstream.ok || !body) {
      const status = [400, 404, 409, 413, 422, 429, 503].includes(upstream.status) ? upstream.status : 502;
      fail(status, body?.error ?? '本地材料处理未完成，请重试。');
    }
    return body;
  }

  async function sendFile(res: Response, path: string) {
    if (previewDownloads >= MAX_PREVIEW_DOWNLOADS) fail(429, '预览和下载人数较多，请稍后重试。');
    previewDownloads++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      previewDownloads--;
      res.off('finish', release);
      res.off('close', release);
    };
    try {
      const upstream = await fromWorker(path);
      if (upstream.status === 422) json(upstream);
      if (!upstream.ok) fail(upstream.status === 404 ? 404 : 502, '文件已过期或暂不可用，请重新生成。');
      if (res.destroyed) { release(); return; }
      for (const header of ['content-type', 'content-disposition'] as const) {
        const value = upstream.headers.get(header);
        if (value) res.set(header, value);
      }
      res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      res.set('Content-Length', String(upstream.bytes.length));
      res.once('finish', release);
      res.once('close', release);
      res.end(upstream.bytes);
    } catch (error) {
      release();
      throw error;
    }
  }

  function workerBytes(response: WorkerResponse, limit: number) {
    if (!response.ok) json(response);
    if (!response.bytes.length || response.bytes.length > limit) fail(413, '生成的文件太大或无法读取。');
    return response.bytes;
  }

  const run = (fn: (req: Request, res: Response, actor: string) => unknown): RequestHandler =>
    (req, res, next) => {
      Promise.resolve().then(() => fn(req, res, res.locals.meetingPhotoActor as string)).catch(next);
    };

  router.use((req, res, next) => {
    try {
      if (!meetingPhotosLocalEnabled()) fail(404, '会议材料服务未启用。');
      res.locals.meetingPhotoActor = authorize(req);
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get('/health', run(async (_req, res) => {
    res.json(await json(await fromWorker('/api/health', {}, 3000)));
  }));

  const parsePhoto = express.raw({ type: 'application/octet-stream', limit: RAW_LIMIT });
  const photoOwner = (actor: string) => createHash('sha256').update(actor).digest('hex');

  router.post('/photos', (req, res, next) => {
    const actor = res.locals.meetingPhotoActor as string;
    const count = userUploads.get(actor) ?? 0;
    if (activeUploads >= MAX_UPLOADS || count >= MAX_ACTOR_UPLOADS) {
      fail(429, '同时上传的照片较多，请稍后重试。');
    }
    activeUploads++;
    userUploads.set(actor, count + 1);
    const release = () => {
      req.body = undefined;
      activeUploads--;
      const pending = userUploads.get(actor)! - 1;
      if (pending) userUploads.set(actor, pending);
      else userUploads.delete(actor);
    };
    parsePhoto(req, res, error => {
      if (error) { release(); next(error); return; }
      void uploadPhoto(req, res, actor).finally(release).catch(next);
    });
  });

  async function uploadPhoto(req: Request, res: Response, actor: string) {
    const encoded = req.header('X-Filename');
    if (!encoded || encoded.length > 1800 || !Buffer.isBuffer(req.body) || !req.body.length) {
      fail(400, '请选择一张照片。');
    }
    let name: string;
    try { name = decodeURIComponent(encoded); } catch { fail(400, '照片文件名编码无效。'); }
    if (!/\.(?:jpe?g|png|heic|heif)$/i.test(name)) fail(400, '请选择 JPG、PNG 或 HEIC 照片。');
    const data = json<{ id: string }>(await fromWorker('/api/photos', {
      method: 'POST', headers: { 'X-Photo-Name': encoded, 'X-Photo-Owner': photoOwner(actor) },
      body: req.body,
    }));
    remember(photoOwners, data.id, actor);
    res.status(201).json(data);
  }

  router.post('/examples', run(async (_req, res, actor) => {
    const data = await json<{ id: string }[]>(await fromWorker('/api/examples', { method: 'POST', headers: { 'X-Photo-Owner': photoOwner(actor) } }));
    for (const entry of data) remember(photoOwners, entry.id, actor);
    res.json(data);
  }));

  router.post('/render', express.json({ limit: '16kb' }), run(async (req, res, actor) => {
    const selected: unknown = req.body?.photos;
    if (!Array.isArray(selected) || !selected.length || selected.length > 4 ||
        selected.some(id => typeof id !== 'string' || !allowedId.test(id)) ||
        new Set(selected).size !== selected.length) {
      fail(400, '请选择 1 至 4 张不同的照片。');
    }
    if (!selected.every(id => owns(photoOwners, id, actor))) fail(404, '有照片已过期，请重新选择。');
    const signatures = req.body?.signatures;
    if (signatures !== undefined) {
      const { attendance, secretary } = signatures ?? {};
      if (!Array.isArray(attendance) || attendance.length < 1 || attendance.length > 4 ||
          typeof secretary !== 'string' || !allowedId.test(secretary) ||
          attendance.some(entry => {
            if (typeof entry?.id !== 'string' || !allowedId.test(entry.id)) return true;
            const split = entry.split;
            return split != null && (
              !['x', 'y'].includes(split.axis) || typeof split.fraction !== 'number' ||
              !Number.isFinite(split.fraction) || split.fraction < .1 || split.fraction > .9
            );
          })) {
        fail(400, '请选择 1 至 4 张出席签字照，并指定一张团支书确认签名。');
      }
      const ids = [secretary, ...attendance.map(entry => entry.id)];
      if (new Set(ids).size !== ids.length) fail(400, '每张签字照在签字清单中只能使用一次。');
      if (!ids.every(id => owns(signatureOwners, id, actor))) {
        fail(404, '有白底签字照已过期或不可用，请重新处理。');
      }
    }
    const data = await json<{ id: string }>(await fromWorker('/api/render', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photos: selected, signatures }),
    }, 145_000));
    remember(reportOwners, data.id, actor);
    res.json(data);
  }));

  const personalNames = personalFormNames(personalSampleClass,
    personalSamples.map(item => ({ id: item.id, name: item.profile.name })));

  const scope = { classId: 'demo-class-2024-1', batchId: 'demo-meeting-2026-11-25' };
  const passed = personalSamples.filter(item => item.passed);
  const manifest: ClassMaterialsManifest = {
    ...scope,
    fileName: personalSampleClass + '推优材料.zip',
    entries: [{
      id: 'meeting', name: personalSampleClass + '软件工程学院团支部推优入党会议登记表.docx', label: '会议登记表',
    }, ...passed.map(item => ({
      id: item.id, name: personalNames.get(item.id)! + '.docx', label: item.profile.name + '的个人推优表',
    }))],
  };

  async function renderSamplePersonal(candidate: (typeof personalSamples)[number], endpoint: string) {
    const fakeSignature = { kind: 'sample', date: personalSampleDate } as const;
    const word = await renderPersonalDocx({
      profile: candidate.profile, recommendedOn: personalSampleDate,
      signatures: { secretary: fakeSignature, organizer: fakeSignature },
    });
    return fromWorker(endpoint, { method: 'POST', body: new Uint8Array(word) }, 130_000);
  }

  async function readMaterial(
    entry: ClassMaterialsManifest['entries'][number],
    generate: () => ReturnType<typeof fromWorker>,
    remainingBytes: number,
  ): Promise<ClassMaterial> {
    try {
      const response = await generate();
      if (!response.ok) await json(response);
      const length = Number(response.headers.get('content-length'));
      if (!Number.isSafeInteger(length) || length <= 0 || length > remainingBytes) {
        if (length > remainingBytes) fail(413, '材料总大小超过本地试用上限（20 MB）。');
        fail(502, '本地处理服务未返回有效的文件大小。');
      }
      const bytes = response.bytes;
      if (bytes.length !== length) fail(502, '材料文件读取不完整，请重试。');
      return { ...scope, id: entry.id, bytes };
    } catch (error) {
      const message = error instanceof PartyError || error instanceof PersonalFormInputError
        ? error.message
        : '生成失败，请重试。';
      fail(error instanceof PartyError ? error.status : 502, entry.label + '：' + message);
    }
  }

  router.get('/materials', run((_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      ...scope, classLabel: personalSampleClass, recommendedOn: personalSampleDate,
      name: manifest.fileName,
      entries: manifest.entries.map(({ id, name, label }) => ({ id, name, label })),
      skipped: personalSamples.filter(item => !item.passed).map(item => item.profile.name),
    });
  }));

  router.post('/materials', express.json({ limit: '8kb' }), run(async (req, res, actor) => {
    if (req.body?.classId !== scope.classId || req.body?.batchId !== scope.batchId) {
      fail(404, '班级或会议批次不存在。');
    }
    if (Object.keys(req.body).some(key => key !== 'classId' && key !== 'batchId')) {
      fail(400, '材料清单由服务端确定，请重新打开打包页面。');
    }
    if (buildingPackage) fail(409, '已有材料包正在生成，请稍后重试。');
    buildingPackage = true;
    try {
      const meeting = await readMaterial(manifest.entries[0], () =>
        fromWorker('/api/materials-meeting', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(personalSamples.map(({ profile, studentNo, votes, passed }) => ({
            name: profile.name, id: studentNo, date: '2026年9月15日',
            votes: String(votes), result: passed ? '同意' : '不同意',
          }))),
        }, 145_000), CLASS_MATERIALS_MAX_BYTES);
      const materials = [meeting];
      let remainingBytes = CLASS_MATERIALS_MAX_BYTES - meeting.bytes.length;
      for (const [index, candidate] of passed.entries()) {
        const material = await readMaterial(manifest.entries[index + 1],
          () => renderSamplePersonal(candidate, '/api/materials-personal'), remainingBytes);
        materials.push(material);
        remainingBytes -= material.bytes.length;
      }
      const bytes = await packClassMaterialsZip(manifest, materials);
      const oldest = packages.keys().next().value;
      if (packages.size >= 4 && oldest) evictPackage(oldest);
      const id = randomUUID();
      const expires = Date.now() + LIFETIME;
      const timer = setTimeout(() => evictPackage(id), LIFETIME).unref();
      packages.set(id, { actor, expires, bytes, timer });
      res.set('Cache-Control', 'no-store').status(201).json({
        id, name: manifest.fileName, sizeBytes: bytes.length, expiresAt: new Date(expires).toISOString(),
      });
    } finally {
      buildingPackage = false;
    }
  }));

  router.get('/materials/:id', run((req, res, actor) => {
    const { id } = req.params;
    const stored = packages.get(id);
    if (stored && stored.expires <= Date.now()) evictPackage(id);
    if (!stored || stored.actor !== actor || stored.expires <= Date.now()) {
      fail(404, '材料包已过期或不可用，请重新生成。');
    }
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': "attachment; filename=materials.zip; filename*=UTF-8''" + encodeURIComponent(manifest.fileName),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }).send(stored.bytes);
  }));

  router.get('/personal', run((_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      classLabel: personalSampleClass,
      recommendedOn: personalSampleDate,
      candidates: personalSamples.map(({ id, studentNo, passed, profile }) => ({
        id, studentNo, passed, name: profile.name,
      })),
    });
  }));

  router.post('/personal', express.json({ limit: '8kb' }), run(async (req, res, actor) => {
    const selected: unknown = req.body?.selected;
    const known = new Set(personalSamples.map(item => item.id));
    if (!Array.isArray(selected) || !selected.length || selected.length > known.size ||
        selected.some(id => typeof id !== 'string' || !known.has(id)) ||
        new Set(selected).size !== selected.length) {
      fail(400, '请选择有效且不重复的样例团员。');
    }
    const { eligible, skipped } = determinePersonalForms(personalSamples, selected);
    const documents: Array<{ id: string; candidateId: string; name: string }> = [];
    const failures: Array<{ candidateId: string; name: string; message: string }> = [];
    for (const candidate of eligible) {
      const name = candidate.profile.name;
      try {
        const data = await json<{ id: string }>(await renderSamplePersonal(candidate, '/api/personal-preview'));
        remember(personalOwners, data.id, actor);
        documents.push({ id: data.id, candidateId: candidate.id, name: personalNames.get(candidate.id)! });
      } catch (error) {
        failures.push({
          candidateId: candidate.id, name,
          message: error instanceof PartyError || error instanceof PersonalFormInputError
            ? error.message
            : '文件生成失败，请重试。',
        });
      }
    }
    res.json({ documents, failures, skipped: skipped.map(item => item.profile.name) });
  }));

  router.get('/personal/:id/:file', run(async (req, res, actor) => {
    const { id, file } = req.params;
    if (!['page-1.png', 'personal.docx', 'personal.pdf'].includes(file) || !owns(personalOwners, id, actor)) {
      fail(404, '个人表已过期或不可用。');
    }
    await sendFile(res, '/api/personal-result/' + id + '/' + file);
  }));

  router.post('/signatures', express.json({ limit: '4kb' }), run(async (req, res, actor) => {
    const { photoId, crop, mode } = req.body ?? {};
    if (typeof photoId !== 'string' || !allowedId.test(photoId) ||
        !['auto', 'preserve', 'grid-review', 'red-review'].includes(mode) ||
        (crop != null && (!Array.isArray(crop) || crop.length !== 4 ||
         crop.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)))) {
      fail(400, '签字照处理参数无效。');
    }
    if (!owns(photoOwners, photoId, actor)) fail(404, '签字照已过期或不可用，请重新上传。');
    const result = await json<{ id: string }>(await fromWorker('/api/signatures', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoId, crop, mode }),
    }, 45_000));
    remember(signatureOwners, result.id, actor);
    res.set('Cache-Control', 'no-store').status(201).json(result);
  }));

  router.get('/signature-source/:id', run(async (req, res, actor) => {
    if (!owns(photoOwners, req.params.id, actor)) fail(404, '签字照已过期或不可用，请重新上传。');
    await sendFile(res, '/api/signature-source/' + req.params.id);
  }));

  router.get('/signature-export/:id', run(async (req, res, actor) => {
    if (!owns(signatureOwners, req.params.id, actor)) fail(404, '白底签字照已过期，请重新处理。');
    await sendFile(res, '/api/signature-export/' + req.params.id);
  }));

  router.get('/signature-result/:id/:file', run(async (req, res, actor) => {
    const { id, file } = req.params;
    if (!['original.png', 'processed.png'].includes(file) || !owns(signatureOwners, id, actor)) {
      fail(404, '处理结果已过期或不可用。');
    }
    await sendFile(res, '/api/signature-result/' + id + '/' + file);
  }));

  if (actual) {
    const { releases, actor: identify } = actual;
    async function renderMeeting(input: Parameters<MaterialRenderers['meeting']>[0],
      secretary: Parameters<MaterialRenderers['meeting']>[1]) {
      const result = await json<{ id: string }>(await fromWorker('/api/frozen-meeting', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photos: input.photos, attendance: input.attendance, meeting: input.meeting,
          secretary: secretary.data.toString('base64') }),
      }, 145_000));
      if (!allowedId.test(result.id)) fail(502, '会议材料生成结果无效。');
      return result.id;
    }
    const renderers: MaterialRenderers = {
      async meeting(input, secretary) {
        const id = await renderMeeting(input, secretary);
        const [word, pdf] = await Promise.all(['meeting.docx', 'meeting.pdf'].map(async name =>
          workerBytes(await fromWorker('/api/result/' + id + '/' + name), CLASS_MATERIALS_MAX_BYTES)));
        return { word, pdf };
      },
      async personal(word) {
        if (word.length > 1024 * 1024) fail(413, '个人推优登记表超过单文件上限。');
        return workerBytes(await fromWorker('/api/materials-personal-pdf', {
          method: 'POST', body: new Uint8Array(word),
        }, 130_000), CLASS_MATERIALS_MAX_BYTES);
      },
    };
    function photoReferences(value: unknown) {
      if (!Array.isArray(value) || value.length < 1 || value.length > 4 ||
          new Set(value).size !== value.length || value.some(id => typeof id !== 'string' || !allowedId.test(id))) {
        fail(400, '请选择 1 至 4 张不同的会议照片。');
      }
      return value as string[];
    }
    function attendanceReferences(value: unknown) {
      if (!Array.isArray(value) || value.length < 1 || value.length > 4) fail(400, '请选择出席签字照片。');
      const parts = value.map((item): SignoffPart => {
        const { id, split } = object(item, ['id', 'split']);
        if (typeof id !== 'string' || !allowedId.test(id)) fail(400, '出席签字照片引用无效。');
        if (split === undefined) return { id };
        const { axis, fraction } = object(split, ['axis', 'fraction']);
        if ((axis !== 'x' && axis !== 'y') || typeof fraction !== 'number' ||
            !Number.isFinite(fraction) || fraction < .1 || fraction > .9) fail(400, '签字分段范围无效。');
        return { id, split: { axis, fraction } };
      });
      if (new Set(parts.map(part => part.id)).size !== parts.length) fail(400, '签字照片重复。');
      return parts;
    }
    function authorizePhotos(ids: string[], actor: string) {
      if (!ids.every(id => owns(photoOwners, id, actor))) fail(404, '会议照片已过期或不可用，请重新上传。');
    }
    router.post('/v1/layout', express.json({ limit: '2kb' }), run(async (req, res, actor) => {
      identify(req);
      const input = photoReferences(object(req.body, ['photos']).photos);
      authorizePhotos(input, actor);
      res.json(await json(await fromWorker('/api/layout', {
        method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' },
      })));
    }));
    router.post('/v1/meeting', express.json({ limit: '24kb' }), run(async (req, res, actor) => {
      const signer = identify(req);
      const { snapshot, photos: value, attendance } = object(req.body, ['snapshot', 'photos', 'attendance']);
      const photos = photoReferences(value);
      authorizePhotos(photos, actor);
      const parts = attendanceReferences(attendance);
      if (!parts.every(part => owns(signatureOwners, part.id, actor))) fail(404, '出席签字照片已过期或不可用。');
      const input = releases.prepareMeeting(signer, snapshot, photos, parts);
      const current = releases.signatures.current(signer);
      if (!current) fail(422, '请先保存本人的电子签名。');
      const signature = releases.signatures.readForRender(signer, current.id);
      try {
        const id = await renderMeeting(input, signature);
        const latest = identify(req);
        if (latest.role !== signer.role || releases.signatures.current(latest)?.id !== current.id) {
          fail(409, '签名或身份已变化，请重新生成。');
        }
        remember(reportOwners, id, actor);
        res.status(201).json({ id, word: 'meeting.docx', pdf: 'meeting.pdf' });
      } finally {
        signature.data.fill(0);
      }
    }));
    router.post('/v1/personal', express.json({ limit: '4kb' }), run(async (req, res, actor) => {
      identify(req);
      const { profile, recommendedOn } = object(req.body, ['profile', 'recommendedOn']);
      const fields = object(profile, ['name', 'sex', 'ethnicity', 'major', 'birthMonth', 'education', 'nativePlace', 'leaguePosition']);
      if (typeof recommendedOn !== 'string' || Object.values(fields).some(value => typeof value !== 'string')) {
        fail(400, '个人表字段格式无效。');
      }
      try {
        const word = await renderPersonalDocx({ profile: fields as Record<string, string>, recommendedOn });
        const { id } = await json<{ id: string }>(await fromWorker('/api/frozen-personal-preview', {
          method: 'POST', body: new Uint8Array(word),
        }, 130_000));
        remember(personalOwners, id, actor);
        res.status(201).json({ id, word: 'personal.docx', pdf: 'personal.pdf' });
      } catch (error) {
        if (error instanceof PersonalFormInputError) fail(422, error.message);
        throw error;
      }
    }));
    router.get('/saved-signature', run((req, res) => res.json(releases.signatures.current(identify(req)) ?? null)));
    router.post('/saved-signature', express.json({ limit: '2kb' }), run(async (req, res, actor) => {
      const signer = identify(req);
      const { resultId } = object(req.body, ['resultId']);
      if (typeof resultId !== 'string' || !owns(signatureOwners, resultId, actor)) {
        fail(404, '白底签名结果不可用，请重新处理。');
      }
      const bytes = await workerBytes(await fromWorker('/api/saved-signature/' + resultId), 640 * 1024);
      try {
        const current = identify(req);
        if (current.role !== signer.role) fail(409, '用户角色已变更，请刷新。');
        if (!owns(signatureOwners, resultId, actor)) fail(404, '白底签名结果已过期，请重新处理。');
        res.status(201).json(releases.signatures.save(current, bytes));
      } finally {
        bytes.fill(0);
      }
    }));
    router.delete('/saved-signature/:id', run((req, res) => {
      releases.signatures.revoke(identify(req), req.params.id);
      res.status(204).end();
    }));
    router.get('/releases', run((req, res) => res.json(releases.list(identify(req)))));
    router.get('/editor/:classId', run((req, res) => res.json(releases.editor(identify(req), req.params.classId))));
    router.put('/editor/:classId', express.json({ limit: '24kb' }), run((req, res) => {
      res.json(releases.saveEditor(identify(req), req.params.classId, req.body));
    }));
    router.get('/release-reviewers', run((req, res) => res.json(releases.reviewers(identify(req)))));
    router.get('/releases/:id', run((req, res) => res.json(releases.status(identify(req), req.params.id))));
    router.post('/releases', express.json({ limit: '24kb' }), run((req, res, actor) => {
      const data = object(req.body, ['requestId', 'snapshot', 'photos', 'attendance']);
      const photoIds = photoReferences(data.photos);
      const parts = attendanceReferences(data.attendance);
      const result = releases.submit(identify(req), data.requestId, data.snapshot, photoIds, parts, () => {
        authorizePhotos(photoIds, actor);
        if (!parts.every(part => owns(signatureOwners, part.id, actor))) fail(404, '出席签字照片已过期或不可用，请重新上传。');
      }, renderers);
      res.status(result.state === 'building' ? 202 : 200).json(result);
    }));
    router.post('/releases/:id/approve', express.json({ limit: '2kb' }), run((req, res) => {
      const { revision } = object(req.body, ['revision']);
      const result = releases.approve(identify(req), req.params.id, revision, renderers);
      res.status(result.state === 'archiving' ? 202 : 200).json(result);
    }));
    router.post('/releases/:id/revoke', run((req, res) => {
      releases.revoke(identify(req), req.params.id);
      res.status(204).end();
    }));
    router.get('/releases/:id/:revision/:file', run(async (req, res) => {
      const { id, revision, file } = req.params;
      const signer = identify(req);
      if (protectedDownloads >= MAX_PROTECTED_DOWNLOADS) {
        res.set('Retry-After', '2');
        fail(429, '材料下载较多，请稍后重试。');
      }
      protectedDownloads++;
      let finished = false;
      let reading = true;
      let responseDone = false;
      const releaseSlot = () => {
        if (finished || reading || !responseDone) return;
        finished = true;
        protectedDownloads--;
      };
      const markDone = () => { responseDone = true; releaseSlot(); };
      res.once('close', markDone);
      res.once('finish', markDone);
      try {
        const { data, name } = await releases.readFile(signer, id, file, revision);
        if (res.destroyed) return;
        const pdf = name.endsWith('.pdf');
        res.set({
          'Content-Type': pdf ? 'application/pdf' : name.endsWith('.zip') ? 'application/zip'
            : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': (pdf ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(name),
        }).send(data);
      } catch (error) {
        markDone();
        throw error;
      } finally {
        reading = false;
        releaseSlot();
      }
    }));
  }

  router.get('/thumb/:id', run(async (req, res, actor) => {
    if (!owns(photoOwners, req.params.id, actor)) fail(404, '照片已过期或不可用。');
    await sendFile(res, '/api/thumb/' + req.params.id);
  }));
  router.get('/result/:id/:file', run(async (req, res, actor) => {
    const { id, file } = req.params;
    if (!files.has(file) || !owns(reportOwners, id, actor)) fail(404, '文件已过期或不可用。');
    await sendFile(res, '/api/result/' + id + '/' + file);
  }));
  return router;
}
