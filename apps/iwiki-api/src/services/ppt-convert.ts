/**
 * PPT/Word 等 Office 文件转 PDF：调用本机 LibreOffice（headless）。
 *
 * 为什么走服务端转换而不是前端解析：
 * - LibreOffice 的渲染保真度远高于纯前端 pptx 解析（业界通用做法）；
 * - 前端只需一套 pdfjs 渲染器，PPT 与 PDF 的翻页/双页/放映全部复用；
 * - 转换结果随源文件一起缓存，同一个文件只转一次。
 *
 * 部署要求：服务器安装 LibreOffice（`apt install libreoffice-impress`）。
 * 未安装时返回明确错误，前端自动降级为「附件卡片」模式。
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** soffice 可执行文件探测：优先环境变量，其次 Linux/Windows 常见路径 */
function resolveSoffice(): string | null {
  const fromEnv = process.env.LIBREOFFICE_PATH?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const candidates = [
    '/usr/bin/soffice',
    '/usr/local/bin/soffice',
    '/usr/bin/libreoffice',
    '/opt/libreoffice/program/soffice',
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  ];
  for (const item of candidates) {
    if (existsSync(item)) return item;
  }
  // 退化为 PATH 查找（Linux 上 soffice 常通过 PATH 可用）
  return null;
}

export function isPptConvertAvailable(): boolean {
  return resolveSoffice() !== null || Boolean(process.env.LIBREOFFICE_PATH);
}

export interface ConvertResult {
  ok: boolean;
  pdf?: Buffer;
  error?: string;
}

/** 串行化转换：LibreOffice 同一 profile 并发启动会互相抢占，排队执行最稳 */
let queue: Promise<unknown> = Promise.resolve();

export function convertOfficeToPdf(input: Buffer, fileName: string): Promise<ConvertResult> {
  const run = async (): Promise<ConvertResult> => {
    const soffice = resolveSoffice() ?? process.env.LIBREOFFICE_PATH ?? 'soffice';
    const workDir = await mkdtemp(path.join(tmpdir(), 'iwiki-convert-'));
    const profileDir = path.join(workDir, 'profile');
    const ext = path.extname(fileName).toLowerCase() || '.pptx';
    const inputPath = path.join(workDir, `source${ext}`);
    try {
      await writeFile(inputPath, input);
      await new Promise<void>((resolve, reject) => {
        const child = execFile(
          soffice,
          [
            '--headless',
            '--norestore',
            '--nolockcheck',
            '--nodefault',
            `-env:UserInstallation=file://${profileDir.replace(/\\/g, '/')}`,
            '--convert-to',
            'pdf',
            '--outdir',
            workDir,
            inputPath,
          ],
          { timeout: 120_000, windowsHide: true },
          (error) => {
            if (error) reject(error);
            else resolve();
          },
        );
        child.on('error', reject);
      });
      const pdfPath = path.join(workDir, 'source.pdf');
      if (!existsSync(pdfPath)) {
        return { ok: false, error: '转换未生成 PDF（文件可能损坏或格式不受支持）' };
      }
      const pdf = await readFile(pdfPath);
      return { ok: true, pdf };
    } catch (e) {
      const message = e instanceof Error ? e.message : '转换失败';
      return {
        ok: false,
        error: message.includes('ENOENT')
          ? '服务器未安装 LibreOffice（无法把 PPT 转成 PDF），已自动改用附件卡片模式'
          : `转换失败：${message}`,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  };
  const task = queue.then(run, run);
  queue = task.catch(() => {});
  return task;
}
