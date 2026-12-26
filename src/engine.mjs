// The hotel brain. Each tick: read events and rooms, plan rooms for everyone still
// to come, then act. It runs anywhere that has fetch-like `api` calls.
import { RANK, toMin, hhmm, roomNeeds, readMessage, writeReply, readNotice } from './rules.mjs';
import { toEnglish, foreignReply } from './language.mjs';

const NO = 1e7, UNROOMED = 1e5;

/** Cheapest assignment of rows to columns (Hungarian algorithm). cost: rows <= columns. */
export function match(cost) {
  const n = cost.length, m = n ? cost[0].length : 0;
  const u = Array(n + 1).fill(0), v = Array(m + 1).fill(0), p = Array(m + 1).fill(0), way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0; const min = Array(m + 1).fill(Infinity), used = Array(m + 1).fill(false);
    do {
      used[j0] = true; const i0 = p[j0]; let d = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) if (!used[j]) {
        const c = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (c < min[j]) { min[j] = c; way[j] = j0; }
        if (min[j] < d) { d = min[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) if (used[j]) { u[p[j]] += d; v[j] -= d; } else min[j] -= d;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const res = Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) res[p[j] - 1] = j - 1;
  return res;
}

export function createEngine({ get, post, log = console.log, ai = null }) {
  const S = {
    now: 360, after: 0, rescan: 0, tick: 0, finished: false,
    rooms: new Map(), report: new Map(), over: new Map(), seen: new Set(),
    arrived: new Map(), gone: new Set(), given: new Map(),
    messages: new Map(), repairs: [], repairFree: 0, cleanerFree: 0, cleaners: 2, notClean: new Map(),
    blocked: new Map(), moves: new Map(), needs: new Map(), forced: new Map(), notices: [], plan: new Map(), lastReport: -1, needReport: true, auto: true, paused: false,
  };
  const say = (icon, msg) => log(`${hhmm(S.now)} ${icon} ${msg}`);
  const clock = (r) => { const t = toMin(r?.hotel_time); if (t != null) S.now = Math.max(S.now, t); return r; };

  // ---------- what we know ----------
  const booking = (id) => { const b = { ...(S.report.get(id) || {}), ...(S.over.get(id) || {}) }; return b.booking_id ? b : null; };
  const all = () => [...new Set([...S.report.keys(), ...S.over.keys()])].map(booking).filter(Boolean);
  const roomOf = (id) => { for (const r of S.rooms.values()) if (r.occupied_by === id) return r; return null; };
  const cancelled = (b) => /cancel|no.?show/i.test(b.status || '');
  const left = (b) => S.gone.has(b.booking_id) || /out|left|depart|complete/i.test(b.status || '');
  const eta = (b) => S.arrived.get(b.booking_id) ?? b.eta ?? toMin(b.arrival_time);

  function needsOf(b) {
    if (S.needs.has(b.booking_id)) return S.needs.get(b.booking_id);
    const n = roomNeeds(toEnglish(b.comment || '').text, all().filter((x) => x.booking_id !== b.booking_id));
    let min = Math.max(RANK[b.room_type] || 1, RANK[n.minType] || 0);
    if (n.bigger && min === RANK[b.room_type]) min = Math.min(3, min + 1);
    n.min = min; n.stepFree = !!b.step_free;
    S.needs.set(b.booking_id, n);
    if (n.reasons.length) say('📝', `${b.booking_id} ${b.guest}: "${b.comment}" -> ${n.reasons.join(', ')}`);
    return n;
  }
  const isBlocked = (room, from = S.now) => { const x = S.blocked.get(room); return !!x && from < x.until; };

  /** When a room will be free and clean. */
  function readyAt(r) {
    if (r.occupied_by) {
      const b = booking(r.occupied_by); const due = b && toMin(b.checkout_due);
      return due == null ? Infinity : Math.max(due, S.now + 5) + 35;
    }
    if (r.cleaner_inside) return Math.max(r.readyAt ?? S.now + 30, S.now + 1);
    return r.clean ? S.now : Math.max(S.now, S.cleanerFree) + 32;
  }

  function cost(b, r) {
    const n = needsOf(b), arrived = S.arrived.has(b.booking_id), moving = S.moves.has(b.booking_id);
    if (S.forced.has(b.booking_id)) return S.forced.get(b.booking_id) === r.room ? 0 : NO;
    if ((RANK[r.type] || 0) < RANK[b.room_type] || (b.step_free && r.floor !== 1)) return NO;
    const at = moving || arrived ? S.now : Math.max(S.now, eta(b) ?? S.now);
    if (isBlocked(r.room, at)) return NO;
    if (moving && r.occupied_by === b.booking_id) return NO;
    const ready = readyAt(r);
    if (ready === Infinity) return NO;
    let c = 12 * ((RANK[r.type] || 0) - n.min);
    if (RANK[r.type] < n.min) c = 4000;
    if (n.floors && !n.floors.includes(r.floor)) c += 4000;
    if (n.avoidFloors.includes(r.floor)) c += 4000;
    if (n.avoidRooms.includes(r.room)) c += 4000;
    if (n.rooms.length && !n.rooms.includes(r.room)) c += 1500;
    for (const x of n.near) { const o = x.room ?? roomOf(x.booking)?.room ?? S.given.get(x.booking) ?? S.plan.get(x.booking); if (o) c += Math.floor(o / 100) !== r.floor ? 3000 : 5 * Math.abs(o - r.room); }
    for (const x of n.farFrom) { const o = x.room ?? roomOf(x.booking)?.room ?? S.given.get(x.booking) ?? S.plan.get(x.booking); if (o && Math.floor(o / 100) === r.floor) c += 3000; }
    if (r.floor === 1 && !b.step_free && !n.floors) c += 6;
    const limit = moving ? S.moves.get(b.booking_id) : arrived ? S.arrived.get(b.booking_id) + 24 : at;
    if (ready > limit) c += ready > limit + (arrived || moving ? 0 : 20) ? 30000 + (ready - limit) * 20 : (ready - limit) * 3;
    if (ready > S.now && (arrived || moving)) c += 2 * (ready - S.now);
    if (S.repairs.some((x) => x.room === r.room)) c += 300;
    if (S.given.get(b.booking_id) === r.room) c -= 5;
    return c;
  }

  // ---------- reading the hotel ----------
  function onEvent(e) {
    if (S.seen.has(e.event_id)) return;
    S.seen.add(e.event_id);
    const d = e.data || {}, id = d.booking_id ?? d.booking?.booking_id, at = toMin(e.occurred_at) ?? S.now;
    const patch = (x) => { S.over.set(id, { ...(S.over.get(id) || {}), booking_id: id, ...x }); S.needs.delete(id); };
    switch (e.type) {
      case 'booking.created': S.over.set(id, { status: 'expected', ...(d.booking || d), ...(S.over.get(id) || {}) }); S.needs.delete(id); /* a later cancel or change may arrive first: it wins */ say('➕', `new booking ${id} ${JSON.stringify(d)}`); break;
      case 'booking.changed': {
        const { booking_id, changes, changed, change, field, value, ...rest } = d; void booking_id;
        const raw = changes || changed || change || rest; const x = {};
        if (field) x[field] = value ?? d.new ?? d.to;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw)) x[k] = v && typeof v === 'object' ? v.new ?? v.to ?? v.after : v;
        if (x.arrival_time) x.eta = null;
        patch(x); S.needReport = true; say('✏️', `changed ${id} ${JSON.stringify(d)}`); break;
      }
      case 'booking.cancelled': patch({ status: 'cancelled' }); S.arrived.delete(id); say('❌', `cancelled ${id}`); break;
      case 'guest.arrived': S.arrived.set(id, at); if (!booking(id)) S.needReport = true; say('🧳', `${id} ${booking(id)?.guest || ''} arrived`); break;
      case 'guest.checked_out': S.gone.add(id); S.moves.delete(id); say('👋', `${id} left room ${d.room}`); break;
      case 'message.received': if (!S.messages.has(d.message_id)) S.messages.set(d.message_id, { ...d, at, state: 'new' }); say('💬', `${d.message_id} ${id}: ${d.text}`); break;
      case 'cleaning.finished': case 'repair.finished': say('✅', `${e.type} ${d.room}`); break;
      case 'notice': S.notices.push({ text: d.text, at, state: 'new' }); say('🚨', `NOTICE: ${d.text}`); break;
      default: say('❔', `${e.type} ${JSON.stringify(d)}`);
    }
  }
  async function readEvents() {
    for (let i = 0; i < 5; i++) {
      const r = clock(await get(`events?after=${S.after}`)); (r.events || []).forEach(onEvent);
      if (r.next == null || r.next === S.after || !(r.events || []).length) break;
      S.after = r.next; if (r.events.length < 50) break;
    }
    if (S.tick % 12 === 6) { // old system: walk the log again in case an event turned up late
      const r = clock(await get(`events?after=${S.rescan}`)); (r.events || []).forEach(onEvent);
      S.rescan = (r.events || []).length ? r.next : 0;
    }
  }
  async function readRooms() {
    const r = clock(await get('rooms')); if (!r.rooms) return;
    for (const x of r.rooms) S.rooms.set(x.room, { ...x, readyAt: S.rooms.get(x.room)?.readyAt });
    for (const x of S.rooms.values()) if (x.occupied_by) S.arrived.delete(x.occupied_by);
  }
  async function readReport() { // the report has several pages
    const next = new Map(); let pages = 1, time;
    for (let p = 1; p <= pages; p++) {
      const r = clock(await get(`bookings?page=${p}`)); pages = r.pages || 1;
      if (time && r.report_time !== time) return; // it was refreshed half way through: read it again
      time = r.report_time; for (const b of r.bookings || []) next.set(b.booking_id, b);
    }
    for (const [id, b] of next) { const o = S.report.get(id); if (o && (o.comment !== b.comment || o.room_type !== b.room_type || o.step_free !== b.step_free)) S.needs.delete(id); S.report.set(id, b); }
    S.lastReport = S.now; S.needReport = false;
  }

  // ---------- doing things ----------
  async function act(path, body) {
    const r = await post(path, body); clock(r.body);
    if (!r.ok) say('⚠️', `${path} ${JSON.stringify(body)} -> ${r.status} ${r.body?.error || ''}`);
    return r;
  }
  async function assign(id, room, why) {
    const r = await act('assign', { booking_id: id, room });
    if (r.ok) {
      say('🔑', `${id} ${booking(id)?.guest || ''} -> ${room} (${why})`); S.given.set(id, room);
      if (S.arrived.has(id) || S.moves.has(id)) { const old = roomOf(id); if (old) { old.occupied_by = null; old.clean = false; } S.rooms.get(room).occupied_by = id; S.arrived.delete(id); S.moves.delete(id); }
    }
    return r;
  }
  const waiting = () => all().filter((b) => !cancelled(b) && !left(b) && (S.moves.has(b.booking_id) || (!roomOf(b.booking_id) && (S.arrived.has(b.booking_id) || (/expect|book|confirm|pending/i.test(b.status || 'expected') && eta(b) != null && eta(b) > S.now - 90)))));

  async function planRooms() {
    for (const [id, t] of S.arrived) if (S.now > t + 31) { S.arrived.delete(id); S.gone.add(id); say('😞', `${id} waited too long`); }
    const want = waiting(), rooms = [...S.rooms.values()];
    if (!want.length || !rooms.length) return;
    const pri = (b) => (S.arrived.has(b.booking_id) || S.moves.has(b.booking_id) ? 3 : 1);
    const pick = match(want.map((b) => [...rooms.map((r) => cost(b, r)), ...want.map(() => UNROOMED * pri(b))]));
    S.plan.clear();
    want.forEach((b, i) => { if (pick[i] < rooms.length) S.plan.set(b.booking_id, rooms[pick[i]].room); });
    want.sort((a, b) => pri(b) - pri(a) || (eta(a) ?? 0) - (eta(b) ?? 0));
    for (const b of want) {
      const id = b.booking_id, room = S.plan.get(id), r = S.rooms.get(room), here = S.arrived.has(id), moving = S.moves.has(id);
      if (!r) { if (here || moving) say('⛔', `no suitable room for ${id}`); continue; }
      const ready = !r.occupied_by && r.clean && !r.cleaner_inside;
      if (!ready) continue;
      if (here || moving) await assign(id, room, moving ? 'moved because of notice' : 'arrived');
      else if (eta(b) - S.now <= 20 && S.given.get(id) !== room) await assign(id, room, 'ready for arrival');
    }
  }
  // A closed room may still need cleaning first, as long as the cleaner is out before the deadline.
  const mayClean = (room) => { const x = S.blocked.get(room); return !x || S.now >= x.until || (x.from != null && S.now + 31 <= x.from); };
  async function clean() {
    const inside = [...S.rooms.values()].filter((r) => r.cleaner_inside).length;
    if (inside >= S.cleaners || S.now < S.cleanerFree) return;
    const due = new Map(); for (const [room, x] of S.blocked) if (x.from != null) due.set(room, x.from - 60);
    for (const [id, room] of S.plan) due.set(room, S.arrived.has(id) || S.moves.has(id) ? 0 : eta(booking(id)) ?? 2000);
    const dirty = [...S.rooms.values()].filter((r) => !r.clean && !r.occupied_by && !r.cleaner_inside && mayClean(r.room) && (S.notClean.get(r.room) ?? 0) <= S.now);
    dirty.sort((a, b) => (due.get(a.room) ?? 1500) - (due.get(b.room) ?? 1500));
    for (const r of dirty.slice(0, S.cleaners - inside)) {
      const x = await act('clean', { room: r.room });
      if (x.ok) { r.cleaner_inside = true; r.readyAt = toMin(x.body.ready_at) ?? S.now + 30; say('🧹', `cleaning ${r.room}`); }
      else { const t = toMin((x.body?.error || '').match(/until (.*)/)?.[1]); if (t) { S.cleanerFree = t; return; } S.notClean.set(r.room, S.now + 5); }
    }
  }
  async function repair() {
    if (!S.repairs.length || S.now < S.repairFree) return;
    S.repairs.sort((a, b) => b.safety - a.safety || a.at - b.at);
    const j = S.repairs[0], x = await act('repair', { room: j.room });
    if (x.ok || (x.shaky && x.status === 409)) { S.repairs.shift(); S.repairFree = toMin(x.body?.ready_at) ?? S.now + 45; say('🔧', `repair person to ${j.room}`); }
    else S.repairFree = toMin((x.body?.error || '').match(/until (.*)/)?.[1]) ?? S.now + 3;
  }
  async function answer(m, r, text) {
    const room = roomOf(m.booking_id);
    const x = await act('reply', { message_id: m.message_id, text: text || writeReply({ ...r, repair: r.repair && room }, booking(m.booking_id)?.guest, room?.room), topics: r.topics, escalate: !!r.escalate });
    if (x.ok || (x.status >= 400 && x.status < 500 && x.status !== 429)) m.state = 'done';
    if (x.ok) say('📨', `${m.message_id} [${r.topics}]${r.escalate ? ' ESCALATED' : ''}${r.repair ? ' +repair' : ''}`);
  }
  async function messages() {
    for (const m of S.messages.values()) {
      if (m.state !== 'new') continue;
      const en = toEnglish(m.text);
      let r = readMessage(en.text), text = null;
      if (en.lang !== 'en') text = foreignReply(en.lang, r, booking(m.booking_id)?.guest);
      if (r.unsure && !m.told) { m.told = true; say('🆘', `not sure about ${m.message_id}: ${m.text}`); }
      if (m.manual) { r = m.manual; text = r.text ?? text; }
      if (ai && !m.asked) { m.asked = S.now; ai.message(m.text, booking(m.booking_id)).then((x) => { m.ai = x; }).catch(() => { m.ai = null; m.aiFailed = true; }); }
      if (ai && !m.ai && !m.aiFailed && S.now - m.asked < 12) continue; // give the AI a moment, never wait long
      if (m.ai) { r = m.ai; text = m.ai.text; }
      if (!m.manual && S.holdMessages && S.now - m.at < (r.safety ? 12 : S.holdMessages)) continue; // operator may step in
      const room = roomOf(m.booking_id), b = booking(m.booking_id);
      if (r.repair && room && !m.repairQueued) { m.repairQueued = true; if (!S.repairs.some((x) => x.room === room.room)) S.repairs.push({ room: room.room, at: m.at, safety: +!!r.escalate }); }
      if (r.eta && b && !room && r.eta > S.now) S.over.set(m.booking_id, { ...(S.over.get(m.booking_id) || {}), booking_id: m.booking_id, eta: r.eta });
      if (!room && b && !left(b)) { const more = roomNeeds(en.text, []); if (more.reasons.length) { S.over.set(m.booking_id, { ...(S.over.get(m.booking_id) || {}), booking_id: m.booking_id, comment: `${b.comment || ''}. ${m.text}` }); S.needs.delete(m.booking_id); } }
      await answer(m, r, text);
    }
  }
  function closeRooms(rooms, deadline = null, until = 1440) {
    for (const room of rooms) {
      S.blocked.set(room, { from: deadline, until }); const b = booking(S.rooms.get(room)?.occupied_by);
      if (!b) continue;
      const due = toMin(b.checkout_due), d = deadline ?? S.now + 60;
      if (due != null && due <= d) continue;
      S.moves.set(b.booking_id, d); say('🚚', `${b.booking_id} ${b.guest} must leave ${room} by ${hhmm(d)}`);
    }
  }
  function notices() {
    for (const n of S.notices) {
      if (n.state !== 'new') continue; n.state = 'seen';
      const x = (n.read = readNotice(n.text));
      if (x.cleaners != null) { S.cleaners = x.cleaners; say('🧹', `only ${x.cleaners} cleaner(s) from now`); }
      if (x.unclear || !S.auto) { say('🆘', `NOTICE NEEDS A PERSON. Use the commands. Read as ${JSON.stringify(x)}`); continue; }
      closeRooms(x.rooms.length ? x.rooms : [...S.rooms.values()].filter((r) => x.floors.includes(r.floor)).map((r) => r.room), x.deadline, x.until ?? 1440);
    }
  }

  async function tick() {
    S.tick++;
    await readEvents(); await readRooms();
    if (S.needReport || Math.floor(S.now / 60) !== Math.floor(S.lastReport / 60) || S.tick % 25 === 0) await readReport();
    notices();
    if (S.paused) return;
    await planRooms(); await repair(); await messages(); await clean();
    if (S.tick % 10 === 0) { const s = clock(await get('status')); if (s.finished) S.finished = true; }
  }
  return { S, tick, assign, answer, closeRooms, booking, roomOf, all, act, readReport, needsOf };
}
