(() => {
  const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
  const inflate = u8 => pipe(u8, new DecompressionStream('deflate'));
  const deflate = u8 => pipe(u8, new CompressionStream('deflate'));
  const te = new TextEncoder(), td = new TextDecoder();

  function makeLazy(e, stored) {
    const file = {
      name: e.name,
      mimeType: e.mimeType,
      params: e.params,
      length: e.originalLength,
      _stored: stored,
      _compression: e.compression || 'none',
      _bytes: null,
      _loading: null,
      get ready() { return !!this._bytes; },
      get bytes() {
        if (this._bytes) return this._bytes;
        throw new Error('file not unpacked yet: ' + this.name + ' - await HAB.ensure(file) first');
      },
    };
    return file;
  }
  function fromBytes(meta, bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return {
      name: meta.name,
      mimeType: meta.mimeType,
      params: meta.params,
      length: b.length,
      _bytes: b,
      _stored: null,
      _compression: null,
      _loading: null,
      get ready() { return true; },
      get bytes() { return this._bytes; },
    };
  }
  async function ensure(file) {
    if (!file) return null;
    if (file._bytes) return file._bytes;
    if (file._loading) return file._loading;
    if (!file._stored) throw new Error('cannot unpack ' + (file.name || '?'));
    file._loading = (async () => {
      let b = file._stored;
      if (file._compression === 'deflate') b = await inflate(b);
      else b = b.slice();
      if (file.length != null && b.length !== file.length) throw new Error('entry length mismatch: ' + file.name);
      file._bytes = b;
      file._stored = null;
      file._loading = null;
      return b;
    })();
    try { return await file._loading; }
    catch (e) { file._loading = null; throw e; }
  }
  function fileLen(f) {
    if (!f) return 0;
    if (f.length != null) return f.length;
    if (f._bytes) return f._bytes.length;
    if (f.bytes && f.bytes.length != null && f.ready !== false) try { return f.bytes.length; } catch { return 0; }
    return 0;
  }

  async function read(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 20 || u8[0] !== 72 || u8[1] !== 65 || u8[2] !== 66 || u8[3] !== 0) throw new Error('not a .hab file');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const version = dv.getUint16(4, true), flags = dv.getUint16(6, true), ci = dv.getUint32(8, true), il = dv.getUint32(12, true), pl = dv.getUint32(16, true);
    if (20 + ci + pl !== u8.length) throw new Error('.hab length mismatch');
    const ij = await inflate(u8.subarray(20, 20 + ci));
    if (ij.length !== il) throw new Error('.hab index length mismatch');
    const index = JSON.parse(td.decode(ij));
    const pay = u8.subarray(20 + ci);
    const files = new Map();
    // Index only - inflate each file when opened (ensure)
    for (const e of index.entries) {
      const stored = pay.subarray(e.offset, e.offset + e.storedLength);
      files.set(e.name, makeLazy(e, stored));
    }
    const meta = {}; for (const k in index) if (k !== 'entries') meta[k] = index[k];
    return { version, flags, meta, files, order: index.entries.map(e => e.name), _buf: u8 };
  }

  async function write(hab) {
    const entries = [], chunks = []; let off = 0;
    for (const name of hab.order) {
      const f = hab.files.get(name), raw = await ensure(f);
      const c = await deflate(raw), use = c.length < raw.length, s = use ? c : raw;
      const e = { name, mimeType: f.mimeType, offset: off, storedLength: s.length, originalLength: raw.length, compression: use ? 'deflate' : 'none' };
      if (f.params !== undefined) e.params = f.params;
      entries.push(e); chunks.push(s); off += s.length;
    }
    const ij = te.encode(JSON.stringify({ ...hab.meta, entries })), ci = await deflate(ij);
    const out = new Uint8Array(20 + ci.length + off), dv = new DataView(out.buffer);
    out.set([72, 65, 66, 0]); dv.setUint16(4, hab.version || 1, true); dv.setUint16(6, hab.flags || 1, true);
    dv.setUint32(8, ci.length, true); dv.setUint32(12, ij.length, true); dv.setUint32(16, off, true);
    out.set(ci, 20); let p = 20 + ci.length; for (const s of chunks) { out.set(s, p); p += s.length; }
    return out;
  }
  const isText = f => /xml|json|text|css|javascript/.test(f.mimeType || '') || /_(xml|txt|css|json)$/.test(f.name);
  const api = { read, write, inflate, deflate, isText, ensure, fromBytes, fileLen };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboHab = api;
})();
