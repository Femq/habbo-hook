// One-line packet summaries + a tiny room-state model (who is who in the current room).
(() => {
  const D = globalThis.__habboDecode || (typeof require !== 'undefined' ? require('./decode.js') : null);
  if (!D) return;

  // ---------- hand ports of client parsers ----------
  function parseUsers(u8) {
    const { r, toks, rd } = D.tokenReader(u8), users = [];
    const n = rd('i', 'count');
    if (n < 0 || n > 2000) throw new Error('bad count');
    for (let k = 0; k < n; k++) {
      const u = {};
      u.id = rd('i', 'id', 1); u.name = rd('s', 'name', 1); u.motto = rd('s', 'motto', 1); u.figure = rd('s', 'figure', 1);
      u.index = rd('i', 'roomIndex', 1); u.x = rd('i', 'x', 1); u.y = rd('i', 'y', 1); u.z = rd('s', 'z', 1); u.dir = rd('i', 'dir', 1);
      u.type = rd('i', 'type (1 user, 2 pet, 3 bot, 4 rentable bot)', 1);
      if (u.type === 1) {
        u.gender = rd('s', 'sex', 1); rd('i', 'groupId', 1); rd('i', 'groupStatus', 1); rd('s', 'groupName', 1); rd('s', 'swimFigure', 1);
        rd('i', 'achievementScore', 1); rd('B', 'isModerator', 1); rd('s', '', 1);
        rd('s', 'collectibles', 1); const c = rd('i', 'collectibleCount', 1);
        if (c < 0 || c > 1000) throw new Error('bad collectibles');
        for (let j = 0; j < c; j++) { rd('i', '', 2); rd('i', '', 2); rd('i', '', 2); }
        rd('i', 'badgesRank', 1); rd('i', '', 1);
      } else if (u.type === 2) {
        u.petTypeId = rd('i', 'subType / pet race id', 1); u.ownerId = rd('i', 'ownerId', 1); u.ownerName = rd('s', 'ownerName', 1); rd('i', 'rarityLevel', 1);
        for (const l of ['hasSaddle', 'isRiding', 'canBreed', 'canHarvest', 'canRevive', 'hasBreedingPermission']) rd('B', l, 1);
        rd('i', 'petLevel', 1); rd('s', 'petPosture', 1);
      } else if (u.type === 4) {
        u.gender = rd('s', 'sex', 1); u.ownerId = rd('i', 'ownerId', 1); u.ownerName = rd('s', 'ownerName', 1);
        const m = rd('i', 'skillCount', 1); if (m < 0 || m > 1000) throw new Error('bad skills');
        for (let j = 0; j < m; j++) rd('u', 'skill', 2);
      } else if (u.type !== 3) throw new Error('unknown user type ' + u.type);
      users.push(u);
    }
    return { ok: r.left === 0, tokens: toks, users };
  }
  function parseUserUpdate(u8) {
    const { r, toks, rd } = D.tokenReader(u8), ups = [];
    const n = rd('i', 'count');
    if (n < 0 || n > 2000) throw new Error('bad count');
    for (let k = 0; k < n; k++) {
      const u = {};
      u.index = rd('i', 'roomIndex', 1); u.x = rd('i', 'x', 1); u.y = rd('i', 'y', 1); u.z = rd('s', 'z', 1);
      u.headDir = rd('i', 'headDir', 1); u.dir = rd('i', 'dir', 1); rd('i', '', 1); u.status = rd('s', 'status', 1); rd('i', '', 1);
      const mv = /(?:^|\/)mv ([-\d]+),([-\d]+),([-\d.]+)/.exec(u.status); if (mv) u.to = [mv[1], mv[2], mv[3]];
      ups.push(u);
    }
    return { ok: r.left === 0, tokens: toks, ups };
  }
  D.registerParser('in:Users', parseUsers);
  D.registerParser('in:UserUpdate', parseUserUpdate);

  // ---------- room state ----------
  const room = { users: new Map(), id: null, name: null, self: null };
  const reset = () => { room.users.clear(); room.id = null; room.name = null; };
  const who = idx => { const u = room.users.get(Number(idx)); return u ? u.name : (room.self && room.self.index === Number(idx) ? room.self.name : '#' + idx); };
  const q = (s, n = 60) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const TOKENISH = /^[A-Za-z0-9\-_.=]{24,}$/;   // looks like a ticket/secret: never echo it in summaries
  const safe = s => (TOKENISH.test(s) && !/^(hr|hd|ch|lg|sh|ha|he|ea|fa|ca|wa|cc|cp)-/.test(s) ? '‹hidden›' : s);

  const S = {};
  const register = (key, fn) => { S[key] = fn; };
  const rdr = e => D.tokenReader(e.data);
  const chatIn = kind => c => { const { rd } = rdr(c.e); const idx = rd('i'), text = rd('s'); return `${who(idx)}${kind}: ${q(text, 120)}`; };
  register('in:Chat', chatIn(''));
  register('in:Shout', chatIn(' (shout)'));
  register('in:Whisper', chatIn(' (whisper)'));
  register('in:Users', c => {
    const res = parseUsers(c.e.data);
    for (const u of res.users) room.users.set(u.index, { name: u.name, id: u.id, type: u.type, x: u.x, y: u.y, z: u.z, dir: u.dir, figure: u.figure, motto: u.motto, petTypeId: u.petTypeId });
    const names = res.users.map(u => u.name + (u.type === 2 ? ' (pet)' : u.type === 3 || u.type === 4 ? ' (bot)' : ''));
    return names.length ? `${names.length} in room: ${q(names.join(', '), 100)}` : 'room empty';
  });
  register('in:UserRemove', c => { const { rd } = rdr(c.e); const id = rd('s'); const n = who(id); room.users.delete(Number(id)); return `${n} left`; });
  register('in:UserUpdate', c => {
    const res = parseUserUpdate(c.e.data);
    for (const u of res.ups) { const r = room.users.get(u.index); if (r) { r.x = u.x; r.y = u.y; r.z = u.z; r.dir = u.dir; } }
    return res.ups.slice(0, 4).map(u => `${who(u.index)} ${u.to ? '→ ' + u.to[0] + ',' + u.to[1] : 'at ' + u.x + ',' + u.y + ',' + Number(u.z)}${/\/sit /.test('/' + u.status) ? ' (sit)' : /\/lay /.test('/' + u.status) ? ' (lay)' : ''}`).join(' · ') + (res.ups.length > 4 ? ` · +${res.ups.length - 4}` : '');
  });
  register('in:UserTyping', c => { const { rd } = rdr(c.e); const idx = rd('i'), t = rd('i'); return `${who(idx)} ${t ? 'is typing…' : 'stopped typing'}`; });
  const EXPR = { 0: 'none', 1: 'waves', 2: 'blows a kiss', 3: 'laughs', 4: 'cries', 5: 'idle', 6: 'jumps', 7: 'gives respect', 67: 'does expression 67' };
  register('in:Expression', c => { const { rd } = rdr(c.e); const idx = rd('i'), t = rd('i'); return `${who(idx)} ${EXPR[t] || 'expression ' + t}`; });
  register('in:Dance', c => { const { rd } = rdr(c.e); const idx = rd('i'), t = rd('i'); return t ? `${who(idx)} dances (style ${t})` : `${who(idx)} stops dancing`; });
  register('in:Sleep', c => { const { rd } = rdr(c.e); const idx = rd('i'), z = rd('B'); return `${who(idx)} ${z ? 'is idle (zzz)' : 'is back'}`; });
  register('in:UserChange', c => { const { rd } = rdr(c.e); const idx = rd('i'); rd('s'); rd('s'); const motto = rd('s'); return `${idx === -1 ? 'you' : who(idx)} changed look${motto ? ' · motto "' + q(motto, 40) + '"' : ''}`; });
  register('in:RoomReady', c => { const { rd } = rdr(c.e); const model = rd('s'), id = rd('i'); reset(); room.id = id; return `room ${id} ready (${model})`; });
  register('in:OpenConnection', c => { const { rd } = rdr(c.e); const id = rd('i'); reset(); room.id = id; return `opening room ${id}`; });
  register('in:CloseConnection', () => { reset(); return 'left room'; });
  register('in:FlatAccessible', c => { const { rd } = rdr(c.e); const id = rd('i'), n = rd('s'); return `room ${id} accessible${n ? ' (' + n + ')' : ''}`; });
  register('in:RoomEntryInfo', c => { const { rd } = rdr(c.e); const id = rd('i'), own = rd('B'); room.id = id; return `entered room ${id}${room.name ? ' "' + q(room.name, 40) + '"' : ''}${own ? ' (owner)' : ''}`; });
  register('in:GetGuestRoomResult', c => { const { rd } = rdr(c.e); rd('B'); const id = rd('i'), name = rd('s'); rd('i'); const owner = rd('s'); if (room.id == null || room.id === id) room.name = name; return `room ${id} "${q(name, 50)}" by ${owner}`; });
  register('in:CreditBalance', c => { const { rd } = rdr(c.e); return `credits: ${rd('s')}`; });
  register('in:ActivityPoints', c => { const { rd } = rdr(c.e); const n = rd('i'); const p = []; for (let k = 0; k < n && k < 8; k++) { const t = rd('i'), v = rd('i'); p.push(`type ${t}: ${v}`); } return 'currencies: ' + p.join(', '); });
  register('in:UserObject', c => { const { rd } = rdr(c.e); const id = rd('i'), name = rd('s'); room.self = { id, name }; return `you are ${name} (#${id})`; });
  register('in:HabboBroadcast', c => { const { rd } = rdr(c.e); return 'broadcast: ' + q(rd('s'), 120); });
  register('in:LatencyPingResponse', c => { const { rd } = rdr(c.e); return `latency pong #${rd('i')}`; });
  register('in:Ping', () => 'ping');
  register('in:AuthenticationOK', () => 'login OK');
  register('in:DisconnectReason', c => { const { rd } = rdr(c.e); return `disconnected (reason ${rd('i')})`; });

  register('out:Chat', c => { const { rd } = rdr(c.e); return `you: ${q(rd('s'), 120)}`; });
  register('out:Shout', c => { const { rd } = rdr(c.e); return `you (shout): ${q(rd('s'), 120)}`; });
  register('out:Whisper', c => { const { rd } = rdr(c.e); const s = rd('s'); const sp = s.indexOf(' '); return sp > 0 ? `you → ${s.slice(0, sp)}: ${q(s.slice(sp + 1), 110)}` : `you (whisper): ${q(s, 120)}`; });
  register('out:MoveAvatar', c => { const { rd } = rdr(c.e); const x = rd('i'), y = rd('i'); return `walk to ${x},${y}`; });
  register('out:StartTyping', () => 'typing…');
  register('out:CancelTyping', () => 'stopped typing');
  register('out:Dance', c => { const { rd } = rdr(c.e); const t = rd('i'); return t ? `dance (style ${t})` : 'stop dancing'; });
  register('out:Sign', c => { const { rd } = rdr(c.e); return `sign ${rd('i')}`; });
  register('out:AvatarExpression', c => { const { rd } = rdr(c.e); const t = rd('i'); return `expression: ${EXPR[t] || t}`; });
  register('out:ChangePosture', c => { const { rd } = rdr(c.e); const t = rd('i'); return `posture ${t}`; });
  register('out:ChangeMotto', c => { const { rd } = rdr(c.e); return `motto: ${q(rd('s'), 80)}`; });
  register('out:OpenFlatConnection', c => { const { rd } = rdr(c.e); return `enter room ${rd('i')}`; });
  register('out:GetGuestRoom', c => { const { rd } = rdr(c.e); return `room info ${rd('i')}`; });
  register('out:LatencyPingRequest', c => { const { rd } = rdr(c.e); return `latency ping #${rd('i')}`; });
  register('out:UseFurniture', c => { const { rd } = rdr(c.e); const id = rd('i'), st = rd('i'); return `use furni ${id} (state ${st})`; });
  register('out:EventLog', c => { const { rd } = rdr(c.e); return `log ${rd('s')} / ${rd('s')} / ${rd('s')}`; });
  register('out:ClientHello', c => { const { rd } = rdr(c.e); return `hello ${rd('s')}`; });
  register('out:SSOTicket', () => 'login ticket (hidden)');
  register('out:Pong', () => 'pong');

  // ---------- driver ----------
  function process(e, tbl) {
    const fn = tbl && tbl.n && S[e.dir + ':' + tbl.n];
    if (!fn) return null;
    try { const s = fn({ e, tbl, room }); return s == null ? null : String(s); } catch { return null; }
  }
  function fallback(e, tbl, dec) {
    if (tbl && tbl.n === 'SSOTicket') return 'login ticket (hidden)';
    if (!dec) return '';
    const L = dec.labels || [], parts = [];
    for (const k of dec.tokens) {
      if (parts.length >= 4) break;
      let v = k.t === 's' ? '"' + q(safe(k.v), 28) + '"' : k.t === 'X' ? `[${k.v.length} bytes]` : String(k.v);
      const lb = k.label || (k.k >= 0 && L[k.k]);
      parts.push(lb ? `${lb}=${v}` : v);
    }
    return parts.join(' ') + (dec.tokens.length > 4 ? ' …' : '');
  }
  const api = { register, process, fallback, reset, room, summarisers: S, parseUsers, parseUserUpdate };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboSummary = api;
})();
