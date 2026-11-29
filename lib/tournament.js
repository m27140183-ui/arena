// Turnir (pley-off): ro'yxatdan o'tish → tasodifiy jadval → har bir juftlik 1v1 bellashadi,
// yutqazgan chiqib ketadi, finaldagi g'olib — CHAMPION. Bellashuv mexanikasi engine.js dan olinadi.
const store = require('./store');
const engine = require('./engine');
const users = require('./users');
const events = require('./events');

const SIZES = [4, 8, 16, 32];
const COINS = { champion: 20, finalist: 10 };
const db = () => store.db;
const now = () => Date.now();
const { httpErr } = engine;

const streams = new Map(); // tournamentId -> Set({res, uid})

const findT = (id) => db().tournaments.find((t) => t.id === id);
const nextPow2 = (n) => { let p = 2; while (p < n) p *= 2; return p; };
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const playerName = (t, uid) => ((t.players.find((p) => p.uid === uid) || {}).name) || (users.findUser(uid) || {}).name || '—';

function roundName(t, r) {
  const left = t.rounds.length - r;
  if (left === 1) return 'Final';
  if (left === 2) return 'Yarim final';
  if (left === 3) return 'Chorak final';
  return `1/${2 ** (left - 1)} final`;
}

// ---------- Yaratish va ro'yxatdan o'tish ----------
function create(b) {
  const name = String(b.name || '').trim().slice(0, 120);
  const subjectId = String(b.subjectId || '');
  const maxPlayers = Number(b.maxPlayers || 8);
  const questionsPerMatch = Number(b.questionsPerMatch || 5);
  const secondsPerQuestion = Number(b.secondsPerQuestion || 20);
  if (!name) throw httpErr(400, 'Turnir nomini kiriting');
  if (!db().subjects.some((s) => s.id === subjectId)) throw httpErr(400, 'Fanni tanlang');
  if (!SIZES.includes(maxPlayers)) throw httpErr(400, 'Ishtirokchilar soni 4, 8, 16 yoki 32 bo‘lishi kerak');
  if (!(questionsPerMatch >= 3 && questionsPerMatch <= 10)) throw httpErr(400, 'Savollar soni 3–10 oralig‘ida bo‘lsin');
  if (!(secondsPerQuestion >= 5 && secondsPerQuestion <= 120)) throw httpErr(400, 'Har bir savol uchun vaqt 5–120 soniya oralig‘ida bo‘lsin');
  const qCount = db().questions.filter((q) => q.subjectId === subjectId).length;
  if (qCount < questionsPerMatch) throw httpErr(400, `Fanda kamida ${questionsPerMatch} ta savol bo‘lishi kerak (hozir ${qCount} ta)`);
  const t = {
    id: store.id(), name, subjectId, maxPlayers, questionsPerMatch, secondsPerQuestion,
    state: 'registration', players: [], rounds: [], championId: null,
    createdAt: new Date().toISOString(), startedAt: null, finishedAt: null,
  };
  db().tournaments.push(t);
  store.save();
  return t;
}

function join(t, u) {
  if (t.state !== 'registration') throw httpErr(400, 'Ro‘yxatdan o‘tish yopilgan');
  if (t.players.some((p) => p.uid === u.id)) return;
  if (t.players.length >= t.maxPlayers) throw httpErr(400, 'Turnirda joy qolmagan');
  t.players.push({ uid: u.id, name: u.name, joinedAt: now() });
  store.save();
  notify(t);
}

function leave(t, u) {
  if (t.state !== 'registration') throw httpErr(400, 'Turnir boshlangan — chiqib bo‘lmaydi');
  t.players = t.players.filter((p) => p.uid !== u.id);
  store.save();
  notify(t);
}

// ---------- Jadval ----------
function start(t) {
  if (t.state !== 'registration') throw httpErr(400, 'Turnir allaqachon boshlangan');
  if (t.players.length < 2) throw httpErr(400, 'Kamida 2 ta ishtirokchi kerak');
  const size = nextPow2(t.players.length);
  const seeds = shuffle(t.players.map((p) => p.uid));
  const half = size / 2;
  t.rounds = [];
  for (let r = 0, n = half; n >= 1; r++, n /= 2) {
    t.rounds.push(Array.from({ length: n }, (_, k) => ({
      id: `${r}-${k}`, a: null, b: null, winnerId: null, state: 'pending', matchId: null, ready: {}, score: null, note: '',
    })));
  }
  // 1-tur: a — ro'yxatning birinchi yarmi, b — qolgani (yetmaganlar o'rniga "bye" — avtomatik o'tadi)
  for (let k = 0; k < half; k++) {
    const slot = t.rounds[0][k];
    slot.a = seeds[k] || null;
    slot.b = seeds[k + half] || null;
  }
  t.state = 'running';
  t.startedAt = new Date().toISOString();
  for (const slot of t.rounds[0]) refreshSlot(t, 0, slot);
  store.save();
  notify(t);
}

// Juftlik holatini yangilaydi: ikkala o'yinchi bo'lsa — kutish, bittasi bo'lsa (bye) — avtomatik o'tadi
function refreshSlot(t, r, slot) {
  if (slot.state === 'done' || slot.state === 'active') return;
  if (slot.a && slot.b) { slot.state = 'waiting'; return; }
  const feedersDone = r === 0 || [0, 1].every((i) => {
    const f = t.rounds[r - 1][slot.index * 2 + i];
    return f && f.state === 'done';
  });
  if (feedersDone && (slot.a || slot.b)) setWinner(t, r, slot, slot.a || slot.b, 'Raqibsiz o‘tdi');
}

function setWinner(t, r, slot, winnerId, note = '') {
  slot.winnerId = winnerId;
  slot.state = 'done';
  slot.note = note || slot.note;
  slot.ready = {};
  if (r === t.rounds.length - 1) {
    t.championId = winnerId;
    t.state = 'finished';
    t.finishedAt = new Date().toISOString();
    const champ = users.findUser(winnerId);
    if (champ) champ.coins += COINS.champion;
    const fin = users.findUser(slot.a === winnerId ? slot.b : slot.a);
    if (fin) fin.coins += COINS.finalist;
    events.emit('tournament:finished', t);
    return;
  }
  const k = Number(slot.id.split('-')[1]);
  const next = t.rounds[r + 1][Math.floor(k / 2)];
  next.index = Math.floor(k / 2);
  if (k % 2 === 0) next.a = winnerId; else next.b = winnerId;
  refreshSlot(t, r + 1, next);
}

function findSlot(t, slotId) {
  const [r, k] = String(slotId).split('-').map(Number);
  const slot = t.rounds[r] && t.rounds[r][k];
  if (!slot) throw httpErr(404, 'Juftlik topilmadi');
  slot.index = k;
  return { r, slot };
}

function mySlot(t, uid) {
  for (let r = 0; r < t.rounds.length; r++) {
    for (const slot of t.rounds[r]) {
      if ((slot.a === uid || slot.b === uid) && (slot.state === 'waiting' || slot.state === 'active')) return { r, slot };
    }
  }
  return null;
}

function ready(t, u) {
  if (t.state !== 'running') throw httpErr(400, 'Turnir davom etmayapti');
  const my = mySlot(t, u.id);
  if (!my || my.slot.state !== 'waiting') throw httpErr(400, 'Hozir sizning bellashuvingiz yo‘q');
  if (engine.activeMatchOf(u.id)) throw httpErr(400, 'Avval joriy bellashuvni yakunlang');
  if (!engine.isOnline(u.id)) throw httpErr(400, 'Ulanish yo‘q. Sahifani yangilang.');
  const { slot } = my;
  slot.ready[u.id] = true;
  slot.note = '';
  if ([slot.a, slot.b].every((x) => slot.ready[x] && engine.isOnline(x) && !engine.activeMatchOf(x))) {
    const m = engine.createMatch(
      { id: null, subjectId: t.subjectId, secondsPerQuestion: t.secondsPerQuestion },
      'tournament', [slot.a, slot.b], t.questionsPerMatch, { tournamentId: t.id, slotId: slot.id },
    );
    slot.state = 'active';
    slot.matchId = m.id;
  }
  store.save();
  notify(t);
}

// Admin: kelmagan ishtirokchi o'rniga g'olibni qo'lda belgilash
function adminAdvance(t, slotId, winnerId) {
  if (t.state !== 'running') throw httpErr(400, 'Turnir davom etmayapti');
  const { r, slot } = findSlot(t, slotId);
  if (slot.state === 'done') throw httpErr(400, 'Bu juftlik yakunlangan');
  if (winnerId !== slot.a && winnerId !== slot.b) throw httpErr(400, 'G‘olib shu juftlikdan bo‘lishi kerak');
  if (slot.state === 'active') {
    const m = engine.findMatch(slot.matchId);
    if (m && m.state === 'active') { m.state = 'cancelled'; m.cancelReason = 'admin g‘olibni belgiladi'; m.finishedAt = new Date().toISOString(); }
  }
  setWinner(t, r, slot, winnerId, 'Admin tomonidan belgilandi');
  store.save();
  notify(t);
}

function remove(t) {
  for (const row of t.rounds) for (const slot of row) {
    const m = slot.matchId && engine.findMatch(slot.matchId);
    if (m && m.state === 'active') { m.state = 'cancelled'; m.cancelReason = 'turnir o‘chirildi'; }
  }
  db().tournaments = db().tournaments.filter((x) => x.id !== t.id);
  const subs = streams.get(t.id);
  if (subs) for (const s of subs) engine.sse(s.res, 'deleted', {});
  store.save();
}

// ---------- engine.js bilan bog'lanish ----------
engine.hooks.tournament = {
  finished(m, result) {
    const t = findT(m.tournamentId);
    if (!t) return;
    const { r, slot } = findSlot(t, m.slotId);
    slot.lastMatchId = m.id;
    slot.score = { [slot.a]: result.correct[slot.a], [slot.b]: result.correct[slot.b] };
    slot.times = { [slot.a]: result.timeMs[slot.a], [slot.b]: result.timeMs[slot.b] };
    if (result.winnerId) {
      setWinner(t, r, slot, result.winnerId, result.decidedByTime ? 'Tezlik hal qildi' : '');
    } else {
      // to'liq durang (hisob ham, vaqt ham teng) — qayta o'ynaladi
      slot.state = 'waiting'; slot.matchId = null; slot.ready = {};
      slot.note = 'Durang — juftlik qayta bellashadi';
    }
    store.save();
  },
  cancelled(m, reason) {
    const t = findT(m.tournamentId);
    if (!t) return;
    const { slot } = findSlot(t, m.slotId);
    slot.lastMatchId = m.id;
    if (slot.state !== 'active') return;
    slot.state = 'waiting'; slot.matchId = null; slot.ready = {};
    slot.note = 'Bekor qilindi: ' + reason + '. Qayta “Tayyorman” bosing.';
    store.save();
  },
  touched(m) {
    const t = findT(m.tournamentId);
    if (t) notify(t);
  },
};

// ---------- Ko'rinish ----------
function listItem(t) {
  return {
    id: t.id, name: t.name, subjectName: engine.subjectName(t.subjectId), state: t.state,
    maxPlayers: t.maxPlayers, playersCount: t.players.length, questionsPerMatch: t.questionsPerMatch,
    secondsPerQuestion: t.secondsPerQuestion, createdAt: t.createdAt, startedAt: t.startedAt,
    champion: t.championId ? { id: t.championId, name: playerName(t, t.championId) } : null,
  };
}

function view(t, uid) {
  const pl = (id) => (id ? { id, name: playerName(t, id), online: engine.isOnline(id) } : null);
  const out = {
    ...listItem(t),
    players: t.players.map((p) => ({ id: p.uid, name: p.name, online: engine.isOnline(p.uid) })),
    rounds: t.rounds.map((row, r) => ({
      name: roundName(t, r),
      slots: row.map((s) => {
        const m = s.state === 'active' && s.matchId && engine.findMatch(s.matchId);
        const live = m ? Object.fromEntries(m.players.map((pid) => [pid, m.progress[pid].answers.filter((a) => a.correct).length])) : null;
        return {
          id: s.id, a: pl(s.a), b: pl(s.b), state: s.state, winnerId: s.winnerId, note: s.note,
          score: s.score || live, ready: { a: !!s.ready[s.a], b: !!s.ready[s.b] },
        };
      }),
    })),
    serverNow: now(),
  };
  if (uid) {
    const my = mySlot(t, uid);
    out.me = {
      id: uid, registered: t.players.some((p) => p.uid === uid),
      slotId: my ? my.slot.id : null, roundName: my ? roundName(t, my.r) : null,
      opponent: my ? pl(my.slot.a === uid ? my.slot.b : my.slot.a) : null,
      ready: my ? !!my.slot.ready[uid] : false,
      eliminated: t.state !== 'registration' && t.players.some((p) => p.uid === uid) && !my && t.championId !== uid,
    };
    const m = my && my.slot.matchId && engine.findMatch(my.slot.matchId);
    if (m && m.state === 'active') out.match = engine.matchView(m, uid);
    // yaqinda tugagan o'z bellashuvining natijasi
    let lastM = null;
    for (let r = t.rounds.length - 1; r >= 0 && !lastM; r--) {
      const s = t.rounds[r].find((x) => (x.a === uid || x.b === uid) && x.lastMatchId);
      if (s) lastM = engine.findMatch(s.lastMatchId);
    }
    if (lastM && lastM.state !== 'active') out.lastResult = { matchId: lastM.id, ...engine.matchView(lastM, uid).result, opponent: (lastM.names || {})[lastM.players.find((x) => x !== uid)] };
  }
  return out;
}

const timers = new Map();
function notify(t) {
  if (timers.has(t.id)) return;
  timers.set(t.id, setTimeout(() => {
    timers.delete(t.id);
    const subs = streams.get(t.id);
    if (!subs) return;
    const fresh = findT(t.id);
    if (!fresh) return;
    for (const s of subs) engine.sse(s.res, 'tournament', view(fresh, s.uid));
  }, 120));
}

function subscribe(req, res, t, u) {
  engine.openSse(req, res);
  if (!streams.has(t.id)) streams.set(t.id, new Set());
  const entry = { res, uid: u ? u.id : null };
  streams.get(t.id).add(entry);
  if (u) engine.addPresence(u.id);
  engine.sse(res, 'tournament', view(t, entry.uid));
  if (u) notify(t);
  req.on('close', () => {
    streams.get(t.id)?.delete(entry);
    if (!u) return;
    engine.dropPresence(u.id);
    const cur = findT(t.id);
    const stillOpen = Array.from(streams.get(t.id) || []).some((e) => e.uid === u.id);
    if (cur && !stillOpen) {
      const my = mySlot(cur, u.id);
      if (my && my.slot.state === 'waiting') delete my.slot.ready[u.id];
      notify(cur);
    }
  });
}

// Server qayta ishga tushganda (faol bellashuvlar bekor qilinadi) juftliklarni kutish holatiga qaytaramiz
function init() {
  for (const t of db().tournaments) {
    for (const row of t.rounds) for (const slot of row) {
      if (slot.state !== 'active') continue;
      const m = slot.matchId && engine.findMatch(slot.matchId);
      if (!m || m.state !== 'active') { slot.state = 'waiting'; slot.matchId = null; slot.ready = {}; slot.note = 'Server qayta ishga tushdi — qayta “Tayyorman” bosing'; }
    }
  }
}

function list() {
  const order = { running: 0, registration: 1, finished: 2 };
  return db().tournaments.slice().sort((a, b) => order[a.state] - order[b.state] || b.createdAt.localeCompare(a.createdAt)).map(listItem);
}

module.exports = { init, SIZES, findT, create, join, leave, start, ready, adminAdvance, remove, view, subscribe, list, notify };
