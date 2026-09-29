import WebSocket from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const doc = new Y.Doc();
const awareness = new awarenessProtocol.Awareness(doc);
const ws = new WebSocket('ws://localhost:3001/ws/collab/page-ShwBqh9I?token=user-oauth-1158');
ws.binaryType = 'arraybuffer';

doc.on('update', (update, origin) => {
  if (origin === 'remote') return; // 只统计本地应用后由我们转发的？不——本地写入才有 origin 非 remote
  // 我们自己不写文档，这里不会触发
});

let lastClock = new Map();
ws.on('open', () => {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 0);
  syncProtocol.writeSyncStep1(enc, doc);
  ws.send(encoding.toUint8Array(enc), { binary: true });
});

let count = 0;
let pending = [];
ws.on('message', (data) => {
  const dec = decoding.createDecoder(new Uint8Array(data));
  const type = decoding.readVarUint(dec);
  if (type === 0) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    syncProtocol.readSyncMessage(dec, enc, doc, 'observer');
    if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc), { binary: true });
  } else if (type === 1) {
    awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), 'obs');
  }
});

// 每秒解码当前文档状态：文本 + 两个 map 的变更来源
setInterval(() => {
  const text = doc.getText('content').toString();
  const frag = doc.getXmlFragment('doc');
  // 解码 update 流里的 clientID：直接看 pendingStructs 不行，用 sv 对比
  const sv = Y.encodeStateVector(doc);
  console.log(`[state] text=${JSON.stringify(text.slice(0, 30))} textLen=${text.length} fragLen=${frag.length} svLen=${sv.length}`);
}, 1000);

// 记录收到的 update 的 (clientID,clock) 头部：update 的 varuint 头是 clientID
function decodeUpdateHeader(u) {
  // Yjs update: 0, then varuint length of struct storage... 简化：只取前几个 varuint
  const dec = decoding.createDecoder(u);
  const nums = [];
  for (let i = 0; i < 6 && !dec.hasContent(); i++) {
    nums.push(decoding.readVarUint(dec));
  }
  return nums;
}
ws.on('message', (data) => {}); // 占位
ws.on('error', (e) => { console.error(e.message); process.exit(1); });
