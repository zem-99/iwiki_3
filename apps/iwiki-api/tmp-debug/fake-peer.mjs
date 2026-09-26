import WebSocket from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const pageId = process.argv[2] ?? 'page-ShwBqh9I';
const token = process.argv[3] ?? 'user-oauth-1158';
// 逗号分隔的偏移序列：轮播广播，测绘解码端映射
const offsets = (process.argv[4] ?? '3').split(',').map(Number);
const observeOnly = process.argv[5] === 'observe';

const doc = new Y.Doc();
const awareness = new awarenessProtocol.Awareness(doc);
const ws = new WebSocket(`ws://localhost:3001/ws/collab/${pageId}?token=${token}`);
ws.binaryType = 'arraybuffer';
const send = (msg) => ws.send(msg, { binary: true });

awareness.on('update', ({ added, updated, removed }, origin) => {
  if (origin) return; // 只广播本地变化，避免回传远端状态造成回环
  const changed = added.concat(updated, removed);
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 1);
  encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
  send(encoding.toUint8Array(enc));
});

ws.on('open', () => {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 0);
  syncProtocol.writeSyncStep1(enc, doc);
  send(encoding.toUint8Array(enc));
  awareness.setLocalStateField('user', { id: 'fake-peer', name: 'FakePeer', color: '#ff2200', state: 'editing' });
  if (!observeOnly) {
    let i = 0;
    const apply = () => {
      const o = offsets[i % offsets.length];
      i += 1;
      awareness.setLocalStateField('cursor', { anchor: o, head: o });
      console.log(`[emit] offset=${o} t=${Date.now() % 100000}`);
    };
    apply();
    setInterval(apply, 2500);
  }
});

// 观察页面广播的光标（测绘发出端）
let lastLogged = '';
ws.on('message', (data) => {
  const dec = decoding.createDecoder(new Uint8Array(data));
  const type = decoding.readVarUint(dec);
  if (type === 0) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    syncProtocol.readSyncMessage(dec, enc, doc, 'fake');
    if (encoding.length(enc) > 1) send(encoding.toUint8Array(enc));
  } else if (type === 1) {
    const before = new Map();
    awareness.getStates().forEach((s, cid) => before.set(cid, s.cursor));
    awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), 'fake');
    awareness.getStates().forEach((s, cid) => {
      if (s.user?.id === 'fake-peer') return;
      const key = `${s.user?.name}:${JSON.stringify(s.cursor)}`;
      if (key !== lastLogged) {
        lastLogged = key;
        console.log(`[page-cursor] ${key} t=${Date.now() % 100000}`);
      }
    });
  }
});
ws.on('error', (e) => { console.error('[ws error]', e.message); process.exit(1); });
console.log('fake peer running, offsets =', offsets, 'observeOnly =', observeOnly);
