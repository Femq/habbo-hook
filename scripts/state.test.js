// node scripts/state.test.js : unit tests for core/state.js (Plugin API 8 room items, WiredMovements, VariableFx).
const assert = require('assert');
const path = require('path');

// Minimal EVA_WIRE binary writer for constructing realistic build-140 server packets
class Writer {
  constructor() { this.chunks = []; }
  i(v) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v | 0); this.chunks.push(b); return this; }
  u(v) { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, v); this.chunks.push(b); return this; }
  B(v) { this.chunks.push(Uint8Array.of(v ? 1 : 0)); return this; }
  l(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(v)); this.chunks.push(b); return this; }
  s(v) {
    const enc = new TextEncoder().encode(String(v));
    const b = new Uint8Array(2 + enc.length);
    new DataView(b.buffer).setUint16(0, enc.length);
    b.set(enc, 2);
    this.chunks.push(b);
    return this;
  }
  bytes() {
    let len = 0;
    for (const c of this.chunks) len += c.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

function writeStuff(w, st) {
  const flags = st.flags || 0;
  w.i((st.type & 255) | flags);
  switch (st.type) {
    case 0: w.s(st.state || ''); break;
    case 1: {
      const entries = Object.entries(st.map || {});
      w.i(entries.length);
      for (const [k, v] of entries) { w.s(k); w.s(v); }
      break;
    }
    case 2: {
      const arr = st.arr || [];
      w.i(arr.length);
      for (const s of arr) w.s(s);
      break;
    }
    case 3: w.s(st.state || '').i(st.result || 0); break;
    case 4: break;
    case 5: {
      const ints = st.ints || [];
      w.i(ints.length);
      for (const n of ints) w.i(n);
      break;
    }
    case 6: {
      const entries = st.entries || [];
      w.s(st.state || '').i(st.scoreType || 0).i(st.clearType || 0).i(entries.length);
      for (const e of entries) {
        w.i(e.score).i(e.users.length);
        for (const u of e.users) w.s(u);
      }
      break;
    }
    case 7: w.s(st.state || '').i(st.hits || 0).i(st.target || 0); break;
    default: throw new Error('bad test stuff type ' + st.type);
  }
  if (flags & 256) w.i(st.uniqueSerial || 0).i(st.uniqueSize || 0);
}

function writeFloorItem(w, it) {
  w.i(it.id).i(it.typeId).i(it.x).i(it.y).i(it.dir)
    .s(String(it.z)).s(String(it.h != null ? it.h : 0))
    .i(it.extra || 0);
  writeStuff(w, it.stuff || { type: 0, state: '' });
  w.i(it.expires != null ? it.expires : -1)
    .i(it.usage != null ? it.usage : 1)
    .i(it.ownerId != null ? it.ownerId : 1);
  if (it.typeId < 0) w.s(it.staticClass || 'static_default');
}

function writeWallItem(w, it, intId) {
  if (intId) w.i(it.id); else w.s(String(it.id));
  w.i(it.typeId).s(it.loc).s(it.state || '')
    .i(it.expires != null ? it.expires : -1)
    .i(it.usage != null ? it.usage : 1)
    .i(it.ownerId != null ? it.ownerId : 1);
}

// Load latest bundled names + summaries + state in Node
const fs = require('fs');
const dataDir = path.join(__dirname, '..', 'data');
const latestNames = fs.readdirSync(dataDir)
  .filter(f => /^names\d+\.js$/.test(f))
  .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
  .pop();
if (!latestNames) throw new Error('No data/names<N>.js file found');
require(path.join(dataDir, latestNames));
globalThis.__habboDecode = require(path.join(dataDir, 'decode.js'));
globalThis.__habboSummary = require(path.join(dataDir, 'summaries.js'));
const state = require(path.join(__dirname, '..', 'core', 'state.js'));

const headerOf = (dir, name) => {
  const tbl = globalThis.__HABBO_NAMES[dir];
  for (const [h, v] of Object.entries(tbl)) {
    if (v && v.n === name) return Number(h);
  }
  throw new Error('Header not found: ' + dir + ' ' + name);
};

let seq = 1;
function feedIn(name, bytes, extra = {}) {
  state._feed({ seq: seq++, t: Date.now(), dir: 'in', h: headerOf('in', name), data: bytes, ...extra });
}

function runTests() {
  state._reset();
  const events = [];
  const off = state.on((type, data) => events.push({ type, data }));
  const clearEvents = () => { events.length = 0; };

  // 1. RoomReady -> isRoomReady false before Objects
  feedIn('RoomReady', new Writer().s('model_a').i(1001).bytes());
  assert.strictEqual(state.room().id, 1001);
  assert.strictEqual(state.isRoomReady(), false, 'not ready before Objects');

  // 2. Objects with StuffData types 0, 1, 2, 3, 4, 5, 6, 7 + unique flag 256, owners, and high 32-bit server IDs
  const objW = new Writer();
  objW.i(2).i(10).s('Alice').i(20).s('Bob');
  const testItems = [
    { id: 101, typeId: 500, x: 1, y: 2, dir: 0, z: 0.01, h: 0.5, ownerId: 10, stuff: { type: 0, state: 'legacy_on' } },
    { id: 102, typeId: 501, x: 2, y: 2, dir: 2, z: 0.8, h: 1.0, ownerId: 20, stuff: { type: 1, map: { state: 'map_val', k: 'v' } } },
    { id: 103, typeId: 502, x: 3, y: 2, dir: 4, z: 1.25, h: 0.1, ownerId: 10, stuff: { type: 2, arr: ['arr0', 'arr1'] } },
    { id: 104, typeId: 503, x: 4, y: 2, dir: 6, z: 2.0, h: 0.2, ownerId: 10, stuff: { type: 3, state: 'vote_yes', result: 42 } },
    { id: 105, typeId: 504, x: 5, y: 2, dir: 0, z: 0, h: 0, ownerId: 10, stuff: { type: 4 } },
    { id: 106, typeId: 505, x: 6, y: 2, dir: 2, z: 0.5, h: 0.5, ownerId: 10, stuff: { type: 5, ints: [77, 88] } },
    { id: 107, typeId: 506, x: 7, y: 2, dir: 4, z: 3.14, h: 1.2, ownerId: 20, stuff: { type: 6, state: 'hs', scoreType: 1, clearType: 2, entries: [{ score: 999, users: ['Alice', 'Bob'] }] } },
    { id: 108, typeId: 507, x: 8, y: 2, dir: 6, z: 7.4, h: 0.3, ownerId: 20, stuff: { type: 7, flags: 256, state: 'crack', hits: 3, target: 10, uniqueSerial: 12, uniqueSize: 500 } },
    { id: 2147418113, typeId: -1, x: 9, y: 9, dir: 0, z: 0.0, h: 0.0, ownerId: 10, staticClass: 'bc_tile', stuff: { type: 0, state: 'bc' } },
  ];
  objW.i(testItems.length);
  for (const it of testItems) writeFloorItem(objW, it);
  clearEvents();
  feedIn('Objects', objW.bytes());

  assert.strictEqual(state.isRoomReady(), true, 'ready after Objects');
  assert.strictEqual(state.floorItems().length, testItems.length);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].type, 'floorItem');
  assert.deepStrictEqual(events[0].data, { action: 'reset', count: testItems.length });

  assert.strictEqual(state.floorItem(101).z, 0.01);
  assert.strictEqual(state.floorItem(101).ownerName, 'Alice');
  assert.strictEqual(state.floorItem(102).state, 'map_val');
  assert.strictEqual(state.floorItem(102).stuff.map.k, 'v');
  assert.strictEqual(state.floorItem(103).state, 'arr0');
  assert.strictEqual(state.floorItem(104).stuff.result, 42);
  assert.strictEqual(state.floorItem(105).state, '');
  assert.strictEqual(state.floorItem(106).state, '77');
  assert.strictEqual(state.floorItem(107).stuff.entries[0].score, 999);
  assert.strictEqual(state.floorItem(108).stuff.uniqueSerial, 12);
  assert.strictEqual(state.floorItem(108).stuff.uniqueSize, 500);
  assert.strictEqual(state.floorItem(108).z, 7.4);
  assert.strictEqual(state.floorItem(2147418113).staticClass, 'bc_tile', 'high 32-bit server ID preserved');

  // 3. Snapshot immutability
  const snap102 = state.floorItem(102);
  snap102.x = 999;
  snap102.stuff.map.k = 'corrupted';
  assert.strictEqual(state.floorItem(102).x, 2);
  assert.strictEqual(state.floorItem(102).stuff.map.k, 'v');

  // 4. Injected non-server packets are ignored
  const fakeW = new Writer();
  writeFloorItem(fakeW, { id: 999999, typeId: 500, x: 0, y: 0, dir: 0, z: 0, ownerId: 10, stuff: { type: 0, state: 'fake' } });
  feedIn('ObjectAdd', fakeW.bytes(), { by: 'plugin' });
  assert.strictEqual(state.floorItem(999999), null);

  // 5. ObjectAdd with trailing ownerName & high 32-bit ID
  clearEvents();
  const addW = new Writer();
  writeFloorItem(addW, { id: 2147418845, typeId: 600, x: 4, y: 5, dir: 2, z: 0.8, h: 0.4, ownerId: 30, stuff: { type: 0, state: '0' } });
  addW.s('Charlie');
  feedIn('ObjectAdd', addW.bytes());
  assert.strictEqual(state.floorItem(2147418845).ownerName, 'Charlie');
  assert.strictEqual(events[0].type, 'floorItem');
  assert.strictEqual(events[0].data.action, 'add');

  // 6. ObjectUpdate preserving ownerName + emitting floorItem and floorItemData with prevState
  clearEvents();
  const updW = new Writer();
  writeFloorItem(updW, { id: 2147418845, typeId: 600, x: 5, y: 5, dir: 4, z: 1.6, h: 0.4, ownerId: 30, stuff: { type: 0, state: '1' } });
  feedIn('ObjectUpdate', updW.bytes());
  assert.strictEqual(state.floorItem(2147418845).ownerName, 'Charlie');
  assert.strictEqual(state.floorItem(2147418845).x, 5);
  assert.strictEqual(state.floorItem(2147418845).state, '1');
  assert.strictEqual(events.length, 2);
  assert.strictEqual(events[0].type, 'floorItem');
  assert.strictEqual(events[0].data.action, 'update');
  assert.strictEqual(events[1].type, 'floorItemData');
  assert.strictEqual(events[1].data.items[0].prevState, '0');
  assert.strictEqual(events[1].data.items[0].state, '1');

  // 7. ObjectDataUpdate (string ID and int ID) + ObjectsDataUpdate
  clearEvents();
  const oduStr = new Writer().s('101');
  writeStuff(oduStr, { type: 0, state: 'legacy_off' });
  feedIn('ObjectDataUpdate', oduStr.bytes());
  assert.strictEqual(state.floorItem(101).state, 'legacy_off');
  assert.strictEqual(events[0].type, 'floorItemData');
  assert.strictEqual(events[0].data.items[0].prevState, 'legacy_on');

  clearEvents();
  const oduInt = new Writer().i(101);
  writeStuff(oduInt, { type: 0, state: 'legacy_int' });
  feedIn('ObjectDataUpdate', oduInt.bytes());
  assert.strictEqual(state.floorItem(101).state, 'legacy_int');
  assert.strictEqual(events[0].data.items[0].prevState, 'legacy_off');

  clearEvents();
  const odus = new Writer().i(2).i(101);
  writeStuff(odus, { type: 0, state: 'batch_a' });
  odus.i(103);
  writeStuff(odus, { type: 2, arr: ['batch_b'] });
  feedIn('ObjectsDataUpdate', odus.bytes());
  assert.strictEqual(state.floorItem(101).state, 'batch_a');
  assert.strictEqual(state.floorItem(103).state, 'batch_b');
  assert.strictEqual(events[0].type, 'floorItemData');
  assert.strictEqual(events[0].data.items.length, 2);

  // 8. ObjectRemove (string ID & int ID) + ObjectRemoveMultiple
  clearEvents();
  feedIn('ObjectRemove', new Writer().s('105').B(false).i(10).i(0).B(false).bytes());
  assert.strictEqual(state.floorItem(105), null);
  assert.strictEqual(events[0].type, 'floorItem');
  assert.strictEqual(events[0].data.action, 'remove');
  assert.strictEqual(events[0].data.items[0].id, 105);

  feedIn('ObjectRemove', new Writer().i(106).bytes());
  assert.strictEqual(state.floorItem(106), null);

  clearEvents();
  feedIn('ObjectRemoveMultiple', new Writer().i(2).i(104).i(107).i(10).B(false).bytes());
  assert.strictEqual(state.floorItem(104), null);
  assert.strictEqual(state.floorItem(107), null);
  assert.strictEqual(events[0].data.action, 'remove');
  assert.strictEqual(events[0].data.items.length, 2);

  // 9. SlideObjectBundle (exact float z + unconditional move + avatar slide)
  // First add a user via Users packet so user slide & WiredMovements type 0/3 can be tested
  const usersW = new Writer().i(1)
    .i(55).s('PlayerOne').s('hi').s('hr-100').i(7).i(1).i(1).s('0.0').i(2).i(1)
    .s('M').i(-1).i(-1).s('').s('').i(0).B(false).s('').s('').i(0).i(0).i(0);
  feedIn('Users', usersW.bytes());
  assert.strictEqual(state.user(7).name, 'PlayerOne');

  clearEvents();
  const slideW = new Writer()
    .i(0).i(0).i(12).i(13) // ox, oy (intentionally different from 101's x,y to test unconditional update), nx, ny
    .i(2)
    .i(101).s('0.01').s('0.01')
    .i(102).s('0.8').s('7.4')
    .i(999) // rollerId
    .i(2).i(7).s('0.0').s('0.8'); // moveType=2 (slide), userIndex=7
  feedIn('SlideObjectBundle', slideW.bytes());
  assert.strictEqual(state.floorItem(101).x, 12);
  assert.strictEqual(state.floorItem(101).y, 13);
  assert.strictEqual(state.floorItem(101).z, 0.01);
  assert.strictEqual(state.floorItem(102).z, 7.4);
  assert.strictEqual(state.user(7).x, 12);
  assert.strictEqual(state.user(7).y, 13);
  assert.strictEqual(state.user(7).z, 0.8);
  assert.ok(events.some(e => e.type === 'floorItem' && e.data.action === 'move' && e.data.items.length === 2));
  assert.ok(events.some(e => e.type === 'move' && e.data[0].index === 7));

  // 10. Wall items: Items, ItemAdd, ItemUpdate, ItemDataUpdate, ItemRemove
  clearEvents();
  const itemsW = new Writer().i(1).i(10).s('Alice').i(1);
  writeWallItem(itemsW, { id: 501, typeId: 900, loc: ':w=3,2 l=9,63 l', state: 'on', ownerId: 10 });
  feedIn('Items', itemsW.bytes());
  assert.strictEqual(state.wallItems().length, 1);
  assert.deepStrictEqual(state.wallItem(501).pos, { wx: 3, wy: 2, lx: 9, ly: 63, side: 'l' });
  assert.strictEqual(state.wallItem(501).ownerName, 'Alice');
  assert.strictEqual(events[0].type, 'wallItem');
  assert.strictEqual(events[0].data.action, 'reset');

  // Wall item immutability
  const wSnap = state.wallItem(501);
  wSnap.pos.wx = 999;
  assert.strictEqual(state.wallItem(501).pos.wx, 3);

  const wAdd = new Writer();
  writeWallItem(wAdd, { id: 502, typeId: 901, loc: ':w=1,1 l=4,5 r', state: '0', ownerId: 40 });
  wAdd.s('Dana');
  feedIn('ItemAdd', wAdd.bytes());
  assert.strictEqual(state.wallItem(502).ownerName, 'Dana');

  const wUpd = new Writer();
  writeWallItem(wUpd, { id: 502, typeId: 901, loc: ':w=2,2 l=8,9 r', state: '1', ownerId: 40 });
  feedIn('ItemUpdate', wUpd.bytes());
  assert.strictEqual(state.wallItem(502).ownerName, 'Dana');
  assert.strictEqual(state.wallItem(502).loc, ':w=2,2 l=8,9 r');

  feedIn('ItemDataUpdate', new Writer().s('502').s('2').bytes());
  assert.strictEqual(state.wallItem(502).state, '2');

  feedIn('ItemRemove', new Writer().s('502').i(40).B(false).bytes());
  assert.strictEqual(state.wallItem(502), null);

  // 11. WiredMovements (types 0, 1, 2, 3 including trailing optional booleans)
  clearEvents();
  const wmW = new Writer().i(4);
  // type 0: user movement with trailing true + int
  wmW.i(0).i(12).i(13).i(15).i(16).s('0.8').s('1.25').i(7).i(1).i(4).i(6).i(500).B(true).i(10);
  // type 1: floor item movement with two trailing booleans (true + int, false)
  wmW.i(1).i(12).i(13).i(20).i(21).s('0.01').s('2.5').i(101).i(6).i(250).B(true).i(1).B(false);
  // type 2: wall item movement (id, isRight, 9 ints)
  wmW.i(2).i(501).B(true).i(3).i(2).i(9).i(63).i(5).i(6).i(10).i(20).i(300);
  // type 3: user direction
  wmW.i(3).i(7).i(2).i(0);
  feedIn('WiredMovements', wmW.bytes());

  assert.strictEqual(state.user(7).x, 15);
  assert.strictEqual(state.user(7).y, 16);
  assert.strictEqual(state.user(7).z, 1.25);
  assert.strictEqual(state.user(7).headDir, 2);
  assert.strictEqual(state.user(7).dir, 0);
  assert.strictEqual(state.floorItem(101).x, 20);
  assert.strictEqual(state.floorItem(101).y, 21);
  assert.strictEqual(state.floorItem(101).z, 2.5);
  assert.strictEqual(state.floorItem(101).dir, 6);
  assert.deepStrictEqual(state.wallItem(501).pos, { wx: 5, wy: 6, lx: 10, ly: 20, side: 'r' });
  assert.ok(events.some(e => e.type === 'move'));
  assert.ok(events.some(e => e.type === 'floorItem' && e.data.action === 'move'));
  assert.ok(events.some(e => e.type === 'wallItem' && e.data.action === 'move'));

  // 12. VariableFxStatus (mode A: conditionalBounds=true, mode B: conditionalBounds=false, furni vs user) + Removed
  clearEvents();
  // Mode A: hasBounds=false omits min/max, hasBounds=true includes min/max
  const vfxA = new Writer().B(true).i(2)
    .s('10|var_a').B(false).B(false).i(101).l(42).B(false).i(1).s('icon').s('star')
    .s('10|var_u').B(false).B(true).i(7).l(99).B(true).l(0).l(100).i(0);
  feedIn('VariableFxStatus', vfxA.bytes());
  assert.strictEqual(state.variableFx(101).length, 1);
  assert.strictEqual(state.variableFx({ id: 101 })[0].value, 42);
  assert.strictEqual(state.variableFx(101)[0].minVal, null);
  assert.strictEqual(state.variableFx(7).length, 0, 'furni query does not return user FX');
  assert.strictEqual(state.variableFx(7, { kind: 'user' }).length, 1);
  assert.strictEqual(state.variableFx(7, { kind: 'user' })[0].value, 99);
  assert.strictEqual(state.variableFx(7, { kind: 'user' })[0].maxVal, 100);
  assert.strictEqual(state.variableFx().furni.length, 1);
  assert.strictEqual(state.variableFx().user.length, 1);
  assert.strictEqual(events[0].type, 'variableFx');
  assert.strictEqual(events[0].data.action, 'set');

  // Immutability of variableFx entry
  const fxSnap = state.variableFx(101)[0];
  fxSnap.value = -1;
  fxSnap.extra.icon = 'hacked';
  assert.strictEqual(state.variableFx(101)[0].value, 42);
  assert.strictEqual(state.variableFx(101)[0].extra.icon, 'star');

  // Mode B: hasBounds=false still includes min/max longs on wire (always-read fallback)
  const vfxB = new Writer().B(false).i(1)
    .s('11|var_b').B(false).B(false).i(102).l(128).B(false).l(0).l(256).i(0);
  feedIn('VariableFxStatus', vfxB.bytes());
  assert.strictEqual(state.variableFx(102).length, 1);
  assert.strictEqual(state.variableFx(102)[0].value, 128);
  assert.strictEqual(state.variableFx(102)[0].maxVal, 256);

  // VariableFxStatusRemoved: cleared slots stay gone
  clearEvents();
  feedIn('VariableFxStatusRemoved', new Writer().i(2).s('10|var_a|f|101').s('10|var_u|u|7').bytes());
  assert.strictEqual(state.variableFx(101).length, 0);
  assert.strictEqual(state.variableFx(7, { kind: 'user' }).length, 0);
  assert.strictEqual(state.variableFx(102).length, 1);
  assert.strictEqual(events[0].type, 'variableFx');
  assert.strictEqual(events[0].data.action, 'remove');
  assert.strictEqual(events[0].data.entries.length, 2);

  // VariableFxConfigs & Removed
  const cfgW = new Writer().i(1).i(10).B(false).i(1).i(2).B(true).i(0).i(0).i(0).i(0).i(0).i(0).l(0).l(100).i(1).s('icon').s('fire');
  feedIn('VariableFxConfigs', cfgW.bytes());
  feedIn('VariableFxConfigsRemoved', new Writer().i(1).i(10).bytes());

  // 13. Room clear on CloseConnection and new RoomReady
  feedIn('CloseConnection', new Uint8Array(0));
  assert.strictEqual(state.room().id, null);
  assert.strictEqual(state.isRoomReady(), false);
  assert.strictEqual(state.floorItems().length, 0);
  assert.strictEqual(state.wallItems().length, 0);
  assert.strictEqual(state.variableFx().furni.length, 0);

  // Populate in room 2002 then switch to room 2003 directly via RoomReady
  feedIn('RoomReady', new Writer().s('model_b').i(2002).bytes());
  const add2 = new Writer();
  writeFloorItem(add2, { id: 888, typeId: 500, x: 1, y: 1, dir: 0, z: 0, ownerId: 10, stuff: { type: 0, state: 'x' } });
  feedIn('ObjectAdd', add2.bytes());
  assert.strictEqual(state.floorItems().length, 1);

  feedIn('RoomReady', new Writer().s('model_c').i(2003).bytes());
  assert.strictEqual(state.room().id, 2003);
  assert.strictEqual(state.isRoomReady(), false);
  assert.strictEqual(state.floorItems().length, 0);

  // 14. Regression: RoomEntryInfo arriving > 4s after OpenConnection / GetGuestRoomResult preserves items & ready state
  state._reset();
  const realNow = Date.now;
  let fakeNow = 1000000;
  Date.now = () => fakeNow;
  try {
    feedIn('OpenConnection', new Writer().i(3001).bytes());
    feedIn('GetGuestRoomResult', new Writer().B(true).i(3001).s('Slow Room').i(10).s('Alice').bytes());
    feedIn('RoomReady', new Writer().s('model_s').i(3001).bytes());
    const slowObj = new Writer().i(1).i(10).s('Alice').i(1);
    writeFloorItem(slowObj, { id: 3101, typeId: 500, x: 2, y: 3, dir: 0, z: 0, ownerId: 10, stuff: { type: 0, state: 'ok' } });
    feedIn('Objects', slowObj.bytes());
    const slowItems = new Writer().i(1).i(10).s('Alice').i(1);
    writeWallItem(slowItems, { id: 3201, typeId: 900, loc: ':w=1,1 l=2,3 l', state: 'on', ownerId: 10 });
    feedIn('Items', slowItems.bytes());
    assert.strictEqual(state.isRoomReady(), true);
    assert.strictEqual(state.floorItems().length, 1);
    assert.strictEqual(state.wallItems().length, 1);

    // Advance wall clock by > 4 seconds before RoomEntryInfo arrives
    fakeNow += 10000;
    feedIn('RoomEntryInfo', new Writer().i(3001).B(true).bytes());
    assert.strictEqual(state.room().id, 3001);
    assert.strictEqual(state.room().name, 'Slow Room');
    assert.strictEqual(state.isRoomReady(), true, 'RoomEntryInfo >4s must not wipe ready state');
    assert.strictEqual(state.floorItems().length, 1, 'RoomEntryInfo >4s must preserve floorItems');
    assert.strictEqual(state.wallItems().length, 1, 'RoomEntryInfo >4s must preserve wallItems');

    // 15. Regression: same-room reload via OpenConnection or RoomReady within < 4s clears old room data cleanly
    fakeNow += 500;
    feedIn('OpenConnection', new Writer().i(3001).bytes());
    assert.strictEqual(state.room().id, 3001);
    assert.strictEqual(state.isRoomReady(), false, 'OpenConnection same-room reload clears objectsLoaded');
    assert.strictEqual(state.floorItems().length, 0, 'OpenConnection same-room reload clears floorItems');
    assert.strictEqual(state.wallItems().length, 0, 'OpenConnection same-room reload clears wallItems');

    // Reload again after Objects loaded via RoomReady within < 4s
    feedIn('RoomReady', new Writer().s('model_s').i(3001).bytes());
    feedIn('Objects', slowObj.bytes());
    assert.strictEqual(state.isRoomReady(), true);
    assert.strictEqual(state.floorItems().length, 1);

    fakeNow += 500;
    feedIn('RoomReady', new Writer().s('model_s').i(3001).bytes());
    assert.strictEqual(state.room().id, 3001);
    assert.strictEqual(state.isRoomReady(), false, 'RoomReady same-room reload clears objectsLoaded');
    assert.strictEqual(state.floorItems().length, 0, 'RoomReady same-room reload clears floorItems');
  } finally {
    Date.now = realNow;
  }

  // 16. Regression: SNAP_CAP overflow (> 30,000 packets) preserves pinned room bootstrap packets in snapshot()
  state._reset();
  feedIn('BuildersClubSubscriptionStatus', new Writer().i(3600).i(100).i(1000).bytes());
  feedIn('OpenConnection', new Writer().i(4001).bytes());
  feedIn('RoomReady', new Writer().s('model_big').i(4001).bytes());
  feedIn('FloorHeightMap', new Writer().B(true).i(-1).s('000\r000').bytes());
  feedIn('HeightMap', new Writer().i(3).i(6).u(0).u(0).u(0).u(0).u(0).u(0).bytes());
  feedIn('RoomEntryTile', new Writer().i(0).i(0).i(2).bytes());
  feedIn('RoomVisualizationSettings', new Writer().B(false).i(0).i(0).bytes());
  feedIn('YouAreController', new Writer().i(4).bytes());
  feedIn('YouAreOwner', new Uint8Array(0));
  feedIn('WiredPermissions', new Writer().B(true).B(true).bytes());
  const bigObj = new Writer().i(0).i(1);
  writeFloorItem(bigObj, { id: 4101, typeId: 500, x: 0, y: 0, dir: 0, z: 0, ownerId: 10, stuff: { type: 0, state: '0' } });
  feedIn('Objects', bigObj.bytes());
  const bigItems = new Writer().i(0).i(1);
  writeWallItem(bigItems, { id: 4201, typeId: 900, loc: ':w=0,0 l=1,1 l', state: '0', ownerId: 10 });
  feedIn('Items', bigItems.bytes());

  // Flood > 30,000 delta packets into snap
  const deltaData = new Writer().i(4101).i(0).s('1').bytes();
  const oduHeader = headerOf('in', 'ObjectDataUpdate');
  for (let k = 0; k < 30100; k++) {
    state._feed({ seq: seq++, t: 0, dir: 'in', h: oduHeader, data: deltaData });
  }

  const pinnedNames = [
    'BuildersClubSubscriptionStatus', 'OpenConnection', 'RoomReady', 'FloorHeightMap', 'HeightMap',
    'RoomEntryTile', 'RoomVisualizationSettings', 'YouAreController', 'YouAreOwner',
    'WiredPermissions', 'Objects', 'Items',
  ];
  const pinnedSnap = state.snapshot(pinnedNames);
  const pinnedSet = new Set(pinnedSnap.map(p => p.name));
  for (const name of pinnedNames) {
    assert.ok(pinnedSet.has(name), 'SNAP_CAP overflow must preserve ' + name);
  }

  // 17. Regression: Direct room switch via RoomReady without OpenConnection clears previous room's snap/boot
  const prevAdd = new Writer();
  writeFloorItem(prevAdd, { id: 4999, typeId: 500, x: 1, y: 1, dir: 0, z: 0, ownerId: 10, stuff: { type: 0, state: 'x' } });
  feedIn('ObjectAdd', prevAdd.bytes());
  assert.ok(state.snapshot(['ObjectAdd']).length > 0);
  assert.ok(state.snapshot(['FloorHeightMap']).length > 0);

  feedIn('RoomReady', new Writer().s('model_next').i(4002).bytes());
  assert.strictEqual(state.room().id, 4002);
  assert.strictEqual(state.snapshot(['ObjectAdd']).length, 0, 'RoomReady room switch clears previous room snap');
  assert.strictEqual(state.snapshot(['FloorHeightMap', 'Objects', 'Items', 'YouAreController']).length, 0, 'RoomReady room switch clears previous room boot');
  assert.strictEqual(state.snapshot(['RoomReady']).length, 1, 'RoomReady room switch keeps new RoomReady');
  assert.strictEqual(state.snapshot(['BuildersClubSubscriptionStatus']).length, 1, 'RoomReady room switch preserves sessionBoot');

  off();
  console.log('core state (API 8): all ok');
}

if (require.main === module) {
  runTests();
} else {
  module.exports = { runTests };
}
