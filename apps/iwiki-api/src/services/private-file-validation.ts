import { extname } from 'node:path';
import AdmZip from 'adm-zip';
import { validateFileUpload } from './upload-validation.js';
export function fileSignature(bytes: Buffer, prefix: Buffer | string, offset = 0) { const b = typeof prefix === 'string' ? Buffer.from(prefix) : prefix; return bytes.subarray(offset, offset + b.length).equals(b); }
export function verifiedFileMime(name: string, bytes: Buffer, fail: (status: number, message: string) => never): string {
    const ext = extname(name).toLowerCase();
    const validation = validateFileUpload(name);
    if (!validation.isValid)
        fail(400, validation.error ?? '文件类型不支持');
    const fixed: Record<string, [
        string,
        boolean
    ]> = {
        '.pdf': ['application/pdf', fileSignature(bytes, '%PDF-')],
        '.png': ['image/png', fileSignature(bytes, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.includes(Buffer.from('IEND'))],
        '.jpg': ['image/jpeg', fileSignature(bytes, Buffer.from([255, 216, 255]))], '.jpeg': ['image/jpeg', fileSignature(bytes, Buffer.from([255, 216, 255]))],
        '.gif': ['image/gif', fileSignature(bytes, 'GIF87a') || fileSignature(bytes, 'GIF89a')],
        '.webp': ['image/webp', fileSignature(bytes, 'RIFF') && fileSignature(bytes, 'WEBP', 8)],
        '.bmp': ['image/bmp', fileSignature(bytes, 'BM') && bytes.length >= 54],
        '.mp4': ['video/mp4', fileSignature(bytes, 'ftyp', 4) && bytes.length >= 16], '.mov': ['video/quicktime', fileSignature(bytes, 'ftyp', 4) && bytes.length >= 16],
        '.webm': ['video/webm', fileSignature(bytes, Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && bytes.includes(Buffer.from('webm'))],
    };
    if (fixed[ext]) {
        if (!fixed[ext][1])
            fail(400, '文件内容与扩展名不一致');
        return fixed[ext][0];
    }
    if (ext === '.doc' || ext === '.ppt') {
        const stream = ext === '.doc' ? 'WordDocument' : 'PowerPoint Document';
        if (!fileSignature(bytes, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) || !bytes.includes(Buffer.from(stream, 'utf16le')))
            fail(400, 'Office 文件内容无效');
        return ext === '.doc' ? 'application/msword' : 'application/vnd.ms-powerpoint';
    }
    if (['.zip', '.docx', '.pptx'].includes(ext)) {
        if (!fileSignature(bytes, Buffer.from([0x50, 0x4b])))
            fail(400, 'ZIP 或 Office 文件内容无效');
        try {
            const archive = new AdmZip(bytes);
            const entries = archive.getEntries();
            if (entries.length > 5000 || entries.reduce((n, e) => n + e.header.size, 0) > 200 * 1024 * 1024 || entries.some(e => e.entryName.includes('..') || e.entryName.startsWith('/') || e.entryName.includes('\\')))
                fail(400, '压缩包结构无效或过大');
            if (ext !== '.zip') {
                const root = ext === '.docx' ? 'word/document.xml' : 'ppt/presentation.xml';
                if (!archive.getEntry('[Content_Types].xml') || !archive.getEntry(root) || entries.some(e => /vbaProject\.bin$/i.test(e.entryName)))
                    fail(400, 'Office 文件内容无效');
            }
        }
        catch (e) {
            if (e instanceof Error && 'status' in e)
                throw e;
            fail(400, '压缩包损坏');
        }
        return ext === '.zip' ? 'application/zip' : ext === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    }
    fail(400, '支持 PDF、Word、PPT、栅格图片、MP4/MOV/WebM 视频和 ZIP');
}
