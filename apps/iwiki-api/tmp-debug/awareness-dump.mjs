import WebSocket from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const pageId = process.argv[2] ?? 'page-kONGGZgc';
const doc = new Y.Doc();
const awareness = new awarenessProtocol.Awareness(doc);
const ws = new WebSocket(`ws://localhost:3001/ws/collab/${pageId}?token=user-oauth-1158`);
ws.binaryType = 'arraybuffer';
const send = (msg) => ws.send(msg, { binary: true });

ws.on('open', () => {
  const encSync = encoding.createEncoder();
  encoding.writeVarUint(encSync, 0);
  syncProtocol.writeSyncStep1(encSync, doc);
  send(encoding.toUint8Array(encSync));
  const encA = encoding.createEncoder();
  encoding.writeVarUint(encA, 3);
  send(encoding.toUint8Array(encA));
});

ws.on('message', (data) => {
  const buf = new Uint8Array(data);
  const dec = decoding.createDecoder(buf);
  const type = decoding.readVarUint(dec);
  if (type === 1) {
    awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), 'remote');
  }
});

setTimeout(() => {
  const states = awareness.getStates();
  const out = [];
  states.forEach((raw, clientId) => {
    const u = raw?.user ?? {};
    out.push({ clientId, id: u.id, role: u.role, state: u.state });
  });
  const editorIds = out.filter(o => o.role !== 'viewer').map(o => o.clientId);
  console.log(JSON.stringify({ states: out, minEditor: Math.min(...(editorIds.length?editorIds:[Infinity])) }));
  process.exit(0);
}, 3000);
