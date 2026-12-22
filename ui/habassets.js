(() => {
  if (globalThis.__habboHabAssets) return;
  const H = () => globalThis.__habboHook || {};
  const HE = () => globalThis.__habboHabEdit;
  const D = () => globalThis.__habboDecode;
  const realFetch = (...a) => (HE() && HE().realFetch ? HE().realFetch(...a) : fetch(...a));

  // ---- room floor/wall items (delegated to __habboState) + inventory & pets ----
  const St = () => globalThis.__habboState || null;
  const roomHints = { floor: new Map(), wall: new Map() };
  const inv = new Map(); // inventory itemId -> { id, typeId, wall }
  const pets = new Map(); // roomIndex -> { typeId, figure, petId }
  let roomVisit = -1;
  function clearRoom() { roomHints.floor.clear(); roomHints.wall.clear(); pets.clear(); }
  function clearRoomIfNewVisit() {
    try {
      const st = St();
      const v = st && st.room ? st.room().visit : -1;
      if (v !== roomVisit) { roomVisit = v; clearRoom(); }
    } catch { clearRoom(); }
  }
  function floorMap() {
    const m = new Map(roomHints.floor);
    const st = St();
    if (st && st.floorItems) for (const it of st.floorItems()) m.set(it.id, it);
    return m;
  }
  function wallMap() {
    const m = new Map(roomHints.wall);
    const st = St();
    if (st && st.wallItems) for (const it of st.wallItems()) m.set(it.id, it);
    return m;
  }
  try {
    const st = St();
    if (st && st.on) {
      st.on((type, data) => {
        if (type === 'room') { clearRoomIfNewVisit(); return; }
        if ((type === 'floorItem' || type === 'wallItem') && data && data.action === 'remove' && Array.isArray(data.items)) {
          const debug = globalThis.__habboDebug;
          const cat = type === 'wallItem' ? 20 : 10;
          for (const it of data.items) {
            if (!it || it.id == null) continue;
            (type === 'wallItem' ? roomHints.wall : roomHints.floor).delete(it.id);
            if (debug && debug.roomObjectRemoved) debug.roomObjectRemoved(it.id, cat);
          }
        }
      });
    }
  } catch {}

  // FurniList item = isiiiiBBBBiBisi (classic-js / names134). Not Nitro StuffData.
  function readFurniListItem(rd) {
    const id = rd('i');
    const furniType = rd('s'); // 'S' floor / 'I' wall
    rd('i'); // ref
    const typeId = rd('i'); // spriteId → furnidata id
    rd('i'); // category
    rd('i'); // stuff / extra int (flat in this build)
    rd('B'); rd('B'); rd('B'); rd('B');
    rd('i'); // secondsToExpiration
    rd('B'); // hasRentPeriodStarted
    rd('i'); // flatId
    rd('s'); // slotId
    rd('i'); // extra
    return { id, typeId, wall: furniType === 'I' };
  }
  function readFurniList(u8) {
    const { rd } = D().tokenReader(u8);
    rd('i'); // fragment total
    const index = rd('i');
    if (index === 0) inv.clear();
    const n = rd('i'); if (n < 0 || n > 5000) return;
    for (let i = 0; i < n; i++) {
      try {
        const it = readFurniListItem(rd);
        inv.set(it.id, it);
      } catch { break; }
    }
  }
  // Build 133 FurniListAddOrUpdate is i(count) followed by that many item structs.
  function readFurniListAdd(u8) {
    try {
      const { rd } = D().tokenReader(u8);
      const n = rd('i'); if (n < 0 || n > 5000) return;
      for (let i = 0; i < n; i++) {
        const it = readFurniListItem(rd);
        if (Number.isFinite(it.id) && Number.isFinite(it.typeId)) inv.set(it.id, it);
      }
    } catch (e) { console.debug('[habbo-hook] inventory item parse failed', e && e.message); }
  }
  function readFurniListRemoveMultiple(u8) {
    try {
      const { rd } = D().tokenReader(u8);
      const n = rd('i'); if (n < 0 || n > 10000) return;
      for (let i = 0; i < n; i++) inv.delete(rd('i'));
    } catch {}
  }
  function readFurniListRemove(u8) {
    try {
      const { rd } = D().tokenReader(u8);
      const id = rd('i');
      inv.delete(id);
    } catch {}
  }
  function readPetFigureUpdate(u8) {
    try {
      const { rd } = D().tokenReader(u8);
      const roomIndex = rd('i'), petId = rd('i'), typeId = rd('i');
      const paletteId = rd('i');
      const color = rd('s');
      const breed = rd('i');
      const custom = rd('i');
      const customParts = [];
      if (custom > 0 && custom < 50) for (let i = 0; i < custom; i++) customParts.push({ type: rd('i'), id: rd('i'), color: rd('i') });
      const St = globalThis.__habboState, u = St && St.user && St.user(roomIndex);
      const prior = pets.get(roomIndex);
      pets.set(roomIndex, { roomIndex, petId, typeId, paletteId, color, breed, custom: customParts, figure: (u && u.figure) || (prior && prior.figure) || null });
      if (u) u.petTypeId = typeId;
    } catch {}
  }

  const IN = {
    OpenConnection() {
      clearRoom();
      try { const st = St(); roomVisit = st && st.room ? st.room().visit : -1; } catch { roomVisit = -1; }
    },
    RoomReady() { clearRoomIfNewVisit(); },
    CloseConnection() { clearRoom(); roomVisit = -1; },
    FurniList: readFurniList,
    FurniListAddOrUpdate: readFurniListAdd,
    FurniListRemove: readFurniListRemove,
    FurniListRemoveMultiple: readFurniListRemoveMultiple,
    FurniListInvalidate() { inv.clear(); },
    PetFigureUpdate: readPetFigureUpdate,
  };
  function pktName(h) {
    const st = St();
    if (st && st.nameOf) return st.nameOf('in', h);
    const hook = H();
    const t = hook && hook.names && hook.names.in && hook.names.in[h];
    if (t && t.n) return t.n;
    const b = globalThis.__HABBO_NAMES && __HABBO_NAMES.in && __HABBO_NAMES.in[h];
    return b && b.n || null;
  }
  function onEntry(e) {
    if (e.dir !== 'in' || (e.by && e.by !== 'server')) return;
    const n = pktName(e.h);
    if (!n || !IN[n] || !D()) return;
    try { IN[n](e.data); } catch (err) { console.debug('[habbo-hook] habassets', n, err && err.message); }
  }
  if (H().subscribe) H().subscribe(onEntry);

  function backfillRoom() {
    const st = St();
    if (!st || !st.snapshot || !D()) return;
    try {
      const rows = st.snapshot([
        'PetFigureUpdate', 'FurniList', 'FurniListAddOrUpdate', 'FurniListRemoveMultiple',
      ]);
      if (!rows || !rows.length) return;
      for (const r of rows) {
        const fn = IN[r.name];
        if (fn && !/^(OpenConnection|RoomReady|CloseConnection)$/.test(r.name)) {
          try { fn(r.data); } catch {}
        }
      }
    } catch (e) { console.debug('[habbo-hook] habassets backfill', e && e.message); }
  }
  function roomFurni(id, category) {
    id = Number(id);
    if (!Number.isFinite(id)) return null;
    const st = St();
    const wallFirst = Number(category) === 20;
    const getFloor = () => (st && st.floorItem ? st.floorItem(id) : null) || roomHints.floor.get(id) || null;
    const getWall = () => (st && st.wallItem ? st.wallItem(id) : null) || roomHints.wall.get(id) || null;
    const f = getFloor(), w = getWall();
    const o = wallFirst ? (w || f) : (f || w);
    if (!o) return null;
    const isWall = !!w && (!f || wallFirst);
    return { ...o, wall: isWall };
  }
  function invItem(id) {
    id = Number(id);
    if (inv.has(id)) return inv.get(id);
    backfillRoom();
    return inv.get(id) || null;
  }

  function hotelOrigin() {
    try { return location.origin; } catch { return 'https://www.habbo.com'; }
  }
  function absUrl(u) {
    if (!u) return null;
    u = String(u).trim();
    if (u.startsWith('//')) u = 'https:' + u;
    try { return new URL(u, hotelOrigin() + '/').href; } catch { return null; }
  }
  function withSlash(u) { return u ? (u.endsWith('/') ? u : u + '/') : null; }

  let basesP = null, petRaces = [];
  async function ensureBases() {
    const he = HE();
    if (he && he.bases && he.bases.gordon && he.bases.furni && petRaces.length) return he.bases;
    if (basesP) return basesP;
    basesP = (async () => {
      if (he && !he.bases.furni) he.bases.furni = 'https://images.habbo.com/dcr/hof_furni/';
      const h = H();
      if (he && !he.bases.gordon && h && h.launcherUrl) {
        const m = /^(https?:\/\/[^/]+\/gordon\/[^/]+\/)/i.exec(h.launcherUrl);
        if (m) he.bases.gordon = m[1];
      }
      const r = await realFetch(hotelOrigin() + '/gamedata/external_variables/1', { credentials: 'omit', cache: 'force-cache' });
      if (!r.ok) throw new Error('external_variables HTTP ' + r.status);
      const txt = await r.text();
      const get = key => {
        const re = new RegExp('(?:^|\\n)' + key.replace(/\./g, '\\.') + '=([^\\n\\r]+)');
        const m = re.exec(txt);
        return m ? m[1].trim() : null;
      };
      const gordon = absUrl(get('flash.client.url'));
      const furni = absUrl(get('flash.dynamic.download.url') || get('dynamic.download.url'));
      const petsCfg = get('pet.configuration') || '';
      petRaces = petsCfg.split(',').map(s => s.trim()).filter(Boolean);
      if (he) {
        if (gordon) he.bases.gordon = withSlash(gordon);
        if (furni) he.bases.furni = withSlash(furni);
        if (!he.bases.furni) he.bases.furni = 'https://images.habbo.com/dcr/hof_furni/';
      }
      if (!he || !he.bases.gordon) throw new Error('flash.client.url missing from external_variables');
      return he.bases;
    })();
    try { return await basesP; } catch (e) { basesP = null; throw e; }
  }

  let furniP = null, furniById = new Map(), furniFloorById = new Map(), furniWallById = new Map(), furniByClass = new Map();
  async function ensureFurnidata() {
    if (furniById.size) return { byId: furniById, byClass: furniByClass };
    if (furniP) return furniP;
    furniP = (async () => {
      const r = await realFetch(hotelOrigin() + '/gamedata/furnidata_json/1', { credentials: 'omit', cache: 'force-cache' });
      if (!r.ok) throw new Error('furnidata HTTP ' + r.status);
      const j = await r.json();
      const ingest = (arr, wallish) => {
        if (!arr) return;
        for (const it of arr) {
          if (!it || it.id == null || !it.classname) continue;
          const rec = {
            id: +it.id,
            classname: String(it.classname),
            name: it.name || it.classname,
            revision: it.revision != null ? String(it.revision) : null,
            xdim: +it.xdim || 1,
            ydim: +it.ydim || 1,
            bcOfferId: it.bcofferid != null ? +it.bcofferid : -1,
            wall: !!wallish,
          };
          // Furnidata IDs are scoped by item family: floor and wall entries can
          // reuse the same numeric ID. Never let the later wall section overwrite
          // a floor item (or vice versa). Keep a legacy map only as a fallback.
          (wallish ? furniWallById : furniFloorById).set(rec.id, rec);
          if (!furniById.has(rec.id)) furniById.set(rec.id, rec);
          furniByClass.set(rec.classname, rec);
        }
      };
      ingest(j.roomitemtypes && j.roomitemtypes.furnitype, false);
      ingest(j.wallitemtypes && j.wallitemtypes.furnitype, true);
      return { byId: furniById, byClass: furniByClass };
    })();
    try { return await furniP; } catch (e) { furniP = null; throw e; }
  }
  /** Sync furnidata lookup (null until ensureFurnidata has finished). */
  function furniRecord(typeId, wallHint) {
    const id = Number(typeId);
    const rec = wallHint ? (furniWallById.get(id) || furniFloorById.get(id)) : (furniFloorById.get(id) || furniWallById.get(id));
    return rec || furniById.get(id) || null;
  }
  function furniMeta(typeIdOrClass, wallHint) {
    if (typeIdOrClass == null) return null;
    let rec = null;
    if (typeof typeIdOrClass === 'number' || /^\d+$/.test(String(typeIdOrClass))) {
      const id = +typeIdOrClass;
      rec = wallHint === true
        ? (furniWallById.get(id) || furniFloorById.get(id) || furniById.get(id))
        : (furniFloorById.get(id) || furniWallById.get(id) || furniById.get(id));
    } else {
      const raw = String(typeIdOrClass).replace(/^f:/, '');
      const base = furniBaseName(raw);
      rec = furniByClass.get(raw) || furniByClass.get(base) || null;
      if (!rec && base) {
        const low = raw.toLowerCase(), lowBase = base.toLowerCase();
        for (const r of furniByClass.values()) {
          const cn = r.classname.toLowerCase();
          if (cn === low || furniBaseName(cn) === lowBase) { rec = r; break; }
        }
      }
    }
    return rec ? { ...rec } : null;
  }
  function furniRoot() {
    const he = HE();
    return (he && he.bases && he.bases.furni) || 'https://images.habbo.com/dcr/hof_furni/';
  }
  /** Color variants use classname*N in furnidata; the .hab / icon file is always the base name. */
  function furniBaseName(classname) {
    return String(classname || '').split('*')[0];
  }
  function furniIconUrl(classname, revision) {
    if (!classname || revision == null || revision === '') return null;
    const base = furniBaseName(classname);
    return furniRoot() + revision + '/' + base + '_icon.png';
  }
  function packFromFurniRec(rec) {
    if (!rec) return null;
    const he = HE();
    const base = furniBaseName(rec.classname);
    let url = he && he.furniUrl ? he.furniUrl(base, rec.revision) : null;
    if (!url && rec.revision) url = furniRoot() + rec.revision + '/' + base + '.hab';
    const pack = {
      kind: 'furni', id: 'f:' + base, name: base, label: base, url,
      revision: rec.revision, typeId: rec.id, furniName: rec.name,
      classname: rec.classname, icon: furniIconUrl(base, rec.revision),
    };
    if (he && he.remember && url) he.remember(pack);
    return pack;
  }
  async function furniPack(typeIdOrClass, wallHint) {
    await Promise.all([ensureFurnidata(), ensureBases()]);
    let rec = null;
    if (typeof typeIdOrClass === 'number' || /^\d+$/.test(String(typeIdOrClass))) {
      const id = +typeIdOrClass;
      // Room/inventory packets tell us whether this is floor ('S') or wall ('I')
      // furniture. Prefer that exact furnidata namespace; only fall back when
      // the requested family has no entry.
      if (wallHint === true) rec = furniWallById.get(id) || furniFloorById.get(id) || furniById.get(id);
      else if (wallHint === false) rec = furniFloorById.get(id) || furniWallById.get(id) || furniById.get(id);
      else rec = furniFloorById.get(id) || furniWallById.get(id) || furniById.get(id);
    }
    else {
      const raw = String(typeIdOrClass).replace(/^f:/, '');
      const base = furniBaseName(raw);
      rec = furniByClass.get(raw) || furniByClass.get(base) || null;
      // Color variants may only exist as classname*N entries; match any *variant of the base.
      if (!rec && base) {
        for (const r of furniByClass.values()) {
          if (furniBaseName(r.classname) === base) { rec = r; break; }
        }
      }
    }
    return packFromFurniRec(rec);
  }
  function hintRoomObject(furniId, hint) {
    if (!hint) return null;
    const id = Number(furniId), wallish = Number(hint.category) === 20 || hint.wall === true;
    if (hint.typeId != null && Number.isFinite(+hint.typeId)) {
      return { id, typeId: +hint.typeId, x: hint.x, y: hint.y, dir: hint.dir, wall: wallish, from: 'hint.typeId' };
    }
    const cn = hint.classname || hint.className || hint.class || hint.furniClass || null;
    if (cn) return { id, classname: String(cn), x: hint.x, y: hint.y, dir: hint.dir, wall: wallish, from: 'hint.classname' };
    return null;
  }
  async function resolveRoomAsset(furniId, hint) {
    backfillRoom();
    // Packet/history mappings are authoritative. A live click hint is a
    // fallback for update timing, but must not replace an existing mapping.
    let o = roomFurni(furniId, hint && hint.category);
    if (!o) o = hintRoomObject(furniId, hint);
    // Inventory sometimes shares the same numeric id after place/pick.
    if (!o) {
      const invHit = invItem(furniId);
      if (invHit && invHit.typeId != null) o = { id: Number(furniId), typeId: invHit.typeId, from: 'inventory' };
    }
    if (!o) {
      const st = St();
      const fc = st && st.floorItems ? st.floorItems().length : 0;
      const wc = st && st.wallItems ? st.wallItems().length : 0;
      return {
        room: null, pack: null,
        note: `No room furniture mapping for id ${Number(furniId)} (category ${hint && hint.category != null ? hint.category : 'unknown'}). Tracked floor: ${fc}, wall: ${wc}. Check whether Objects/ObjectAdd or Items/ItemAdd/ItemUpdate arrived for this room.`,
      };
    }
    try {
      const key = o.typeId != null ? o.typeId : o.classname;
      const pack = await furniPack(key, o.wall === true);
      if (pack && o.typeId == null && pack.typeId != null) o.typeId = pack.typeId;
      // Remember fallback hint for later inspects in this room when not in __habboState.
      if (o.typeId != null && Number.isFinite(o.id)) {
        const isWall = o.wall || Number(hint && hint.category) === 20;
        const target = isWall ? roomHints.wall : roomHints.floor;
        target.set(o.id, { id: o.id, typeId: o.typeId, x: o.x, y: o.y, dir: o.dir, wall: isWall });
      }
      return { room: o, pack, source: o.from || (o.wall ? 'wall packet map' : 'floor packet map'), note: pack ? null : 'typeId/classname ' + key + ' not in furnidata' };
    } catch (e) {
      return { room: o, pack: null, note: 'furnidata: ' + (e.message || e) };
    }
  }
  async function resolveInvAsset(itemId) {
    backfillRoom();
    const o = invItem(itemId);
    if (!o) return { inv: null, pack: null, note: 'item not in loaded inventory (open inventory once, or RequestFurniInventory via a tool)' };
    try {
      const pack = await furniPack(o.typeId, o.wall === true);
      return { inv: o, pack, note: pack ? null : 'typeId ' + o.typeId + ' not in furnidata' };
    } catch (e) {
      return { inv: o, pack: null, note: 'furnidata: ' + (e.message || e) };
    }
  }

  // ---- figuredata + figuremap ----
  let figDataP = null, figMapP = null;
  const setParts = new Map();
  const partLib = new Map();
  const libIndex = []; // searchable lib names from figuremap

  function figuredataUrl() { return hotelOrigin() + '/gamedata/figuredata/1'; }
  function figuremapUrl() {
    const he = HE();
    return he && he.bases && he.bases.gordon ? he.bases.gordon + 'figuremap.xml' : null;
  }
  async function ensureFigureData() {
    if (setParts.size) return;
    if (figDataP) return figDataP;
    figDataP = (async () => {
      const r = await realFetch(figuredataUrl(), { credentials: 'omit', cache: 'force-cache' });
      if (!r.ok) throw new Error('figuredata HTTP ' + r.status);
      const xml = await r.text();
      const reType = /<settype\s+type="([^"]+)"[^>]*>([\s\S]*?)<\/settype>/gi;
      let tm;
      while ((tm = reType.exec(xml))) {
        const setType = tm[1], body = tm[2];
        const reS = /<set\s+id="(\d+)"[^>]*>([\s\S]*?)<\/set>/gi;
        let sm;
        while ((sm = reS.exec(body))) {
          const setId = sm[1], parts = [];
          const reP = /<part\s+id="(\d+)"\s+type="([^"]+)"/gi;
          let pm;
          while ((pm = reP.exec(sm[2]))) parts.push({ id: pm[1], type: pm[2] });
          setParts.set(setType + ':' + setId, parts);
        }
      }
    })();
    try { await figDataP; } catch (e) { figDataP = null; throw e; }
  }
  async function ensureFigureMap() {
    if (partLib.size) return;
    if (figMapP) return figMapP;
    figMapP = (async () => {
      await ensureBases();
      const url = figuremapUrl();
      if (!url) throw new Error('gordon base unknown');
      const r = await realFetch(url, { credentials: 'omit', cache: 'force-cache' });
      if (!r.ok) throw new Error('figuremap HTTP ' + r.status);
      const xml = await r.text();
      const reLib = /<lib\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/lib>/gi;
      let lm;
      while ((lm = reLib.exec(xml))) {
        const lib = lm[1];
        libIndex.push(lib);
        const reP = /<part\s+id="(\d+)"\s+type="([^"]+)"/gi;
        let pm;
        while ((pm = reP.exec(lm[2]))) partLib.set(pm[2] + ':' + pm[1], lib);
      }
    })();
    try { await figMapP; } catch (e) { figMapP = null; throw e; }
  }
  async function ensureFigureMeta() {
    await Promise.all([ensureFigureData(), ensureFigureMap()]);
  }
  function parseFigure(figure) {
    if (!figure) return [];
    return String(figure).split('.').map(p => {
      const bits = p.split('-');
      if (bits.length < 2) return null;
      return { type: bits[0], setId: bits[1], colors: bits.slice(2) };
    }).filter(Boolean);
  }
  function looksLikeFigure(figure) {
    if (!figure || typeof figure !== 'string') return false;
    return /(^|\.)(hd|hr|ha|he|ea|fa|ch|ca|cc|cp|lg|sh|wa|pt)-/i.test(figure);
  }
  function gordonPack(lib, extra) {
    const he = HE();
    let url = he && he.gordonUrl ? he.gordonUrl(lib) : null;
    if (!url && he && he.bases && he.bases.gordon) url = he.bases.gordon + lib + '.hab';
    const pack = { kind: 'gordon', id: 'g:' + lib, name: lib, label: lib, url, ...(extra || {}) };
    if (he && he.remember && url) he.remember(pack);
    return pack;
  }
  async function figureLibs(figure) {
    await ensureFigureMeta();
    const seen = new Set(), out = [];
    for (const part of parseFigure(figure)) {
      const parts = setParts.get(part.type + ':' + part.setId) || [];
      const list = parts.length ? parts : [{ id: part.setId, type: part.type }];
      for (const p of list) {
        const lib = partLib.get(p.type + ':' + p.id);
        if (!lib || seen.has(lib)) continue;
        seen.add(lib);
        out.push(gordonPack(lib, { setType: part.type, setId: part.setId }));
      }
    }
    return out;
  }
  async function petLibs(info) {
    await ensureBases();
    const out = [];
    const figure = info && info.figure;
    const typeId = info && (info.petTypeId != null ? info.petTypeId : info.typeId);
    // Companion / figure pets (pt-… in look)
    if (looksLikeFigure(figure)) {
      try { out.push(...await figureLibs(figure)); } catch {}
    }
    // Classic race .hab from pet.configuration index
    if (typeId != null && petRaces[typeId]) {
      out.push(gordonPack(petRaces[typeId], { petTypeId: typeId, race: petRaces[typeId] }));
    } else if (typeId != null && !out.length) {
      // fallback: some clients still use numeric race file names
      out.push(gordonPack(String(typeId), { petTypeId: typeId, note: 'race name unknown' }));
    }
    // de-dupe
    const seen = new Set(), uniq = [];
    for (const p of out) { if (seen.has(p.id)) continue; seen.add(p.id); uniq.push(p); }
    return uniq;
  }
  async function resolveUnitAssets(roomInfo) {
    if (!roomInfo) return { packs: [], note: null };
    backfillRoom();
    const idx = Number(roomInfo.id);
    const pet = pets.get(idx);
    const St = globalThis.__habboState;
    const u = St && St.user && St.user(idx);
    const isPet = roomInfo.kind === 'pet' || roomInfo.unitType === 2 || (u && u.type === 2);
    if (isPet) {
      const info = {
        figure: roomInfo.figure || (u && u.figure) || (pet && pet.figure) || null,
        petTypeId: roomInfo.petTypeId != null ? roomInfo.petTypeId : (u && u.petTypeId != null ? u.petTypeId : (pet && pet.typeId)),
      };
      try {
        const packs = await petLibs(info);
        return { packs, kind: 'pet', pet: petInfo(idx), note: packs.length ? null : 'could not map this pet to a .hab yet' };
      } catch (e) {
        return { packs: [], kind: 'pet', pet: petInfo(idx), note: e.message || String(e) };
      }
    }
    if (roomInfo.figure || (u && u.figure)) {
      try {
        const packs = await figureLibs(roomInfo.figure || u.figure);
        return { packs, kind: 'figure', note: null };
      } catch (e) {
        return { packs: [], kind: 'figure', note: e.message || String(e) };
      }
    }
    return { packs: [], note: 'no figure on this unit' };
  }
  function petInfo(roomIndex) {
    backfillRoom();
    const idx = Number(roomIndex), pet = pets.get(idx);
    const St = globalThis.__habboState, u = St && St.user && St.user(idx);
    if (!pet && (!u || u.type !== 2)) return null;
    return {
      roomIndex: idx,
      petId: pet ? pet.petId : (u && u.id != null ? u.id : null),
      petTypeId: pet ? pet.typeId : (u && u.petTypeId != null ? u.petTypeId : null),
      paletteId: pet ? pet.paletteId : null,
      color: pet ? pet.color : null,
      breed: pet ? pet.breed : null,
      custom: pet ? pet.custom : [],
      figure: (u && u.figure) || (pet && pet.figure) || null,
      name: u && u.name || null,
    };
  }

  // ---- search packs by name (all sources, ranked by match quality) ----
  function packMatchRank(text, q) {
    if (!text) return 99;
    const low = String(text).toLowerCase();
    if (low === q) return 0;
    if (low.startsWith(q)) return 2;
    const idx = low.indexOf(q);
    if (idx < 0) return 99;
    const prev = low.charCodeAt(idx - 1);
    if (prev === 95 || prev === 45 || prev === 32 || prev === 46 || prev === 47) return 4;
    return 6;
  }
  function rankPack(pack, q, numeric) {
    const stemRank = packMatchRank(pack.name, q);
    const titleRank = pack.furniName ? packMatchRank(pack.furniName, q) + 1 : 99;
    const idRank = numeric && (String(pack.typeId) === q || String(pack.petTypeId) === q) ? 1 : 99;
    return Math.min(stemRank, titleRank, idRank);
  }
  async function searchPacks(q, opts = {}) {
    q = String(q || '').trim().toLowerCase();
    const qStem = q.endsWith('.hab') && q.length > 4 ? q.slice(0, -4) : q;
    const numeric = /^\d+$/.test(qStem);
    if (!qStem || (qStem.length < 2 && !numeric)) return [];
    const limit = opts && opts.limit > 0 ? opts.limit : 0;
    const he = HE();
    await Promise.all([ensureFurnidata().catch(() => null), ensureFigureMap().catch(() => null), ensureBases().catch(() => null)]);
    // Collect all matches across furni, UI bundles, pets, and figure libs before ranking.
    // Dedupe by pack id so color variants share one pack and keep the best match rank.
    const scored = [];
    const byPackId = new Map();
    const addPack = (pack, extraRank) => {
      if (!pack || !pack.id) return;
      const r = Math.min(rankPack(pack, qStem, numeric), extraRank == null ? 99 : extraRank);
      const prev = byPackId.get(pack.id);
      if (prev) {
        if (r < prev.rank) prev.rank = r;
        return;
      }
      const entry = { pack, rank: r, nameLow: String(pack.name || '').toLowerCase() };
      byPackId.set(pack.id, entry);
      scored.push(entry);
    };
    for (const rec of furniByClass.values()) {
      const cnLow = rec.classname.toLowerCase();
      const nmLow = rec.name ? rec.name.toLowerCase() : '';
      const idHit = numeric && String(rec.id) === qStem;
      if (cnLow.includes(qStem) || (nmLow && nmLow.includes(qStem)) || idHit) {
        const base = furniBaseName(rec.classname);
        const pid = 'f:' + base;
        const prev = byPackId.get(pid);
        if (prev) {
          const r = Math.min(packMatchRank(base, qStem), nmLow ? packMatchRank(nmLow, qStem) + 1 : 99, idHit ? 1 : 99);
          if (r < prev.rank) prev.rank = r;
        } else {
          const pack = packFromFurniRec(rec);
          addPack(pack, idHit ? 1 : 99);
        }
      }
    }
    if (he && he.BUNDLES) {
      for (const b of he.BUNDLES) {
        if (b.toLowerCase().includes(qStem)) addPack({ kind: 'ui', id: b, name: b, label: b, url: he.bundleUrl && he.bundleUrl(b) });
      }
    }
    for (let i = 0; i < petRaces.length; i++) {
      const race = petRaces[i];
      if (race.toLowerCase().includes(qStem) || (numeric && String(i) === qStem)) {
        addPack(gordonPack(race, { petTypeId: i, race }));
      }
    }
    for (const lib of libIndex) {
      if (lib.toLowerCase().includes(qStem)) addPack(gordonPack(lib));
    }
    scored.sort((a, b) => a.rank - b.rank || a.nameLow.length - b.nameLow.length || (a.nameLow < b.nameLow ? -1 : a.nameLow > b.nameLow ? 1 : 0));
    const out = scored.map(x => x.pack);
    return limit ? out.slice(0, limit) : out;
  }

  function pushId(ids, v) {
    if (v == null || v === '') return;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && Number.isInteger(v)) ids.push(v);
    else if (typeof v === 'string' && /^\d+$/.test(v)) ids.push(+v);
  }
  function collectWindowIds(d) {
    const ids = [];
    if (!d) return ids;
    pushId(ids, d.name); pushId(ids, d.id); pushId(ids, d.param);
    if (d.tags) for (const t of d.tags) pushId(ids, t);
    if (d.path) for (const p of d.path) { if (!p) continue; pushId(ids, p.name); pushId(ids, p.id); }
    const w = d.win;
    if (w) {
      for (const k of ['name', 'id', 'param', 'itemId', 'furniId', 'typeId', 'spriteId', 'typeID']) {
        try { pushId(ids, w[k]); } catch {}
      }
      try {
        const kids = w.children || [];
        for (let i = 0; i < Math.min(kids.length, 48); i++) {
          const c = kids[i]; if (!c) continue;
          try { pushId(ids, c.name); pushId(ids, c.id); pushId(ids, c.param); } catch {}
        }
      } catch {}
    }
    return [...new Set(ids)];
  }
  function windowTextBlob(d) {
    const parts = [];
    if (d) {
      if (d.caption) parts.push(String(d.caption));
      if (d.name) parts.push(String(d.name));
      if (d.path) for (const p of d.path) if (p && p.name) parts.push(String(p.name));
      if (d.tags) for (const t of d.tags) parts.push(String(t));
    }
    return parts.join(' ').toLowerCase();
  }

  /** Guess inventory / furni typeId from an inspected window */
  function guessWindowAsset(d) {
    if (!d) return null;
    backfillRoom();
    const ids = collectWindowIds(d);
    for (const id of ids) {
      if (inv.has(id)) return { source: 'inventory', item: inv.get(id) };
    }
    for (const id of ids) {
      const rf = roomFurni(id);
      if (rf) return { source: 'room', item: rf };
    }
    // Inventory tile controls can nest their data-bearing child several levels below
    // the clicked window. Walk a bounded subtree and inspect common client properties.
    if (d.win) {
      const seen = new Set(), stack = [{ w: d.win, depth: 0 }];
      while (stack.length && seen.size < 180) {
        const cur = stack.pop(), w = cur && cur.w;
        if (!w || seen.has(w) || cur.depth > 6) continue;
        seen.add(w);
        for (const k of ['name', 'id', 'param', 'itemId', 'furniId', 'typeId', 'spriteId', 'typeID', 'objectId', 'furni_id']) {
          try { const v = w[k]; if (v != null) { const n = Number(v); if (Number.isSafeInteger(n) && inv.has(n)) return { source: 'inventory-child', item: inv.get(n) }; } } catch {}
        }
        try { const kids = w.children || []; for (let i = 0; i < Math.min(kids.length, 64); i++) stack.push({ w: kids[i], depth: cur.depth + 1 }); } catch {}
      }
    }
    // inventory tiles often store the item id as the window name
    if (d.name && /^\d+$/.test(String(d.name)) && inv.has(+d.name)) {
      return { source: 'inventory', item: inv.get(+d.name) };
    }
    return null;
  }

  /** Async resolve: inventory map, then furnidata name/classname match */
  async function resolveWindowAsset(d) {
    if (!d) return null;
    backfillRoom();
    await ensureFurnidata().catch(() => null);
    const g = guessWindowAsset(d);
    if (g && g.item && g.item.typeId != null) {
      try {
        const pack = await furniPack(g.item.typeId, g.item.wall === true);
        return { source: g.source, item: g.item, pack, note: pack ? null : 'typeId ' + g.item.typeId + ' not in furnidata' };
      } catch (e) {
        return { source: g.source, item: g.item, pack: null, note: e.message || String(e) };
      }
    }
    const texts = [];
    if (d.caption) texts.push(String(d.caption).trim());
    if (d.name && !/^\d+$/.test(String(d.name))) texts.push(String(d.name).trim());
    for (const t of texts) {
      const q = t.toLowerCase();
      if (!q || q.length < 2) continue;
      const qBase = furniBaseName(q).toLowerCase();
      let rec = furniByClass.get(q) || furniByClass.get(qBase) || null;
      if (!rec) {
        for (const r of furniByClass.values()) {
          const cn = r.classname.toLowerCase(), base = furniBaseName(cn);
          if ((r.name && r.name.toLowerCase() === q) || cn === q || base === q || base === qBase) { rec = r; break; }
        }
      }
      if (rec) {
        try {
          const pack = await furniPack(rec.id);
          return { source: 'name', item: { id: null, typeId: rec.id }, pack, note: null };
        } catch (e) {
          return { source: 'name', item: { id: null, typeId: rec.id }, pack: null, note: e.message || String(e) };
        }
      }
    }
    const blob = windowTextBlob(d);
    if (/invent|furni|trading|marketplace|catalog/i.test(blob)) {
      return {
        source: 'window',
        item: null,
        pack: null,
        note: inv.size
          ? 'Could not map this window to a FurniList item (' + inv.size + ' loaded). Click the item tile (not chrome), or use Search packs by classname.'
          : 'Inventory not loaded yet - open inventory once so FurniList arrives, then inspect again.',
      };
    }
    return null;
  }

  const api = {
    roomFurni,
    get floor() { return floorMap(); },
    get wall() { return wallMap(); },
    inv, pets, clearRoom, backfillRoom, invItem,
    ensureBases, ensureFurnidata, furniRecord, furniMeta, furniPack, resolveRoomAsset, resolveInvAsset,
    ensureFigureMeta, figureLibs, petLibs, resolveUnitAssets, petInfo, parseFigure, looksLikeFigure,
    searchPacks, furniIconUrl, furniBaseName, guessWindowAsset, resolveWindowAsset, petRaces: () => petRaces.slice(),
    _feed: onEntry,
  };
  globalThis.__habboHabAssets = api;
})();
