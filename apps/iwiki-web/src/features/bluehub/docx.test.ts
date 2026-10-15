import test from 'node:test';
import assert from 'node:assert/strict';
// Decode STORE ZIP entries independently and check their CRC32 and central directory.
function unpack(bytes: Uint8Array) {
 const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);const files=new Map<string,string>();let p=0;
 while(data.getUint32(p,true)===0x04034b50){
  assert.equal(data.getUint16(p+8,true),0);const size=data.getUint32(p+18,true),n=data.getUint16(p+26,true),extra=data.getUint16(p+28,true);const name=new TextDecoder().decode(bytes.slice(p+30,p+30+n));const start=p+30+n+extra;const content=bytes.slice(start,start+size);
  let crc=0xffffffff;for(const byte of content){crc^=byte;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}assert.equal((crc^0xffffffff)>>>0,data.getUint32(p+14,true));files.set(name,new TextDecoder().decode(content));p=start+size;
 }
 assert.equal(data.getUint32(p,true),0x02014b50);assert.equal(data.getUint32(bytes.length-22,true),0x06054b50);assert.equal(data.getUint16(bytes.length-12,true),files.size);return files;
}
test('DOCX is a valid OOXML ZIP with Unicode and escaped editable paragraphs',async()=>{
 const {buildReportDocx}=await import('./docx');const files=unpack(buildReportDocx('林予安 <述职>','## 工作成果\n中文 & <安全> "引号"\n下一行 🌱'));
 for(const name of ['[Content_Types].xml','_rels/.rels','word/document.xml','word/styles.xml','word/_rels/document.xml.rels'])assert.ok(files.has(name),name);
 const xml=files.get('word/document.xml')!;assert.ok(xml.includes('林予安 &lt;述职&gt;'));assert.ok(xml.includes('中文 &amp; &lt;安全&gt;'));assert.ok(xml.includes('🌱'));assert.ok(!xml.includes('<安全>'));assert.ok(xml.includes('Heading2'));assert.ok(files.get('_rels/.rels')!.includes('word/document.xml'));
});
test('download filename strips unsafe path characters and handles blank title',async()=>{
 const {safeReportFilename}=await import('./docx');assert.equal(safeReportFilename('../述职:报告?','docx'),'.._述职_报告_.docx');assert.equal(safeReportFilename('   ','pdf'),'述职报告.pdf');
});
test('an edited leading title appears once and replaces generated title in the Word document',async()=>{
 const {buildReportDocx}=await import('./docx');const xml=unpack(buildReportDocx('默认述职报告','# 自己修改的标题\n\n## 工作\n具体内容')).get('word/document.xml')!;
 assert.equal((xml.match(/自己修改的标题/g)||[]).length,1);assert.ok(!xml.includes('默认述职报告'));
});
