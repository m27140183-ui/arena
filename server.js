// ARENA — olimpiada bellashuv tizimi serveri (Node.js)
// Lokal ishga tushirishda .env.local (neon env pull yozgan DATABASE_URL va b.) o'qiladi.
// Allaqachon berilgan o'zgaruvchilar (Render env, testlar) ustiga yozilmaydi.
try { process.loadEnvFile(require('path').join(__dirname, '.env.local')); } catch (_) {}
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const store = require('./lib/store');
const engine = require('./lib/engine');
const users = require('./lib/users');
const practice = require('./lib/practice');
const telegram = require('./lib/telegram');
const tournament = require('./lib/tournament');
const crosswords = require('./lib/crosswords');
const adminAuth = require('./lib/adminauth');
const { validateQuestion } = require('./lib/questions');
const { generateQuestionsFromFile } = require('./lib/ai-import');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const PUBLIC_DIR = path.join(__dirname, 'public');

const db = () => store.db;
const { httpErr } = engine;

// ---------- Admin sessiyalari ----------
function requireAdmin(req) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!adminAuth.valid(t)) throw httpErr(401, 'Admin sifatida kiring');
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------- Yordamchilar ----------
function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 12 * 1024 * 1024) { reject(httpErr(413, 'So‘rov juda katta')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(httpErr(400, 'JSON noto‘g‘ri')); }
    });
    req.on('error', reject);
  });
}
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

function validateCompetition(b) {
  const name = str(b.name, 120);
  const subjectId = str(b.subjectId, 40);
  const startAt = new Date(b.startAt); const endAt = new Date(b.endAt);
  const questionsPerMatch = Number(b.questionsPerMatch || 5);
  const secondsPerQuestion = Number(b.secondsPerQuestion || 20);
  if (!name) throw httpErr(400, 'Musobaqa nomini kiriting');
  if (!db().subjects.find((s) => s.id === subjectId)) throw httpErr(400, 'Fanni tanlang');
  if (isNaN(startAt) || isNaN(endAt)) throw httpErr(400, 'Boshlanish va tugash vaqtini kiriting');
  if (endAt <= startAt) throw httpErr(400, 'Tugash vaqti boshlanish vaqtidan keyin bo‘lishi kerak');
  if (![5, 6].includes(questionsPerMatch)) throw httpErr(400, 'Bellashuvdagi savollar soni 5 yoki 6 bo‘lishi kerak');
  if (!(secondsPerQuestion >= 5 && secondsPerQuestion <= 120)) throw httpErr(400, 'Har bir savol uchun vaqt 5–120 soniya oralig‘ida bo‘lsin');
  const qCount = db().questions.filter((q) => q.subjectId === subjectId).length;
  if (qCount < questionsPerMatch) throw httpErr(400, `Fanda kamida ${questionsPerMatch} ta savol bo‘lishi kerak (hozir ${qCount} ta)`);
  return { name, subjectId, startAt: startAt.toISOString(), endAt: endAt.toISOString(), questionsPerMatch, secondsPerQuestion };
}

function subjectsWithCounts() {
  return db().subjects.map((s) => ({ ...s, questionCount: db().questions.filter((q) => q.subjectId === s.id).length }));
}

// ---------- Marshrutlar ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler });
};

// --- Foydalanuvchi (1v1 bellashuv, testlar) ---
// Token: "X-User-Token" sarlavhasi yoki ?ut=… (SSE uchun)
function userFrom(req, query) {
  const t = req.headers['x-user-token'] || (query && query.get('ut'));
  const u = users.findUserByToken(t);
  if (!u) throw httpErr(401, 'Avval ismingizni kiriting');
  return u;
}

route('GET', '/api/config', () => ({
  brand: 'EasyLearn', telegramBot: telegram.username || null,
  challenge: { questions: engine.CHALLENGE_QUESTIONS, seconds: engine.CHALLENGE_SECONDS },
  tests: { counts: practice.COUNTS, secondsPerQuestion: practice.SECONDS_PER_QUESTION },
  announcement: db().meta.announcement || null,
}));
route('GET', '/api/subjects', () => subjectsWithCounts().map((s) => ({ id: s.id, name: s.name, questionCount: s.questionCount })));
route('POST', '/api/auth/guest', async ({ req }) => {
  const b = await readBody(req);
  const u = users.guestLogin(b.name);
  return { token: u.token, user: users.publicUser(u) };
});
route('POST', '/api/auth/telegram', async ({ req }) => {
  const b = await readBody(req);
  const u = users.telegramLogin(b.initData);
  return { token: u.token, user: users.publicUser(u) };
});
route('GET', '/api/auth/me', ({ req, query }) => {
  const u = userFrom(req, query);
  users.touchStreak(u);
  return users.publicUser(u);
});
route('POST', '/api/auth/name', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  return users.publicUser(users.rename(u, b.name));
});
route('POST', '/api/profile/socials', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  return users.publicUser(users.updateSocials(u, b));
});
route('GET', '/api/profile', ({ req, query }) => {
  const u = userFrom(req, query);
  users.touchStreak(u);
  return { user: users.publicUser(u), challenges: engine.userHistory(u.id), tests: practice.history(u) };
});
route('GET', '/api/users', ({ query }) => users.listUsers({
  q: query.get('q') || '',
  sort: query.get('sort') || 'rating',
  limit: Math.min(200, Math.max(1, Number(query.get('limit') || 100))),
}));
route('GET', '/api/users/:id', ({ params }) => {
  const u = users.findUser(params.id);
  if (!u) throw httpErr(404, 'Foydalanuvchi topilmadi');
  return { user: users.publicUser(u), challenges: engine.userHistory(u.id).slice(0, 15) };
});
route('GET', '/api/rating', () => users.ratingList(100));
route('GET', '/api/rating/chess', () => users.chessRatingList(100));
route('POST', '/api/games/result', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  const game = str(b.game, 20) || 'chess';
  const outcome = ['win', 'draw', 'loss'].includes(b.outcome) ? b.outcome : 'loss';
  const level = ['easy', 'medium', 'hard'].includes(b.level) ? b.level : 'medium';
  return users.recordGame(u, { game, outcome, level });
});

// ---------- Krossvordlar ----------
route('GET', '/api/crosswords', ({ req, query }) => crosswords.list(optUser(req, query)));
route('POST', '/api/crosswords', async ({ req, query }) => crosswords.create(userFrom(req, query), await readBody(req)));
route('GET', '/api/crosswords/:id', ({ req, query, params }) => crosswords.get(params.id, optUser(req, query)));
route('POST', '/api/crosswords/:id/solved', ({ req, query, params }) => crosswords.solved(userFrom(req, query), params.id));
route('POST', '/api/crosswords/:id/delete', ({ req, query, params }) => crosswords.remove(userFrom(req, query), params.id));

route('GET', '/api/challenge/lobby', () => ({ waiting: engine.waitingRoom(), recent: engine.recentChallenges(), top: users.ratingList(10) }));
route('GET', '/api/challenge/stream', ({ req, res, query }) => {
  engine.subscribeUser(req, res, userFrom(req, query));
});
route('POST', '/api/challenge/join', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  engine.challengeJoin(u, str(b.subjectId, 40));
  return { ok: true };
});
route('POST', '/api/challenge/leave', ({ req, query }) => { engine.challengeLeave(userFrom(req, query)); return { ok: true }; });
route('POST', '/api/challenge/bot', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  engine.challengeBot(u, str(b.subjectId, 40));
  return { ok: true };
});
route('POST', '/api/challenge/done', ({ req, query }) => { engine.challengeDone(userFrom(req, query)); return { ok: true }; });
route('POST', '/api/challenge/answer', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  const m = engine.findMatch(b.matchId);
  if (!m || m.type !== 'challenge' || !m.players.includes(u.id)) throw httpErr(404, 'Bellashuv topilmadi');
  return engine.recordAnswer(m, u.id, Number(b.index), b.choice === null ? null : Number(b.choice));
});

route('POST', '/api/tests/start', async ({ req, query }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  return practice.start(u, str(b.subjectId, 40), b.count);
});
route('GET', '/api/tests/:id', ({ req, query, params }) => practice.get(userFrom(req, query), params.id));
route('POST', '/api/tests/:id/answer', async ({ req, query, params }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  return practice.saveAnswer(u, params.id, b.index, b.choice);
});
route('POST', '/api/tests/:id/submit', async ({ req, query, params }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  return practice.submit(u, params.id, b.answers);
});

// --- Turnir (pley-off) ---
const optUser = (req, query) => users.findUserByToken(req.headers['x-user-token'] || query.get('ut'));
const getT = (id) => { const t = tournament.findT(id); if (!t) throw httpErr(404, 'Turnir topilmadi'); return t; };
route('GET', '/api/tournaments', () => tournament.list());
route('GET', '/api/tournaments/:id', ({ req, query, params }) => {
  const u = optUser(req, query);
  return tournament.view(getT(params.id), u ? u.id : null);
});
route('GET', '/api/tournaments/:id/stream', ({ req, res, query, params }) => {
  tournament.subscribe(req, res, getT(params.id), optUser(req, query));
});
route('POST', '/api/tournaments/:id/join', ({ req, query, params }) => { tournament.join(getT(params.id), userFrom(req, query)); return { ok: true }; });
route('POST', '/api/tournaments/:id/leave', ({ req, query, params }) => { tournament.leave(getT(params.id), userFrom(req, query)); return { ok: true }; });
route('POST', '/api/tournaments/:id/ready', ({ req, query, params }) => { tournament.ready(getT(params.id), userFrom(req, query)); return { ok: true }; });
route('POST', '/api/tournaments/:id/answer', async ({ req, query, params }) => {
  const u = userFrom(req, query);
  const b = await readBody(req);
  const m = engine.findMatch(b.matchId);
  if (!m || m.type !== 'tournament' || m.tournamentId !== params.id || !m.players.includes(u.id)) throw httpErr(404, 'Bellashuv topilmadi');
  return engine.recordAnswer(m, u.id, Number(b.index), b.choice === null ? null : Number(b.choice));
});

// --- Arena (musobaqa) API ---
route('GET', '/api/competitions',() => db().competitions.slice().sort((a, b) => b.startAt.localeCompare(a.startAt)).map(engine.publicComp));
route('GET', '/api/competitions/:id', ({ params }) => {
  const c = engine.findComp(params.id);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  return engine.publicComp(c);
});
route('POST', '/api/join', async ({ req }) => {
  const b = await readBody(req);
  const p = engine.join(b.competitionId, b.name, b.school);
  return { token: p.token, participantId: p.id };
});
route('GET', '/api/me', ({ query }) => {
  const p = engine.findByToken(query.get('token'));
  if (!p) throw httpErr(404, 'Ishtirokchi topilmadi');
  return engine.participantState(p);
});
route('GET', '/api/stream', ({ req, res, query }) => {
  const p = engine.findByToken(query.get('token'));
  if (!p) throw httpErr(404, 'Ishtirokchi topilmadi');
  engine.subscribeParticipant(req, res, p);
  return undefined;
});
route('POST', '/api/ready', async ({ req }) => {
  const b = await readBody(req);
  const p = engine.findByToken(b.token);
  if (!p) throw httpErr(404, 'Ishtirokchi topilmadi');
  engine.ready(p);
  return { ok: true };
});
route('POST', '/api/answer', async ({ req }) => {
  const b = await readBody(req);
  const p = engine.findByToken(b.token);
  if (!p) throw httpErr(404, 'Ishtirokchi topilmadi');
  const m = engine.findMatch(b.matchId);
  if (!m || !m.players.includes(p.id) || m.type !== 'arena') throw httpErr(404, 'Bellashuv topilmadi');
  return engine.recordAnswer(m, p.id, Number(b.index), b.choice === null ? null : Number(b.choice));
});
route('GET', '/api/results/:id', ({ params }) => {
  const c = engine.findComp(params.id);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  return { competition: engine.publicComp(c), rows: engine.leaderboard(c.id), duels: engine.publicDuels(c.id) };
});
route('GET', '/api/results/:id/stream', ({ req, res, params }) => {
  if (!engine.findComp(params.id)) throw httpErr(404, 'Musobaqa topilmadi');
  engine.subscribeResults(req, res, params.id);
});
route('GET', '/api/duels', ({ query }) => {
  const cid = query.get('competitionId');
  const list = cid ? engine.publicDuels(cid) : db().duels.map((d) => engine.publicDuel(d));
  return list.map((d) => ({ ...d, competitionName: (engine.findComp(d.competitionId) || {}).name }));
});
route('GET', '/api/duel/:id', ({ params, query }) => {
  const d = engine.findDuel(params.id);
  if (!d) throw httpErr(404, 'Duel topilmadi');
  const code = query.get('code');
  if (code && !engine.duelPlayerByCode(d, code)) throw httpErr(403, 'Kod noto‘g‘ri');
  return { duel: engine.publicDuel(d), you: code ? engine.duelPlayerByCode(d, code) : null };
});
route('GET', '/api/duel/:id/stream', ({ req, res, params, query }) => {
  const d = engine.findDuel(params.id);
  if (!d) throw httpErr(404, 'Duel topilmadi');
  const code = query.get('code');
  const pid = code ? engine.duelPlayerByCode(d, code) : null;
  if (code && !pid) throw httpErr(403, 'Kod noto‘g‘ri');
  engine.subscribeDuel(req, res, d, pid);
});
route('POST', '/api/duel/:id/ready', async ({ req, params }) => {
  const b = await readBody(req);
  const d = engine.findDuel(params.id);
  if (!d) throw httpErr(404, 'Duel topilmadi');
  const pid = engine.duelPlayerByCode(d, b.code);
  if (!pid) throw httpErr(403, 'Kod noto‘g‘ri');
  engine.duelReady(d, pid);
  return { ok: true };
});
route('POST', '/api/duel/:id/answer', async ({ req, params }) => {
  const b = await readBody(req);
  const d = engine.findDuel(params.id);
  if (!d) throw httpErr(404, 'Duel topilmadi');
  const pid = engine.duelPlayerByCode(d, b.code);
  if (!pid) throw httpErr(403, 'Kod noto‘g‘ri');
  const m = d.matchId && engine.findMatch(d.matchId);
  if (!m) throw httpErr(400, 'Duel boshlanmagan');
  return engine.recordAnswer(m, pid, Number(b.index), b.choice === null ? null : Number(b.choice));
});

// --- Admin API ---
route('POST', '/api/admin/login', async ({ req }) => {
  const b = await readBody(req);
  if (!safeEqual(b.password || '', ADMIN_PASSWORD)) throw httpErr(401, 'Parol noto‘g‘ri');
  return { token: adminAuth.issue() };
});
route('GET', '/api/admin/check', ({ req }) => { requireAdmin(req); return { ok: true }; });

route('GET', '/api/admin/subjects', ({ req }) => { requireAdmin(req); return subjectsWithCounts(); });
route('POST', '/api/admin/subjects', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  const name = str(b.name, 80);
  if (!name) throw httpErr(400, 'Fan nomini kiriting');
  if (db().subjects.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw httpErr(409, 'Bunday fan mavjud');
  const s = { id: store.id(), name, createdAt: new Date().toISOString() };
  db().subjects.push(s); store.save();
  return s;
});
route('PUT', '/api/admin/subjects/:id', async ({ req, params }) => {
  requireAdmin(req);
  const b = await readBody(req);
  const s = db().subjects.find((x) => x.id === params.id);
  if (!s) throw httpErr(404, 'Fan topilmadi');
  const name = str(b.name, 80);
  if (!name) throw httpErr(400, 'Fan nomini kiriting');
  s.name = name; store.save();
  return s;
});
route('DELETE', '/api/admin/subjects/:id', ({ req, params }) => {
  requireAdmin(req);
  if (db().competitions.some((c) => c.subjectId === params.id)) throw httpErr(400, 'Bu fan musobaqada ishlatilmoqda. Avval musobaqani o‘chiring.');
  if (db().tournaments.some((t) => t.subjectId === params.id && t.state !== 'finished')) throw httpErr(400, 'Bu fan turnirda ishlatilmoqda. Avval turnirni o‘chiring.');
  db().subjects = db().subjects.filter((s) => s.id !== params.id);
  db().questions = db().questions.filter((q) => q.subjectId !== params.id);
  store.save();
  return { ok: true };
});

route('GET', '/api/admin/questions', ({ req, query }) => {
  requireAdmin(req);
  const sid = query.get('subjectId');
  return db().questions.filter((q) => !sid || q.subjectId === sid);
});
route('POST', '/api/admin/questions', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  if (!db().subjects.find((s) => s.id === b.subjectId)) throw httpErr(400, 'Fanni tanlang');
  const q = { id: store.id(), subjectId: b.subjectId, ...validateQuestion(b), createdAt: new Date().toISOString() };
  db().questions.push(q); store.save();
  return q;
});
route('POST', '/api/admin/questions/import', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  if (!db().subjects.find((s) => s.id === b.subjectId)) throw httpErr(400, 'Fanni tanlang');
  if (!Array.isArray(b.items) || !b.items.length) throw httpErr(400, 'Savollar ro‘yxati bo‘sh');
  const items = b.items.map((it, i) => {
    try { return validateQuestion(it); } catch (e) { throw httpErr(400, `${i + 1}-savol: ${e.message}`); }
  });
  const nowIso = new Date().toISOString();
  for (const it of items) db().questions.push({ id: store.id(), subjectId: b.subjectId, ...it, createdAt: nowIso });
  store.save();
  return { added: items.length };
});
route('POST', '/api/admin/questions/ai-file', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  if (!db().subjects.find((s) => s.id === b.subjectId)) throw httpErr(400, 'Fanni tanlang');
  if (!b.dataBase64) throw httpErr(400, 'Faylni tanlang');
  const buffer = Buffer.from(String(b.dataBase64), 'base64');
  if (!buffer.length) throw httpErr(400, 'Fayl bo‘sh');
  const { items, usedAI } = await generateQuestionsFromFile({
    buffer,
    filename: str(b.filename, 120) || 'file.txt',
    instruction: str(b.instruction, 400),
  });
  const nowIso = new Date().toISOString();
  for (const it of items) db().questions.push({ id: store.id(), subjectId: b.subjectId, ...it, createdAt: nowIso });
  store.save();
  return { added: items.length, usedAI };
});
route('PUT', '/api/admin/questions/:id', async ({ req, params }) => {
  requireAdmin(req);
  const b = await readBody(req);
  const q = db().questions.find((x) => x.id === params.id);
  if (!q) throw httpErr(404, 'Savol topilmadi');
  Object.assign(q, validateQuestion(b));
  if (b.subjectId && db().subjects.find((s) => s.id === b.subjectId)) q.subjectId = b.subjectId;
  store.save();
  return q;
});
route('DELETE', '/api/admin/questions/:id', ({ req, params }) => {
  requireAdmin(req);
  db().questions = db().questions.filter((q) => q.id !== params.id);
  store.save();
  return { ok: true };
});

route('GET', '/api/admin/competitions', ({ req }) => {
  requireAdmin(req);
  return db().competitions.slice().sort((a, b) => b.startAt.localeCompare(a.startAt)).map(engine.publicComp);
});
route('POST', '/api/admin/competitions', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  const c = { id: store.id(), ...validateCompetition(b), createdAt: new Date().toISOString() };
  db().competitions.push(c); store.save();
  return engine.publicComp(c);
});
route('PUT', '/api/admin/competitions/:id', async ({ req, params }) => {
  requireAdmin(req);
  const b = await readBody(req);
  const c = engine.findComp(params.id);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  Object.assign(c, validateCompetition(b)); store.save();
  engine.notifyResults(c.id);
  return engine.publicComp(c);
});
route('DELETE', '/api/admin/competitions/:id', ({ req, params }) => {
  requireAdmin(req);
  engine.resetCompetition(params.id);
  db().competitions = db().competitions.filter((c) => c.id !== params.id);
  store.save();
  return { ok: true };
});
route('POST', '/api/admin/competitions/:id/start', ({ req, params }) => {
  requireAdmin(req);
  const c = engine.findComp(params.id);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  // Rejalashtirilgan davomiylik saqlanadi (masalan 1 soatlik musobaqa hozirdan boshlab 1 soat davom etadi)
  const dur = Math.max(Date.parse(c.endAt) - Date.parse(c.startAt), 10 * 60000);
  c.startAt = new Date().toISOString();
  c.endAt = new Date(Date.now() + dur).toISOString();
  store.save();
  return engine.publicComp(c);
});
route('POST', '/api/admin/competitions/:id/stop', ({ req, params }) => {
  requireAdmin(req);
  const c = engine.findComp(params.id);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  c.endAt = new Date().toISOString();
  if (Date.parse(c.startAt) > Date.now()) c.startAt = c.endAt;
  store.save();
  return engine.publicComp(c);
});
route('POST', '/api/admin/competitions/:id/reset', ({ req, params }) => {
  requireAdmin(req);
  engine.resetCompetition(params.id);
  return { ok: true };
});
route('GET', '/api/admin/competitions/:id/overview', ({ req, params }) => {
  requireAdmin(req);
  return engine.adminOverview(params.id);
});
route('DELETE', '/api/admin/participants/:id', ({ req, params }) => {
  requireAdmin(req);
  engine.removeParticipant(params.id);
  return { ok: true };
});
route('POST', '/api/admin/duels', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  return engine.publicDuel(engine.createDuel(b.competitionId, b.playerIds), true);
});
route('POST', '/api/admin/duels/:id/reset', ({ req, params }) => {
  requireAdmin(req);
  const d = engine.findDuel(params.id);
  if (!d) throw httpErr(404, 'Duel topilmadi');
  engine.resetDuel(d);
  return { ok: true };
});
route('DELETE', '/api/admin/duels/:id', ({ req, params }) => {
  requireAdmin(req);
  const d = engine.findDuel(params.id);
  if (!d) throw httpErr(404, 'Duel topilmadi');
  engine.resetDuel(d);
  db().duels = db().duels.filter((x) => x.id !== d.id);
  store.save();
  engine.notifyResults(d.competitionId);
  return { ok: true };
});
route('POST', '/api/admin/tournaments', async ({ req }) => {
  requireAdmin(req);
  return tournament.view(tournament.create(await readBody(req)));
});
route('POST', '/api/admin/tournaments/:id/start', ({ req, params }) => { requireAdmin(req); tournament.start(getT(params.id)); return { ok: true }; });
route('POST', '/api/admin/tournaments/:id/advance', async ({ req, params }) => {
  requireAdmin(req);
  const b = await readBody(req);
  tournament.adminAdvance(getT(params.id), str(b.slotId, 10), str(b.winnerId, 40));
  return { ok: true };
});
route('DELETE', '/api/admin/tournaments/:id', ({ req, params }) => { requireAdmin(req); tournament.remove(getT(params.id)); return { ok: true }; });
route('POST', '/api/admin/broadcast', async ({ req }) => {
  requireAdmin(req);
  const b = await readBody(req);
  const text = str(b.text, 2000);
  if (!text) throw httpErr(400, 'Xabar matnini kiriting');
  db().meta.announcement = { id: store.id(4), text, at: new Date().toISOString() };
  store.save();
  const res = await telegram.broadcast(text);
  return { ...res, announcement: db().meta.announcement };
});

route('GET', '/api/admin/export/:id', ({ req, res, params }) => {
  requireAdmin(req);
  const c = engine.findComp(params.id);
  if (!c) throw httpErr(404, 'Musobaqa topilmadi');
  const rows = engine.leaderboard(c.id);
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [['Oʻrin', 'Ishtirokchi', 'Maktab', 'Oʻyin', 'Gʻalaba', 'Durang', 'Magʻlubiyat', 'Bonus', 'Ball', 'Toʻgʻri javoblar', 'Duel gʻalabalari'].map(esc).join(',')];
  rows.forEach((r) => lines.push([r.rank, r.name, r.school, r.played, r.wins, r.draws, r.losses, r.bonuses, r.points, `${r.correct}/${r.answered}`, r.duelWins].map(esc).join(',')));
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="arena-natijalar-${c.id}.csv"`,
  });
  res.end('﻿' + lines.join('\r\n'));
});

// ---------- Statik fayllar ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
};
function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === '/') p = '/index.html';
  if (!path.extname(p)) p += '.html';
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<h1>404</h1><p>Sahifa topilmadi. <a href="/">Bosh sahifa</a></p>');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) return send(res, 404, { error: 'Topilmadi' });
  const m = url.pathname.match(r.re);
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  try {
    const out = await r.handler({ req, res, params, query: url.searchParams });
    if (out !== undefined && !res.headersSent) send(res, 200, out);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Serverda xatolik' });
  }
});
server.keepAliveTimeout = 65000;

async function main() {
  await store.load();
  engine.start();
  tournament.init();
  server.listen(PORT, HOST, onListening);
}
main().catch((e) => { console.error('Server ishga tushmadi:', e); process.exit(1); });

function onListening() {
  console.log('\n  ⚔  EasyLearn (Arena) ishga tushdi');
  console.log(`  Ma’lumotlar:   ${store.mode === 'postgres' ? 'Neon Postgres' : 'JSON-fayl'}`);
  console.log(`  Kompyuterda:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  Tarmoqda:      http://${n.address}:${PORT}`);
  }
  console.log(`  Admin panel:   http://localhost:${PORT}/admin`);
  if (!process.env.ADMIN_PASSWORD) console.log('  ⚠ Admin paroli: admin123 (ADMIN_PASSWORD orqali o‘zgartiring)');
  if (!process.env.BOT_TOKEN) console.log('  Telegram Mini App: o‘chiq (BOT_TOKEN va WEBAPP_URL ni ko‘rsating)');
  console.log('');
  telegram.start();
}

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => process.exit(0), 8000).unref(); // saqlash osilib qolsa ham chiqamiz
  Promise.resolve().then(() => store.close()).catch(() => {}).finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
