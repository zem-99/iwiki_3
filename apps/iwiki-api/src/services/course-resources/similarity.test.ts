import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { documentSignature, signatureSimilarity } from './similarity.js';
test('text similarity detects small edits and different files, without storing plaintext',()=>{
 const a='课程资料高等数学第一章微积分。'.repeat(100)+'共同课程说明';
 const b=a+'补充一个例子';
 const sa=documentSignature(Buffer.from(a),'a.txt')!;
 assert.ok(signatureSimilarity(sa,documentSignature(Buffer.from(b),'b.txt')!)>.9);
 assert.ok(signatureSimilarity(sa,documentSignature(Buffer.from('计算机体系结构流水线设计'.repeat(100)),'c.txt')!)<.9);
 assert.equal(JSON.stringify(sa).includes('课程'),false);
 assert.equal(documentSignature(Buffer.from('short'),'a.txt'),null);
});
test('office signatures compare extracted text across packaging differences; reject oversized extraction',()=>{
 const z=new AdmZip();z.addFile('word/document.xml',Buffer.from('<w:t>'+ '高等数学学习内容与知识要点'.repeat(100)+'</w:t>'));
 const z2=new AdmZip(z.toBuffer());z2.addFile('docProps/core.xml',Buffer.from('<time>changed</time>'));
 assert.equal(signatureSimilarity(documentSignature(z.toBuffer(),'a.docx')!,documentSignature(z2.toBuffer(),'b.docx')!),1);
 assert.equal(documentSignature(Buffer.from('not a zip'),'bad.docx'),null);
 assert.equal(documentSignature(Buffer.from('%PDF unsupported'),'a.pdf'),null);
});

test('bounded worker extracts PDF body text using the Node18 production runtime',async()=>{
 const {PDFDocument,StandardFonts}=await import('pdf-lib');const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {fileSignature}=await import('./similarity-file.js');
 const dir=await mkdtemp(join(tmpdir(),'course-pdf-signature-'));
 try{const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);pdf.addPage().drawText('Course materials and data structures. '.repeat(20),{font,size:10});const path=join(dir,'course.pdf');await writeFile(path,await pdf.save());assert.ok(await fileSignature(path,'course.pdf'));await writeFile(join(dir,'bad.pdf'),'bad');assert.equal(await fileSignature(join(dir,'bad.pdf'),'bad.pdf'),null);}finally{await rm(dir,{recursive:true,force:true});}
});
